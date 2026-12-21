import { Router, Response } from 'express';
import type { Pool } from 'pg';
import type { RedisClientType } from 'redis';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { dispatchWebhook } from './outgoingWebhooks';
import type { Pool as PgPool } from 'pg';
// LEGAL: native inbox only - external provider removed.
import { listConversations as localListConversations, getConversation as localGetConversation, updateConversation as localUpdateConversation, markConversationRead as localMarkConversationRead, sendMessage as localSendMessage, getMessages as localGetMessages, resolveNoteMentions, countUnreadInbound } from '../services/conversations';
import { sendEmailReply } from '../services/emailIngest';
import { sendWhatsAppReply } from '../services/whatsappIngest';
import { sendWhatsAppReaction } from '../services/whatsapp';
import { sendTelegramMessage, sendTelegramReaction, telegramMessageIdFrom } from '../services/telegramApi';
import { storeAttachmentBestEffort } from '../services/objectStore';
import { scanAttachment } from '../services/attachmentScanner';
import { realtimeKitConfigured, loadRealtimeKitConfig, createRealtimeKitMeeting, addRealtimeKitParticipant } from '../services/realtimeKit';
import { getStorageUsedBytes } from '../services/storageUsage';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';
import { sendInstagramMessage, sendMessengerMessage, sendMetaAttachment, sendMetaReaction } from '../services/metaGraph';
import { decryptCredentials } from '../utils/crypto';
import { describeIntegrationEvent } from '../services/integrationRecords';
import type { Conversation } from '../models/conversations';
import { validate } from '../validation';
import { toCsv } from '../utils/csv';
import { sendMessageSchema, updateConversationSchema } from '../validation/conversations';

export const conversationsRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.use(authMiddleware(true));

// LEGAL: native conversation mappers removed with external provider. Local rows are mapped in services/conversations.

function splitCsv(value: unknown): string[] | undefined {
  if (value == null) return undefined;
  const raw = Array.isArray(value) ? (value as string[]).join(',') : String(value);
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts : undefined;
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const search = req.query.search as string | undefined;
    // channel_id / status accept comma-separated multi-select values (e.g.
    // channel_id=whatsapp,email, status=open,pending) → OR'd by the service.
    const channelId = splitCsv(req.query.channel_id);
    const assignedTo = req.query.assigned_to as string | undefined;
    const dateFrom = req.query.date_from as string | undefined;
    const dateTo = req.query.date_to as string | undefined;
    const status = splitCsv(req.query.status) as Conversation['status'][] | undefined;
    const starred = req.query.starred === 'true' ? true : req.query.starred === 'false' ? false : undefined;
    const label = splitCsv(req.query.label);
    const archived = req.query.archived === 'true' ? true : req.query.archived === 'false' ? false : undefined;

    if (search || channelId || assignedTo || dateFrom || dateTo || status || starred !== undefined || archived !== undefined || label) {
      const pg = req.db ?? (req.app.locals.pg as Pool);
      const accountId = req.auth!.accountId;
      const workspaceId = req.auth!.workspaceId ?? null;
      const result = await localListConversations(pg, accountId, workspaceId, {
        search,
        channel_id: channelId,
        assigned_to: assignedTo,
        status,
        starred,
        archived,
        label,
        date_from: dateFrom,
        date_to: dateTo,
        limit: 50,
        offset: 0,
      }, req.auth!.userId);
      res.json(result);
      return;
    }

    // LEGAL: native-only listing (external provider removed).
    {
      const pg = req.db ?? (req.app.locals.pg as Pool);
      const accountId = req.auth!.accountId;
      const workspaceId = req.auth!.workspaceId ?? null;
      const result = await localListConversations(pg, accountId, workspaceId, {
        search,
        channel_id: channelId,
        assigned_to: assignedTo,
        status,
        starred,
        archived,
        label,
        date_from: dateFrom,
        date_to: dateTo,
        limit: req.query.limit ? parseInt(req.query.limit as string, 10) : 50,
        offset: req.query.offset ? parseInt(req.query.offset as string, 10) : 0,
      }, req.auth!.userId);
      res.json(result);
      return;
    }
  } catch (err: any) {
    // B-3.1 never-500: a backend outage is the one case that returns 500,
    // but never with a raw driver message — stable code + request id for
    // correlation. Malformed input is handled upstream (400/404/422).
    logger.error({ err }, 'Failed to list conversations');
    res.status(500).json({
      error: 'Could not load conversations — please retry.',
      code: 'CONVERSATIONS_UNAVAILABLE',
      ...(req.requestId ? { requestId: req.requestId } : {}),
    });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.get('/inboxes', async (req: AuthenticatedRequest, res: Response) => {
  try {
    // LEGAL: inboxes are native channels. Kept for API compat.
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const result = await pg.query(
      'SELECT id, name, platform FROM channels WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND is_active = true ORDER BY created_at DESC',
      [req.auth!.accountId, req.auth!.workspaceId ?? null],
    );
    res.json({ inboxes: result.rows.map((r: { id: string; name: string; platform: string }) => ({ id: r.id, name: r.name, channel_type: r.platform })) });
  } catch (err: any) {
    logger.error({ err }, 'Failed to list inboxes');
    res.status(500).json({ error: err.message || 'Failed to fetch inboxes' });
  }
});

// GET /api/conversations/export — CSV export of conversations in this workspace.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.get('/export', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.db ?? (req.app.locals.pg as Pool);
  const accountId = req.auth!.accountId;
  const workspaceId = req.auth!.workspaceId ?? null;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const status = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim().split(',').map((s) => s.trim()).filter(Boolean) : [];
  const channelIds = typeof req.query.channel_id === 'string' && req.query.channel_id.trim() ? req.query.channel_id.trim().split(',').map((s) => s.trim()).filter(Boolean) : [];
  const archived = req.query.archived === 'true' ? true : req.query.archived === 'false' ? false : undefined;
  try {
    const values: unknown[] = [accountId, workspaceId];
    const conditions: string[] = ['c.account_id = $1', 'c.workspace_id IS NOT DISTINCT FROM $2::uuid'];
    let i = 3;
    if (search) { conditions.push(`(COALESCE(c.subject, '') ILIKE '%' || $${i} || '%' OR c.participant_data::text ILIKE '%' || $${i} || '%')`); values.push(search); i += 1; }
    if (status.length) { conditions.push(`c.status = ANY($${i}::text[])`); values.push(status); i += 1; }
    if (channelIds.length) { conditions.push(`ch.platform = ANY($${i}::text[])`); values.push(channelIds); i += 1; }
    if (archived !== undefined) { conditions.push(`COALESCE(c.is_archived, false) = $${i}::boolean`); values.push(archived); i += 1; }
    const { rows } = await pg.query<Record<string, unknown>>(
      `SELECT c.id, c.subject, c.status, c.priority,
              COALESCE(ch.name, '') AS channel_name, COALESCE(ch.platform, '') AS channel_platform,
              COALESCE(c.participant_data->>'name', '') AS customer_name,
              COALESCE(c.participant_data->>'email', '') AS customer_email,
              COALESCE(c.participant_data->>'phone', '') AS customer_phone,
              COALESCE(u.display_name, '') AS assigned_to,
              c.last_message_at, c.created_at, c.updated_at
       FROM conversations c
       LEFT JOIN channels ch ON ch.id = c.channel_id
       LEFT JOIN users u ON u.id = c.assigned_to
       WHERE ${conditions.join(' AND ')}
       ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC
       LIMIT 10000`,
      values,
    );
    const csv = toCsv([
      { key: 'id', label: 'id' }, { key: 'subject', label: 'subject' },
      { key: 'status', label: 'status' }, { key: 'priority', label: 'priority' },
      { key: 'channel_name', label: 'channel_name' }, { key: 'channel_platform', label: 'channel_platform' },
      { key: 'customer_name', label: 'customer_name' }, { key: 'customer_email', label: 'customer_email' },
      { key: 'customer_phone', label: 'customer_phone' }, { key: 'assigned_to', label: 'assigned_to' },
      { key: 'last_message_at', label: 'last_message_at' }, { key: 'created_at', label: 'created_at' },
      { key: 'updated_at', label: 'updated_at' },
    ], rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="conversations.csv"');
    res.send(csv);
  } catch (err) {
    logger.error({ err }, 'Failed to export conversations');
    res.status(500).json({ error: 'Failed to export conversations' });
  }
});

