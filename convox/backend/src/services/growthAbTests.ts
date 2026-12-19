/**
 * Growth A/B Email 1 tests (subject + optional body).
 *
 * Leads get a stable variant (A or B) from a hash of their id and the campaign
 * split. Variant B uses the campaign's alternate subject and optional body;
 * every draft keeps the base A subject in ab_subject_a so disabling/changing
 * the subject test can restore unedited drafts. A campaign can apply a winning
 * variant; future leads/drafts then use that variant.
 */
import crypto from 'crypto';
import type { Db } from './conversations';

export type AbVariant = 'A' | 'B';
export const AB_MIN_SAMPLE = 10;

export function normalizeAbSplit(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 50;
  return Math.max(5, Math.min(95, Math.round(n)));
}

export function assignAbVariant(leadId: string, splitPercent: number): AbVariant {
  const split = normalizeAbSplit(splitPercent);
  const hash = crypto.createHash('sha256').update(String(leadId)).digest();
  const bucket = hash.readUInt32BE(0) % 100;
  return bucket < split ? 'B' : 'A';
}

export interface CampaignAbConfig {
  enabled: boolean;
  subjectB: string | null;
  bodyB: string | null;
  followupSubjectB: string | null;
  followupBodyB: string | null;
  followup2SubjectB: string | null;
  followup2BodyB: string | null;
  splitPercent: number;
  winner: AbVariant | null;
  autoWinner: boolean;
}

export function normalizeCampaignAb(raw: Record<string, unknown>): CampaignAbConfig {
  const subject = typeof raw.ab_subject_b === 'string' ? raw.ab_subject_b.trim().slice(0, 250) : '';
  const body = typeof raw.ab_body_b === 'string' ? raw.ab_body_b.trim().slice(0, 12000) : '';
  const followSubject = typeof raw.ab_followup_subject_b === 'string' ? raw.ab_followup_subject_b.trim().slice(0, 250) : '';
  const followBody = typeof raw.ab_followup_body_b === 'string' ? raw.ab_followup_body_b.trim().slice(0, 12000) : '';
  const follow2Subject = typeof raw.ab_followup2_subject_b === 'string' ? raw.ab_followup2_subject_b.trim().slice(0, 250) : '';
  const follow2Body = typeof raw.ab_followup2_body_b === 'string' ? raw.ab_followup2_body_b.trim().slice(0, 12000) : '';
  const winner = raw.ab_winner === 'A' || raw.ab_winner === 'B' ? raw.ab_winner : null;
  return {
    enabled: raw.ab_test_enabled === true,
    subjectB: subject || null,
    bodyB: body || null,
    followupSubjectB: followSubject || null,
    followupBodyB: followBody || null,
    followup2SubjectB: follow2Subject || null,
    followup2BodyB: follow2Body || null,
    splitPercent: normalizeAbSplit(raw.ab_split_percent),
    winner,
    autoWinner: raw.ab_auto_winner !== false,
  };
}

export interface AbVariantStats {
  variant: 'A' | 'B';
  leads: number;
  sent: number;
  replied: number;
  hot: number;
  bounced: number;
  reply_rate: number;
  bounce_rate: number;
}

export function pickWinner(variants: AbVariantStats[], minSample = AB_MIN_SAMPLE): 'A' | 'B' | null {
  const byVariant = new Map(variants.map((v) => [v.variant, v]));
  const a = byVariant.get('A');
  const b = byVariant.get('B');
  if (!a || !b) return null;
  if (a.sent < minSample || b.sent < minSample) return null;
  if (a.reply_rate !== b.reply_rate) return a.reply_rate > b.reply_rate ? 'A' : 'B';
  if (a.bounce_rate !== b.bounce_rate) return a.bounce_rate < b.bounce_rate ? 'A' : 'B';
  if (a.sent !== b.sent) return a.sent > b.sent ? 'A' : 'B';
  return 'A';
}

/** Apply A/B variants + Email 1 subject updates to a campaign's leads/drafts. */
export async function syncCampaignAbTest(
  pg: Db,
  opts: { accountId: string; campaignId: string; config: CampaignAbConfig },
): Promise<{ assigned: number; draftsUpdated: number }> {
  const { accountId, campaignId, config } = opts;
  const enabled = config.enabled && Boolean(config.subjectB);
  const winner = enabled ? config.winner : null;
  let assigned = 0;
  if (enabled) {
    const { rows } = await pg.query<{ id: string; ab_variant: string | null }>(
      `SELECT id, ab_variant FROM outreach_leads WHERE campaign_id = $1 AND account_id = $2`,
      [campaignId, accountId],
    );
    for (const lead of rows) {
      if (lead.ab_variant === 'A' || lead.ab_variant === 'B') continue;
      const variant = winner ?? assignAbVariant(lead.id, config.splitPercent);
      await pg.query('UPDATE outreach_leads SET ab_variant = $2 WHERE id = $1 AND account_id = $3', [lead.id, variant, accountId]);
      assigned += 1;
    }
  }
  // Preserve the base A subject before any switch, then apply the current rule.
  await pg.query(
    `UPDATE outreach_drafts d
     SET ab_subject_a = COALESCE(d.ab_subject_a, d.subject)
     FROM outreach_leads l
     WHERE d.lead_id = l.id AND l.campaign_id = $1 AND l.account_id = $2
       AND d.step = 1 AND d.ab_subject_a IS NULL`,
    [campaignId, accountId],
  );
  const updated = await pg.query<{ id: string }>(
    `UPDATE outreach_drafts d
     SET subject = CASE
           WHEN $3::boolean AND l.ab_variant = 'B' THEN $4::text
           ELSE COALESCE(d.ab_subject_a, d.subject)
         END,
         updated_at = NOW()
     FROM outreach_leads l
     WHERE d.lead_id = l.id AND l.campaign_id = $1 AND l.account_id = $2
       AND d.step = 1 AND d.status IN ('draft', 'approved')
       AND COALESCE(d.edit_count, 0) = 0
       AND d.subject IS DISTINCT FROM CASE
           WHEN $3::boolean AND l.ab_variant = 'B' THEN $4::text
           ELSE COALESCE(d.ab_subject_a, d.subject)
         END
     RETURNING d.id`,
    [campaignId, accountId, enabled, config.subjectB ?? ''],
  ).catch(() => ({ rows: [] }));
  return { assigned, draftsUpdated: updated.rows.length };
}

