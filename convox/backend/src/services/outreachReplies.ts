/**
 * Outreach reply detection — called by the email ingest pollers after an
 * inbound message is stored. Matches the message to an outreach lead (by the
 * conversation created for the send, or by contact email for a sent sequence)
 * and updates the lead for review in the Growth dashboard / Inbox.
 */
import type { Db } from './conversations';
import { logger } from '../config/logger';
import { addOutreachSuppression, domainFromEmail } from './outreachSuppression';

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
  status: 'replied' | 'unsubscribed';
  isHot: boolean;
}

export async function recordOutreachReply(pg: Db, event: OutreachInboundEvent): Promise<OutreachReplyResult | null> {
  const from = (event.fromEmail ?? '').trim().toLowerCase();
  if (!from && !event.conversationId) return null;
  try {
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
