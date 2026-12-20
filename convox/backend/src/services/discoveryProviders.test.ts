import { describe, it, expect, vi } from 'vitest';

vi.mock('../utils/crypto', () => ({
  encrypt: (s: string) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: (s: string) => Buffer.from(String(s).slice(4), 'base64').toString('utf8'),
}));

import { getDiscoveryProviderStatuses, saveDiscoveryProviderSettings, resolveDiscoveryKey, getPlatformDiscoveryStatuses, savePlatformDiscoverySettings, getManagedDiscoveryQuota } from './discoveryProviders';
import { clearPlanLimitsCacheForTests } from './planLimits';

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

  it('stores encrypted platform fallback keys and prefers workspace keys over platform and env', async () => {
    const wsSettings = new Map<string, unknown>();
    const platformSettings = new Map<string, unknown>();
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes('FROM workspace_settings WHERE workspace_id')) {
          const v = wsSettings.get(String(params[1])); return { rows: v === undefined ? [] : [{ value: v }] };
        }
        if (sql.includes('INSERT INTO workspace_settings')) { wsSettings.set(String(params[1]), JSON.parse(String(params[2]))); return { rows: [] }; }
        if (sql.includes('FROM platform_settings WHERE key')) {
          const v = platformSettings.get(String(params[0])); return { rows: v === undefined ? [] : [{ value: v }] };
        }
        if (sql.includes('INSERT INTO platform_settings')) { platformSettings.set(String(params[0]), JSON.parse(String(params[1]))); return { rows: [] }; }
        return { rows: [] };
      }),
    };
    let platform = await savePlatformDiscoverySettings(pg as never, { providers: { google_places: { apiKey: 'platform-google-key-5678', enabled: true } } });
    expect(platform.find((p) => p.key === 'google_places')).toMatchObject({ configured: true, platformConfigured: true, source: 'platform', keyHint: '5678' });
    expect(JSON.stringify(platformSettings.get('discovery.platform_providers'))).not.toContain('platform-google-key-5678');
    expect(await resolveDiscoveryKey(pg as never, 'ws-1', 'google_places')).toEqual({ key: 'platform-google-key-5678', source: 'platform' });
    const statuses = await getDiscoveryProviderStatuses(pg as never, 'ws-1');
    expect(statuses.find((s) => s.key === 'google_places')).toMatchObject({ configured: true, source: 'platform', platformConfigured: true });
    await saveDiscoveryProviderSettings(pg as never, 'ws-1', { providers: { google_places: { apiKey: 'workspace-google-key-9999', enabled: true } } });
    expect(await resolveDiscoveryKey(pg as never, 'ws-1', 'google_places')).toEqual({ key: 'workspace-google-key-9999', source: 'workspace' });
    platform = await savePlatformDiscoverySettings(pg as never, { providers: { google_places: { clearKey: true } } });
    expect(platform.find((p) => p.key === 'google_places')).toMatchObject({ configured: false, platformConfigured: false });
  });

  it('gates and meters managed discovery fallback through plan feature and monthly quota', async () => {
    const oldEnv = process.env.BRAVE_SEARCH_API_KEY;
    process.env.BRAVE_SEARCH_API_KEY = 'server-brave-key-1234';
    clearPlanLimitsCacheForTests();
    try {
      const makePg = (plan: string, features: string[], override: Record<string, unknown> | null, used = 0) => ({
        query: vi.fn(async (sql: string, params: unknown[] = []) => {
          if (sql.includes('FROM accounts WHERE id')) return { rows: [{ plan, limits_override: override }] };
          if (sql.includes('FROM enterprise_plans WHERE tier')) return { rows: [{ limits: { features } }] };
          if (sql.includes('FROM accounts WHERE id = $1')) return { rows: [{ plan, limits_override: override }] };
          if (sql.includes('FROM discovery_usage')) return { rows: [{ count: used }] };
          return { rows: [] };
        }),
      });
      const growth = await getManagedDiscoveryQuota(makePg('growth', ['managed_discovery'], null, 12) as never, 'acct-quota-1', 'ws-1');
      expect(growth).toMatchObject({ enabled: true, used: 12, limit: 100, remaining: 88, allowed: true });
      const starter = await getManagedDiscoveryQuota(makePg('starter', ['unified_inbox'], null, 0) as never, 'acct-quota-2', 'ws-1');
      expect(starter).toMatchObject({ enabled: false, limit: 0, allowed: false });
      const override = await getManagedDiscoveryQuota(makePg('growth', ['managed_discovery'], { discoverySearches: 5 }, 5) as never, 'acct-quota-3', 'ws-1');
      expect(override).toMatchObject({ enabled: true, limit: 5, used: 5, remaining: 0, allowed: false });
      expect(await resolveDiscoveryKey(makePg('growth', ['managed_discovery'], null) as never, 'ws-unconfigured', 'brave_search')).toEqual({ key: 'server-brave-key-1234', source: 'server' });
    } finally {
      if (oldEnv === undefined) delete process.env.BRAVE_SEARCH_API_KEY; else process.env.BRAVE_SEARCH_API_KEY = oldEnv;
    }
  });
});
