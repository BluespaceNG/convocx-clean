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
    reply_rate: number;
    hot_rate: number;
    unsubscribe_rate: number;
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
  const [pipelineRes, draftRes, stepsRes, repliesRes, aiRes, creditsRes, suppressedRes, sentWindowRes] = await Promise.all([
    pg.query<Record<string, number>>(
      `SELECT
         COUNT(*)::int AS total_leads,
         COUNT(*) FILTER (WHERE status IN ('qualified','approved','contacted','replied'))::int AS qualified,
         COUNT(*) FILTER (WHERE status IN ('approved','contacted','replied'))::int AS approved,
         COUNT(*) FILTER (WHERE status IN ('contacted','replied'))::int AS contacted,
         COUNT(*) FILTER (WHERE status = 'replied')::int AS replied,
         COUNT(*) FILTER (WHERE is_hot = true)::int AS hot,
         COUNT(*) FILTER (WHERE status = 'unsubscribed')::int AS unsubscribed,
         COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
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
    pg.query<{ step: number; leads_contacted: number; replied: number; hot: number; unsubscribed: number }>(
      `WITH first_sent AS (
         SELECT lead_id, MIN(step) AS step
         FROM outreach_drafts WHERE status = 'sent'
         GROUP BY lead_id
       )
       SELECT fs.step,
              COUNT(*)::int AS leads_contacted,
              COUNT(*) FILTER (WHERE l.status = 'replied')::int AS replied,
              COUNT(*) FILTER (WHERE l.is_hot = true)::int AS hot,
              COUNT(*) FILTER (WHERE l.status = 'unsubscribed')::int AS unsubscribed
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
  ]);

  const p = pipelineRes.rows[0] ?? {};
  const contacted = Number(p.contacted ?? 0);
  const replied = Number(p.replied ?? 0);
  const hot = Number(p.hot ?? 0);
  const unsubscribed = Number(p.unsubscribed ?? 0);
  const d = draftRes.rows[0] ?? {};
  const draftsEdited = Number(d.edited ?? 0);
  const draftsTotal = Number(d.total ?? 0);
  const ai = aiRes.rows[0] ?? {};
  const creditsLimit = Number.isFinite(opts.limits.aiCredits) ? opts.limits.aiCredits : null;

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
      reply_rate: ratio(replied, contacted),
      hot_rate: ratio(hot, contacted),
      unsubscribe_rate: ratio(unsubscribed, contacted),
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
