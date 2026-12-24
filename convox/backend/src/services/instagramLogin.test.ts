import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockConfig = vi.hoisted(() => ({
  meta: { apiVersion: 'v27.0', appId: 'META', appSecret: 'META_SECRET' },
  instagram: {
    appId: 'IG_APP_ID',
    appSecret: 'IG_APP_SECRET',
    apiVersion: 'v27.0',
    redirectUri: 'https://staging.convocx.com/api/channels/oauth/instagram/callback',
  },
}));

vi.mock('../config', () => ({ config: mockConfig }));
vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import {
  isInstagramLoginConfigured,
  buildInstagramLoginAuthorizeUrl,
  exchangeInstagramLoginCode,
  exchangeInstagramLoginLongLivedToken,
  getInstagramLoginProfile,
  subscribeInstagramAccountToApp,
} from './instagramLogin';

describe('instagramLogin service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('detects configured credentials', () => {
    expect(isInstagramLoginConfigured()).toBe(true);
    mockConfig.instagram.appSecret = '';
    expect(isInstagramLoginConfigured()).toBe(false);
    mockConfig.instagram.appSecret = 'IG_APP_SECRET';
  });

  it('builds the Business Login for Instagram URL with instagram_business_* scopes', () => {
    const url = new URL(buildInstagramLoginAuthorizeUrl('state-1'));
    expect(url.origin + url.pathname).toBe('https://www.instagram.com/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('IG_APP_ID');
    expect(url.searchParams.get('redirect_uri')).toContain('/api/channels/oauth/instagram/callback');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('enable_fb_login')).toBe('false');
    expect(url.searchParams.get('scope')).toContain('instagram_business_basic');
    expect(url.searchParams.get('scope')).toContain('instagram_business_manage_messages');
    expect(url.searchParams.get('scope')).toContain('instagram_business_manage_comments');
  });

  it('exchanges the code via api.instagram.com and reads the data[0] envelope', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        data: [{
          access_token: 'short-token',
          user_id: '1784',
          permissions: 'instagram_business_basic,instagram_business_manage_messages',
        }],
      }),
    } as never);
    const out = await exchangeInstagramLoginCode('code-1', 'https://h/cb');
    expect(out).toEqual({
      accessToken: 'short-token',
      userId: '1784',
      permissions: ['instagram_business_basic', 'instagram_business_manage_messages'],
    });
    const [url, init] = vi.mocked(global.fetch).mock.calls[0];
    expect(String(url)).toBe('https://api.instagram.com/oauth/access_token');
    expect(init?.method).toBe('POST');
    const body = String(init?.body);
    expect(body).toContain('client_id=IG_APP_ID');
    expect(body).toContain('client_secret=IG_APP_SECRET');
    expect(body).toContain('grant_type=authorization_code');
    expect(body).toContain('code=code-1');
  });

  it('exchanges for a long-lived token on graph.instagram.com', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ access_token: 'long-token', expires_in: 5183944 }),
    } as never);
    const out = await exchangeInstagramLoginLongLivedToken('short-token');
    expect(out).toEqual({ accessToken: 'long-token', expiresIn: 5183944 });
    const url = String(vi.mocked(global.fetch).mock.calls[0][0]);
    expect(url).toContain('https://graph.instagram.com/access_token?');
    expect(url).toContain('grant_type=ig_exchange_token');
    expect(url).toContain('client_secret=IG_APP_SECRET');
    expect(url).toContain('access_token=short-token');
  });

  it('fetches the professional profile with a Bearer token', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ id: '1784', username: 'ada.store', name: 'Ada Store', profile_picture_url: 'https://cdn/x.jpg' }),
    } as never);
    const profile = await getInstagramLoginProfile('long-token');
    expect(profile).toEqual({ id: '1784', username: 'ada.store', name: 'Ada Store', profilePictureUrl: 'https://cdn/x.jpg' });
    const [url, init] = vi.mocked(global.fetch).mock.calls[0];
    expect(String(url)).toContain('https://graph.instagram.com/v27.0/me');
    expect(String(url)).toContain('fields=id%2Cusername%2Cname%2Cprofile_picture_url');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer long-token');
  });

  it('subscribes the account to Instagram Login webhook fields', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ success: true }),
    } as never);
    expect(await subscribeInstagramAccountToApp('1784', 'long-token')).toBe(true);
    const [url, init] = vi.mocked(global.fetch).mock.calls[0];
    expect(String(url)).toContain('https://graph.instagram.com/v27.0/1784/subscribed_apps');
    expect(String(url)).toContain('subscribed_fields=messages%2Cmessaging_postbacks%2Cmessage_reactions%2Cmessaging_seen');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer long-token');
  });
});
