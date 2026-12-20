import { describe, it, expect, vi } from 'vitest';

vi.mock('../utils/crypto', () => ({
  encrypt: (s: string) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: (s: string) => Buffer.from(String(s).slice(4), 'base64').toString('utf8'),
}));

import { getDiscoveryProviderStatuses, saveDiscoveryProviderSettings, resolveDiscoveryKey } from './discoveryProviders';

function makePg() {
  const settings = new Map<string, unknown>();
  const pg = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM workspace_settings WHERE workspace_id')) {
        const v = settings.get(String(params[1]));
        return { rows: v === undefined ? [] : [{ value: v }] };
      }
      if (sql.includes('INSERT INTO workspace_settings')) {
        settings.set(String(params[1]), JSON.parse(String(params[2])));
        return { rows: [] };
      }
      return { rows: [] };
    }),
  };
  return { pg, settings };
}

describe('workspace discovery provider settings', () => {
  it('saves encrypted workspace keys independently, masks them and resolves workspace before server', async () => {
    const oldEnv = process.env.FOURSQUARE_API_KEY;
    process.env.FOURSQUARE_API_KEY = 'server-foursquare-key-9999';
    try {
      const { pg, settings } = makePg();
      let statuses = await getDiscoveryProviderStatuses(pg as never, 'ws-1');
      expect(statuses.find((s) => s.key === 'osm')).toMatchObject({ configured: true, source: 'workspace' });
      expect(statuses.find((s) => s.key === 'foursquare')).toMatchObject({ configured: true, workspaceConfigured: false, serverConfigured: true, source: 'server' });
      expect(statuses.find((s) => s.key === 'apollo')).toMatchObject({ configured: false, source: 'none' });

      statuses = await saveDiscoveryProviderSettings(pg as never, 'ws-1', { providers: { apollo: { apiKey: 'apollo-secret-key-1234', enabled: true } } });
      expect(statuses.find((s) => s.key === 'apollo')).toMatchObject({ configured: true, workspaceConfigured: true, workspaceEnabled: true, source: 'workspace', keyHint: '1234' });
      const stored = JSON.stringify(settings.get('growth_discovery_providers'));
      expect(stored).toContain('apiKeyEnc');
      expect(stored).not.toContain('apollo-secret-key-1234');

      const resolvedWs = await resolveDiscoveryKey(pg as never, 'ws-1', 'apollo');
      expect(resolvedWs).toEqual({ key: 'apollo-secret-key-1234', source: 'workspace' });
      const resolvedServer = await resolveDiscoveryKey(pg as never, 'ws-1', 'foursquare');
      expect(resolvedServer).toEqual({ key: 'server-foursquare-key-9999', source: 'server' });

      const cleared = await saveDiscoveryProviderSettings(pg as never, 'ws-1', { providers: { apollo: { clearKey: true } } });
      expect(cleared.find((s) => s.key === 'apollo')).toMatchObject({ configured: false, workspaceConfigured: false });
      await expect(saveDiscoveryProviderSettings(pg as never, 'ws-1', { providers: { brave_search: { apiKey: 'short' } } }))
        .rejects.toMatchObject({ status: 422, code: 'DISCOVERY_KEY_INVALID' });
    } finally {
      if (oldEnv === undefined) delete process.env.FOURSQUARE_API_KEY; else process.env.FOURSQUARE_API_KEY = oldEnv;
    }
  });

  it('disabled workspace key does not configure the provider even when a key was saved', async () => {
    const { pg } = makePg();
    await saveDiscoveryProviderSettings(pg as never, 'ws-1', { providers: { brave_search: { apiKey: 'brave-secret-key-1234', enabled: false } } });
    const statuses = await getDiscoveryProviderStatuses(pg as never, 'ws-1');
    expect(statuses.find((s) => s.key === 'brave_search')).toMatchObject({ configured: false, workspaceConfigured: true, workspaceEnabled: false, source: 'none' });
    expect(await resolveDiscoveryKey(pg as never, 'ws-1', 'brave_search')).toEqual({ key: null, source: 'none' });
  });
});