// GET /mentions — private notes mentioning the current user (directly or
// via a team they belong to), newest first. Powers the Mentions card in
// Notifications so agents can find where they were mentioned. Registered
// BEFORE /:id so the literal path wins.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.get('/mentions', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const userId = req.auth!.userId;
    const { rows } = await pg.query<{
      id: string; conversation_id: string; body: string | null; created_at: string;
      sender_name: string | null; conversation_subject: string | null; channel_platform: string | null;
    }>(
      `SELECT m.id, m.conversation_id, m.body, m.created_at::text AS created_at,
              m.sender_data->>'name' AS sender_name,
              c.subject AS conversation_subject, ch.platform AS channel_platform
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       LEFT JOIN channels ch ON ch.id = c.channel_id
       WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND m.is_private = true
         AND (
           COALESCE(m.metadata->'mentionedUserIds', '[]'::jsonb) @> jsonb_build_array($3::text)
           OR EXISTS (
             SELECT 1 FROM team_members tm
             WHERE tm.user_id = $3::uuid
               AND COALESCE(m.metadata->'mentionedTeamIds', '[]'::jsonb) @> jsonb_build_array(tm.team_id::text)
           )
         )
       ORDER BY m.created_at DESC LIMIT 20`,
      [req.auth!.accountId, req.auth!.workspaceId ?? null, userId],
    );
    res.json({ mentions: rows });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to list mentions');
    res.status(500).json({ error: 'Failed to list mentions' });
  }
});

// POST /bulk-status — mark every conversation matching the current inbox
// filters as read or resolved (Mixpost bulk-by-filter parity: actions apply
// to the whole filtered view, not a selection). Body:
// { action: 'read' | 'resolved', filters?: { search, channel_id, status, assigned_to } }
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/bulk-status', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const accountId = req.auth!.accountId;
    const workspaceId = req.auth!.workspaceId ?? null;
    const { action, filters, conversationIds } = req.body as {
      action?: string;
      filters?: { search?: string; channel_id?: string | string[]; status?: string | string[]; assigned_to?: string; label?: string | string[] };
      conversationIds?: string[];
    };
    const ACTIONS = ['read', 'resolved', 'open', 'archive', 'unarchive'];
    if (!action || !ACTIONS.includes(action)) {
      res.status(422).json({ error: `action must be one of: ${ACTIONS.join(', ')}` });
      return;
    }
    let ids: string[] = [];
    if (Array.isArray(conversationIds) && conversationIds.length > 0) {
      // Explicit per-conversation selection from the queue (multi-select).
      const cleaned = conversationIds.filter((id) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)).slice(0, 500);
      if (cleaned.length > 0) {
        const owned = await pg.query<{ id: string }>(
          `SELECT id FROM conversations
           WHERE id = ANY($1::uuid[]) AND account_id = $2
             AND workspace_id IS NOT DISTINCT FROM $3::uuid
           LIMIT 500`,
          [cleaned, accountId, workspaceId],
        );
        ids = owned.rows.map((r) => r.id);
      }
    } else {
      const channelId = filters?.channel_id
        ? (Array.isArray(filters.channel_id) ? filters.channel_id : [filters.channel_id])
        : undefined;
      const status = filters?.status
        ? (Array.isArray(filters.status) ? filters.status : [filters.status]) as Conversation['status'][]
        : undefined;
      // Page through the filtered view in chunks (cap 1000 conversations).
      for (let offset = 0; offset < 1000; offset += 100) {
        const page = await localListConversations(pg, accountId, workspaceId, {
          search: filters?.search || undefined,
          channel_id: channelId,
          status,
          assigned_to: filters?.assigned_to || undefined,
          label: filters?.label ? (Array.isArray(filters.label) ? filters.label : [filters.label]) : undefined,
          archived: false,
          limit: 100,
          offset,
        });
        ids.push(...page.data.map((c) => c.id));
        if (page.data.length < 100) break;
      }
    }
    if (ids.length === 0) {
      res.json({ updated: 0 });
      return;
    }
    if (action === 'read') {
      await pg.query('UPDATE conversations SET last_read_at = NOW(), updated_at = NOW() WHERE id = ANY($1::uuid[])', [ids]);
      await pg.query(
        "UPDATE messages SET read_at = NOW() WHERE conversation_id = ANY($1::uuid[]) AND direction = 'inbound' AND read_at IS NULL",
        [ids],
      );
    } else if (action === 'resolved') {
      await pg.query("UPDATE conversations SET status = 'resolved', updated_at = NOW() WHERE id = ANY($1::uuid[])", [ids]);
    } else if (action === 'open') {
      await pg.query("UPDATE conversations SET status = 'open', updated_at = NOW() WHERE id = ANY($1::uuid[])", [ids]);
    } else if (action === 'archive') {
      await pg.query('UPDATE conversations SET is_archived = true, updated_at = NOW() WHERE id = ANY($1::uuid[])', [ids]);
    } else if (action === 'unarchive') {
      await pg.query('UPDATE conversations SET is_archived = false, updated_at = NOW() WHERE id = ANY($1::uuid[])', [ids]);
    }
    logger.info({ actor: req.auth!.userId, action, count: ids.length }, 'Bulk conversation status applied');
    res.json({ updated: ids.length });
  } catch (err: unknown) {
    logger.error({ err }, 'Bulk conversation status failed');
    res.status(500).json({ error: 'Bulk action failed' });
  }
});

// GET /unread-count — total unread inbound customer messages for the nav badge.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.get('/unread-count', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const unread = await countUnreadInbound(pg, req.auth!.accountId, req.auth!.workspaceId ?? null);
    res.json({ unread });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to count unread conversations');
    res.status(500).json({ error: 'Failed to count unread messages' });
  }
});

