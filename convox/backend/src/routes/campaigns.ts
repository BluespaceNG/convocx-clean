import { Router, Response } from 'express';
import { Pool } from 'pg';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { moduleGate } from '../services/workspaceModules';
import type { AuthenticatedRequest } from '../middleware/types';
import { validate } from '../validation';
import type { Db } from '../services/conversations';
import { logger } from '../config/logger';
import { sendMessage as localSendMessage } from '../services/conversations';
import { sendWhatsAppReply } from '../services/whatsappIngest';
import { sendEmailReply } from '../services/emailIngest';
import { dispatchWebhook } from './outgoingWebhooks';
import { getWorkspaceSetting } from './workspaceSettings';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';
import { consumeAiCredit } from '../services/aiCredits';
import { resolveOpenAiKey } from '../services/aiProvider';
import { buildBrandVoicePrompt } from '../services/brandVoice';
import { recordAiUsage, usageFromOpenAi, aiUsageLedger } from '../services/aiUsageLedger';

const templatesRouter = Router();
const campaignsRouter = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
templatesRouter.use(authMiddleware(true));
templatesRouter.use(moduleGate('templates'));
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
campaignsRouter.use(authMiddleware(true));
campaignsRouter.use(moduleGate('campaigns'));

const templateSchema = z.object({
  platform: z.enum(['inline', 'email', 'sms', 'whatsapp']).optional(),
  category: z.string().max(60).optional(),
  name: z.string().min(1).max(160),
  subject: z.string().max(255).optional(),
  body: z.string().min(1),
});

const campaignSchema = z.object({
  name: z.string().min(1).max(160),
  channelId: z.string().uuid(),
  templateId: z.string().uuid().optional(),
  segmentLabelId: z.string().uuid().nullable().optional(),
  body: z.string().min(1).optional(),
  recipients: z.array(z.object({
    name: z.string().max(255).optional(),
    email: z.string().max(320).optional(),
    phone: z.string().max(60).optional(),
  })).max(5000).optional(),
});

const campaignSendSchema = z.object({});

// ── Templates CRUD ───────────────────────────────────────────────────────

  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
templatesRouter.get('/', async (req: AuthenticatedRequest, res) => {
  const pg: Db = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const { category, platform } = req.query as { category?: string; platform?: string };
  const rows = await pg.query(
    `SELECT * FROM message_templates
     WHERE account_id = $1 AND ($2::uuid IS NULL OR workspace_id = $2)
       AND ($3::text IS NULL OR category = $3) AND ($4::text IS NULL OR platform = $4)
     ORDER BY updated_at DESC`,
    [req.auth!.accountId, req.auth!.workspaceId, category ?? null, platform ?? null],
  );
  res.json({ templates: rows.rows });
});

  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
