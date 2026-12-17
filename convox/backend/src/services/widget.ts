// ConvoCX web chat widget service (FR-3.2.1)
//
// The embeddable widget posts visitor messages to a public endpoint. Writes go
// through the `widget_ingest_message` SECURITY DEFINER function (migration 016)
// so tenant RLS policies are satisfied with the owning workspace's context
// rather than bypassed. This service resolves branding config for the widget
// and exposes typed helpers for the route layer.
import type { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import { logger } from '../config/logger';
import { config } from '../config';
import { getCsatConfig } from './csat';

export interface WidgetVisitor {
  name?: string;
  email?: string;
  externalId?: string;
  phone?: string;
  /** Custom pre-chat fields (business-specific, e.g. customer_id) ride along. */
  [key: string]: string | undefined;
}

export interface WidgetMessageInput {
  siteKey: string;
  visitor?: WidgetVisitor;
  body: string;
  metadata?: Record<string, unknown>;
}

export interface WidgetIngestResult {
  conversation_id: string;
  message_id: string;
  workspace_id: string;
  account_id: string;
}

interface IngestRow {
  conversation_id: string;
  message_id: string;
  workspace_id: string;
  account_id: string;
}

export interface WidgetConfigResult {
  enabled: boolean;
  name: string;
  greeting: string;
  primaryColor: string;
  chatBubble: string;
  siteKey: string;
  title: string;
  position: 'left' | 'right';
  logoVariant: 'default' | 'inverted';
  launcherIcon: 'chat' | 'message' | 'help' | 'sparkles';
  ai: { enabled: boolean; knowledgeBase: boolean; customerRecords: boolean };
  preChat: {
    enabled: boolean;
    fields: Array<{ key: string; label: string; required: boolean; type?: 'text' | 'email' | 'phone' | 'number' }>;
  };
}

interface ConfigRow {
  channel_id: string;
  channel_name: string;
  greeting: string;
  primary_color: string;
  is_active: boolean;
  platform_metadata?: Record<string, unknown> | null;
}

/** Resolve branding config for a widget site key (public, no auth). */
export async function getWidgetConfig(
  pg: Pool,
  siteKey: string,
): Promise<WidgetConfigResult | null> {
  const result = await pg.query<ConfigRow>(
    `SELECT * FROM widget_get_config($1)`,
    [siteKey],
  );

  const row = result.rows[0];
  if (!row) return null;

  const meta = (row.platform_metadata ?? {}) as Record<string, unknown>;
  const preChatRaw = (meta.preChat ?? {}) as { enabled?: unknown; fields?: unknown; customFields?: unknown };
  const defaultFields = [
    { key: 'name' as const, label: 'Your name', required: false },
    { key: 'email' as const, label: 'Email address', required: true },
    { key: 'phone' as const, label: 'Phone (optional)', required: false },
  ];
  const fields = Array.isArray(preChatRaw.fields)
    ? defaultFields.map((d) => {
        const hit = (preChatRaw.fields as Array<Record<string, unknown>>).find((f) => f.key === d.key);
        return hit ? { key: d.key, label: String(hit.label || d.label), required: hit.required === true } : d;
      })
    : defaultFields;
  // Business-custom pre-chat fields (unique customer ID, order number, …):
  // sanitized — slug keys only, whitelisted types, capped count/length.
  const customFields = sanitizeCustomFields(preChatRaw.customFields);
  const aiRaw = (meta.ai ?? {}) as { enabled?: unknown; knowledgeBase?: unknown; customerRecords?: unknown };
  const iconRaw = String(meta.launcherIcon ?? 'chat');
  const launcherIcon = (['chat', 'message', 'help', 'sparkles'].includes(iconRaw) ? iconRaw : 'chat') as WidgetConfigResult['launcherIcon'];
  return {
    enabled: row.is_active,
    name: row.channel_name || 'ConvoCX',
    greeting: String(meta.greeting ?? row.greeting ?? '') || 'Hi there! How can we help?',
    primaryColor: String(meta.primaryColor ?? row.primary_color ?? '') || '#1db954',
    chatBubble: '/chat-bubble.svg',
    siteKey,
    title: String(meta.widgetTitle ?? '') || row.channel_name || 'ConvoCX',
    position: meta.widgetPosition === 'left' || meta.position === 'left' ? 'left' : 'right',
    logoVariant: meta.widgetLogoVariant === 'inverted' ? 'inverted' : 'default',
    launcherIcon,
    ai: {
      enabled: aiRaw.enabled === true,
      knowledgeBase: aiRaw.knowledgeBase !== false,
      customerRecords: aiRaw.customerRecords !== false,
    },
    preChat: {
      enabled: preChatRaw.enabled !== false,
      fields: [...fields, ...customFields],
    },
  };
}

const CUSTOM_FIELD_TYPES = new Set(['text', 'email', 'phone', 'number']);
const RESERVED_FIELD_KEYS = new Set(['name', 'email', 'phone', 'externalid', 'conversationid', 'sitekey']);

/** Sanitize workspace-admin-defined pre-chat fields from channel metadata. */
export function sanitizeCustomFields(raw: unknown): Array<{ key: string; label: string; required: boolean; type: 'text' | 'email' | 'phone' | 'number' }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ key: string; label: string; required: boolean; type: 'text' | 'email' | 'phone' | 'number' }> = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, 10)) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    const key = String(f.key ?? '').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40);
    const label = String(f.label ?? '').trim().slice(0, 80);
    if (!key || !/^[a-z]/.test(key) || !label || seen.has(key) || RESERVED_FIELD_KEYS.has(key)) continue;
    const type = CUSTOM_FIELD_TYPES.has(String(f.type)) ? (String(f.type) as 'text' | 'email' | 'phone' | 'number') : 'text';
    seen.add(key);
    out.push({ key, label, required: f.required === true, type });
  }
  return out;
}

