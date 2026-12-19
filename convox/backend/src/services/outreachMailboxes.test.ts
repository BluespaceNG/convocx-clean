import { describe, it, expect, vi } from 'vitest';
import { effectiveWarmupCap, selectRotationCandidate, warmupDaysElapsed, saveCampaignMailboxes } from './outreachMailboxes';

const base = {
  channel_id: 'ch-1', name: 'a@acme.com', platform: 'email', credentials: {}, account_id: 'acct-1', workspace_id: 'ws-1',
  is_active: true, connection_status: 'connected', warmup_enabled: true, warmup_started_at: '2026-12-10T00:00:00Z',
  warmup_start_limit: 5, warmup_step: 5, warmup_max: 30, sent_last_24h: 0, last_sent_at: null,
};

describe('Growth mailbox rotation and warm-up', () => {
  it('ramps the warm-up cap daily and caps at warmup_max', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    expect(warmupDaysElapsed('2026-12-10T00:00:00Z', now)).toBe(9);
    expect(effectiveWarmupCap({ ...base, warmup_enabled: false }, now)).toBeNull();
    expect(effectiveWarmupCap(base, now)).toBe(30); // 5 + 9*5 = 50 -> capped 30
    expect(effectiveWarmupCap({ ...base, warmup_start_limit: 2, warmup_step: 3, warmup_max: 20 }, now)).toBe(20);
    expect(effectiveWarmupCap({ ...base, warmup_started_at: '2026-12-18T00:00:00Z', warmup_start_limit: 2, warmup_step: 3 }, now)).toBe(5);
  });

  it('rotates to the least-used eligible mailbox and skips mailboxes over their warm-up cap', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    const a = { ...base, channel_id: 'ch-a', sent_last_24h: 10, last_sent_at: '2026-12-19T10:00:00Z' }; // cap 30
    const b = { ...base, channel_id: 'ch-b', sent_last_24h: 8, last_sent_at: '2026-12-19T11:00:00Z' }; // cap 30
    expect(selectRotationCandidate([a, b], now)?.channel_id).toBe('ch-b');
    // Warm-up cap of 5 on a mailbox at 5 sends excludes it.
    const capped = { ...base, channel_id: 'ch-c', warmup_started_at: '2026-12-19T00:00:00Z', warmup_start_limit: 5, sent_last_24h: 5 };
    const free = { ...base, channel_id: 'ch-d', warmup_started_at: '2026-12-19T00:00:00Z', warmup_start_limit: 5, sent_last_24h: 4 };
    expect(selectRotationCandidate([capped, free], now)?.channel_id).toBe('ch-d');
    expect(selectRotationCandidate([capped], now)).toBeNull();
  });

  it('rejects saving zero or unknown mailboxes and preserves selected list updates', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM outreach_campaigns') && sql.includes('WHERE id = $1')) return { rows: [{ id: 'camp-1', name: 'Campaign' }] };
        if (sql.includes('FROM channels')) return { rows: [{ id: 'ch-1' }, { id: 'ch-2' }] };
        if (sql.includes('SELECT ch.id AS channel_id')) {
          return { rows: [
            { channel_id: 'ch-1', name: 'one@acme.com', mailbox_id: 'm1', enabled: true, warmup_enabled: true, warmup_started_at: '2026-12-19T00:00:00Z', warmup_start_limit: 5, warmup_step: 5, warmup_max: 30, legacy_channel_id: 'ch-1', sent_last_24h: 1, last_sent_at: null },
            { channel_id: 'ch-2', name: 'two@acme.com', mailbox_id: null, enabled: null, warmup_enabled: null, warmup_started_at: null, warmup_start_limit: null, warmup_step: null, warmup_max: null, legacy_channel_id: 'ch-1', sent_last_24h: 0, last_sent_at: null },
          ] };
        }
        return { rows: [] };
      }),
    };
    await expect(saveCampaignMailboxes(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', campaignId: 'camp-1' }, []))
      .rejects.toMatchObject({ status: 422, code: 'OUTREACH_MAILBOX_REQUIRED' });
    await expect(saveCampaignMailboxes(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', campaignId: 'camp-1' }, [{ channelId: 'ch-x' }]))
      .rejects.toMatchObject({ status: 422, code: 'OUTREACH_MAILBOX_INVALID' });
    const out = await saveCampaignMailboxes(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', campaignId: 'camp-1' }, [
      { channelId: 'ch-1', warmupEnabled: true, warmupStartLimit: 5, warmupStep: 5, warmupMax: 30 },
      { channelId: 'ch-2', warmupEnabled: false },
    ]);
    expect(out).toHaveLength(2);
    expect(calls.some((c) => c.sql.includes('INSERT INTO outreach_campaign_mailboxes'))).toBe(true);
    expect(calls.some((c) => c.sql.includes('DELETE FROM outreach_campaign_mailboxes'))).toBe(true);
    expect(calls.some((c) => c.sql.includes('UPDATE outreach_campaigns SET channel_id'))).toBe(true);
  });
});