templatesRouter.post('/', validate(templateSchema), async (req: AuthenticatedRequest, res) => {
  const pg: Db = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const { platform = 'inline', category = 'General', name, subject, body } = req.body;
  const tplLimits = await getPlanLimits(pg as unknown as Pool, req.auth!.plan.tier, req.auth!.accountId);
  if (tplLimits.templates !== Infinity) {
    const tplCount = await pg.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM message_templates WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2',
      [req.auth!.accountId, req.auth!.workspaceId ?? null],
    );
    if ((tplCount.rows[0]?.count ?? 0) >= tplLimits.templates) {
      res.status(402).json({ error: `Your ${req.auth!.plan.tier} plan allows up to ${tplLimits.templates} message template(s). Upgrade your plan to add more.`, code: 'PLAN_TEMPLATE_LIMIT' });
      return;
    }
  }
  const result = await pg.query(
    `INSERT INTO message_templates (account_id, workspace_id, platform, category, name, subject, body, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [req.auth!.accountId, req.auth!.workspaceId, platform, category, name, subject ?? null, body, req.auth!.userId],
  );
  res.status(201).json({ template: result.rows[0] });
});

  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
templatesRouter.patch('/:id', validate(templateSchema.partial()), async (req: AuthenticatedRequest, res) => {
  const pg: Db = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const { platform, category, name, subject, body } = req.body;
  const result = await pg.query(
    `UPDATE message_templates SET
       platform = COALESCE($3, platform), category = COALESCE($4, category),
       name = COALESCE($5, name), subject = COALESCE($6, subject),
       body = COALESCE($7, body), updated_at = NOW()
     WHERE id = $1 AND account_id = $2 RETURNING *`,
    [req.params.id, req.auth!.accountId, platform ?? null, category ?? null, name ?? null, subject ?? null, body ?? null],
  );
  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Template not found' });
    return;
  }
  res.json({ template: result.rows[0] });
});

  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
templatesRouter.delete('/:id', async (req: AuthenticatedRequest, res) => {
  const pg: Db = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const { rowCount } = await pg.query(
    'DELETE FROM message_templates WHERE id = $1 AND account_id = $2',
    [req.params.id, req.auth!.accountId],
  );
  if (!rowCount) {
    res.status(404).json({ error: 'Template not found' });
    return;
  }
  res.json({ deleted: true });
});

// ── Campaigns ────────────────────────────────────────────────────────────

  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
campaignsRouter.get('/', async (req: AuthenticatedRequest, res) => {
  const pg: Db = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const result = await pg.query(
    `SELECT c.*, t.name AS template_name, l.name AS segment_name, ch.name AS channel_name,
            (SELECT COUNT(*)::int FROM campaign_recipients cr WHERE cr.campaign_id = c.id AND cr.status = 'failed') AS failed_recipients
     FROM campaigns c
     LEFT JOIN message_templates t ON t.id = c.template_id
     LEFT JOIN labels l ON l.id = c.segment_label_id
     LEFT JOIN channels ch ON ch.id = c.channel_id
     WHERE c.account_id = $1 AND ($2::uuid IS NULL OR c.workspace_id = $2)
     ORDER BY c.created_at DESC`,
    [req.auth!.accountId, req.auth!.workspaceId],
  );
  res.json({ campaigns: result.rows });
});

  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
campaignsRouter.get('/:id', async (req: AuthenticatedRequest, res) => {
  const pg: Db = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const result = await pg.query(
    'SELECT * FROM campaigns WHERE id = $1 AND account_id = $2',
    [req.params.id, req.auth!.accountId],
  );
  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Campaign not found' });
    return;
  }
  res.json({ campaign: result.rows[0] });
});

  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
campaignsRouter.post('/', validate(campaignSchema), async (req: AuthenticatedRequest, res) => {
  const pg: Db = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const campLimits = await getPlanLimits(pg as unknown as Pool, req.auth!.plan.tier, req.auth!.accountId);
  if (!hasPlanFeature(campLimits, 'campaigns')) {
    res.status(402).json({ error: "The 'campaigns' feature is not included in your current plan. Upgrade your plan to use it.", code: 'FEATURE_NOT_INCLUDED', feature: 'campaigns' });
    return;
  }
  const { name, channelId, templateId, segmentLabelId = null, body, recipients = [] } = req.body as {
    name: string; channelId: string; templateId?: string; segmentLabelId?: string | null; body?: string;
    recipients?: Array<{ name?: string; email?: string; phone?: string }>;
  };
  let finalBody = body ?? null;
  let subject: string | null = null;
  if (templateId) {
    const t = await pg.query('SELECT subject, body FROM message_templates WHERE id = $1 AND account_id = $2', [templateId, req.auth!.accountId]);
    if (t.rows.length === 0) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    finalBody = finalBody ?? t.rows[0].body;
    subject = t.rows[0].subject ?? null;
  }
  if (!finalBody) {
    res.status(400).json({ error: 'Provide a template or a message body' });
    return;
  }
  const result = await pg.query(
    `INSERT INTO campaigns (account_id, workspace_id, name, channel_id, template_id, segment_label_id, body, created_by, recipients)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING *`,
    [req.auth!.accountId, req.auth!.workspaceId, name, channelId, templateId ?? null, segmentLabelId, finalBody, req.auth!.userId, JSON.stringify(recipients ?? [])],
  );
  if (subject) {
    await pg.query('UPDATE campaigns SET body = body WHERE id = $1', [result.rows[0].id]);
  }
  res.status(201).json({ campaign: result.rows[0] });
});

// Send: fan out to matching conversations via the channel's real send path.
  // PATCH /campaigns/:id — edit a DRAFT campaign (sent campaigns are immutable).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
campaignsRouter.patch('/:id', validate(campaignSchema.partial()), async (req: AuthenticatedRequest, res: Response) => {
  const pg: Db = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const { name, channelId, templateId, segmentLabelId, body } = req.body as {
    name?: string; channelId?: string; templateId?: string; segmentLabelId?: string | null; body?: string;
  };
  const existing = await pg.query<{ id: string; status: string }>(
    'SELECT id, status FROM campaigns WHERE id = $1 AND account_id = $2',
    [req.params.id, req.auth!.accountId],
  );
  if (!existing.rows[0]) {
    res.status(404).json({ error: 'Campaign not found' });
    return;
  }
  if (existing.rows[0].status !== 'draft') {
    res.status(409).json({ error: 'Only draft campaigns can be edited — this campaign has already been sent.' });
    return;
  }
  const sets: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  if (name !== undefined) { sets.push(`name = $${i++}`); values.push(name); }
  if (channelId !== undefined) { sets.push(`channel_id = $${i++}`); values.push(channelId); }
  if (templateId !== undefined) { sets.push(`template_id = $${i++}`); values.push(templateId); }
  if (segmentLabelId !== undefined) { sets.push(`segment_label_id = $${i++}`); values.push(segmentLabelId); }
  if (body !== undefined) { sets.push(`body = $${i++}`); values.push(body); }
  if (sets.length === 0) {
    res.status(422).json({ error: 'Nothing to update' });
    return;
  }
  values.push(req.params.id);
  const result = await pg.query(
    `UPDATE campaigns SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${i} RETURNING *`,
    values,
  );
  res.json({ campaign: result.rows[0] });
});

interface CsvRecipientRow {
  id?: string;
  conversation_id?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
}

/**
 * Deliver one CSV/outreach recipient on an email or WhatsApp channel.
 * Creates (or reuses) a hidden outreach conversation (metadata.outreach=true)
 * and a CRM contact when missing; only a visitor reply surfaces it in inbox.
 */
async function deliverOutreachRecipient(
  pg: Db,
  ctx: {
    accountId: string; workspaceId: string | null; userId: string;
    campaign: { id: string; name: string; body: string; channel_id: string };
    channel: { id: string; platform: string; credentials: Record<string, unknown>; name?: string };
    recipient: CsvRecipientRow;
  },
): Promise<{ ok: boolean; error?: string; conversationId?: string; contactId?: string }> {
  const { channel, recipient, campaign } = ctx;
  const platform = channel.platform;
  const email = recipient.email?.trim().toLowerCase() || null;
  const phone = recipient.phone?.trim() || null;
  const address = platform === 'email' ? email : platform === 'whatsapp' ? phone : null;
  if (platform !== 'email' && platform !== 'whatsapp') {
    return { ok: false, error: 'CSV outreach supports Email and WhatsApp channels (use a website/custom broadcast segment for other channels)' };
  }
  if (!address) return { ok: false, error: platform === 'email' ? 'Missing email address' : 'Missing phone number' };
  try {
    let contactId: string | null = null;
    const found = await pg.query<{ id: string }>(
      `SELECT id FROM contacts WHERE account_id = $1 AND (
         ($2::text IS NOT NULL AND LOWER(email) = $2::text) OR
         ($3::text IS NOT NULL AND regexp_replace(COALESCE(phone,''), '\\D', '', 'g') = regexp_replace($3::text, '\\D', '', 'g'))
       ) LIMIT 1`,
      [ctx.accountId, email, phone],
    );
    contactId = found.rows[0]?.id ?? null;
    if (!contactId) {
      const created = await pg.query<{ id: string }>(
        `INSERT INTO contacts (account_id, workspace_id, name, email, phone) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [ctx.accountId, ctx.workspaceId, recipient.name?.trim() || email || phone || 'Contact', email, phone],
      );
      contactId = created.rows[0].id;
    }
    let conversationId = recipient.conversation_id ?? null;
    if (!conversationId) {
      const conv = await pg.query<{ id: string }>(
        `INSERT INTO conversations (channel_id, external_id, subject, status, priority, participant_data, account_id, workspace_id, metadata, last_message_at)
         VALUES ($1, $2, $3, 'open', 'normal', $4::jsonb, $5, $6, '{"outreach":true}'::jsonb, NOW())
         RETURNING id`,
        [
          channel.id,
          `outreach:${campaign.id}:${Math.random().toString(36).slice(2, 10)}`,
          campaign.name,
          JSON.stringify({ name: recipient.name ?? '', email: email ?? '', phone: phone ?? '' }),
          ctx.accountId,
          ctx.workspaceId,
        ],
      );
      conversationId = conv.rows[0].id;
    }
    const convoRowRes = await pg.query<{ id: string; external_id: string | null; subject: string | null }>(
      'SELECT id, external_id, subject FROM conversations WHERE id = $1',
      [conversationId],
    );
    const convoRow = convoRowRes.rows[0];
    if (platform === 'whatsapp') {
      const result = await sendWhatsAppReply(
        pg,
        {
          id: channel.id, name: channel.name ?? 'WhatsApp', credentials: channel.credentials,
          account_id: ctx.accountId, workspace_id: ctx.workspaceId, created_by: null,
        },
        { id: conversationId },
        { to: address, body: campaign.body },
      );
      if (result.error) return { ok: false, error: result.error, conversationId, contactId };
    } else {
      await sendEmailReply(
        pg,
        {
          id: channel.id, name: channel.name ?? 'Email', credentials: channel.credentials,
          account_id: ctx.accountId, workspace_id: ctx.workspaceId, created_by: null,
        },
        { id: conversationId, external_id: convoRow?.external_id ?? null, subject: convoRow?.subject ?? campaign.name },
        { to: address, body: campaign.body, subject: campaign.name },
      );
    }
    await localSendMessage(pg, conversationId, ctx.accountId, ctx.workspaceId, { body: campaign.body }, ctx.userId);
    return { ok: true, conversationId, contactId };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'send failed' };
  }
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
campaignsRouter.post('/:id/send', validate(campaignSendSchema), async (req: AuthenticatedRequest, res) => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const redis = req.app.locals.redis as { publish: (ch: string, msg: string) => Promise<unknown> } | undefined;
  const auth = req.auth!;

  const campaignResult = await pg.query(
    'SELECT * FROM campaigns WHERE id = $1 AND account_id = $2',
    [req.params.id, auth.accountId],
  );
  if (campaignResult.rows.length === 0) {
    res.status(404).json({ error: 'Campaign not found' });
    return;
  }
  const campaign = campaignResult.rows[0];
  const csvRecipients = (Array.isArray(campaign.recipients) ? campaign.recipients : []) as CsvRecipientRow[];

  if (csvRecipients.length > 0) {
    const chRes = await pg.query<{ id: string; name: string; platform: string; credentials: Record<string, unknown> }>(
      'SELECT id, name, platform, credentials FROM channels WHERE id = $1',
      [campaign.channel_id],
    );
    const channel = chRes.rows[0];
    if (!channel) {
      res.status(422).json({ error: 'Campaign channel not found — pick a connected email or WhatsApp channel' });
      return;
    }
    let sent = 0;
    let failed = 0;
    const errors: string[] = [];
    for (const r of csvRecipients) {
      const address = channel.platform === 'email' ? (r.email?.trim().toLowerCase() ?? '') : (r.phone?.trim() ?? '');
      const result = await deliverOutreachRecipient(pg as unknown as Db, {
        accountId: auth.accountId, workspaceId: auth.workspaceId, userId: auth.userId,
        campaign: { id: campaign.id, name: campaign.name, body: campaign.body, channel_id: campaign.channel_id },
        channel, recipient: r,
      });
      if (result.ok) sent += 1; else { failed += 1; errors.push(`${address || r.name || 'recipient'}: ${result.error}`); }
      await pg.query(
        `INSERT INTO campaign_recipients (campaign_id, account_id, contact_id, conversation_id, name, email, phone, address, status, error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (campaign_id, address) DO UPDATE
           SET status = EXCLUDED.status, error = EXCLUDED.error, contact_id = COALESCE(EXCLUDED.contact_id, campaign_recipients.contact_id),
               conversation_id = COALESCE(EXCLUDED.conversation_id, campaign_recipients.conversation_id), updated_at = NOW()`,
        [campaign.id, auth.accountId, result.contactId ?? null, result.conversationId ?? r.conversation_id ?? null,
         r.name ?? null, r.email ?? null, r.phone ?? null, address || `${r.name ?? 'unknown'}:${Math.random().toString(36).slice(2, 6)}`,
         result.ok ? 'sent' : 'failed', result.ok ? null : (result.error ?? 'send failed')],
      ).catch(() => undefined);
    }
    const result = await pg.query(
      `UPDATE campaigns SET status = 'sent', total = $3, sent = $4, failed = $5, updated_at = NOW()
       WHERE id = $1 AND account_id = $2 RETURNING *`,
      [campaign.id, auth.accountId, csvRecipients.length, sent, failed],
    );
    const campaignPg = req.app.locals.pg as Pool;
    void dispatchWebhook(campaignPg, auth.accountId, auth.workspaceId, 'campaign.sent', {
      campaignId: campaign.id, name: campaign.name, total: csvRecipients.length, sent, failed,
    }).catch(() => {});
    logger.info({ campaignId: campaign.id, total: csvRecipients.length, sent, failed }, 'CSV outreach campaign sent');
    res.json({ campaign: result.rows[0], errors: errors.slice(0, 5) });
    return;
  }

  const recipients = await pg.query<{ id: string; channel_id: string | null }>(
    `SELECT c.id, c.channel_id
     FROM conversations c
     LEFT JOIN conversation_labels cl ON cl.conversation_id = c.id AND cl.label_id = $3
     WHERE c.account_id = $1 AND c.channel_id = $2
       AND ($3::uuid IS NULL OR cl.label_id = $3)
       AND c.is_archived = false`,
    [auth.accountId, campaign.channel_id, campaign.segment_label_id],
  );

  let sent = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const recipient of recipients.rows) {
    try {
      const convo = await pg.query(
        'SELECT id, external_id, subject, participant_data FROM conversations WHERE id = $1',
        [recipient.id],
      );
      const convoRow = convo.rows[0];
      const channel = await pg.query<{ id: string; platform: string; credentials: Record<string, unknown> }>(
        'SELECT id, platform, credentials FROM channels WHERE id = $1',
        [campaign.channel_id],
      );
      if (channel.rows.length === 0) throw new Error('Channel not found');
      const platform = channel.rows[0].platform;

      if (platform === 'whatsapp') {
        const participant = (convoRow.participant_data ?? {}) as Record<string, unknown>;
        const to = (participant.phone as string) || (participant.name as string) || '';
        if (!to) throw new Error('No recipient phone on conversation');
        const result = await sendWhatsAppReply(
          pg,
          {
            id: channel.rows[0].id,
            name: 'WhatsApp',
            credentials: channel.rows[0].credentials,
            account_id: auth.accountId,
            workspace_id: auth.workspaceId,
            created_by: null,
          },
          { id: recipient.id },
          { to, body: campaign.body },
        );
        if (result.error) throw new Error(result.error);
      } else if (platform === 'email') {
        const participant = (convoRow.participant_data ?? {}) as Record<string, unknown>;
        const to = (participant.email as string) || '';
        if (!to) throw new Error('No recipient email on conversation');
        await sendEmailReply(
          pg,
          { id: channel.rows[0].id, name: 'Email', credentials: channel.rows[0].credentials, account_id: auth.accountId, workspace_id: auth.workspaceId, created_by: null },
          { id: recipient.id, external_id: convoRow.external_id, subject: convoRow.subject },
          { to, body: campaign.body },
        );
      }
      // website/local + others: outbound message inserted directly (widget + inbox read it)

      await localSendMessage(pg, recipient.id, auth.accountId, auth.workspaceId, { body: campaign.body }, auth.userId);
      sent += 1;
    } catch (err: unknown) {
      failed += 1;
      errors.push(err instanceof Error ? err.message : 'send failed');
      logger.warn({ err, campaignId: campaign.id }, 'Campaign recipient failed');
    }
  }

  const result = await pg.query(
    `UPDATE campaigns SET status = 'sent', total = $3, sent = $4, failed = $5, updated_at = NOW()
     WHERE id = $1 AND account_id = $2 RETURNING *`,
    [campaign.id, auth.accountId, recipients.rows.length, sent, failed],
  );
  if (redis) {
    await redis.publish('convox:events', JSON.stringify({ type: 'campaign.sent', campaignId: campaign.id, sent, failed })).catch(() => {});
  }
  // Fire-and-forget webhook (campaign.sent).
  const campaignPg = req.app.locals.pg as Pool;
  void dispatchWebhook(campaignPg, auth.accountId, auth.workspaceId, 'campaign.sent', {
    campaignId: campaign.id, name: campaign.name, total: recipients.rows.length, sent, failed,
  }).catch(() => {});
  logger.info({ campaignId: campaign.id, sent, failed }, 'Campaign sent');
  res.json({ campaign: result.rows[0], errors: errors.slice(0, 5) });
});

