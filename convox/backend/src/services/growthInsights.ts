/**
 * Growth Agent Phase 2 — learning & transparency insights.
 *
 * Aggregates the feedback loop the agent actually uses:
 *  - pipeline outcomes (contacted → replied/hot/unsubscribed),
 *  - human edits to drafts (original vs edited provenance),
 *  - step-level performance (which first-email step got replies),
 *  - AI usage / tokens / credits for this workspace (from the AI ledger),
 *  - safety counters (suppression list + rolling 24h send volume vs cap).
 *
 * Nothing here trains a model or spends tokens; it powers the Insights tab
 * and shows exactly how the agent is learning from human behavior.
 */
import type { Db } from './conversations';
import { currentAiMonth } from './aiCredits';
import { loadGrowthPlaybook } from './growthPlaybook';
import { AB_MIN_SAMPLE, pickWinner, type AbVariantStats } from './growthAbTests';

export interface GrowthInsightsInputLimits {
  aiCredits: number;
}

function ratio(part: number, whole: number): number {
  if (!whole) return 0;
  return Math.round((part / whole) * 1000) / 1000;
}

export interface GrowthInsights {
  pipeline: {
    total_leads: number;
    qualified: number;
    approved: number;
    contacted: number;
    replied: number;
    hot: number;
    unsubscribed: number;
    rejected: number;
    bounced: number;
    soft_bounced: number;
    reply_rate: number;
    hot_rate: number;
    unsubscribe_rate: number;
    bounce_rate: number;
  };
  ab_test: {
    min_sample: number;
    variants: AbVariantStats[];
    campaigns: Array<{
      campaign_id: string;
      campaign_name: string;
      enabled: boolean;
      subject_b: string | null;
      has_body_b: boolean;
      winner: 'A' | 'B' | null;
      suggested_winner: 'A' | 'B' | null;
      can_apply_winner: boolean;
      variants: AbVariantStats[];
    }>;
  };
  deliverability: {
    sent: number;
    hard_bounced: number;
    soft_bounced: number;
    bounce_rate: number;
    hard_bounce_rate: number;
    windows: {
      sent_7d: number;
      sent_30d: number;
      replied_30d: number;
      bounced_30d: number;
      bounce_rate_30d: number;
      reply_rate_30d: number;
    };
    by_mailbox: Array<{
      channel_id: string;
      channel_name: string;
      sent_7d: number;
      sent_30d: number;
      replied_30d: number;
      bounced_30d: number;
      reply_rate_30d: number;
      bounce_rate_30d: number;
    }>;
    daily: Array<{ day: string; sent: number; replied: number; bounced: number }>;
    by_domain: Array<{
      domain: string;
      reached: number;
      replied: number;
      bounced: number;
      reply_rate: number;
      bounce_rate: number;
    }>;
    by_campaign: Array<{
      campaign_id: string;
      campaign_name: string;
      reached: number;
      replied: number;
      reply_rate: number;
      hard_bounced: number;
      soft_bounced: number;
      bounce_rate: number;
    }>;
    recent_bounces: Array<{
      id: string;
      company_name: string;
      contact_email: string | null;
      bounce_type: 'hard' | 'soft' | null;
      bounce_note: string | null;
      bounced_at: string | null;
    }>;
  };
  drafts: {
    total: number;
    sent: number;
    approved: number;
    edited: number;
    total_edits: number;
    edit_rate: number;
  };
  steps: Array<{
    step: number;
    leads_contacted: number;
    replied: number;
    hot: number;
    unsubscribed: number;
    bounced: number;
  }>;
  recent_replies: Array<{
    id: string;
    company_name: string;
    contact_name: string | null;
    is_hot: boolean;
    last_reply_at: string | null;
    first_subject: string | null;
  }>;
  ai: {
    calls: number;
    token_calls: number;
    fallback_calls: number;
    error_calls: number;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    credits_used: number;
    credits_limit: number | null;
  };
  safety: {
    suppressed: number;
    sent_last_24h: number;
    daily_send_limit: number;
  };
  generated_at: string;
}

