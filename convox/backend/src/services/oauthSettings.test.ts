/**
 * Settings-backed OAuth credential hydration — Mixpost ServiceManager parity
 * (DB-stored provider config wins over env fallback; incomplete pairs never
 * clobber working env credentials).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { configMock } = vi.hoisted(() => ({
  configMock: {
    meta: {
      appId: 'env-meta-id',
      appSecret: 'env-meta-secret',
      apiVersion: 'v21.0',
      redirectUri: 'https://staging.convocx.com/api/channels/oauth/callback',
      allowedHosts: [],
      webhookVerifyToken: 'tok',
      appVerificationStatus: 'pending',
    },
    gmail: {
      clientId: 'env-gmail-id',
      clientSecret: 'env-gmail-secret',
      redirectUri: '',
      allowedHosts: [],
      scopes: [],
    },
    x: { clientId: 'env-x-id', clientSecret: 'env-x-secret', redirectUri: '', allowedHosts: [] },
    tiktok: { clientKey: 'env-tt-key', clientSecret: 'env-tt-secret', redirectUri: '' },
    bluesky: {},
    encryptionKey: 'k',
    allpost: {},
  },
}));

vi.mock('../config', () => ({ config: configMock }));

import { hydrateOAuthConfig, isChannelOAuthEnabled, resetOAuthSettingsCacheForTests } from './oauthSettings';

function pg(rows: { key: string; value: unknown }[]) {
  return { query: vi.fn().mockResolvedValue({ rows }) } as never;
}

describe('hydrateOAuthConfig', () => {
  beforeEach(() => {
    resetOAuthSettingsCacheForTests();
    // restore env baseline (module-level mock object is mutated by hydration)
    configMock.meta.appId = 'env-meta-id';
    configMock.meta.appSecret = 'env-meta-secret';
    configMock.meta.apiVersion = 'v21.0';
    configMock.gmail.clientId = 'env-gmail-id';
    configMock.gmail.clientSecret = 'env-gmail-secret';
    configMock.x.clientId = 'env-x-id';
    configMock.x.clientSecret = 'env-x-secret';
    configMock.tiktok.clientKey = 'env-tt-key';
    configMock.tiktok.clientSecret = 'env-tt-secret';
  });

  it('no settings rows: env credentials stay', async () => {
    await hydrateOAuthConfig(pg([]));
    expect(configMock.meta.appId).toBe('env-meta-id');
    expect(configMock.x.clientId).toBe('env-x-id');
  });

  it('settings row overrides env credentials', async () => {
    await hydrateOAuthConfig(pg([
      { key: 'oauth.twitter', value: JSON.stringify({ appId: 'db-x-id', appSecret: 'db-x-secret', tier: 'free', active: true }) },
    ]));
    expect(configMock.x.clientId).toBe('db-x-id');
    expect(configMock.x.clientSecret).toBe('db-x-secret');
    expect(configMock.meta.appId).toBe('env-meta-id'); // untouched
  });

  it('meta rows: facebook wins over instagram over whatsapp', async () => {
    await hydrateOAuthConfig(pg([
      { key: 'oauth.whatsapp', value: { appId: 'wa-id', appSecret: 'wa-secret' } },
      { key: 'oauth.instagram', value: { appId: 'ig-id', appSecret: 'ig-secret' } },
      { key: 'oauth.facebook', value: { appId: 'fb-id', appSecret: 'fb-secret', apiVersion: 'v20.0' } },
    ]));
    expect(configMock.meta.appId).toBe('fb-id');
    expect(configMock.meta.apiVersion).toBe('v20.0');
  });

  it('incomplete pair (id without secret) does not clobber env', async () => {
    await hydrateOAuthConfig(pg([
      { key: 'oauth.tiktok', value: { appId: 'only-key' } },
    ]));
    expect(configMock.tiktok.clientKey).toBe('env-tt-key');
    expect(configMock.tiktok.clientSecret).toBe('env-tt-secret');
  });

  it('gmail maps the email provider row (appId = Google Client ID)', async () => {
    await hydrateOAuthConfig(pg([
      { key: 'oauth.email', value: { appId: 'google-id', appSecret: 'google-secret' } },
    ]));
    expect(configMock.gmail.clientId).toBe('google-id');
    expect(configMock.gmail.clientSecret).toBe('google-secret');
  });

  it('string jsonb values are parsed', async () => {
    await hydrateOAuthConfig(pg([
      { key: 'oauth.facebook', value: '{"appId":"fb2","appSecret":"s2"}' },
    ]));
    expect(configMock.meta.appId).toBe('fb2');
  });
});


describe('isChannelOAuthEnabled', () => {
  beforeEach(() => resetOAuthSettingsCacheForTests());

  it('missing row (env fallback) is enabled', async () => {
    expect(await isChannelOAuthEnabled(pg([]), 'facebook')).toBe(true);
  });

  it('explicit active:false disables the provider', async () => {
    expect(await isChannelOAuthEnabled(pg([
      { key: 'oauth.facebook', value: JSON.stringify({ appId: 'id', appSecret: 's', active: false }) },
    ]), 'facebook')).toBe(false);
  });

  it('active:true / missing active stays enabled', async () => {
    expect(await isChannelOAuthEnabled(pg([
      { key: 'oauth.twitter', value: JSON.stringify({ appId: 'id', appSecret: 's' }) },
    ]), 'twitter')).toBe(true);
  });
});