// POST /:id/resend-failed — retry recipients whose last delivery failed/missed.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
campaignsRouter.post('/:id/resend-failed', async (req: AuthenticatedRequest, res) => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const auth = req.auth!;
  try {
    const campRes = await pg.query('SELECT * FROM campaigns WHERE id = $1 AND account_id = $2', [req.params.id, auth.accountId]);
    const campaign = campRes.rows[0];
    if (!campaign) { res.status(404).json({ error: 'Campaign not found' }); return; }
    const chRes = await pg.query<{ id: string; name: string; platform: string; credentials: Record<string, unknown> }>(
      'SELECT id, name, platform, credentials FROM channels WHERE id = $1', [campaign.channel_id],
    );
    const channel = chRes.rows[0];
    if (!channel) { res.status(422).json({ error: 'Campaign channel not found' }); return; }
    const failedRows = await pg.query<CsvRecipientRow & { id: string; status: string }>(
      "SELECT id, conversation_id, name, email, phone, address FROM campaign_recipients WHERE campaign_id = $1 AND status = 'failed' ORDER BY created_at ASC LIMIT 500",
      [campaign.id],
    );
    let retried = 0, sent = 0, failed = 0;
    for (const r of failedRows.rows) {
      retried += 1;
      const result = await deliverOutreachRecipient(pg as unknown as Db, {
        accountId: auth.accountId, workspaceId: auth.workspaceId, userId: auth.userId,
        campaign: { id: campaign.id, name: campaign.name, body: campaign.body, channel_id: campaign.channel_id },
        channel, recipient: r,
      });
      if (result.ok) sent += 1; else failed += 1;
      await pg.query(
        `UPDATE campaign_recipients
         SET status = $2, error = $3, contact_id = COALESCE($4, contact_id), conversation_id = COALESCE($5, conversation_id), updated_at = NOW()
         WHERE id = $1`,
        [r.id, result.ok ? 'sent' : 'failed', result.ok ? null : (result.error ?? 'send failed'), result.contactId ?? null, result.conversationId ?? null],
      );
    }
    const totals = await pg.query<{ sent: number; failed: number }>(
      `SELECT COUNT(*) FILTER (WHERE status = 'sent')::int AS sent, COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
       FROM campaign_recipients WHERE campaign_id = $1`, [campaign.id],
    );
    await pg.query(
      `UPDATE campaigns SET sent = $3, failed = $4, total = $5, updated_at = NOW() WHERE id = $1 AND account_id = $2`,
      [campaign.id, auth.accountId, totals.rows[0]?.sent ?? 0, totals.rows[0]?.failed ?? 0, (totals.rows[0]?.sent ?? 0) + (totals.rows[0]?.failed ?? 0)],
    );
    res.json({ retried, sent, failed });
  } catch (err) {
    logger.error({ err }, 'Resend failed campaign recipients failed');
    res.status(500).json({ error: 'Failed to resend' });
  }
});