// GET /:id/integration-events — business app events (orders/payments) matched
// to this conversation's unified contact (Shopify/WooCommerce/Paystack/
// Stripe/...). Feeds the in-thread "Business context" panel.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.get('/:id/integration-events', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.db ?? (req.app.locals.pg as Pool);
  try {
    const { resolveContactForConversation } = await import('../services/contacts');
    const contact = await resolveContactForConversation(
      pg as unknown as Pool, req.auth!.accountId, req.auth!.workspaceId ?? null, req.params.id,
    );
    if (!contact) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    let { rows } = await pg.query<{
      id: string; provider: string; event_type: string | null; payload: string | null; created_at: string;
    }>(
      `SELECT id, provider, event_type, payload, created_at
       FROM integration_events
       WHERE account_id = $1 AND contact_id = $2
       ORDER BY created_at DESC LIMIT 30`,
      [req.auth!.accountId, contact.id],
    );
    // On-the-fly fallback for contacts that only have a phone (e.g. a WhatsApp
    // customer with no email): if nothing is linked yet, match recent
    // unlinked app records by the conversation's email or phone digits and
    // link them to the contact so Business context works immediately.
    if (rows.length === 0) {
      const convoMeta = await pg.query<{ participant_data: Record<string, unknown> | null; external_id: string | null }>(
        'SELECT participant_data, external_id FROM conversations WHERE id = $1::uuid LIMIT 1',
        [req.params.id],
      );
      const pd = (convoMeta.rows[0]?.participant_data ?? {}) as Record<string, unknown>;
      const rawEmail = String(pd.email ?? contact.email ?? '').trim().toLowerCase();
      const rawPhone = String(pd.phone ?? contact.phone ?? convoMeta.rows[0]?.external_id ?? '').trim();
      const digits = rawPhone.replace(/\D/g, '');
      if (rawEmail || digits.length >= 7) {
        const fallback = await pg.query<{
          id: string; provider: string; event_type: string | null; payload: string | null; created_at: string;
        }>(
          `SELECT id, provider, event_type, payload, created_at
           FROM integration_events
           WHERE account_id = $1 AND contact_id IS NULL
             AND (
               ($2 <> '' AND lower(COALESCE(payload, '')) LIKE '%' || lower($2) || '%')
               OR ($3 <> '' AND regexp_replace(COALESCE(payload, ''), '\\D', '', 'g') LIKE '%' || $3 || '%')
             )
           ORDER BY created_at DESC LIMIT 30`,
          [req.auth!.accountId, rawEmail, digits],
        );
        if (fallback.rows.length > 0) {
          await pg.query(
            `UPDATE integration_events SET contact_id = $2
             WHERE account_id = $1 AND contact_id IS NULL AND id = ANY($3::uuid[])`,
            [req.auth!.accountId, contact.id, fallback.rows.map((r) => r.id)],
          ).catch(() => undefined);
          rows = fallback.rows;
        }
      }
    }
    res.json({
      contact: { id: contact.id, name: contact.name, email: contact.email, phone: contact.phone },
      events: rows.map((row) => ({
        ...row,
        record: describeIntegrationEvent(row.provider, row.event_type, row.payload),
      })),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to load conversation integration events');
    res.status(500).json({ error: 'Failed to load app activity' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const rawId = req.params.id;
    // LEGAL: native inbox only. UUIDs are looked up locally; legacy numeric
    // provider ids no longer resolve (410-era provider removed) -> 404.
    // Anything else is a malformed id -> 400.
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidRe.test(rawId) && !/^\d+$/.test(rawId)) {
      res.status(400).json({ error: 'Invalid conversation ID' });
      return;
    }
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const convo = await localGetConversation(pg, rawId, req.auth!.accountId, req.auth!.workspaceId ?? null, req.auth!.userId);
    if (!convo) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.json({ conversation: convo });
  } catch (err: any) {
    logger.error({ err }, 'Failed to get conversation');
    res.status(500).json({ error: err.message || 'Failed to fetch conversation' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.get('/:id/messages', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const rawId = req.params.id;
    // Local conversations use UUID ids.
    // Reject anything else before touching the DB so invalid input returns 400, not 502.
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidRe.test(rawId) && !/^\d+$/.test(rawId)) {
      res.status(400).json({ error: 'Invalid conversation ID' });
      return;
    }

    const pg = req.db ?? (req.app.locals.pg as Pool);
    const accountId = req.auth!.accountId;
    const workspaceId = req.auth!.workspaceId ?? null;

    // Local conversation (UUID) — serve local messages (email/owned channels).
    const localConvo = await localGetConversation(pg, rawId, accountId, workspaceId);
    if (!localConvo) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const before = req.query.before ? (req.query.before as string) : undefined;
    const result = await localGetMessages(pg, rawId, accountId, workspaceId, { before });
    res.json(result);
    return;
  } catch (err: any) {
    logger.error({ err }, 'Failed to get messages');
    res.status(500).json({ error: err.message || 'Failed to fetch messages' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/:id/messages', validate(sendMessageSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { body, content, isPrivate, replyToMessageId } = req.body as { body?: string; content?: string; isPrivate?: boolean; replyToMessageId?: string };
    const rawAttachments = (req.body as { attachments?: Array<{ filename?: string; contentType?: string; dataBase64?: string }> }).attachments;
    // Chatwoot parity: base64 attachments persist with the message as data
    // URLs under metadata.attachments (text still goes to the provider).
    // Chatwoot parity: attachment bytes land in object storage (SeaweedFS);
    // the message stores a proxied URL instead of a giant base64 blob.
    // Storage quota (Mixpost WorkspaceStorage parity): refuse the send
    // when existing usage + this upload would exceed the plan storageMb.
    if (rawAttachments?.length) {
      const pgEarly = req.db ?? (req.app.locals.pg as Pool);
      const limits = await getPlanLimits(pgEarly as unknown as Pool, req.auth!.plan.tier, req.auth!.accountId);
      if (limits.storageMb !== Infinity) {
        const incoming = rawAttachments.reduce((sum, a) => sum + (a?.dataBase64 ? a.dataBase64.length * 0.75 : 0), 0);
        const used = await getStorageUsedBytes(pgEarly as unknown as Pool, req.auth!.accountId, req.auth!.workspaceId ?? null);
        if (used + incoming > limits.storageMb * 1_000_000) {
          res.status(402).json({
            error: `This workspace is at its storage limit (${limits.storageMb} MB). Delete attachments or upgrade your plan to send more.`,
            code: 'PLAN_STORAGE_LIMIT',
          });
          return;
        }
      }
    }
    const attachments: Array<{ fileType: string; dataUrl: string; name?: string; extension?: string; fileSize?: number }> = [];
    for (const a of rawAttachments ?? []) {
      if (!a || typeof a.dataBase64 !== 'string' || a.dataBase64.length === 0 || typeof a.contentType !== 'string') continue;
      try {
        const buffer = Buffer.from(a.dataBase64, 'base64');
        // Malware scan (same gate as widget uploads): blocked files never store.
        const verdict = await scanAttachment({ name: a.filename ?? 'attachment', contentType: a.contentType, buffer });
        if (verdict.status === 'blocked') {
          res.status(422).json({
            error: `Attachment "${a.filename ?? 'file'}" was blocked: ${verdict.reasons.join('; ')}`,
            code: 'ATTACHMENT_BLOCKED',
          });
          return;
        }
        const extension = (a.filename ?? '').includes('.') ? (a.filename ?? '').split('.').pop() : undefined;
        const key = `inbox/${req.params.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension ?? 'bin'}`;
        const stored = await storeAttachmentBestEffort(key, buffer, a.contentType, `data:${a.contentType};base64,${a.dataBase64}`, a.filename);
        attachments.push(stored);
      } catch {
        continue;
      }
    }
    const messageBody = (body || content || '').trim();
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const accountId = req.auth!.accountId;
    const workspaceId = req.auth!.workspaceId ?? null;

    // Quoted message (all chat channels): verify the target belongs to this
    // conversation and build the reusable metadata.replyTo preview.
    interface ReplyTargetRow {
      id: string; external_id: string | null; body: string | null; direction: string;
      sender_data: Record<string, unknown> | null; metadata: Record<string, unknown> | null;
    }
    let replyTarget: ReplyTargetRow | null = null;
    if (replyToMessageId) {
      const tr = await pg.query<ReplyTargetRow>(
        `SELECT id, external_id, body, direction, sender_data, metadata
         FROM messages WHERE id::text = $1 AND conversation_id::text = $2 LIMIT 1`,
        [replyToMessageId, req.params.id],
      );
      replyTarget = tr.rows[0] ?? null;
      if (!replyTarget) {
        res.status(404).json({ error: 'The quoted message was not found in this conversation', code: 'REPLY_TARGET_NOT_FOUND' });
        return;
      }
    }
    const baseReplyTo = replyTarget ? {
      messageId: replyTarget.id,
      mid: replyTarget.external_id ?? null,
      snippet: String(replyTarget.body ?? '').slice(0, 240),
      author: String((replyTarget.sender_data ?? {}).name ?? (replyTarget.direction === 'outbound' ? 'Agent' : 'Customer')),
      direction: replyTarget.direction as 'inbound' | 'outbound',
    } : undefined;

    if (isPrivate) {
      // LibreDesk/Chatwoot parity: private note — stored locally with the
      // is_private flag, never sent to any provider (no adapter call).
      const mentions = await resolveNoteMentions(pg, accountId, messageBody);
      const message = await localSendMessage(pg, req.params.id, accountId, workspaceId, { body: messageBody, isPrivate: true, attachments, mentionedUserIds: mentions.mentionedUserIds, mentionedTeamIds: mentions.mentionedTeamIds, replyTo: baseReplyTo }, req.auth!.userId);
      const redis: RedisClientType = req.app.locals.redis;
      const event = JSON.stringify({ type: 'new_message', message });
      redis.publish(`conversation:${req.params.id}:messages`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
      redis.publish(`account:${accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));
      res.status(201).json(message);
      return;
    }

    // Local (owned-channel) conversations use UUID ids and stream/send through
    // the channel adapter — email replies go back out through Gmail (FR-2.4).
    const localConvo = await localGetConversation(pg, req.params.id, accountId, workspaceId);
    if (localConvo) {
      if (!localConvo.channel_id) {
        res.status(400).json({ error: 'Conversation has no channel to reply through' });
        return;
      }
      const channel = await pg.query<{
        id: string;
        platform: string;
        credentials: Record<string, unknown>;
        platform_metadata: Record<string, unknown>;
      }>(
        'SELECT id, platform, credentials, platform_metadata FROM channels WHERE id = $1',
        [localConvo.channel_id],
      );
      if (channel.rows.length === 0) {
        res.status(404).json({ error: 'Channel not found' });
        return;
      }
      const convoParticipant = (localConvo.participant_data ?? {}) as Record<string, unknown>;
      const participantLabel = String(convoParticipant.name ?? convoParticipant.email ?? convoParticipant.phone ?? '').trim();
      const replyTo = baseReplyTo
        ? { ...baseReplyTo, author: baseReplyTo.direction === 'outbound' ? baseReplyTo.author : (participantLabel || 'Customer') }
        : undefined;
      // B-2 borrowed channel: credentials stay vaulted in Mixpost, so there
      // is no local provider call to make. Persist the outbound message
      // locally (queued for bridge delivery in the M2 wiring follow-up) and
      // report accepted. Never 500: borrowed rows always resolve here.
      const borrowedMeta = channel.rows[0].platform_metadata as { borrowed?: boolean; mixpostAccountUuid?: string } | null;
      if (borrowedMeta?.borrowed) {
        if (!borrowedMeta.mixpostAccountUuid) {
          res.status(422).json({
            error: 'This borrowed channel lost its AllPost link — re-link it from Channels.',
            code: 'BORROW_LINK_MISSING',
          });
          return;
        }
        const message = await localSendMessage(pg, localConvo.id, accountId, workspaceId, { body: messageBody, attachments, ...(replyTo ? { replyTo } : {}) }, req.auth!.userId);
        await pg.query('UPDATE messages SET metadata = metadata || $1 WHERE id = $2', [
          JSON.stringify({ borrowed: true, mixpostAccountUuid: borrowedMeta.mixpostAccountUuid, bridgeStatus: 'queued' }),
          message.id,
        ]);

        const redis: RedisClientType = req.app.locals.redis;
        const event = JSON.stringify({ type: 'new_message', message });
        const convoUpdate = JSON.stringify({
          type: 'conversation_updated',
          conversation: { id: localConvo.id, last_message_preview: message.body?.slice(0, 120), last_message_at: message.created_at },
        });
        redis.publish(`conversation:${localConvo.id}:messages`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
        redis.publish(`account:${accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));
        redis.publish(`conversation:${localConvo.id}:updates`, convoUpdate).catch((e) => logger.error({ err: e }, 'Redis convo update publish failed'));

        void dispatchWebhook(
          (req.app.locals.pg as PgPool),
          accountId,
          workspaceId,
          'message.sent',
          { conversationId: localConvo.id, messageId: message.id, channelPlatform: channel.rows[0].platform, body: messageBody, borrowed: true },
        ).catch(() => {});

        res.status(202).json({ ...message, bridgeStatus: 'queued' });
        return;
      }

      // Meta (Messenger / Instagram DM, FR-3.2.2/3.2.3): reply via the Send
      // API with the channel's page token. Recipient is the thread's PSID /
      // IGSID — stored as the trailing segment of external_id
      // (meta:{pageId}:{senderId}) by the webhook ingest.
      if (channel.rows[0].platform === 'facebook' || channel.rows[0].platform === 'instagram') {
        const meta = channel.rows[0].platform_metadata as { pageId?: string; instagramAccountId?: string | null } | null;
        let pageAccessToken: string | undefined;
        let instagramStandalone = false;
        try {
          const decrypted = decryptCredentials(channel.rows[0].credentials as Record<string, unknown>) as Record<string, string | undefined>;
          pageAccessToken = typeof decrypted.pageAccessToken === 'string' ? decrypted.pageAccessToken : undefined;
          instagramStandalone = decrypted.instagramLogin === 'true' || decrypted.connectionMethod === 'instagram_login';
        } catch {
          pageAccessToken = undefined;
        }
        if (!pageAccessToken) {
          res.status(422).json({
            error: 'This Meta channel is not connected via OAuth — reconnect it from Channels.',
            code: 'META_OAUTH_REQUIRED',
          });
          return;
        }
        const convoExt = String(localConvo.external_id ?? '');
        const recipientId = convoExt.startsWith('meta:') ? convoExt.split(':')[2] : '';
        if (!recipientId) {
          res.status(422).json({ error: 'This conversation has no Meta recipient id yet.' });
          return;
        }
        // Attachments first (Send API can't combine attachment + text);
        // the caption text follows as its own message.
        let sent: { messageId?: string; error?: string } = {};
        const metaPageId = channel.rows[0].platform === 'instagram'
          ? (meta?.instagramAccountId || meta?.pageId || '')
          : (meta?.pageId || '');
        for (let ai = 0; ai < attachments.length; ai++) {
          const raw = (rawAttachments ?? [])[ai];
          if (!raw || typeof raw.dataBase64 !== 'string') continue;
          sent = await sendMetaAttachment(metaPageId, pageAccessToken, recipientId, {
            buffer: Buffer.from(raw.dataBase64, 'base64'),
            contentType: raw.contentType ?? 'application/octet-stream',
            filename: raw.filename ?? `attachment-${ai}`,
          }, { standalone: instagramStandalone });
          if (sent.error) {
            res.status(502).json({ error: sent.error, code: 'META_SEND_FAILED' });
            return;
          }
        }
        if (messageBody) {
          const replyMid = replyTarget?.external_id ?? undefined;
          sent = channel.rows[0].platform === 'instagram'
            ? await sendInstagramMessage(metaPageId, pageAccessToken, recipientId, messageBody, { standalone: instagramStandalone, ...(replyMid ? { replyToMid: replyMid } : {}) })
            : (replyMid
              ? await sendMessengerMessage(pageAccessToken, recipientId, messageBody, { replyToMid: replyMid })
              : await sendMessengerMessage(pageAccessToken, recipientId, messageBody));
          if (sent.error) {
            res.status(502).json({ error: sent.error, code: 'META_SEND_FAILED' });
            return;
          }
        }
        const message = await localSendMessage(pg, localConvo.id, accountId, workspaceId, { body: messageBody, attachments, ...(replyTo ? { replyTo } : {}) }, req.auth!.userId);
        if (sent.messageId) {
          await pg.query('UPDATE messages SET external_id = $1 WHERE id = $2', [sent.messageId, message.id]);
        }
        const redis: RedisClientType = req.app.locals.redis;
        const event = JSON.stringify({ type: 'new_message', message });
        const convoUpdate = JSON.stringify({
          type: 'conversation_updated',
          conversation: { id: localConvo.id, last_message_preview: message.body?.slice(0, 120), last_message_at: message.created_at },
        });
        redis.publish(`conversation:${localConvo.id}:messages`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
        redis.publish(`account:${accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));
        redis.publish(`conversation:${localConvo.id}:updates`, convoUpdate).catch((e) => logger.error({ err: e }, 'Redis convo update publish failed'));
        void dispatchWebhook(
          (req.app.locals.pg as PgPool),
          accountId,
          workspaceId,
          'message.sent',
          { conversationId: localConvo.id, messageId: message.id, channelPlatform: channel.rows[0].platform, body: messageBody },
        ).catch(() => {});
        res.status(201).json(message);
        return;
      }

      // Provider channels need a text caption for provider delivery; the
      // attachments still persist locally with the message. Local-only
      // channels (website widget, private notes) accept attachments alone.
      if (['twitter', 'tiktok', 'email'].includes(channel.rows[0].platform) && !messageBody) {
        res.status(422).json({
          error: 'Add a short text caption — attachments to this channel deliver alongside text.',
          code: 'ATTACHMENTS_TEXT_REQUIRED',
        });
        return;
      }

      if (channel.rows[0].platform === 'email') {
        const participant = (localConvo.participant_data ?? {}) as Record<string, unknown>;
        const to = (participant.email as string) || (participant.name as string);
        if (!to) {
          res.status(400).json({ error: 'No recipient address on this conversation' });
          return;
        }
        const emailQuotedBody = replyTo
          ? `${messageBody}\n\n> ${replyTo.snippet.split('\n').join('\n> ')}`
          : messageBody;
        const reply = await sendEmailReply(
          pg,
          {
            id: channel.rows[0].id,
            name: localConvo.channel_name ?? 'Email',
            credentials: channel.rows[0].credentials,
            account_id: accountId,
            workspace_id: workspaceId,
            created_by: null,
          },
          { id: localConvo.id, external_id: localConvo.external_id, subject: localConvo.subject },
          {
            to,
            body: emailQuotedBody,
            // Composer-provided subject/cc/bcc (Chatwoot email reply parity).
            subject: (req.body as { subject?: string }).subject,
            cc: (req.body as { cc?: string }).cc
              ? String((req.body as { cc?: string }).cc).split(/[,;\s]+/).filter(Boolean)
              : undefined,
            bcc: (req.body as { bcc?: string }).bcc
              ? String((req.body as { bcc?: string }).bcc).split(/[,;\s]+/).filter(Boolean)
              : undefined,
          },
        );

        const message = await localSendMessage(pg, localConvo.id, accountId, workspaceId, { body: messageBody, attachments, ...(replyTo ? { replyTo } : {}) }, req.auth!.userId);
        if (reply.gmailMessageId) {
          await pg.query('UPDATE messages SET external_id = $1, metadata = metadata || $2 WHERE id = $3', [
            reply.gmailMessageId,
            JSON.stringify({ gmailThreadId: reply.gmailThreadId }),
            message.id,
          ]);
        }

        const redis: RedisClientType = req.app.locals.redis;
        const event = JSON.stringify({ type: 'new_message', message });
        const convoUpdate = JSON.stringify({
          type: 'conversation_updated',
          conversation: { id: localConvo.id, last_message_preview: message.body?.slice(0, 120), last_message_at: message.created_at },
        });
        redis.publish(`conversation:${localConvo.id}:messages`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
        redis.publish(`account:${accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));
        redis.publish(`conversation:${localConvo.id}:updates`, convoUpdate).catch((e) => logger.error({ err: e }, 'Redis convo update publish failed'));

        res.status(201).json(message);
        return;
      }

      if (channel.rows[0].platform === 'twitter') {
        // Native X DM send (OAuth user context). Falls back to honest 422
        // when the channel predates X OAuth (manual keys only).
        const { sendXDM } = await import('../services/xdm.js');
        const { getXAccessToken } = await import('./xOAuth.js');
        const creds = channel.rows[0].credentials as Record<string, unknown>;
        const token = await getXAccessToken(creds);
        if (!token || typeof creds.accessToken !== 'string') {
          res.status(422).json({
            error: 'This X channel uses manual keys — reconnect via X OAuth to enable DMs.',
            code: 'X_OAUTH_REQUIRED',
          });
          return;
        }
        const convoExt = String(localConvo.external_id ?? '');
        const convoId = convoExt.startsWith('x:') ? convoExt.slice(2).split(':')[0] : '';
        if (!convoId) {
          res.status(422).json({ error: 'This X conversation has no DM thread yet (mentions only).' });
          return;
        }
        const sent = await sendXDM(token, convoId, messageBody);
        if (sent.error) {
          res.status(502).json({ error: sent.error });
          return;
        }
        const message = await localSendMessage(pg, localConvo.id, accountId, workspaceId, { body: messageBody, attachments, ...(replyTo ? { replyTo } : {}) }, req.auth!.userId);
        await pg.query('UPDATE messages SET external_id = $1 WHERE id = $2', [sent.eventId ?? null, message.id]);
        const redis: RedisClientType = req.app.locals.redis;
        const event = JSON.stringify({ type: 'new_message', message });
        redis.publish(`conversation:${localConvo.id}:messages`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
        redis.publish(`account:${accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));
        res.status(201).json(message);
        return;
      }

      if (channel.rows[0].platform === 'tiktok') {
        const { sendTikTokMessage } = await import('../services/tiktokdm.js');
        const creds = channel.rows[0].credentials as Record<string, unknown>;
        const token = typeof creds.accessToken === 'string' ? creds.accessToken : '';
        if (!token) {
          res.status(422).json({
            error: 'This TikTok channel is not connected via Business Messaging — reconnect it.',
            code: 'TIKTOK_OAUTH_REQUIRED',
          });
          return;
        }
        const convoExt = String(localConvo.external_id ?? '');
        const convoId = convoExt.startsWith('tiktok:') ? convoExt.slice(7) : '';
        if (!convoId) {
          res.status(422).json({ error: 'This TikTok conversation has no DM thread yet.' });
          return;
        }
        const sent = await sendTikTokMessage(token, convoId, messageBody);
        if (!sent.ok) {
          res.status(502).json({ error: sent.error });
          return;
        }
        const message = await localSendMessage(pg, localConvo.id, accountId, workspaceId, { body: messageBody, attachments, ...(replyTo ? { replyTo } : {}) }, req.auth!.userId);
        const redis: RedisClientType = req.app.locals.redis;
        const event = JSON.stringify({ type: 'new_message', message });
        redis.publish(`conversation:${localConvo.id}:messages`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
        redis.publish(`account:${accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));
        res.status(201).json(message);
        return;
      }

      if (channel.rows[0].platform === 'whatsapp') {
        const participant = (localConvo.participant_data ?? {}) as Record<string, unknown>;
        const to = (participant.phone as string) || (participant.external_id as string) || (participant.name as string);
        if (!to) {
          res.status(400).json({ error: 'No recipient phone number on this conversation' });
          return;
        }
        const template = (req.body as { template?: { name?: string; language?: string; components?: Array<Record<string, unknown>> } }).template;

        const reply = await sendWhatsAppReply(
          pg,
          {
            id: channel.rows[0].id,
            name: localConvo.channel_name ?? 'WhatsApp',
            credentials: channel.rows[0].credentials,
            account_id: accountId,
            workspace_id: workspaceId,
            created_by: null,
          },
          { id: localConvo.id },
          {
            to,
            body: messageBody,
            ...(replyTarget?.external_id ? { contextMessageId: replyTarget.external_id } : {}),
            template: template?.name
              ? { name: template.name, language: template.language || 'en_US', components: template.components }
              : undefined,
            attachments: (rawAttachments ?? []).map((a) => ({
              buffer: Buffer.from(a.dataBase64 ?? '', 'base64'),
              contentType: a.contentType ?? 'application/octet-stream',
              filename: a.filename ?? 'attachment',
            })),
          },
        );

        if (reply.error) {
          if (reply.code === 131047) {
            res.status(409).json({
              error: reply.error,
              code: 'WHATSAPP_WINDOW_EXPIRED',
              within24h: false,
            });
          } else {
            res.status(502).json({ error: reply.error, code: 'WHATSAPP_SEND_FAILED' });
          }
          return;
        }

        const message = await localSendMessage(pg, localConvo.id, accountId, workspaceId, { body: messageBody, attachments, ...(replyTo ? { replyTo } : {}) }, req.auth!.userId);
        if (reply.messageId) {
          await pg.query('UPDATE messages SET external_id = $1, metadata = metadata || $2 WHERE id = $3', [
            reply.messageId,
            JSON.stringify({ whatsapp: { messageId: reply.messageId, within24h: reply.within24h } }),
            message.id,
          ]);
        }

        const redis: RedisClientType = req.app.locals.redis;
        const event = JSON.stringify({ type: 'new_message', message });
        const convoUpdate = JSON.stringify({
          type: 'conversation_updated',
          conversation: { id: localConvo.id, last_message_preview: message.body?.slice(0, 120), last_message_at: message.created_at },
        });
        redis.publish(`conversation:${localConvo.id}:messages`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
        redis.publish(`account:${accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));
        redis.publish(`conversation:${localConvo.id}:updates`, convoUpdate).catch((e) => logger.error({ err: e }, 'Redis convo update publish failed'));

        // Fire-and-forget webhook (message.sent).
        void dispatchWebhook(
          (req.app.locals.pg as PgPool),
          accountId,
          workspaceId,
          'message.sent',
          { conversationId: localConvo.id, messageId: message.id, channelPlatform: channel.rows[0].platform, body: messageBody },
        ).catch(() => {});

        res.status(201).json(message);
        return;
      }

      if (channel.rows[0].platform === 'telegram') {
        const participant = (localConvo.participant_data ?? {}) as Record<string, unknown>;
        const chatId = String(
          participant.external_id ?? participant.providerId ??
          String(localConvo.external_id ?? '').replace(/^telegram:/, '') ?? '',
        );
        if (!chatId || chatId === 'telegram:') {
          res.status(400).json({ error: 'This Telegram conversation has no chat id to reply to' });
          return;
        }
        const creds = decryptCredentials(channel.rows[0].credentials as Record<string, unknown>) as Record<string, string>;
        const botToken = typeof creds.botToken === 'string' ? creds.botToken.trim() : '';
        if (!botToken) {
          res.status(422).json({ error: 'Telegram channel is missing its bot token — reconnect it.', code: 'TELEGRAM_NOT_CONNECTED' });
          return;
        }
        const replyTelegramId = replyTarget ? telegramMessageIdFrom(replyTarget) : null;
        const sentTg = await sendTelegramMessage(botToken, chatId, messageBody, { replyToMessageId: replyTelegramId });
        if (sentTg.error) {
          logger.warn({ detail: sentTg.error.slice(0, 200) }, 'Telegram sendMessage failed');
          res.status(502).json({ error: 'Telegram delivery failed — the customer may have blocked the bot or never started it.', code: 'TELEGRAM_SEND_FAILED' });
          return;
        }
        const message = await localSendMessage(pg, localConvo.id, accountId, workspaceId, { body: messageBody, attachments, ...(replyTo ? { replyTo } : {}) }, req.auth!.userId);
        if (sentTg.messageId) {
          await pg.query('UPDATE messages SET external_id = $1 WHERE id = $2', [`tg:${chatId}:${sentTg.messageId}`, message.id]);
        }
        const redis: RedisClientType = req.app.locals.redis;
        const event = JSON.stringify({ type: 'new_message', message });
        redis.publish(`conversation:${localConvo.id}:messages`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
        redis.publish(`account:${accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));
        void dispatchWebhook(
          (req.app.locals.pg as PgPool),
          accountId,
          workspaceId,
          'message.sent',
          { conversationId: localConvo.id, messageId: message.id, channelPlatform: 'telegram', body: messageBody },
        ).catch(() => {});
        res.status(201).json(message);
        return;
      }

      // Non-email local channel: persist the outbound message locally.
      const message = await localSendMessage(pg, localConvo.id, accountId, workspaceId, { body: messageBody, attachments, ...(replyTo ? { replyTo } : {}) }, req.auth!.userId);
      // Fire-and-forget webhook (message.sent).
      void dispatchWebhook(
        (req.app.locals.pg as PgPool),
        accountId,
        workspaceId,
        'message.sent',
        { conversationId: localConvo.id, messageId: message.id, channelPlatform: channel.rows[0].platform, body: messageBody },
      ).catch(() => {});
      const redis: RedisClientType = req.app.locals.redis;
      const event = JSON.stringify({ type: 'new_message', message });
      redis.publish(`conversation:${localConvo.id}:messages`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
      redis.publish(`account:${accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));
      res.status(201).json(message);
      return;
    }

    // LEGAL: external provider removed. Only native (UUID) conversations are served.
    res.status(404).json({ error: 'Conversation not found' });
    return;
  } catch (err: any) {
    logger.error({ err }, 'Failed to send message');
    res.status(500).json({ error: err.message || 'Failed to send message' });
  }
});

// POST /:id/widget-options — agent activates widget capabilities per
// conversation (customer attachments, screen share). Stored on
// conversations.metadata.widgetOptions; the public widget poll surfaces them.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/:id/widget-options', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.db ?? (req.app.locals.pg as Pool);
  const body = (req.body ?? {}) as { allowAttachments?: unknown; allowScreenShare?: unknown };
  const patch: Record<string, boolean> = {};
  if (typeof body.allowAttachments === 'boolean') patch.allowAttachments = body.allowAttachments;
  if (typeof body.allowScreenShare === 'boolean') patch.allowScreenShare = body.allowScreenShare;
  if (Object.keys(patch).length === 0) {
    res.status(422).json({ error: 'allowAttachments and/or allowScreenShare booleans are required' });
    return;
  }
  try {
    const { rows } = await pg.query<{ metadata: Record<string, unknown> | null }>(
      `UPDATE conversations
       SET metadata = COALESCE(metadata, '{}'::jsonb) ||
           jsonb_build_object('widgetOptions', COALESCE(metadata->'widgetOptions', '{}'::jsonb) || $3::jsonb),
           updated_at = NOW()
       WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $4::uuid
       RETURNING metadata`,
      [req.params.id, req.auth!.accountId, JSON.stringify(patch), req.auth!.workspaceId ?? null],
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const opts = ((rows[0].metadata ?? {}) as { widgetOptions?: Record<string, unknown> }).widgetOptions ?? {};
    res.json({ options: { allowAttachments: opts.allowAttachments === true, allowScreenShare: opts.allowScreenShare === true } });
  } catch (err) {
    logger.error({ err }, 'Widget options update failed');
    res.status(500).json({ error: 'Failed to update widget options' });
  }
});

// POST /:id/call-request — agent answers/declines an inbound RealtimeKit call
// request created by the website widget (POST /api/widget/request-call).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/:id/call-request', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const auth = req.auth!;
    const action = String((req.body as { action?: string })?.action ?? '');
    if (!['decline', 'answer'].includes(action)) {
      res.status(422).json({ error: 'action must be answer or decline' });
      return;
    }
    const convo = await pg.query<{ id: string; account_id: string }>(
      "SELECT id, account_id FROM conversations WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1",
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    if (!convo.rows[0]) { res.status(404).json({ error: 'Conversation not found' }); return; }
    const next = action === 'decline' ? 'declined' : 'answered';
    const updated = await pg.query<{ id: string }>(
      `UPDATE messages
       SET metadata = jsonb_set(metadata, '{callRequest,status}', to_jsonb($2::text), true)
       WHERE conversation_id = $1
         AND metadata->'callRequest'->>'status' = 'ringing'
       RETURNING id`,
      [req.params.id, next],
    ).catch(() => ({ rows: [] as Array<{ id: string }> }));
    const redis: RedisClientType = req.app.locals.redis;
    for (const row of updated.rows) {
      const evt = JSON.stringify({ type: 'message_updated', message: { id: row.id, conversation_id: req.params.id, metadata: { callRequest: { status: next } } } });
      await Promise.all([
        redis?.publish(`conversation:${req.params.id}:messages`, evt).catch(() => undefined),
        redis?.publish(`account:${auth.accountId}:updates`, evt).catch(() => undefined),
      ]);
    }
    res.json({ ok: true, action, updated: updated.rows.length });
  } catch (err) {
    logger.error({ err }, 'Call request action failed');
    res.status(500).json({ error: 'Failed to update call request' });
  }
});

// POST /:id/video — agent starts/joins a Cloudflare RealtimeKit call for a
// website-chat conversation (video + screen sharing inside the meeting UI).
// Creates the meeting once (stored on conversation metadata), enables the
// visitor's screen-share option, and returns the agent's participant token.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/:id/video', async (req: AuthenticatedRequest, res: Response) => {
  {
    const limits = await getPlanLimits(req.app.locals.pg as Pool, req.auth!.plan.tier, req.auth!.accountId);
    if (!hasPlanFeature(limits, 'voice_calls')) {
      res.status(402).json({
        error: "Video and voice calls are not included in your current plan. Upgrade your plan to enable calling.",
        code: 'FEATURE_NOT_INCLUDED', feature: 'voice_calls',
      });
      return;
    }
  }
  const rkCfg = await loadRealtimeKitConfig(req.app.locals.pg as Pool);
  if (!realtimeKitConfigured(rkCfg)) {
    res.status(503).json({
      error: 'Video calls are not configured on this platform yet — a super admin sets Cloudflare RealtimeKit Account ID, API token and App ID under Services → Platform OAuth apps (or env vars).',
      code: 'REALTIMEKIT_NOT_CONFIGURED',
    });
    return;
  }
  const pg = req.db ?? (req.app.locals.pg as Pool);
  try {
    const { rows } = await pg.query<{
      id: string; subject: string | null; metadata: Record<string, unknown> | null; platform: string;
    }>(
      `SELECT c.id, c.subject, c.metadata, ch.platform
       FROM conversations c JOIN channels ch ON ch.id = c.channel_id
       WHERE c.id::text = $1 AND c.account_id = $2 AND c.workspace_id IS NOT DISTINCT FROM $3::uuid
       LIMIT 1`,
      [req.params.id, req.auth!.accountId, req.auth!.workspaceId ?? null],
    );
    const convo = rows[0];
    if (!convo) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    if (convo.platform !== 'website') {
      res.status(422).json({ error: 'Video calls from the inbox currently work on website-chat conversations (the customer joins from the chat widget).' });
      return;
    }
    const meta = (convo.metadata ?? {}) as { videoMeeting?: { meetingId?: string }; widgetOptions?: Record<string, unknown> };
    let meetingId = meta.videoMeeting?.meetingId;
    if (!meetingId) {
      meetingId = await createRealtimeKitMeeting(convo.subject ? `ConvoCX support — ${convo.subject}` : 'ConvoCX support call', rkCfg);
      await pg.query(
        `UPDATE conversations
         SET metadata = COALESCE(metadata, '{}'::jsonb)
             || jsonb_build_object('videoMeeting', jsonb_build_object('meetingId', $2::text, 'createdAt', to_jsonb(NOW())))
             || jsonb_build_object('widgetOptions', COALESCE(metadata->'widgetOptions', '{}'::jsonb) || '{"allowScreenShare": true}'::jsonb),
             updated_at = NOW()
         WHERE id = $1`,
        [convo.id, meetingId],
      );
    }
    const participant = await addRealtimeKitParticipant(meetingId, {
      customParticipantId: `agent-${req.auth!.userId}`,
      name: req.auth!.userEmail || 'Support agent',
      presetName: rkCfg.presetHost,
    }, rkCfg);
    // Any ringing widget call request is answered once the agent joins.
    await pg.query(
      `UPDATE messages
       SET metadata = jsonb_set(metadata, '{callRequest,status}', '"answered"'::jsonb, true)
       WHERE conversation_id = $1 AND metadata->'callRequest'->>'status' = 'ringing'`,
      [convo.id],
    ).catch(() => undefined);
    // System message so the customer (and transcript) see the call started.
    await pg.query(
      `INSERT INTO messages (conversation_id, direction, body, sender_data, metadata, workspace_id)
       VALUES ($1, 'outbound', '🎥 Video call started — join from the chat window (camera, microphone and screen sharing available).', $2::jsonb, $3::jsonb, $4)`,
      [
        convo.id,
        JSON.stringify({ name: req.auth!.userEmail, source: 'system' }),
        JSON.stringify({ widgetSystem: false, videoMeetingId: meetingId }),
        req.auth!.workspaceId ?? null,
      ],
    ).catch(() => undefined);
    res.json({ meetingId, authToken: participant.authToken });
  } catch (err) {
    logger.error({ err }, 'RealtimeKit video start failed');
    res.status(502).json({ error: err instanceof Error ? err.message : 'Could not start the video call', code: 'REALTIMEKIT_FAILED' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/:id/toggle-status', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const accountId = req.auth!.accountId;
    const workspaceId = req.auth!.workspaceId ?? null;
    const current = await localGetConversation(pg, req.params.id, accountId, workspaceId);
    if (!current) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const nextStatus = current.status === 'resolved' ? 'open' : 'resolved';
    await localUpdateConversation(pg, req.params.id, accountId, workspaceId, { status: nextStatus });

    if (nextStatus === 'resolved') {
      // CSAT survey (shared resolve hook) + webhook below.
      try {
        const { sendCsatOnResolve } = await import('../services/csat');
        void sendCsatOnResolve(req.app.locals.pg as PgPool, req.app.locals.redis as RedisClientType, String(req.params.id))
          .catch((e) => logger.warn({ err: e }, 'CSAT survey hook failed (toggle-status)'));
      } catch { /* best-effort */ }
      // Fire-and-forget webhook (conversation.resolved).
      void dispatchWebhook(
        (req.app.locals.pg as PgPool),
        accountId,
        workspaceId,
        'conversation.resolved',
        { conversationId: String(req.params.id) },
      ).catch(() => {});
    }

    const redis: RedisClientType = req.app.locals.redis;
    const event = JSON.stringify({ type: 'conversation_updated', conversation: { id: String(req.params.id), status: nextStatus } });
    redis.publish(`conversation:${req.params.id}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
    redis.publish(`account:${req.auth!.accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));

    res.json({ success: true, status: nextStatus });
  } catch (err: any) {
    logger.error({ err }, 'Failed to toggle conversation status');
    res.status(500).json({ error: err.message || 'Failed to toggle conversation status' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.patch('/:id', validate(updateConversationSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const accountId = req.auth!.accountId;
    const workspaceId = req.auth!.workspaceId ?? null;
    const { status, priority, assigned_to, is_archived, is_starred, is_pinned, team_id } = req.body as {
      status?: Conversation['status']; priority?: Conversation['priority'];
      assigned_to?: string | null; is_archived?: boolean; is_starred?: boolean; is_pinned?: boolean;
      team_id?: string | null;
    };
    if (team_id) {
      const teamCheck = await pg.query<{ id: string }>(
        `SELECT t.id FROM teams t JOIN accounts a ON a.workspace_id = t.workspace_id
         WHERE t.id = $1 AND a.id = $2`,
        [team_id, accountId],
      );
      if (teamCheck.rows.length === 0) {
        res.status(422).json({ error: 'Team not found in this workspace' });
        return;
      }
    }

    const previous = await localGetConversation(pg, req.params.id, accountId, workspaceId);
    const updated = await localUpdateConversation(pg, req.params.id, accountId, workspaceId, {
      status,
      priority,
      assigned_to,
      is_archived,
      is_starred,
      is_pinned,
      team_id,
    });

    if (!updated) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }

    // CSAT (Chatwoot parity): resolving sends the survey (shared hook —
    // also used by toggle-status and macro resolve actions).
    if (status === 'resolved' && previous && previous.status !== 'resolved') {
      try {
        const { sendCsatOnResolve } = await import('../services/csat');
        const redis: RedisClientType = req.app.locals.redis;
        void sendCsatOnResolve(req.app.locals.pg as Pool, redis, updated.id)
          .catch((e) => logger.warn({ err: e }, 'CSAT survey hook failed'));
      } catch (e) {
        logger.warn({ err: e }, 'CSAT survey hook failed');
      }
      // AI memory learning from resolved chats (best-effort, async).
      void import('../services/aiMemory')
        .then((m) => m.extractMemoriesFromConversation(pg as Pool, {
          accountId, workspaceId, conversationId: updated.id, userId: req.auth!.userId,
        }))
        .catch((e) => logger.warn({ err: e }, 'Chat memory learning hook failed'));
    }

    res.json(updated);
  } catch (err: any) {
    logger.error({ err }, 'Failed to update conversation');
    res.status(500).json({ error: err.message || 'Failed to update conversation' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/:id/archive', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const accountId = req.auth!.accountId;
    const workspaceId = req.auth!.workspaceId ?? null;

    const convo = await localGetConversation(pg, req.params.id, accountId, workspaceId);
    if (!convo) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }

    const updated = await localUpdateConversation(pg, req.params.id, accountId, workspaceId, {
      is_archived: !convo.is_archived,
    });

    res.json(updated);
  } catch (err: any) {
    logger.error({ err }, 'Failed to toggle archive');
    res.status(500).json({ error: err.message || 'Failed to toggle archive' });
  }
});

// POST /:id/messages/:messageId/reaction — agent emoji reaction (Chatwoot
// parity): reacts on the provider (Messenger reaction API) and stores the
// agent's emoji on the message. `emoji: null` removes the reaction.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/:id/messages/:messageId/reaction', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const { emoji } = req.body as { emoji?: string | null };
    const message = await pg.query<{ id: string; external_id: string | null; metadata: Record<string, unknown>; conversation_id: string }>(
      'SELECT id, external_id, metadata, conversation_id FROM messages WHERE id::text = $1 AND conversation_id::text = $2 LIMIT 1',
      [req.params.messageId, req.params.id],
    );
    if (!message.rows[0]) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    const providerMid = message.rows[0].external_id;
    const convo = await pg.query<{ channel_id: string; external_id: string | null; participant_data: Record<string, unknown> }>(
      'SELECT channel_id, external_id, participant_data FROM conversations WHERE id::text = $1 LIMIT 1',
      [req.params.id],
    );
    const channel = convo.rows[0];
    const metaReaction = emoji ? String(emoji) : null;

    // Store locally first (works for every channel; provider reaction is best-effort)
    const meta = { ...(message.rows[0].metadata ?? {}), agentReaction: metaReaction };
    await pg.query('UPDATE messages SET metadata = $2 WHERE id = $1', [message.rows[0].id, meta]);

    if (channel?.channel_id) {
      const ch = await pg.query<{ platform: string; credentials: Record<string, unknown>; platform_metadata: Record<string, unknown> }>(
        'SELECT platform, credentials, platform_metadata FROM channels WHERE id = $1',
        [channel.channel_id],
      );
      if (ch.rows[0]?.platform === 'facebook' || ch.rows[0]?.platform === 'instagram') {
        try {
          const decrypted = decryptCredentials(ch.rows[0].credentials as Record<string, unknown>) as Record<string, string>;
          const recipientId = String(channel.external_id ?? '').split(':')[2] ?? '';
          if (decrypted.pageAccessToken && recipientId && providerMid) {
            const pageId = ch.rows[0].platform === 'instagram'
              ? (ch.rows[0].platform_metadata?.instagramAccountId as string ?? ch.rows[0].platform_metadata?.pageId as string ?? '')
              : (ch.rows[0].platform_metadata?.pageId as string ?? '');
            const instagramStandalone = decrypted.instagramLogin === 'true' || decrypted.connectionMethod === 'instagram_login';
            const r = await sendMetaReaction(pageId, decrypted.pageAccessToken, recipientId, providerMid, emoji ? String(emoji) : '', { standalone: instagramStandalone });
            if (!r.ok) logger.warn({ err: r.error }, 'Provider reaction failed (stored locally)');
          }
        } catch (err) {
          logger.warn({ err }, 'Provider reaction failed (stored locally)');
        }
      } else if (ch.rows[0]?.platform === 'whatsapp') {
        // WhatsApp reaction (Cloud API type=reaction) — previously agent
        // reactions stored locally only and never reached the mobile app.
        try {
          const decrypted = decryptCredentials(ch.rows[0].credentials as Record<string, unknown>) as Record<string, string>;
          const participant = (channel.participant_data ?? {}) as Record<string, unknown>;
          const to = (participant.phone as string) || String(channel.external_id ?? '').split(':')[2] || '';
          if (decrypted.accessToken && decrypted.phoneNumberId && to && providerMid) {
            const r = await sendWhatsAppReaction(decrypted.phoneNumberId, decrypted.accessToken, to, providerMid, emoji ? String(emoji) : '');
            if (r.error) logger.warn({ err: r.error }, 'WhatsApp provider reaction failed (stored locally)');
          }
        } catch (err) {
          logger.warn({ err }, 'WhatsApp provider reaction failed (stored locally)');
        }
      } else if (ch.rows[0]?.platform === 'telegram') {
        // Telegram Bot API setMessageReaction; unsupported emoji fall back to
        // the nearest Telegram reaction in the helper. Local chip still shows.
        try {
          const decrypted = decryptCredentials(ch.rows[0].credentials as Record<string, unknown>) as Record<string, string>;
          const botToken = typeof decrypted.botToken === 'string' ? decrypted.botToken.trim() : '';
          const participant = (channel.participant_data ?? {}) as Record<string, unknown>;
          const chatId = String(
            participant.external_id ?? participant.providerId ??
            String(channel.external_id ?? '').replace(/^telegram:/, ''),
          );
          const telegramMessageId = telegramMessageIdFrom(message.rows[0]);
          if (botToken && chatId && telegramMessageId) {
            const r = await sendTelegramReaction(botToken, chatId, telegramMessageId, emoji ? String(emoji) : '');
            if (!r.ok) logger.warn({ err: r.error }, 'Telegram provider reaction failed (stored locally)');
          }
        } catch (err) {
          logger.warn({ err }, 'Telegram provider reaction failed (stored locally)');
        }
      }
    }

    const redis: RedisClientType = req.app.locals.redis;
    const event = JSON.stringify({ type: 'message_updated', message: { id: message.rows[0].id, conversation_id: message.rows[0].conversation_id, metadata: meta } });
    redis.publish(`conversation:${message.rows[0].conversation_id}:messages`, event).catch(() => {});
    redis.publish(`account:${req.auth!.accountId}:updates`, event).catch(() => {});
    res.status(200).json({ ok: true, reaction: metaReaction });
  } catch (err: unknown) {
    logger.error({ err }, 'Reaction failed');
    res.status(500).json({ error: err instanceof Error ? err.message : 'Reaction failed' });
  }
});

// POST /:id/messages/:messageId/needs-reply — triage flag (Mixpost
// Engagement "needs reply" parity): agents can mark an inbound message as
// not needing a reply; replying after it also clears it (computed counts).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/:id/messages/:messageId/needs-reply', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const { needed } = req.body as { needed?: boolean };
    const msg = await pg.query<{ id: string; metadata: Record<string, unknown> }>(
      'SELECT id, metadata FROM messages WHERE id::text = $1 AND conversation_id::text = $2 LIMIT 1',
      [req.params.messageId, req.params.id],
    );
    if (!msg.rows[0]) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    const meta = { ...(msg.rows[0].metadata ?? {}), no_reply_needed: needed === false };
    await pg.query('UPDATE messages SET metadata = $2 WHERE id = $1', [msg.rows[0].id, meta]);
    const redis: RedisClientType = req.app.locals.redis;
    redis.publish(`conversation:${req.params.id}:messages`, JSON.stringify({
      type: 'message_updated',
      message: { id: msg.rows[0].id, conversation_id: req.params.id, metadata: meta },
    })).catch(() => {});
    res.status(200).json({ ok: true, noReplyNeeded: needed === false });
  } catch (err: unknown) {
    logger.error({ err }, 'Needs-reply toggle failed');
    res.status(500).json({ error: 'Failed to update message' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/:id/star', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const accountId = req.auth!.accountId;
    const workspaceId = req.auth!.workspaceId ?? null;

    const convo = await localGetConversation(pg, req.params.id, accountId, workspaceId);
    if (!convo) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }

    const updated = await localUpdateConversation(pg, req.params.id, accountId, workspaceId, {
      is_starred: !convo.is_starred,
    });

    res.json(updated);
  } catch (err: any) {
    logger.error({ err }, 'Failed to toggle star');
    res.status(500).json({ error: err.message || 'Failed to toggle star' });
  }
});

// POST /:id/read — mark a conversation + its inbound messages as read (FR-2.3)
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsRouter.post('/:id/read', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const accountId = req.auth!.accountId;
    const workspaceId = req.auth!.workspaceId ?? null;

    const updated = await localMarkConversationRead(pg, req.params.id, accountId, workspaceId);
    if (!updated) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }

    const redis: RedisClientType = req.app.locals.redis;
    const event = JSON.stringify({ type: 'conversation_read', conversation: { id: updated.id, last_read_at: updated.last_read_at, unread_count: 0 } });
    redis.publish(`conversation:${updated.id}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis publish failed'));
    redis.publish(`account:${accountId}:updates`, event).catch((e) => logger.error({ err: e }, 'Redis account publish failed'));

    res.json(updated);
  } catch (err: any) {
    logger.error({ err }, 'Failed to mark conversation read');
    res.status(500).json({ error: err.message || 'Failed to mark conversation read' });
  }
});
