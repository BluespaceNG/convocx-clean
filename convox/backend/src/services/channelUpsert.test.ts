/**
 * OAuth channel upsert — reconnecting the same asset must UPDATE the
 * existing channel row (no duplicate handles), new assets INSERT.
 */
import { describe, it, expect, vi } from 'vitest';

import { upsertOAuthChannel } from './channelUpsert';

function fakeClient() {
  const queries: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params: params ?? [] });
      if (/SELECT id FROM channels/.test(sql)) {
        // return an existing row only when the test pre-seeds it
        const seed = (client as { __seed?: boolean }).__seed;
        return { rows: seed ? [{ id: 'ch-existing' }] : [] };
      }
      return { rows: [] };
    }),
  };
  return client;
}

const baseInput = {
  accountId: 'acc-1',
  workspaceId: 'ws-1',
  platform: 'facebook',
  name: 'Messenger — GBA',
  metadata: { oauth: true, platform: 'facebook', pageId: '157396355175587' },
  encryptedCredentials: { _enc: 'cipher' },
  identityKey: 'pageId',
};

describe('upsertOAuthChannel', () => {
  it('inserts when no existing OAuth channel matches the identity', async () => {
    const client = fakeClient();
    await upsertOAuthChannel({ ...baseInput, client: client as never });
    const sqls = client.query.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes('INSERT INTO channels'))).toBe(true);
    expect(sqls.some((s) => s.includes('UPDATE channels'))).toBe(false);
    // identity filter uses pageId from metadata
    const sel = client.query.mock.calls.find((c) => String(c[0]).includes('SELECT id FROM channels'));
    expect(sel?.[1]).toEqual(['acc-1', 'facebook', '157396355175587', 'pageId']);
  });

  it('updates the existing row (refresh tokens, clear error) instead of inserting', async () => {
    const client = fakeClient();
    (client as { __seed?: boolean }).__seed = true;
    await upsertOAuthChannel({ ...baseInput, client: client as never });
    const sqls = client.query.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes('UPDATE channels'))).toBe(true);
    expect(sqls.some((s) => s.includes('INSERT INTO channels'))).toBe(false);
    const upd = client.query.mock.calls.find((c) => String(c[0]).includes('UPDATE channels'));
    expect(upd?.[1]).toContain('ch-existing');
  });

  it('no identity key (x/tiktok): dedupes at platform level', async () => {
    const client = fakeClient();
    await upsertOAuthChannel({
      ...baseInput,
      platform: 'twitter',
      name: 'X — connecting…',
      metadata: { oauth: true, platform: 'twitter' },
      encryptedCredentials: { _enc: 'c' },
      identityKey: undefined,
      client: client as never,
    });
    const sel = client.query.mock.calls.find((c) => String(c[0]).includes('SELECT id FROM channels'));
    // identity null → matches any oauth channel of the platform
    expect(sel?.[1]).toEqual(['acc-1', 'twitter', null, '']);
  });

  it('whatsapp dedupes by phoneNumberId', async () => {
    const client = fakeClient();
    await upsertOAuthChannel({
      ...baseInput,
      platform: 'whatsapp',
      metadata: { oauth: true, phoneNumberId: '320507211148996' },
      identityKey: 'phoneNumberId',
      client: client as never,
    });
    const sel = client.query.mock.calls.find((c) => String(c[0]).includes('SELECT id FROM channels'));
    expect(sel?.[1]).toEqual(['acc-1', 'whatsapp', '320507211148996', 'phoneNumberId']);
  });
});