// ── Visitor-scoped conversation access (poll / end / transfer) ───────────
// The widget never holds workspace credentials. On first message the server
// issues a signed visitor token bound to (conversation, siteKey); polls and
// actions present it as a Bearer token. Tokens expire in 30 days.

export interface VisitorTokenPayload {
  cid: string;
  sk: string;
  purpose: 'widget-visitor';
  exp?: number;
}

export function signVisitorToken(conversationId: string, siteKey: string): string {
  return jwt.sign({ cid: conversationId, sk: siteKey, purpose: 'widget-visitor' }, config.jwt.secret, { expiresIn: '30d' });
}

export function verifyVisitorToken(token: string): VisitorTokenPayload | null {
  try {
    const payload = jwt.verify(token, config.jwt.secret) as VisitorTokenPayload;
    return payload.purpose === 'widget-visitor' && payload.cid && payload.sk ? payload : null;
  } catch {
    return null;
  }
}

export interface WidgetArticle {
  id: string;
  title: string;
  category: string;
  body: string;
  updatedAt: string;
}

/** Help-centre articles for the widget (public by siteKey, workspace-scoped). */
export async function getWidgetArticles(pg: Pool, siteKey: string): Promise<WidgetArticle[]> {
  const ch = await pg.query<{ account_id: string; workspace_id: string | null }>(
    `SELECT account_id, workspace_id FROM channels
     WHERE platform = 'website' AND is_active = true AND platform_metadata->>'widgetKey' = $1 LIMIT 1`,
    [siteKey],
  );
  const row = ch.rows[0];
  if (!row?.account_id) return [];
  const { rows } = await pg.query<{ id: string; title: string; category: string; body: string; updated_at: string }>(
    `SELECT id, title, category, body, updated_at FROM knowledge_articles
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
     ORDER BY updated_at DESC LIMIT 50`,
    [row.account_id, row.workspace_id],
  );
  return rows.map((r) => ({ id: r.id, title: r.title, category: r.category, body: r.body, updatedAt: r.updated_at }));
}

export interface WidgetPollMessage {
  id: string;
  direction: 'in' | 'out';
  body: string;
  at: string;
  attachments?: Array<{ name?: string; fileType?: string; dataUrl?: string }>;
  system?: boolean;
}

export interface WidgetConversationState {
  status: string;
  options: { allowAttachments: boolean; allowScreenShare: boolean };
  videoMeetingId: string | null;
  callRequestStatus?: 'ringing' | 'answered' | 'declined' | null;
  csatAvailable?: boolean;
  csatSubmitted?: boolean;
  csatMessage?: string;
  messages: WidgetPollMessage[];
}

