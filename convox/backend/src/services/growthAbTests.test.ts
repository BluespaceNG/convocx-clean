import { describe, it, expect, vi } from 'vitest';
import { assignAbVariant, normalizeAbSplit, normalizeCampaignAb, syncCampaignAbTest } from './growthAbTests';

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
      .toEqual({ enabled: true, subjectB: 'Quick question', splitPercent: 40 });
    expect(normalizeCampaignAb({ ab_test_enabled: false, ab_subject_b: '' }))
      .toEqual({ enabled: false, subjectB: null, splitPercent: 50 });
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
});
