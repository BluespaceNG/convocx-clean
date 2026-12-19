import { describe, it, expect, vi } from 'vitest';
import { AB_MIN_SAMPLE, applyCampaignAbWinner, assignAbVariant, normalizeAbSplit, normalizeCampaignAb, pickWinner, processAutoAbWinners, syncCampaignAbTest } from './growthAbTests';

describe('Growth A/B subject tests', () => {
  it('assigns stable A/B variants from lead id and clamps split percentages', () => {
    expect(normalizeAbSplit(undefined)).toBe(50);
    expect(normalizeAbSplit(1)).toBe(5);
    expect(normalizeAbSplit(200)).toBe(95);
    expect(assignAbVariant('lead-1', 50)).toBe(assignAbVariant('lead-1', 50));
    const variants = Array.from({ length: 100 }, (_, i) => assignAbVariant(`lead-${i}`, 50));
    const bCount = variants.filter((v) => v === 'B').length;
    expect(bCount).toBeGreaterThan(25);
    expect(bCount).toBeLessThan(75);
    expect(assignAbVariant('lead-1', 5)).toBe('A');
    expect(assignAbVariant('lead-1', 95)).toBe('B');
  });

  it('normalizes campaign A/B config from DB fields', () => {
    expect(normalizeCampaignAb({ ab_test_enabled: true, ab_subject_b: '  Quick question  ', ab_split_percent: 40 }))
      .toEqual({ enabled: true, subjectB: 'Quick question', bodyB: null, followupSubjectB: null, followupBodyB: null, followup2SubjectB: null, followup2BodyB: null, splitPercent: 40, winner: null, autoWinner: true });
    expect(normalizeCampaignAb({ ab_test_enabled: true, ab_subject_b: 'B', ab_body_b: 'Hi {{first_name}}', ab_winner: 'B' }))
      .toMatchObject({ bodyB: 'Hi {{first_name}}', winner: 'B' });
    expect(normalizeCampaignAb({ ab_test_enabled: true, ab_followup_subject_b: 'Re: alt', ab_followup_body_b: 'Body', ab_auto_winner: false }))
      .toMatchObject({ followupSubjectB: 'Re: alt', followupBodyB: 'Body', autoWinner: false });
    expect(normalizeCampaignAb({ ab_test_enabled: false, ab_subject_b: '' }))
      .toEqual({ enabled: false, subjectB: null, bodyB: null, followupSubjectB: null, followupBodyB: null, followup2SubjectB: null, followup2BodyB: null, splitPercent: 50, winner: null, autoWinner: true });
  });

  it('picks a winner only when both variants meet the minimum sample', () => {
    const base = { leads: 20, sent: 12, replied: 3, hot: 1, bounced: 0, reply_rate: 0.25, bounce_rate: 0 };
    expect(pickWinner([{ ...base, variant: 'A' }, { ...base, variant: 'B', sent: AB_MIN_SAMPLE - 1, reply_rate: 0.5 }])).toBeNull();
    expect(pickWinner([{ ...base, variant: 'A' }, { ...base, variant: 'B', sent: 12, replied: 6, reply_rate: 0.5 }])).toBe('B');
    expect(pickWinner([{ ...base, variant: 'A', reply_rate: 0.5 }, { ...base, variant: 'B', reply_rate: 0.25 }])).toBe('A');
    expect(pickWinner([{ ...base, variant: 'A', bounce_rate: 0.1 }, { ...base, variant: 'B', bounce_rate: 0.0 }])).toBe('B');
  });

  it('assigns missing variants and updates unedited Email 1 subjects', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('SELECT id, ab_variant FROM outreach_leads')) return { rows: [{ id: 'lead-1', ab_variant: null }, { id: 'lead-2', ab_variant: 'A' }] };
        if (sql.includes('UPDATE outreach_leads SET ab_variant')) return { rows: [] };
        if (sql.includes('UPDATE outreach_drafts')) return { rows: [{ id: `d-${calls.length}` }] };
        return { rows: [] };
      }),
    };
    const res = await syncCampaignAbTest(pg as never, {
      accountId: 'acct-1', campaignId: 'camp-1',
      config: { enabled: true, subjectB: 'Alt subject', splitPercent: 50 },
    });
    expect(res.assigned).toBe(1);
    expect(res.draftsUpdated).toBe(1);
    expect(calls.some((c) => c.sql.includes('UPDATE outreach_leads SET ab_variant'))).toBe(true);
    const draftUpdate = calls.find((c) => c.sql.includes('SET subject = CASE'));
    expect(draftUpdate).toBeTruthy();
    expect(draftUpdate?.params).toEqual(expect.arrayContaining(['camp-1', 'acct-1', true, 'Alt subject']));
  });

  it('restores Email 1 subjects and skips variant assignment when disabled', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('SELECT id, ab_variant FROM outreach_leads')) return { rows: [] };
        if (sql.includes('UPDATE outreach_drafts')) return { rows: [] };
        return { rows: [] };
      }),
    };
    await syncCampaignAbTest(pg as never, {
      accountId: 'acct-1', campaignId: 'camp-1',
      config: { enabled: false, subjectB: null, splitPercent: 50 },
    });
    expect(calls.some((c) => c.sql.includes('SELECT id, ab_variant'))).toBe(false);
    const draftUpdate = calls.find((c) => c.sql.includes('SET subject = CASE'));
    expect(draftUpdate?.params[2]).toBe(false);
  });

  it('assigns new leads to the applied winner without relabeling historical leads', async () => {
    const updated: Array<[unknown, unknown]> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes('SELECT id, ab_variant FROM outreach_leads')) return { rows: [{ id: 'new-lead', ab_variant: null }, { id: 'old-lead', ab_variant: 'A' }] };
        if (sql.includes('UPDATE outreach_leads SET ab_variant')) updated.push([params[0], params[1]]);
        if (sql.includes('UPDATE outreach_drafts')) return { rows: [] };
        return { rows: [] };
      }),
    };
    const res = await syncCampaignAbTest(pg as never, {
      accountId: 'acct-1', campaignId: 'camp-1',
      config: { enabled: true, subjectB: 'Winner subject', bodyB: null, splitPercent: 50, winner: 'B' },
    });
    expect(res.assigned).toBe(1);
    expect(updated).toEqual([['new-lead', 'B']]);
  });

  it('applies winner automatically only for opted-in campaigns and reports applied state', async () => {
    const camp = { id: 'camp-1', name: 'Dental', account_id: 'acct-1', ab_test_enabled: true, ab_subject_b: 'Alt', ab_auto_winner: true, ab_winner: null };
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('SELECT * FROM outreach_campaigns')) return { rows: [camp] };
        if (sql.includes('l.ab_variant AS variant')) return { rows: [
          { variant: 'A', leads: 12, sent: 12, replied: 1, hot: 0, bounced: 1 },
          { variant: 'B', leads: 12, sent: 12, replied: 4, hot: 2, bounced: 0 },
        ] };
        if (sql.includes('UPDATE outreach_campaigns SET ab_winner')) return { rows: [{ ...camp, ab_winner: 'B' }] };
        if (sql.includes('SELECT id, ab_variant FROM outreach_leads')) return { rows: [] };
        return { rows: [] };
      }),
    };
    const res = await applyCampaignAbWinner(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', campaignId: 'camp-1' });
    expect(res).toMatchObject({ winner: 'B', applied: true });
    expect(queries.some((q) => q.sql.includes('campaign.ab_winner_applied'))).toBe(true);

    // Already decided or auto disabled => no evaluation/mutation.
    const skipped = { query: vi.fn(async () => ({ rows: [{ ...camp, ab_winner: 'A' }] })) };
    const again = await applyCampaignAbWinner(skipped as never, { accountId: 'acct-1', workspaceId: 'ws-1', campaignId: 'camp-1' });
    expect(again.applied).toBe(false);

    const auto = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT id, account_id, workspace_id FROM outreach_campaigns')) return { rows: [{ id: 'camp-1', account_id: 'acct-1', workspace_id: 'ws-1' }] };
        if (sql.includes('SELECT * FROM outreach_campaigns')) return { rows: [camp] };
        if (sql.includes('l.ab_variant AS variant')) return { rows: [{ variant: 'A', leads: 12, sent: 12, replied: 1, hot: 0, bounced: 0 }, { variant: 'B', leads: 12, sent: 12, replied: 4, hot: 1, bounced: 0 }] };
        if (sql.includes('UPDATE outreach_campaigns SET ab_winner')) return { rows: [{ ...camp, ab_winner: 'B' }] };
        if (sql.includes('SELECT id, ab_variant FROM outreach_leads')) return { rows: [] };
        return { rows: [] };
      }),
    };
    const summary = await processAutoAbWinners(auto as never, { limit: 5 });
    expect(summary).toEqual({ checked: 1, applied: 1 });
  });
});