// ── AI assistance (reply suggestions, call/conv summarisation) ──────────
// Uses the OpenAI-compatible chat completions API when OPENAI_API_KEY is
// set; otherwise falls back to rule-based suggestions from the workspace's
// own message_templates (keyword match on the last inbound message).
const aiRouter = Router();

/** AI plan gate: feature toggle first, then monthly credit metering.
 *  Returns true when the call may proceed; otherwise responds 402. */
async function aiGate(
  req: AuthenticatedRequest,
  res: Response,
  pg: Pool,
  opts: { consume: boolean },
): Promise<boolean> {
  const limits = await getPlanLimits(pg, req.auth!.plan.tier, req.auth!.accountId);
  if (!hasPlanFeature(limits, 'ai_assist')) {
    res.status(402).json({ error: "The 'ai_assist' feature is not included in your current plan. Upgrade your plan to use AI assist.", code: 'FEATURE_NOT_INCLUDED', feature: 'ai_assist' });
    return false;
  }
  if (opts.consume) {
    const verdict = await consumeAiCredit(pg, req.auth!.workspaceId, limits.aiCredits);
    if (verdict === 'exhausted') {
      res.status(402).json({ error: `Your ${req.auth!.plan.tier} plan includes ${limits.aiCredits} AI credit(s) per month and this month's allowance is used up. Upgrade your plan for more AI credits.`, code: 'AI_CREDITS_EXHAUSTED' });
      return false;
    }
  }
  return true;
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiRouter.use(authMiddleware(true));
aiRouter.use(moduleGate('ai'));

// GET /api/ai/usage — AI token-mode usage ledger + summary for this workspace.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiRouter.get('/usage', async (req: AuthenticatedRequest, res) => {
  const pg: Pool = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  try {
    const data = await aiUsageLedger(pg, req.auth!.accountId, req.auth!.workspaceId ?? null, Number(req.query.limit ?? 100));
    res.json(data);
  } catch (err) {
    logger.error({ err }, 'Failed to load AI usage ledger');
    res.status(500).json({ error: 'Failed to load AI usage ledger' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiRouter.post('/suggest', async (req: AuthenticatedRequest, res) => {
  const pg: Pool = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  if (!(await aiGate(req, res, pg, { consume: false }))) return;
  const { conversationId } = req.body as { conversationId?: string };
  try {
    const messages = conversationId
      ? await pg.query('SELECT direction, body FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 6', [conversationId])
      : { rows: [] };
    const lastInbound = [...messages.rows].reverse().find((m) => m.direction === 'inbound');
    const lastText = String(lastInbound?.body ?? '').slice(0, 400);

    const apiKey = await resolveOpenAiKey(pg, req.auth!.accountId);
    const startedAt = Date.now();
    const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
    if (apiKey) {
      if (!(await aiGate(req, res, pg, { consume: true }))) return;
      // Brand Voice (workspace setting) shapes the assistant's system prompt.
      const bv = await getWorkspaceSetting<Record<string, unknown> | null>(pg, req.auth!.workspaceId, 'brandvoice', null);
      const voicePrompt = buildBrandVoicePrompt(bv);
      const systemPrompt = voicePrompt
        ? `You are a customer-support assistant. Suggest a short, helpful reply to the latest inbound message. Reply with the reply text only.

${voicePrompt}`
        : 'You are a customer-support assistant. Suggest a short, helpful reply to the latest inbound message. Reply with the reply text only.';
      const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: lastText || 'Suggest a greeting for a new conversation.' },
          ],
          max_tokens: 120,
        }),
      });
      const json = (await aiRes.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }>; usage?: Record<string, unknown> };
      const text = json.choices?.[0]?.message?.content?.trim();
      const usage = usageFromOpenAi(json);
      await recordAiUsage(pg, {
        accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId, userId: req.auth!.userId,
        conversationId: conversationId ?? null, feature: 'reply_suggest', mode: 'token', provider: 'openai', model,
        ...usage, creditsUsed: 1, success: Boolean(aiRes.ok && text),
        error: aiRes.ok && text ? null : `HTTP ${aiRes.status}`, latencyMs: Date.now() - startedAt,
      });
      if (aiRes.ok && text) {
        res.json({ suggestions: [text], source: 'ai' });
        return;
      }
    }

    const t = await pg.query(
      `SELECT name, body FROM message_templates WHERE account_id = $1 AND ($2::uuid IS NULL OR workspace_id = $2) ORDER BY updated_at DESC LIMIT 20`,
      [req.auth!.accountId, req.auth!.workspaceId],
    );
    const matches = t.rows.filter((r) => {
      const b = String(r.body).toLowerCase();
      return lastText.split(/\W+/).some((w) => w.length > 3 && b.includes(w));
    });
    await recordAiUsage(pg, {
      accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId, userId: req.auth!.userId,
      conversationId: conversationId ?? null, feature: 'reply_suggest', mode: 'rules', provider: 'rules',
      creditsUsed: 0, success: true, latencyMs: Date.now() - startedAt, metadata: { matches: matches.length },
    });
    res.json({ suggestions: matches.slice(0, 3).map((r) => String(r.body)), source: 'rules' });
  } catch (err: unknown) {
    logger.error({ err }, 'AI suggest failed');
    res.status(500).json({ error: 'Suggestion failed' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiRouter.post('/summarise', async (req: AuthenticatedRequest, res) => {
  const pg: Pool = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const { conversationId } = req.body as { conversationId?: string };
  if (!(await aiGate(req, res, pg, { consume: false }))) return;
  try {
    const messages = await pg.query('SELECT direction, body FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC LIMIT 50', [conversationId]);
    const transcript = messages.rows.map((m) => `${m.direction === 'inbound' ? 'Customer' : 'Agent'}: ${m.body}`).join('\n');
    const apiKey = await resolveOpenAiKey(pg, req.auth!.accountId);
    const startedAt = Date.now();
    const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
    if (!apiKey) {
      await recordAiUsage(pg, {
        accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId, userId: req.auth!.userId,
        conversationId: conversationId ?? null, feature: 'summarise', mode: 'error', provider: 'none', model,
        creditsUsed: 0, success: false, error: 'no-ai-key', latencyMs: Date.now() - startedAt,
      });
      res.status(501).json({ error: 'AI summarisation requires a configured OpenAI key (Services → OpenAI or workspace OpenAI integration)', code: 'AI_NOT_CONFIGURED' });
      return;
    }
    if (!(await aiGate(req, res, pg, { consume: true }))) return;
    const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'Summarise this customer conversation in 2-3 sentences. Note any open issues.' },
          { role: 'user', content: transcript },
        ],
        max_tokens: 160,
      }),
    });
    const json = (await aiRes.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }> };
    const summary = json.choices?.[0]?.message?.content?.trim();
    await recordAiUsage(pg, {
      accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId, userId: req.auth!.userId,
      conversationId: conversationId ?? null, feature: 'summarise', mode: 'token', provider: 'openai', model,
      ...usageFromOpenAi(json), creditsUsed: 1, success: Boolean(aiRes.ok && summary),
      error: aiRes.ok && summary ? null : `HTTP ${aiRes.status}`, latencyMs: Date.now() - startedAt,
    });
    if (!summary) {
      res.status(502).json({ error: 'AI summarisation failed' });
      return;
    }
    res.json({ summary });
  } catch (err: unknown) {
    logger.error({ err }, 'AI summarise failed');
    res.status(500).json({ error: 'Summarisation failed' });
  }
});

