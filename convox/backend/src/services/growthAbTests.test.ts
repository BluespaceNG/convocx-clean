import { describe, it, expect, vi } from 'vitest';
import { AB_MIN_SAMPLE, assignAbVariant, normalizeAbSplit, normalizeCampaignAb, pickWinner, syncCampaignAbTest } from './growthAbTests';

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
      .toEqual({ enabled: true, subjectB: 'Quick question', bodyB: null, splitPercent: 40, winner: null });
    expect(normalizeCampaignAb({ ab_test_enabled: true, ab_subject_b: 'B', ab_body_b: 'Hi {{first_name}}', ab_winner: 'B' }))
      .toMatchObject({ bodyB: 'Hi {{first_name}}', winner: 'B' });
    expect(normalizeCampaignAb({ ab_test_enabled: false, ab_subject_b: '' }))
      .toEqual({ enabled: false, subjectB: null, bodyB: null, splitPercent: 50, winner: null });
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
});
