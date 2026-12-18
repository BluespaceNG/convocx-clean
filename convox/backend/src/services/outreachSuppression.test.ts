import { describe, it, expect, vi } from 'vitest';
import {
  addOutreachSuppression,
  domainFromEmail,
  isSuppressed,
  normalizeSuppressionDomain,
  normalizeSuppressionEmail,
} from './outreachSuppression';

describe('outreach suppression helpers', () => {
  it('normalizes emails and domains', () => {
    expect(normalizeSuppressionEmail(' Maya@Example.COM ')).toBe('maya@example.com');
    expect(normalizeSuppressionEmail('not-an-email')).toBeNull();
    expect(normalizeSuppressionDomain('https://www.HarborPhysio.com/about?x=1')).toBe('harborphysio.com');
    expect(normalizeSuppressionDomain('bad domain')).toBeNull();
    expect(domainFromEmail('maya@harborphysio.com')).toBe('harborphysio.com');
  });

  it('detects suppressed emails or domains in the workspace scope', async () => {
    const pg = { query: vi.fn().mockResolvedValueOnce({ rows: [{ found: 1 }] }) };
    expect(await isSuppressed(pg as never, { accountId: 'a1', workspaceId: 'ws1', email: 'maya@example.com', domain: 'example.com' })).toBe(true);
    const params = pg.query.mock.calls[0][1] as unknown[];
    expect(params).toEqual(['a1', 'ws1', 'maya@example.com', 'example.com']);
    const empty = { query: vi.fn().mockResolvedValueOnce({ rows: [] }) };
    expect(await isSuppressed(empty as never, { accountId: 'a1', workspaceId: 'ws1', email: null, domain: null })).toBe(false);
  });

  it('adds suppression rows idempotently and validates inputs', async () => {
    const row = { id: 's1', email: 'maya@example.com', domain: null, reason: 'manual', source: 'growth_ui' };
    const pg = { query: vi.fn().mockResolvedValueOnce({ rows: [row] }) };
    const res = await addOutreachSuppression(pg as never, {
      accountId: 'a1', workspaceId: 'ws1', email: 'MAYA@example.com', reason: 'manual', source: 'growth_ui',
    });
    expect(res).toEqual(row);
    expect(String(pg.query.mock.calls[0][0])).toContain('ON CONFLICT DO NOTHING');
    const bad = { query: vi.fn() };
    expect(await addOutreachSuppression(bad as never, { accountId: 'a1', workspaceId: 'ws1', email: 'nope' })).toBeNull();
    expect(bad.query).not.toHaveBeenCalled();
  });
});