export async function getGrowthInsights(
  pg: Db,
  opts: {
    accountId: string;
    workspaceId: string | null;
    limits: GrowthInsightsInputLimits;
  },
): Promise<GrowthInsights> {
  const { accountId, workspaceId } = opts;
  const playbook = await loadGrowthPlaybook(pg, workspaceId);
  const score = workspaceId ?? null;
  const [pipelineRes, draftRes, stepsRes, repliesRes, aiRes, creditsRes, suppressedRes, sentWindowRes, campaignsRes, bouncesRes, abRes, windowRes, mailboxRes, dailyRes, domainRes] = await Promise.all([
    pg.query<Record<string, number>>(
      `SELECT
         COUNT(*)::int AS total_leads,
         COUNT(*) FILTER (WHERE status IN ('qualified','approved','contacted','replied','bounced'))::int AS qualified,
         COUNT(*) FILTER (WHERE status IN ('approved','contacted','replied','bounced'))::int AS approved,
         COUNT(*) FILTER (WHERE status IN ('contacted','replied','bounced'))::int AS contacted,
         COUNT(*) FILTER (WHERE status = 'replied')::int AS replied,
         COUNT(*) FILTER (WHERE is_hot = true)::int AS hot,
         COUNT(*) FILTER (WHERE status = 'unsubscribed')::int AS unsubscribed,
         COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected,
         COUNT(*) FILTER (WHERE status = 'bounced')::int AS bounced,
         COUNT(*) FILTER (WHERE bounce_type = 'soft' AND status <> 'bounced')::int AS soft_bounced
       FROM outreach_leads
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid`,
      [accountId, score],
    ),
    pg.query<Record<string, number>>(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE d.status = 'sent')::int AS sent,
         COUNT(*) FILTER (WHERE d.status = 'approved')::int AS approved,
         COUNT(*) FILTER (WHERE COALESCE(d.edit_count, 0) > 0)::int AS edited,
         COALESCE(SUM(COALESCE(d.edit_count, 0)), 0)::int AS total_edits
       FROM outreach_drafts d JOIN outreach_leads l ON l.id = d.lead_id
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid`,
      [accountId, score],
    ),
    pg.query<{ step: number; leads_contacted: number; replied: number; hot: number; unsubscribed: number; bounced: number }>(
      `WITH first_sent AS (
         SELECT lead_id, MIN(step) AS step
         FROM outreach_drafts WHERE status = 'sent'
         GROUP BY lead_id
       )
       SELECT fs.step,
              COUNT(*)::int AS leads_contacted,
              COUNT(*) FILTER (WHERE l.status = 'replied')::int AS replied,
              COUNT(*) FILTER (WHERE l.is_hot = true)::int AS hot,
              COUNT(*) FILTER (WHERE l.status = 'unsubscribed')::int AS unsubscribed,
              COUNT(*) FILTER (WHERE l.status = 'bounced')::int AS bounced
       FROM first_sent fs JOIN outreach_leads l ON l.id = fs.lead_id
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
       GROUP BY fs.step ORDER BY fs.step ASC`,
      [accountId, score],
    ),
    pg.query<{ id: string; company_name: string; contact_name: string | null; is_hot: boolean; last_reply_at: string | null; first_subject: string | null }>(
      `SELECT l.id, l.company_name, l.contact_name, l.is_hot, l.last_reply_at,
              (SELECT d.subject FROM outreach_drafts d
               WHERE d.lead_id = l.id AND d.status = 'sent'
               ORDER BY d.step ASC LIMIT 1) AS first_subject
       FROM outreach_leads l
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND l.status = 'replied'
       ORDER BY l.is_hot DESC, l.last_reply_at DESC NULLS LAST
       LIMIT 5`,
      [accountId, score],
    ),
    pg.query<Record<string, number>>(
      `SELECT
         COUNT(*)::int AS calls,
         COUNT(*) FILTER (WHERE mode = 'token')::int AS token_calls,
         COUNT(*) FILTER (WHERE mode IN ('rules','fallback'))::int AS fallback_calls,
         COUNT(*) FILTER (WHERE mode = 'error')::int AS error_calls,
         COALESCE(SUM(prompt_tokens), 0)::int AS prompt_tokens,
         COALESCE(SUM(completion_tokens), 0)::int AS completion_tokens,
         COALESCE(SUM(total_tokens), 0)::int AS total_tokens,
         COALESCE(SUM(credits_used), 0)::int AS credits_used
       FROM ai_usage_ledger
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND feature = 'outreach_agent' AND created_at >= date_trunc('month', NOW())`,
      [accountId, score],
    ),
    workspaceId
      ? pg.query<{ credits_used: number }>(
        'SELECT credits_used FROM ai_credit_usage WHERE workspace_id = $1 AND month = $2 LIMIT 1',
        [workspaceId, currentAiMonth()],
      )
      : Promise.resolve({ rows: [] as Array<{ credits_used: number }> }),
    pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM outreach_suppressions
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid`,
      [accountId, score],
    ),
    pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM outreach_drafts d JOIN outreach_leads l ON l.id = d.lead_id
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND d.status = 'sent' AND d.sent_at >= NOW() - INTERVAL '24 hours'`,
      [accountId, score],
    ),
    pg.query<{
      campaign_id: string; campaign_name: string; reached: number; replied: number;
      hard_bounced: number; soft_bounced: number;
    }>(
      `SELECT c.id AS campaign_id, c.name AS campaign_name,
              COUNT(*) FILTER (WHERE l.status IN ('contacted','replied','bounced'))::int AS reached,
              COUNT(*) FILTER (WHERE l.status = 'replied')::int AS replied,
              COUNT(*) FILTER (WHERE l.status = 'bounced')::int AS hard_bounced,
              COUNT(*) FILTER (WHERE l.bounce_type = 'soft' AND l.status <> 'bounced')::int AS soft_bounced
       FROM outreach_leads l JOIN outreach_campaigns c ON c.id = l.campaign_id
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
       GROUP BY c.id, c.name, c.updated_at
       HAVING COUNT(*) FILTER (WHERE l.status IN ('contacted','replied','bounced')) > 0
          OR COUNT(*) FILTER (WHERE l.bounce_type = 'soft') > 0
       ORDER BY c.updated_at DESC
       LIMIT 20`,
      [accountId, score],
    ),
    pg.query<{
      id: string; company_name: string; contact_email: string | null;
      bounce_type: string | null; bounce_note: string | null; bounced_at: string | null;
    }>(
      `SELECT id, company_name, contact_email, bounce_type, bounce_note, bounced_at
       FROM outreach_leads
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND bounced_at IS NOT NULL
       ORDER BY bounced_at DESC NULLS LAST
       LIMIT 5`,
      [accountId, score],
    ),
    pg.query<{
      campaign_id: string; campaign_name: string; ab_test_enabled: boolean; ab_subject_b: string | null;
      ab_body_b: string | null; ab_winner: string | null; variant: string; leads: number;
      sent: number; replied: number; hot: number; bounced: number;
    }>(
      `SELECT l.campaign_id, c.name AS campaign_name, c.ab_test_enabled, c.ab_subject_b, c.ab_body_b, c.ab_winner,
              l.ab_variant AS variant,
              COUNT(*)::int AS leads,
              COUNT(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM outreach_drafts d WHERE d.lead_id = l.id AND d.status = 'sent'
              ))::int AS sent,
              COUNT(*) FILTER (WHERE l.status = 'replied')::int AS replied,
              COUNT(*) FILTER (WHERE l.is_hot = TRUE)::int AS hot,
              COUNT(*) FILTER (WHERE l.status = 'bounced')::int AS bounced
       FROM outreach_leads l JOIN outreach_campaigns c ON c.id = l.campaign_id
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND l.ab_variant IN ('A', 'B')
       GROUP BY l.campaign_id, c.name, c.ab_test_enabled, c.ab_subject_b, c.ab_body_b, c.ab_winner, l.ab_variant
       ORDER BY c.name ASC, l.ab_variant ASC`,
      [accountId, score],
    ),
    pg.query<{ sent_7d: number; sent_30d: number; replied_30d: number; bounced_30d: number }>(
      `SELECT
         COUNT(DISTINCT d.lead_id) FILTER (WHERE d.status = 'sent' AND d.sent_at >= NOW() - INTERVAL '7 days')::int AS sent_7d,
         COUNT(DISTINCT d.lead_id) FILTER (WHERE d.status = 'sent' AND d.sent_at >= NOW() - INTERVAL '30 days')::int AS sent_30d,
         COUNT(DISTINCT l.id) FILTER (WHERE l.status = 'replied' AND l.last_reply_at >= NOW() - INTERVAL '30 days')::int AS replied_30d,
         COUNT(DISTINCT l.id) FILTER (WHERE l.status = 'bounced' AND l.bounced_at >= NOW() - INTERVAL '30 days')::int AS bounced_30d
       FROM outreach_leads l
       LEFT JOIN outreach_drafts d ON d.lead_id = l.id
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid`,
      [accountId, score],
    ),
    pg.query<{
      channel_id: string; channel_name: string; sent_7d: number; sent_30d: number;
      replied_30d: number; bounced_30d: number;
    }>(
      `SELECT d.channel_id, COALESCE(ch.name, 'Unknown mailbox') AS channel_name,
              COUNT(DISTINCT d.lead_id) FILTER (WHERE d.status = 'sent' AND d.sent_at >= NOW() - INTERVAL '7 days')::int AS sent_7d,
              COUNT(DISTINCT d.lead_id) FILTER (WHERE d.status = 'sent' AND d.sent_at >= NOW() - INTERVAL '30 days')::int AS sent_30d,
              COUNT(DISTINCT d.lead_id) FILTER (WHERE d.status = 'sent' AND l.status = 'replied' AND d.sent_at >= NOW() - INTERVAL '30 days')::int AS replied_30d,
              COUNT(DISTINCT d.lead_id) FILTER (WHERE d.status = 'sent' AND l.status = 'bounced' AND d.sent_at >= NOW() - INTERVAL '30 days')::int AS bounced_30d
       FROM outreach_drafts d
       JOIN outreach_leads l ON l.id = d.lead_id
       LEFT JOIN channels ch ON ch.id = d.channel_id
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND d.channel_id IS NOT NULL AND d.status = 'sent'
         AND d.sent_at >= NOW() - INTERVAL '30 days'
       GROUP BY d.channel_id, ch.name
       ORDER BY sent_30d DESC
       LIMIT 15`,
      [accountId, score],
    ),
    pg.query<{ day: string; sent: number; replied: number; bounced: number }>(
      `WITH days AS (
         SELECT generate_series(CURRENT_DATE - INTERVAL '13 days', CURRENT_DATE, INTERVAL '1 day')::date AS day
       ), sent AS (
         SELECT d.sent_at::date AS day, COUNT(DISTINCT d.lead_id)::int AS sent
         FROM outreach_drafts d JOIN outreach_leads l ON l.id = d.lead_id
         WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
           AND d.status = 'sent' AND d.sent_at >= CURRENT_DATE - INTERVAL '13 days'
         GROUP BY d.sent_at::date
       ), replied AS (
         SELECT last_reply_at::date AS day, COUNT(*)::int AS replied
         FROM outreach_leads
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
           AND status = 'replied' AND last_reply_at >= CURRENT_DATE - INTERVAL '13 days'
         GROUP BY last_reply_at::date
       ), bounced AS (
         SELECT bounced_at::date AS day, COUNT(*)::int AS bounced
         FROM outreach_leads
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
           AND status = 'bounced' AND bounced_at >= CURRENT_DATE - INTERVAL '13 days'
         GROUP BY bounced_at::date
       )
       SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
              COALESCE(sent.sent, 0)::int AS sent,
              COALESCE(replied.replied, 0)::int AS replied,
              COALESCE(bounced.bounced, 0)::int AS bounced
       FROM days
       LEFT JOIN sent ON sent.day = days.day
       LEFT JOIN replied ON replied.day = days.day
       LEFT JOIN bounced ON bounced.day = days.day
       ORDER BY days.day ASC`,
      [accountId, score],
    ),
    pg.query<{ domain: string; reached: number; replied: number; bounced: number }>(
      `SELECT lower(split_part(contact_email, '@', 2)) AS domain,
              COUNT(*) FILTER (WHERE status IN ('contacted','replied','bounced'))::int AS reached,
              COUNT(*) FILTER (WHERE status = 'replied')::int AS replied,
              COUNT(*) FILTER (WHERE status = 'bounced')::int AS bounced
       FROM outreach_leads
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND contact_email IS NOT NULL AND contact_email <> ''
         AND status IN ('contacted', 'replied', 'bounced')
       GROUP BY 1
       ORDER BY reached DESC, domain ASC
       LIMIT 15`,
      [accountId, score],
    ),
  ]);

  const p = pipelineRes.rows[0] ?? {};
  const contacted = Number(p.contacted ?? 0);
  const replied = Number(p.replied ?? 0);
  const hot = Number(p.hot ?? 0);
  const unsubscribed = Number(p.unsubscribed ?? 0);
  const hardBounced = Number(p.bounced ?? 0);
  const softBounced = Number(p.soft_bounced ?? 0);
  const totalBounced = hardBounced + softBounced;
  const d = draftRes.rows[0] ?? {};
  const draftsEdited = Number(d.edited ?? 0);
  const draftsTotal = Number(d.total ?? 0);
  const ai = aiRes.rows[0] ?? {};
  const creditsLimit = Number.isFinite(opts.limits.aiCredits) ? opts.limits.aiCredits : null;
  const mapVariant = (row: { variant: string; leads: number; sent: number; replied: number; hot: number; bounced: number }): AbVariantStats => {
    const variant = row.variant === 'B' ? 'B' : 'A';
    const sent = Number(row.sent ?? 0);
    const replied = Number(row.replied ?? 0);
    const bounced = Number(row.bounced ?? 0);
    return {
      variant, leads: Number(row.leads ?? 0), sent, replied, hot: Number(row.hot ?? 0), bounced,
      reply_rate: ratio(replied, sent), bounce_rate: ratio(bounced, sent),
    };
  };
  const abCampaignMap = new Map<string, {
    campaign_id: string; campaign_name: string; enabled: boolean; subject_b: string | null;
    has_body_b: boolean; winner: 'A' | 'B' | null; variants: AbVariantStats[];
  }>();
  for (const row of abRes.rows) {
    let camp = abCampaignMap.get(row.campaign_id);
    if (!camp) {
      camp = {
        campaign_id: row.campaign_id,
        campaign_name: row.campaign_name,
        enabled: row.ab_test_enabled === true,
        subject_b: row.ab_subject_b ?? null,
        has_body_b: Boolean(row.ab_body_b && row.ab_body_b.trim()),
        winner: row.ab_winner === 'A' || row.ab_winner === 'B' ? row.ab_winner : null,
        variants: [],
      };
      abCampaignMap.set(row.campaign_id, camp);
    }
    camp.variants.push(mapVariant(row));
  }
  const abAggregate = new Map<'A' | 'B', AbVariantStats>();
  for (const row of abRes.rows) {
    const v = mapVariant(row);
    const existing = abAggregate.get(v.variant);
    if (!existing) { abAggregate.set(v.variant, { ...v }); continue; }
    existing.leads += v.leads; existing.sent += v.sent; existing.replied += v.replied;
    existing.hot += v.hot; existing.bounced += v.bounced;
    existing.reply_rate = ratio(existing.replied, existing.sent);
    existing.bounce_rate = ratio(existing.bounced, existing.sent);
  }
  const windowsRow = windowRes.rows[0] ?? { sent_7d: 0, sent_30d: 0, replied_30d: 0, bounced_30d: 0 };

  return {
    pipeline: {
      total_leads: Number(p.total_leads ?? 0),
      qualified: Number(p.qualified ?? 0),
      approved: Number(p.approved ?? 0),
      contacted,
      replied,
      hot,
      unsubscribed,
      rejected: Number(p.rejected ?? 0),
      bounced: hardBounced,
      soft_bounced: softBounced,
      reply_rate: ratio(replied, contacted),
      hot_rate: ratio(hot, contacted),
      unsubscribe_rate: ratio(unsubscribed, contacted),
      bounce_rate: ratio(totalBounced, contacted),
    },
    ab_test: {
      min_sample: AB_MIN_SAMPLE,
      variants: [...abAggregate.values()].sort((a, b) => a.variant.localeCompare(b.variant)),
      campaigns: [...abCampaignMap.values()].map((camp) => {
        const suggested = pickWinner(camp.variants, AB_MIN_SAMPLE);
        return {
          ...camp,
          variants: camp.variants.sort((a, b) => a.variant.localeCompare(b.variant)),
          suggested_winner: suggested,
          can_apply_winner: Boolean(suggested && suggested !== camp.winner),
        };
      }),
    },
    deliverability: {
      sent: Number(d.sent ?? 0),
      hard_bounced: hardBounced,
      soft_bounced: softBounced,
      bounce_rate: ratio(totalBounced, contacted),
      hard_bounce_rate: ratio(hardBounced, contacted),
      windows: {
        sent_7d: Number(windowsRow.sent_7d ?? 0),
        sent_30d: Number(windowsRow.sent_30d ?? 0),
        replied_30d: Number(windowsRow.replied_30d ?? 0),
        bounced_30d: Number(windowsRow.bounced_30d ?? 0),
        bounce_rate_30d: ratio(Number(windowsRow.bounced_30d ?? 0), Number(windowsRow.sent_30d ?? 0)),
        reply_rate_30d: ratio(Number(windowsRow.replied_30d ?? 0), Number(windowsRow.sent_30d ?? 0)),
      },
      by_mailbox: mailboxRes.rows.map((row) => {
        const sent = Number(row.sent_30d ?? 0);
        const replied = Number(row.replied_30d ?? 0);
        const bounced = Number(row.bounced_30d ?? 0);
        return {
          channel_id: row.channel_id,
          channel_name: row.channel_name,
          sent_7d: Number(row.sent_7d ?? 0),
          sent_30d: sent,
          replied_30d: replied,
          bounced_30d: bounced,
          reply_rate_30d: ratio(replied, sent),
          bounce_rate_30d: ratio(bounced, sent),
        };
      }),
      daily: dailyRes.rows.map((row) => ({
        day: row.day,
        sent: Number(row.sent ?? 0),
        replied: Number(row.replied ?? 0),
        bounced: Number(row.bounced ?? 0),
      })),
      by_domain: domainRes.rows.map((row) => {
        const reached = Number(row.reached ?? 0);
        const replied = Number(row.replied ?? 0);
        const bounced = Number(row.bounced ?? 0);
        return {
          domain: row.domain,
          reached,
          replied,
          bounced,
          reply_rate: ratio(replied, reached),
          bounce_rate: ratio(bounced, reached),
        };
      }),
      by_campaign: campaignsRes.rows.map((row) => {
        const reached = Number(row.reached ?? 0);
        const campaignReplies = Number(row.replied ?? 0);
        const campaignHard = Number(row.hard_bounced ?? 0);
        const campaignSoft = Number(row.soft_bounced ?? 0);
        return {
          campaign_id: row.campaign_id,
          campaign_name: row.campaign_name,
          reached,
          replied: campaignReplies,
          reply_rate: ratio(campaignReplies, reached),
          hard_bounced: campaignHard,
          soft_bounced: campaignSoft,
          bounce_rate: ratio(campaignHard + campaignSoft, reached),
        };
      }),
      recent_bounces: bouncesRes.rows.map((row) => ({
        id: row.id,
        company_name: row.company_name,
        contact_email: row.contact_email,
        bounce_type: row.bounce_type === 'soft' ? 'soft' : row.bounce_type === 'hard' ? 'hard' : null,
        bounce_note: row.bounce_note,
        bounced_at: row.bounced_at,
      })),
    },
    drafts: {
      total: draftsTotal,
      sent: Number(d.sent ?? 0),
      approved: Number(d.approved ?? 0),
      edited: draftsEdited,
      total_edits: Number(d.total_edits ?? 0),
      edit_rate: ratio(draftsEdited, draftsTotal),
    },
    steps: stepsRes.rows.map((row) => ({
      step: Number(row.step),
      leads_contacted: Number(row.leads_contacted ?? 0),
      replied: Number(row.replied ?? 0),
      hot: Number(row.hot ?? 0),
      unsubscribed: Number(row.unsubscribed ?? 0),
      bounced: Number(row.bounced ?? 0),
    })),
    recent_replies: repliesRes.rows,
    ai: {
      calls: Number(ai.calls ?? 0),
      token_calls: Number(ai.token_calls ?? 0),
      fallback_calls: Number(ai.fallback_calls ?? 0),
      error_calls: Number(ai.error_calls ?? 0),
      prompt_tokens: Number(ai.prompt_tokens ?? 0),
      completion_tokens: Number(ai.completion_tokens ?? 0),
      total_tokens: Number(ai.total_tokens ?? 0),
      credits_used: Number(creditsRes.rows[0]?.credits_used ?? ai.credits_used ?? 0),
      credits_limit: creditsLimit,
    },
    safety: {
      suppressed: Number(suppressedRes.rows[0]?.count ?? 0),
      sent_last_24h: Number(sentWindowRes.rows[0]?.count ?? 0),
      daily_send_limit: playbook.dailySendLimit,
    },
    generated_at: new Date().toISOString(),
  };
}
