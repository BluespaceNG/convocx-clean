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
  splitPercent: number;
  winner: AbVariant | null;
}

export function normalizeCampaignAb(raw: Record<string, unknown>): CampaignAbConfig {
  const subject = typeof raw.ab_subject_b === 'string' ? raw.ab_subject_b.trim().slice(0, 250) : '';
  const body = typeof raw.ab_body_b === 'string' ? raw.ab_body_b.trim().slice(0, 12000) : '';
  const winner = raw.ab_winner === 'A' || raw.ab_winner === 'B' ? raw.ab_winner : null;
  return {
    enabled: raw.ab_test_enabled === true,
    subjectB: subject || null,
    bodyB: body || null,
    splitPercent: normalizeAbSplit(raw.ab_split_percent),
    winner,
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
