/**
 * Growth multi-mailbox rotation + warm-up configuration.
 *
 * Campaigns can attach several connected email mailboxes. New first-touch
 * emails rotate to the least-used usable mailbox; each mailbox can optionally
 * ramp its rolling 24h send cap (start + days_elapsed * step, capped at max).
 */
import type { Db } from './conversations';

export interface MailboxRotationRow {
  channel_id: string;
  name: string;
  platform: string;
  credentials: Record<string, unknown>;
  account_id: string;
  workspace_id: string | null;
  is_active: boolean;
  connection_status: string | null;
  warmup_enabled: boolean;
  warmup_started_at: string;
  warmup_start_limit: number;
  warmup_step: number;
  warmup_max: number;
  sent_last_24h: number;
  last_sent_at: string | null;
}

export interface CampaignMailboxView {
  channelId: string;
  name: string;
  selected: boolean;
  enabled: boolean;
  warmupEnabled: boolean;
  warmupStartedAt: string | null;
  warmupStartLimit: number;
  warmupStep: number;
  warmupMax: number;
  warmupDay: number;
  sentLast24h: number;
  effectiveDailyCap: number | null;
}

export class OutreachMailboxError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'OutreachMailboxError';
    this.status = status;
    this.code = code;
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function warmupDaysElapsed(startedAt: string | null | undefined, now: Date = new Date()): number {
  const t = startedAt ? new Date(startedAt).getTime() : NaN;
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((now.getTime() - t) / 86_400_000));
}

export function effectiveWarmupCap(
  row: Pick<MailboxRotationRow, 'warmup_enabled' | 'warmup_started_at' | 'warmup_start_limit' | 'warmup_step' | 'warmup_max'>,
  now: Date = new Date(),
): number | null {
  if (!row.warmup_enabled) return null;
  const start = clampInt(row.warmup_start_limit, 1, 500, 5);
  const step = clampInt(row.warmup_step, 0, 200, 5);
  const max = Math.max(start, clampInt(row.warmup_max, 1, 2000, 30));
  return Math.min(max, start + warmupDaysElapsed(row.warmup_started_at, now) * step);
}

/** Pick the eligible mailbox with fewest sends in the last 24h, then oldest last send. */
export function selectRotationCandidate<T extends MailboxRotationRow>(rows: T[], now: Date = new Date()): T | null {
  const eligible = rows.map((row) => ({ row, cap: effectiveWarmupCap(row, now) }))
    .filter(({ row, cap }) => row.warmup_enabled !== true || cap === null || Number(row.sent_last_24h ?? 0) < cap)
    .map(({ row }) => row);
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => {
    const bySent = Number(a.sent_last_24h ?? 0) - Number(b.sent_last_24h ?? 0);
    if (bySent !== 0) return bySent;
    const aTime = a.last_sent_at ? new Date(a.last_sent_at).getTime() : 0;
    const bTime = b.last_sent_at ? new Date(b.last_sent_at).getTime() : 0;
    if (aTime !== bTime) return aTime - bTime;
    return a.channel_id.localeCompare(b.channel_id);
  });
  return eligible[0] ?? null;
}

interface CampaignMailboxQueryRow {
  channel_id: string;
  name: string;
  mailbox_id: string | null;
  enabled: boolean | null;
  warmup_enabled: boolean | null;
  warmup_started_at: string | null;
  warmup_start_limit: number | null;
  warmup_step: number | null;
  warmup_max: number | null;
  legacy_channel_id: string | null;
  sent_last_24h: number;
  last_sent_at: string | null;
}

export async function listCampaignMailboxes(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; campaignId: string },
): Promise<CampaignMailboxView[]> {
  const { rows } = await pg.query<CampaignMailboxQueryRow>(
    `SELECT ch.id AS channel_id, ch.name,
            m.id AS mailbox_id, m.enabled, m.warmup_enabled, m.warmup_started_at,
            m.warmup_start_limit, m.warmup_step, m.warmup_max,
            c.channel_id AS legacy_channel_id,
            COALESCE(sent.cnt, 0)::int AS sent_last_24h, sent.last_sent_at
     FROM channels ch
     JOIN outreach_campaigns c
       ON c.id = $3 AND c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
     LEFT JOIN outreach_campaign_mailboxes m
       ON m.campaign_id = c.id AND m.channel_id = ch.id AND m.account_id = $1
     LEFT JOIN LATERAL (
       SELECT COUNT(*) FILTER (WHERE d.status = 'sent' AND d.sent_at >= NOW() - INTERVAL '24 hours')::int AS cnt,
              MAX(d.sent_at) AS last_sent_at
       FROM outreach_drafts d
       JOIN outreach_leads l ON l.id = d.lead_id
       WHERE d.channel_id = ch.id AND l.campaign_id = c.id
         AND l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
     ) sent ON TRUE
     WHERE ch.account_id = $1 AND ch.workspace_id IS NOT DISTINCT FROM $2::uuid
       AND ch.platform = 'email' AND ch.is_active = TRUE
       AND COALESCE(ch.connection_status, 'connected') <> 'unauthorized'
     ORDER BY ch.created_at ASC`,
    [opts.accountId, opts.workspaceId, opts.campaignId],
  );
  const now = new Date();
  return rows.map((row) => {
    const selected = Boolean(row.mailbox_id) || (row.legacy_channel_id != null && row.channel_id === row.legacy_channel_id);
    const warmupEnabled = row.warmup_enabled === true;
    const startedAt = row.warmup_started_at ?? (selected ? now.toISOString() : null);
    const startLimit = clampInt(row.warmup_start_limit, 1, 500, 5);
    const step = clampInt(row.warmup_step, 0, 200, 5);
    const max = Math.max(startLimit, clampInt(row.warmup_max, 1, 2000, 30));
    const cap = effectiveWarmupCap({
      warmup_enabled: warmupEnabled,
      warmup_started_at: startedAt ?? now.toISOString(),
      warmup_start_limit: startLimit, warmup_step: step, warmup_max: max,
    }, now);
    return {
      channelId: row.channel_id,
      name: row.name,
      selected,
      enabled: row.mailbox_id ? row.enabled !== false : selected,
      warmupEnabled,
      warmupStartedAt: row.mailbox_id ? startedAt : null,
      warmupStartLimit: startLimit,
      warmupStep: step,
      warmupMax: max,
      warmupDay: warmupDaysElapsed(startedAt, now) + 1,
      sentLast24h: Number(row.sent_last_24h ?? 0),
      effectiveDailyCap: cap,
    };
  });
}