export interface CampaignAbEvaluation {
  winner: 'A' | 'B' | null;
  applied: boolean;
  campaign: Record<string, unknown> | null;
  variants: AbVariantStats[];
}

export async function getCampaignAbStats(pg: Db, campaignId: string, accountId: string): Promise<AbVariantStats[]> {
  const ratio = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 1000 : 0);
  const { rows } = await pg.query<{ variant: string; leads: number; sent: number; replied: number; hot: number; bounced: number }>(
    `SELECT l.ab_variant AS variant,
            COUNT(*)::int AS leads,
            COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM outreach_drafts d WHERE d.lead_id = l.id AND d.status = 'sent'
            ))::int AS sent,
            COUNT(*) FILTER (WHERE l.status = 'replied')::int AS replied,
            COUNT(*) FILTER (WHERE l.is_hot = TRUE)::int AS hot,
            COUNT(*) FILTER (WHERE l.status = 'bounced')::int AS bounced
     FROM outreach_leads l
     WHERE l.campaign_id = $1 AND l.account_id = $2 AND l.ab_variant IN ('A', 'B')
     GROUP BY l.ab_variant ORDER BY l.ab_variant ASC`,
    [campaignId, accountId],
  );
  return rows.map((row) => {
    const variant = row.variant === 'B' ? 'B' : 'A';
    const sent = Number(row.sent ?? 0);
    const replied = Number(row.replied ?? 0);
    const bounced = Number(row.bounced ?? 0);
    return {
      variant, leads: Number(row.leads ?? 0), sent, replied, hot: Number(row.hot ?? 0), bounced,
      reply_rate: ratio(replied, sent), bounce_rate: ratio(bounced, sent),
    };
  });
}

export async function applyCampaignAbWinner(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; campaignId: string; userId?: string | null;
    minSample?: number; force?: boolean;
  },
): Promise<CampaignAbEvaluation> {
  const campRes = await pg.query<Record<string, unknown> & { id: string; name: string }>(
    `SELECT * FROM outreach_campaigns
     WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [opts.campaignId, opts.accountId, opts.workspaceId],
  );
  const camp = campRes.rows[0];
  if (!camp) throw new Error('Campaign not found');
  const ab = normalizeCampaignAb(camp);
  if (!opts.force && (!ab.enabled || !ab.autoWinner || ab.winner)) {
    return { winner: null, applied: false, campaign: camp, variants: [] };
  }
  const variants = await getCampaignAbStats(pg, camp.id, opts.accountId);
  const winner = pickWinner(variants, opts.minSample ?? AB_MIN_SAMPLE);
  if (!winner) return { winner: null, applied: false, campaign: camp, variants };
  if (winner === 'B' && !ab.subjectB) return { winner: null, applied: false, campaign: camp, variants };
  if (ab.winner === winner && !opts.force) return { winner, applied: false, campaign: camp, variants };
  const updated = await pg.query<Record<string, unknown>>(
    `UPDATE outreach_campaigns SET ab_winner = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [camp.id, winner],
  );
  await syncCampaignAbTest(pg, { accountId: opts.accountId, campaignId: camp.id, config: { ...ab, winner } }).catch(() => undefined);
  await pg.query(
    `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, actor_user_id, type, detail, metadata)
     VALUES ($1, $2, $3, $4, 'campaign.ab_winner_applied', $5, $6::jsonb)`,
    [
      opts.accountId, opts.workspaceId, camp.id, opts.userId ?? null,
      `Applied A/B winner variant ${winner} to future leads for ${camp.name}`.slice(0, 500),
      JSON.stringify({ winner, variants, minSample: opts.minSample ?? AB_MIN_SAMPLE, automatic: !opts.force }),
    ],
  ).catch(() => undefined);
  return { winner, applied: true, campaign: updated.rows[0] ?? { ...camp, ab_winner: winner }, variants };
}

/** Poller helper: automatically apply winners for campaigns that opted in. */
export async function processAutoAbWinners(
  pg: Db,
  opts: { limit?: number } = {},
): Promise<{ checked: number; applied: number }> {
  const limit = Math.max(1, Math.min(100, Number(opts.limit) || 25));
  const { rows } = await pg.query<{ id: string; account_id: string; workspace_id: string | null }>(
    `SELECT id, account_id, workspace_id FROM outreach_campaigns
     WHERE ab_test_enabled = TRUE AND ab_auto_winner = TRUE AND ab_winner IS NULL
     ORDER BY updated_at ASC LIMIT $1`,
    [limit],
  );
  let applied = 0;
  for (const row of rows) {
    try {
      const result = await applyCampaignAbWinner(pg, {
        accountId: row.account_id, workspaceId: row.workspace_id, campaignId: row.id, force: false,
      });
      if (result.applied) applied += 1;
    } catch { /* keep polling next cycle */ }
  }
  return { checked: rows.length, applied };
}
