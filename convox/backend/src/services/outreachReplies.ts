/**
 * Outreach reply detection — called by the email ingest pollers after an
 * inbound message is stored. Matches the message to an outreach lead (by the
 * conversation created for the send, or by contact email for a sent sequence)
 * and updates the lead for review in the Growth dashboard / Inbox.
 */
import type { Db } from './conversations';
import { logger } from '../config/logger';
import { addOutreachSuppression, domainFromEmail } from './outreachSuppression';
import { parseBounceMessage, type ParsedBounce } from './bounceDetection';

export interface OutreachInboundEvent {
  accountId: string;
  workspaceId: string | null;
  channelId: string;
  conversationId: string;
  fromEmail?: string | null;
  subject?: string | null;
  body?: string | null;
  messageId?: string | null;
}

const HOT_RE = /\b(interested|yes|sounds good|let'?s|call|meeting|demo|schedule|book|available|pricing|cost|how much|tell me more|monday|tuesday|wednesday|thursday|friday|next week|sign me up|send (?:me )?(?:info|details|overview))\b/i;
const NEGATIVE_RE = /\b(unsubscribe|not interested|stop emailing|remove me|opt out|no thanks|no thank you|do not contact)\b/i;

export interface OutreachReplyResult {
  leadId: string;
  status: 'replied' | 'unsubscribed' | 'bounced';
  isHot: boolean;
  bounceType?: 'hard' | 'soft';
  paused?: boolean;
  softBounceCount?: number;
}

async function recordOutreachBounce(
  pg: Db,
  event: OutreachInboundEvent,
  bounce: ParsedBounce,
): Promise<OutreachReplyResult | null> {
  if (!bounce.recipient) return null;
  const { rows } = await pg.query<{
    id: string; campaign_id: string; contact_id: string | null; contact_email: string | null;
    domain: string | null; conversation_id: string | null; status: string; is_hot: boolean;
    company_name: string; bounced_at: string | null; bounce_type: string | null;
    soft_bounce_count?: number | null; last_soft_bounce_at?: string | null; bounce_paused_at?: string | null;
  }>(
    `SELECT l.id, l.campaign_id, l.contact_id, l.contact_email, l.domain, l.conversation_id,
            l.status, l.is_hot, l.company_name, l.bounced_at, l.bounce_type,
            l.soft_bounce_count, l.last_soft_bounce_at, l.bounce_paused_at
     FROM outreach_leads l
     WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
       AND lower(l.contact_email) = $3
       AND (
         l.status IN ('approved', 'contacted', 'replied', 'bounced')
         OR EXISTS (SELECT 1 FROM outreach_drafts d WHERE d.lead_id = l.id AND d.status = 'sent')
       )
     ORDER BY (l.status = 'bounced') ASC, l.updated_at DESC
     LIMIT 1`,
    [event.accountId, event.workspaceId, bounce.recipient],
  );
  const lead = rows[0];
  if (!lead) return null;
  // Repeated hard-bounce notifications are idempotent.
  if (bounce.bounceType === 'hard' && lead.status === 'bounced' && lead.bounce_type === 'hard') {
    return { leadId: lead.id, status: 'bounced', isHot: false, bounceType: 'hard' };
  }
  const note = `${bounce.bounceType === 'hard' ? 'Hard' : 'Soft'} bounce: ${bounce.reason}`.slice(0, 500);
  if (bounce.bounceType === 'hard') {
    await pg.query(
      `UPDATE outreach_leads SET
         status = 'bounced',
         is_hot = FALSE,
         bounced_at = COALESCE(bounced_at, NOW()),
         bounce_type = 'hard',
         bounce_note = $2,
         email_status = 'invalid',
         email_verified_at = NOW(),
         email_status_note = $2,
         last_activity_at = NOW(),
         updated_at = NOW()
       WHERE id = $1::uuid AND account_id = $3`,
      [lead.id, note, event.accountId],
    );
    // A dead mailbox always stops the remaining sequence.
    await pg.query(
      `UPDATE outreach_drafts SET status = 'skipped', updated_at = NOW()
       WHERE lead_id = $1::uuid AND status IN ('draft', 'approved')`,
      [lead.id],
    ).catch(() => undefined);
    await addOutreachSuppression(pg, {
      accountId: event.accountId,
      workspaceId: event.workspaceId,
      email: bounce.recipient,
      domain: domainFromEmail(bounce.recipient) || lead.domain,
      reason: 'hard_bounce',
      source: 'inbound_bounce',
      leadId: lead.id,
      note: note.slice(0, 300),
    });
  } else {
    const recentSoft = lead.last_soft_bounce_at
      ? Date.now() - new Date(lead.last_soft_bounce_at).getTime() < 14 * 86_400_000
      : false;
    const softCount = (recentSoft ? Number(lead.soft_bounce_count ?? 0) : 0) + 1;
    const paused = softCount >= 3 && !lead.bounce_paused_at;
    await pg.query(
      `UPDATE outreach_leads SET
         bounced_at = COALESCE(bounced_at, NOW()),
         bounce_type = 'soft',
         bounce_note = $2,
         soft_bounce_count = $4,
         last_soft_bounce_at = NOW(),
         bounce_paused_at = CASE WHEN $5::boolean THEN COALESCE(bounce_paused_at, NOW()) ELSE bounce_paused_at END,
         email_status = CASE WHEN $5::boolean THEN 'unknown' ELSE email_status END,
         email_status_note = CASE WHEN $5::boolean THEN $2 ELSE email_status_note END,
         last_activity_at = NOW(),
         updated_at = NOW()
       WHERE id = $1::uuid AND account_id = $3`,
      [lead.id, `${note}${paused ? ' · Sequence paused after 3 soft bounces.' : ''}`.slice(0, 500), event.accountId, softCount, paused],
    );
    if (paused) {
      await pg.query(
        `UPDATE outreach_drafts SET status = 'skipped', updated_at = NOW()
         WHERE lead_id = $1::uuid AND status IN ('draft', 'approved')`,
        [lead.id],
      ).catch(() => undefined);
    }
    lead.soft_bounce_count = softCount;
    if (paused) {
      lead.bounce_paused_at = new Date().toISOString();
      const activityPaused = await pg.query(
        `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, type, detail, metadata)
         VALUES ($1, $2, $3, $4, 'bounce.soft_paused', $5, $6::jsonb)`,
        [
          event.accountId, event.workspaceId, lead.campaign_id, lead.id,
          `Soft bounce threshold reached for ${bounce.recipient}: ${softCount} in 14 days — sequence paused`.slice(0, 500),
          JSON.stringify({ recipient: bounce.recipient, bounceType: 'soft', softBounceCount: softCount, reason: bounce.reason }),
        ],
      ).catch(() => undefined);
      void activityPaused;
    }
  }
  await pg.query(
    `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, type, detail, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      event.accountId, event.workspaceId, lead.campaign_id, lead.id,
      bounce.bounceType === 'hard' ? 'bounce.hard' : 'bounce.soft',
      `${bounce.bounceType === 'hard' ? 'Hard' : 'Soft'} bounce for ${bounce.recipient}: ${bounce.reason}`.slice(0, 500),
      JSON.stringify({
        recipient: bounce.recipient,
        bounceType: bounce.bounceType,
        reason: bounce.reason,
        from: event.fromEmail ?? null,
        subject: event.subject ?? null,
        messageId: event.messageId ?? null,
        conversationId: event.conversationId,
      }),
    ],
  ).catch(() => undefined);
  return {
    leadId: lead.id, status: 'bounced', isHot: false, bounceType: bounce.bounceType,
    ...(bounce.bounceType === 'soft'
      ? { softBounceCount: Number(lead.soft_bounce_count ?? 0), paused: Boolean(lead.bounce_paused_at) }
      : {}),
  };
}

export async function recordOutreachReply(pg: Db, event: OutreachInboundEvent): Promise<OutreachReplyResult | null> {
  const from = (event.fromEmail ?? '').trim().toLowerCase();
  if (!from && !event.conversationId) return null;
  try {
    // Bounce notifications must never be mistaken for human replies, even if
    // the mail client threads them into the original outreach conversation.
    const bounce = parseBounceMessage({ fromEmail: event.fromEmail, subject: event.subject, body: event.body });
    if (bounce) return await recordOutreachBounce(pg, event, bounce);
    const { rows } = await pg.query<{
      id: string; campaign_id: string; contact_id: string | null; contact_email: string | null;
      domain: string | null; conversation_id: string | null; status: string; is_hot: boolean; company_name: string;
    }>(
      `SELECT l.id, l.campaign_id, l.contact_id, l.contact_email, l.domain, l.conversation_id, l.status, l.is_hot, l.company_name
       FROM outreach_leads l
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND (
           l.conversation_id = $3::uuid
           OR (
             $4::text IS NOT NULL AND $4::text <> ''
             AND lower(l.contact_email) = $4
             AND l.status IN ('approved', 'contacted', 'replied')
             AND EXISTS (SELECT 1 FROM outreach_drafts d WHERE d.lead_id = l.id AND d.status = 'sent')
           )
         )
       ORDER BY (l.conversation_id = $3::uuid) DESC, l.updated_at DESC
       LIMIT 1`,
      [event.accountId, event.workspaceId, event.conversationId || null, from],
    );
    const lead = rows[0];
    if (!lead) return null;

    const body = String(event.body ?? '').trim();
    const negative = NEGATIVE_RE.test(body);
    const hot = !negative && (HOT_RE.test(body) || /hot lead/i.test(String(event.subject ?? '')));
    const status = negative ? 'unsubscribed' : 'replied';
    await pg.query(
      `UPDATE outreach_leads SET
         status = $2,
         is_hot = CASE WHEN $3::boolean THEN TRUE ELSE is_hot END,
         replied_at = COALESCE(replied_at, NOW()),
         last_reply_at = NOW(),
         conversation_id = COALESCE(conversation_id, $4::uuid),
         last_activity_at = NOW(),
         updated_at = NOW()
       WHERE id = $1::uuid AND account_id = $5`,
      [lead.id, status, hot, event.conversationId || null, event.accountId],
    );
    // A reply always stops follow-ups — the lead is now a human conversation.
    await pg.query(
      `UPDATE outreach_drafts SET status = 'skipped', updated_at = NOW()
       WHERE lead_id = $1::uuid AND status IN ('draft', 'approved')`,
      [lead.id],
    ).catch(() => undefined);
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, type, detail, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        event.accountId, event.workspaceId, lead.campaign_id, lead.id,
        negative ? 'reply.unsubscribed' : 'reply.received',
        (negative
          ? `Unsubscribe / not interested from ${from || lead.company_name}`
          : `${hot ? 'Hot reply' : 'Reply'} from ${from || lead.company_name}: ${body.slice(0, 180)}`).slice(0, 500),
        JSON.stringify({
          hot: negative ? false : hot,
          from,
          conversationId: event.conversationId,
          messageId: event.messageId ?? null,
          subject: event.subject ?? null,
        }),
      ],
    ).catch(() => undefined);
    if (negative) {
      const recipient = from || lead.contact_email || '';
      await addOutreachSuppression(pg, {
        accountId: event.accountId,
        workspaceId: event.workspaceId,
        email: recipient || null,
        domain: recipient ? domainFromEmail(recipient) : lead.domain,
        reason: 'reply_unsubscribed',
        source: 'inbound_reply',
        leadId: lead.id,
        note: body.slice(0, 300) || null,
      });
    }
    return { leadId: lead.id, status, isHot: negative ? false : hot };
  } catch (err) {
    logger.warn({ err, conversationId: event.conversationId }, 'Outreach reply detection failed');
    return null;
  }
}