export interface CampaignMailboxInput {
  channelId: string;
  enabled?: boolean;
  warmupEnabled?: boolean;
  warmupStartLimit?: number;
  warmupStep?: number;
  warmupMax?: number;
}

export async function saveCampaignMailboxes(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; campaignId: string },
  input: CampaignMailboxInput[],
): Promise<CampaignMailboxView[]> {
  const existingCampaign = await pg.query<{ id: string; name: string }>(
    `SELECT id, name FROM outreach_campaigns
     WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [opts.campaignId, opts.accountId, opts.workspaceId],
  );
  if (existingCampaign.rows.length === 0) throw new OutreachMailboxError(404, 'OUTREACH_CAMPAIGN_NOT_FOUND', 'Campaign not found');
  const unique = new Map<string, CampaignMailboxInput>();
  for (const item of input) unique.set(item.channelId, item);
  const items = [...unique.values()];
  if (items.length === 0) throw new OutreachMailboxError(422, 'OUTREACH_MAILBOX_REQUIRED', 'Select at least one connected email mailbox for this campaign.');
  const ids = items.map((item) => item.channelId);
  const allowed = await pg.query<{ id: string }>(
    `SELECT id FROM channels
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       AND platform = 'email' AND is_active = TRUE
       AND COALESCE(connection_status, 'connected') <> 'unauthorized'
       AND id = ANY($3::uuid[])`,
    [opts.accountId, opts.workspaceId, ids],
  );
  const allowedIds = new Set(allowed.rows.map((r) => r.id));
  const invalid = ids.filter((id) => !allowedIds.has(id));
  if (invalid.length > 0) throw new OutreachMailboxError(422, 'OUTREACH_MAILBOX_INVALID', 'One or more selected mailboxes are not connected in this workspace.');
  for (const item of items) {
    const enabled = item.enabled !== false;
    const warmupEnabled = item.warmupEnabled === true;
    const startLimit = clampInt(item.warmupStartLimit, 1, 500, 5);
    const step = clampInt(item.warmupStep, 0, 200, 5);
    const max = Math.max(startLimit, clampInt(item.warmupMax, 1, 2000, 30));
    await pg.query(
      `INSERT INTO outreach_campaign_mailboxes
         (campaign_id, account_id, workspace_id, channel_id, enabled, warmup_enabled, warmup_started_at, warmup_start_limit, warmup_step, warmup_max)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, $8, $9)
       ON CONFLICT (campaign_id, channel_id) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         warmup_enabled = EXCLUDED.warmup_enabled,
         warmup_started_at = CASE
           WHEN outreach_campaign_mailboxes.warmup_enabled = FALSE AND EXCLUDED.warmup_enabled = TRUE THEN NOW()
           ELSE outreach_campaign_mailboxes.warmup_started_at
         END,
         warmup_start_limit = EXCLUDED.warmup_start_limit,
         warmup_step = EXCLUDED.warmup_step,
         warmup_max = EXCLUDED.warmup_max,
         updated_at = NOW()`,
      [opts.campaignId, opts.accountId, opts.workspaceId, item.channelId, enabled, warmupEnabled, startLimit, step, max],
    );
  }
  await pg.query(
    `DELETE FROM outreach_campaign_mailboxes
     WHERE campaign_id = $1 AND account_id = $2 AND NOT (channel_id = ANY($3::uuid[]))`,
    [opts.campaignId, opts.accountId, ids],
  );
  const primary = items.find((item) => item.enabled !== false) ?? items[0];
  await pg.query(
    `UPDATE outreach_campaigns SET channel_id = $2, updated_at = NOW() WHERE id = $1 AND account_id = $3`,
    [opts.campaignId, primary.channelId, opts.accountId],
  );
  return listCampaignMailboxes(pg, opts);
}