// Brand Voice autocomplete (AllPost parity) — fills mission/personality from
// the business name + industry via OpenAI. 501 when OPENAI_API_KEY is unset
// so the UI can show the honest 'requires the AI key' state.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiRouter.post('/brandvoice/autocomplete', async (req: AuthenticatedRequest, res) => {
  const pg: Pool = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const { businessName, industry, mission } = req.body as { businessName?: string; industry?: string; mission?: string };
  if (!(await aiGate(req, res, pg, { consume: false }))) return;
  const apiKey = await resolveOpenAiKey(pg, req.auth!.accountId);
  if (!apiKey) {
    res.status(501).json({ error: 'AI autocomplete requires a configured OpenAI key (Services → OpenAI or workspace OpenAI integration)', code: 'AI_NOT_CONFIGURED' });
    return;
  }
  if (!(await aiGate(req, res, pg, { consume: true }))) return;
  try {
    const startedAt = Date.now();
    const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
    const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'Fill in a customer-support brand voice profile. Reply with ONLY a JSON object: {"mission": "...", "personality": "...", "targetAudience": "..."}. Keep each value under 40 words.' },
          { role: 'user', content: `Business: ${businessName ?? ''}. Industry: ${industry ?? ''}. Existing mission (may be empty): ${mission ?? ''}` },
        ],
        max_tokens: 220,
      }),
    });
    const json = (await aiRes.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }>; usage?: Record<string, unknown> };
    const text = json.choices?.[0]?.message?.content?.trim() ?? '';
    const match = text.match(/\{[\s\S]*\}/);
    await recordAiUsage(pg, {
      accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId, userId: req.auth!.userId,
      feature: 'brandvoice_autocomplete', mode: 'token', provider: 'openai', model,
      ...usageFromOpenAi(json), creditsUsed: 1, success: Boolean(aiRes.ok && match),
      error: aiRes.ok && match ? null : `HTTP ${aiRes.status}`, latencyMs: Date.now() - startedAt,
    });
    if (!match) {
      res.status(502).json({ error: 'AI autocomplete failed' });
      return;
    }
    res.json(JSON.parse(match[0]));
  } catch (err: unknown) {
    logger.error({ err }, 'Brand voice autocomplete failed');
    res.status(500).json({ error: 'AI autocomplete failed' });
  }
});