/** Poll state for a visitor token: agent replies + options + status. */
export async function getWidgetConversationState(
  pg: Pool,
  payload: VisitorTokenPayload,
): Promise<WidgetConversationState | null> {
  const conv = await pg.query<{ id: string; status: string; metadata: Record<string, unknown> | null; workspace_id: string | null }>(
    `SELECT c.id, c.status, c.metadata, c.workspace_id
     FROM conversations c JOIN channels ch ON ch.id = c.channel_id
     WHERE c.id = $1 AND ch.platform = 'website' AND ch.platform_metadata->>'widgetKey' = $2
     LIMIT 1`,
    [payload.cid, payload.sk],
  );
  const row = conv.rows[0];
  if (!row) return null;
  const { rows } = await pg.query<{ id: string; direction: string; body: string | null; created_at: string; metadata: Record<string, unknown> | null }>(
    `SELECT id, direction, body, created_at, metadata FROM messages
     WHERE conversation_id = $1 AND COALESCE(is_private, false) = false
     ORDER BY created_at ASC LIMIT 200`,
    [payload.cid],
  );
  const metaAll = (row.metadata ?? {}) as { widgetOptions?: Record<string, unknown>; videoMeeting?: { meetingId?: unknown } };
  const widgetOptions = metaAll.widgetOptions ?? {};
  let csatAvailable = false;
  let csatSubmitted = false;
  let csatMessage: string | undefined;
  try {
    const cfg = await getCsatConfig(pg, row.workspace_id ?? null);
    csatAvailable = cfg.enabled;
    csatMessage = cfg.message;
    const resp = await pg.query<{ id: string }>(
      'SELECT id FROM csat_responses WHERE conversation_id = $1 LIMIT 1',
      [payload.cid],
    );
    csatSubmitted = Boolean(resp.rows[0]);
  } catch { /* CSAT state is advisory */ }
  let callRequestStatus: 'ringing' | 'answered' | 'declined' | null = null;
  for (const m of rows) {
    const cr = ((m.metadata ?? {}) as { callRequest?: { status?: unknown } }).callRequest;
    if (cr && (cr.status === 'ringing' || cr.status === 'answered' || cr.status === 'declined')) {
      callRequestStatus = cr.status;
    }
  }
  return {
    status: row.status,
    videoMeetingId: typeof metaAll.videoMeeting?.meetingId === 'string' ? metaAll.videoMeeting.meetingId : null,
    ...(callRequestStatus ? { callRequestStatus } : { callRequestStatus: null }),
    csatAvailable,
    csatSubmitted,
    ...(csatMessage ? { csatMessage } : {}),
    options: {
      allowAttachments: widgetOptions.allowAttachments === true,
      allowScreenShare: widgetOptions.allowScreenShare === true,
    },
    messages: rows
      .filter((m) => {
        const meta = (m.metadata ?? {}) as { csat?: { survey?: unknown }; callRequest?: unknown };
        return meta.csat?.survey !== true && !meta.callRequest;
      })
      .map((m) => {
        const meta = (m.metadata ?? {}) as { attachments?: Array<{ name?: string; fileType?: string; dataUrl?: string }>; widgetSystem?: unknown };
        return {
          id: m.id,
          // DB outbound = agent = "in" for the visitor; DB inbound = visitor = "out".
          direction: (m.direction === 'outbound' ? 'in' : 'out') as 'in' | 'out',
          body: m.body ?? '',
          at: m.created_at,
          ...(Array.isArray(meta.attachments) && meta.attachments.length ? { attachments: meta.attachments } : {}),
          ...(meta.widgetSystem === true ? { system: true } : {}),
        };
      }),
  };
}

/**
 * Ingest a widget inbound message via the SECURITY DEFINER function.
 * Throws { statusCode } on invalid site key so the route can map to 404/422.
 */
export async function ingestWidgetMessage(
  pg: Pool,
  input: WidgetMessageInput,
): Promise<WidgetIngestResult> {
  const siteKey = input.siteKey.trim();
  if (!siteKey) {
    const err = new Error('siteKey is required');
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const result = await pg.query<IngestRow>(
    `SELECT * FROM widget_ingest_message(
       $1, $2, $3, $4, $5, $6
     )`,
    [
      siteKey,
      input.visitor?.externalId ?? null,
      input.visitor?.name ?? '',
      input.visitor?.email ?? '',
      input.body,
      JSON.stringify(input.metadata ?? {}),
    ],
  );

  const row = result.rows[0];
  if (!row) {
    const err = new Error('Invalid widget site key');
    (err as { statusCode?: number }).statusCode = 404;
    throw err;
  }

  logger.info(
    { conversationId: row.conversation_id, siteKey },
    'Widget message ingested into inbox queue',
  );
  return row;
}