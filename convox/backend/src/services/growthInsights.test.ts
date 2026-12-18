import { describe, it, expect, vi } from 'vitest';
import { getGrowthInsights } from './growthInsights';

describe('growth insights', () => {
  it('aggregates pipeline, edits, step performance, AI tokens and safety caps', async () => {
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM workspace_settings')) return { rows: [{ value: { dailySendLimit: 40, aiMode: 'ai' } }] };
        if (sql.includes('AS total_leads')) return { rows: [{ total_leads: 10, qualified: 6, approved: 4, contacted: 4, replied: 2, hot: 1, unsubscribed: 1, rejected: 2 }] };
        if (sql.includes('COALESCE(SUM(COALESCE(d.edit_count, 0)), 0)')) return { rows: [{ total: 9, sent: 4, approved: 2, edited: 3, total_edits: 5 }] };
        if (sql.includes('WITH first_sent AS')) return { rows: [{ step: 1, leads_contacted: 4, replied: 2, hot: 1, unsubscribed: 1 }] };
        if (sql.includes('AND l.status = \'replied\'')) return { rows: [{ id: 'l1', company_name: 'Harbor Physio', contact_name: 'Maya', is_hot: true, last_reply_at: '2026-12-18T00:00:00Z', first_subject: 'Quick idea' }] };
        if (sql.includes('feature = \'outreach_agent\'')) return { rows: [{ calls: 5, token_calls: 2, fallback_calls: 3, error_calls: 0, prompt_tokens: 1200, completion_tokens: 600, total_tokens: 1800, credits_used: 2 }] };
        if (sql.includes('FROM ai_credit_usage')) return { rows: [{ credits_used: 14 }] };
        if (sql.includes('FROM outreach_suppressions')) return { rows: [{ count: 2 }] };
        if (sql.includes("INTERVAL '24 hours'")) return { rows: [{ count: 3 }] };
        return { rows: [] };
      }),
    };
    const res = await getGrowthInsights(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', limits: { aiCredits: 300 } });
    expect(res.pipeline).toMatchObject({ contacted: 4, replied: 2, reply_rate: 0.5, hot_rate: 0.25, unsubscribe_rate: 0.25 });
    expect(res.drafts).toMatchObject({ sent: 4, edited: 3, total_edits: 5, edit_rate: 0.333 });
    expect(res.steps[0]).toMatchObject({ step: 1, replied: 2 });
    expect(res.recent_replies[0].company_name).toBe('Harbor Physio');
    expect(res.ai).toMatchObject({ calls: 5, total_tokens: 1800, credits_used: 14, credits_limit: 300 });
    expect(res.safety).toEqual({ suppressed: 2, sent_last_24h: 3, daily_send_limit: 40 });
  });

  it('reports unlimited credits as null', async () => {
    const pg = { query: vi.fn(async () => ({ rows: [] })) };
    const res = await getGrowthInsights(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', limits: { aiCredits: Infinity } });
    expect(res.ai.credits_limit).toBeNull();
    expect(res.pipeline.contacted).toBe(0);
    expect(res.pipeline.reply_rate).toBe(0);
  });
});
