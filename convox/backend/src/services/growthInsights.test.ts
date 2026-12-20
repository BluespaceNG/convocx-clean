import { describe, it, expect, vi } from 'vitest';
import { getGrowthInsights } from './growthInsights';

describe('growth insights', () => {
  it('aggregates pipeline, edits, step performance, AI tokens and safety caps', async () => {
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM workspace_settings')) return { rows: [{ value: { dailySendLimit: 40, aiMode: 'ai' } }] };
        if (sql.includes('l.ab_variant AS variant')) return { rows: [
          { campaign_id: 'camp-1', campaign_name: 'Dental groups', ab_test_enabled: true, ab_subject_b: 'Alt subject', ab_body_b: null, ab_winner: null, variant: 'A', leads: 12, sent: 12, replied: 4, hot: 1, bounced: 0 },
          { campaign_id: 'camp-1', campaign_name: 'Dental groups', ab_test_enabled: true, ab_subject_b: 'Alt subject', ab_body_b: null, ab_winner: null, variant: 'B', leads: 12, sent: 12, replied: 2, hot: 0, bounced: 1 },
        ] };
        if (sql.includes('AS total_leads')) return { rows: [{ total_leads: 10, qualified: 6, approved: 4, contacted: 4, replied: 2, hot: 1, unsubscribed: 1, rejected: 2, bounced: 1, soft_bounced: 1 }] };
        if (sql.includes('COALESCE(SUM(COALESCE(d.edit_count, 0)), 0)')) return { rows: [{ total: 9, sent: 4, approved: 2, edited: 3, total_edits: 5 }] };
        if (sql.includes('WITH first_sent AS')) return { rows: [{ step: 1, leads_contacted: 4, replied: 2, hot: 1, unsubscribed: 1, bounced: 1 }] };
        if (sql.includes('GROUP BY d.channel_id')) return { rows: [{ channel_id: 'ch-1', channel_name: 'hello@acme.com', sent_7d: 6, sent_30d: 20, replied_30d: 5, bounced_30d: 1 }] };
        if (sql.includes('AND l.status = \'replied\'')) return { rows: [{ id: 'l1', company_name: 'Harbor Physio', contact_name: 'Maya', is_hot: true, last_reply_at: '2026-12-18T00:00:00Z', first_subject: 'Quick idea' }] };
        if (sql.includes('feature = \'outreach_agent\'')) return { rows: [{ calls: 5, token_calls: 2, fallback_calls: 3, error_calls: 0, prompt_tokens: 1200, completion_tokens: 600, total_tokens: 1800, credits_used: 2 }] };
        if (sql.includes('FROM ai_credit_usage')) return { rows: [{ credits_used: 14 }] };
        if (sql.includes('FROM outreach_suppressions')) return { rows: [{ count: 2 }] };
        if (sql.includes("INTERVAL '24 hours'")) return { rows: [{ count: 3 }] };

        if (sql.includes('bounced_at IS NOT NULL')) return { rows: [{ id: 'l9', company_name: 'Hostlag', contact_email: 'support@hostlag.com', bounce_type: 'hard', bounce_note: 'Hard bounce: 550 User unknown', bounced_at: '2026-12-19T00:00:00Z' }] };
        if (sql.includes('JOIN outreach_campaigns c')) return { rows: [{ campaign_id: 'camp-1', campaign_name: 'Dental groups', reached: 4, replied: 2, hard_bounced: 1, soft_bounced: 0 }] };
        if (sql.includes('AS sent_7d') && sql.includes('FROM outreach_leads l')) return { rows: [{ sent_7d: 6, sent_30d: 24, replied_30d: 6, bounced_30d: 1 }] };
        if (sql.includes('WITH days AS')) return { rows: [{ day: '2026-12-19', sent: 4, replied: 2, bounced: 1 }] };
        if (sql.includes("GROUP BY 1") && sql.includes("split_part(contact_email")) return { rows: [{ domain: 'harbor.example', reached: 4, replied: 2, bounced: 1 }] };
        return { rows: [] };
      }),
    };
    const res = await getGrowthInsights(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', limits: { aiCredits: 300 } });
    expect(res.pipeline).toMatchObject({ contacted: 4, replied: 2, reply_rate: 0.5, hot_rate: 0.25, unsubscribe_rate: 0.25, bounced: 1, soft_bounced: 1, bounce_rate: 0.5 });
    expect(res.deliverability).toMatchObject({ sent: 4, hard_bounced: 1, soft_bounced: 1, bounce_rate: 0.5, hard_bounce_rate: 0.25 });
    expect(res.ab_test.variants[0]).toMatchObject({ variant: 'A', sent: 12, replied: 4, reply_rate: 0.333, bounce_rate: 0 });
    expect(res.ab_test.variants[1]).toMatchObject({ variant: 'B', sent: 12, replied: 2, reply_rate: 0.167, bounced: 1, bounce_rate: 0.083 });
    expect(res.ab_test.campaigns[0]).toMatchObject({ campaign_id: 'camp-1', campaign_name: 'Dental groups', suggested_winner: 'A', can_apply_winner: true });
    expect(res.deliverability.windows).toEqual({ sent_7d: 6, sent_30d: 24, replied_30d: 6, bounced_30d: 1, bounce_rate_30d: 0.042, reply_rate_30d: 0.25 });
    expect(res.deliverability.by_mailbox[0]).toMatchObject({ channel_name: 'hello@acme.com', sent_7d: 6, sent_30d: 20, bounce_rate_30d: 0.05 });
    expect(res.deliverability.daily[0]).toEqual({ day: '2026-12-19', sent: 4, replied: 2, bounced: 1 });
    expect(res.deliverability.by_domain[0]).toMatchObject({ domain: 'harbor.example', reached: 4, replied: 2, bounced: 1, reply_rate: 0.5, bounce_rate: 0.25 });
    expect(res.deliverability.by_campaign[0]).toMatchObject({ campaign_name: 'Dental groups', reached: 4, replied: 2, hard_bounced: 1, bounce_rate: 0.25 });
    expect(res.deliverability.recent_bounces[0]).toMatchObject({ company_name: 'Hostlag', bounce_type: 'hard' });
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