// Brand Voice test — generate a sample message using the workspace's saved
// brand voice (AllPost 'Test Your Brand Voice'). 501 when no OPENAI_API_KEY.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiRouter.post('/brandvoice/test', async (req: AuthenticatedRequest, res) => {
  const pg: Pool = (req.db ?? (req.app.locals.pg as Pool)) as Pool;
  const { prompt } = req.body as { prompt?: string };
  if (!(await aiGate(req, res, pg, { consume: false }))) return;
  const apiKey = await resolveOpenAiKey(pg, req.auth!.accountId);
  if (!apiKey) {
    res.status(501).json({ error: 'AI generation requires a configured OpenAI key (Services → OpenAI or workspace OpenAI integration)', code: 'AI_NOT_CONFIGURED' });
    return;
  }
  if (!(await aiGate(req, res, pg, { consume: true }))) return;
  try {
    const startedAt = Date.now();
    const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
    const bv = await getWorkspaceSetting<Record<string, unknown> | null>(pg, req.auth!.workspaceId, 'brandvoice', null);
    const voicePrompt = buildBrandVoicePrompt(bv);
    const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: `Write a customer response in this brand's voice. Reply with the response text only.${voicePrompt ? `

${voicePrompt}` : ''}` },
          { role: 'user', content: prompt || 'Write a friendly check-in message to a customer.' },
        ],
        max_tokens: 200,
      }),
    });
    const json = (await aiRes.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }>; usage?: Record<string, unknown> };
    const text = json.choices?.[0]?.message?.content?.trim();
    await recordAiUsage(pg, {
      accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId, userId: req.auth!.userId,
      feature: 'brandvoice_test', mode: 'token', provider: 'openai', model,
      ...usageFromOpenAi(json), creditsUsed: 1, success: Boolean(aiRes.ok && text),
      error: aiRes.ok && text ? null : `HTTP ${aiRes.status}`, latencyMs: Date.now() - startedAt,
    });
    if (!text) {
      res.status(502).json({ error: 'AI generation failed' });
      return;
    }
    res.json({ text });
  } catch (err: unknown) {
    logger.error({ err }, 'Brand voice test failed');
    res.status(500).json({ error: 'AI generation failed' });
  }
});

export { templatesRouter, campaignsRouter, aiRouter };

// ── AI ───────────────────────────────────────────────────────────────────
