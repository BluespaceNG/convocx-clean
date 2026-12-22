import { describe, it, expect, vi, beforeEach } from 'vitest';
import crypto from 'crypto';

const mockConfig = {
  meta: {
    appId: 'META_APP_ID',
    appSecret: 'META_APP_SECRET',
    apiVersion: 'v21.0',
    redirectUri: 'https://staging.convocx.com/api/channels/oauth/callback',
    webhookVerifyToken: '',
    appVerificationStatus: 'pending',
  },
  instagram: { appId: 'IG_APP_ID', appSecret: 'IG_APP_SECRET', apiVersion: 'v21.0', redirectUri: '' },
  jwt: { secret: 'test-secret-at-least-32-chars-long!!' },
};

vi.mock('../config', () => ({ config: mockConfig }));

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

describe('metaGraph', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  describe('isMetaConfigured', () => {
    it('is true when app id/secret/redirect are set', async () => {
      const mod = await import('./metaGraph');
      expect(mod.isMetaConfigured()).toBe(true);
    });

    it('is false when app id is missing', async () => {
      mockConfig.meta.appId = '';
      const mod = await import('./metaGraph');
      expect(mod.isMetaConfigured()).toBe(false);
      mockConfig.meta.appId = 'META_APP_ID';
    });
  });

  describe('buildInstagramAuthorizeUrl', () => {
    it('builds a Facebook OAuth dialog URL with IG scopes and state', async () => {
      const mod = await import('./metaGraph');
      const url = mod.buildInstagramAuthorizeUrl('state-123');
      expect(url).toContain('https://www.facebook.com/v21.0/dialog/oauth');
      expect(url).toContain('client_id=META_APP_ID');
      expect(url).toContain('redirect_uri=https%3A%2F%2Fstaging.convocx.com%2Fapi%2Fchannels%2Foauth%2Fcallback');
      expect(url).toContain('state=state-123');
      expect(url).toContain('response_type=code');
      expect(url).toContain('instagram_basic');
      expect(url).toContain('instagram_manage_messages');
      expect(url).toContain('pages_show_list');
      // Mixpost parity + IG DM delivery
      expect(url).toContain('pages_manage_posts');
      expect(url).toContain('instagram_content_publish');
      expect(url).toContain('pages_messaging');
    });
  });

  describe('exchangeCodeForToken', () => {
    it('posts the code and returns the token response', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ access_token: 'short-lived-token', expires_in: 3600 }),
      } as any);

      const mod = await import('./metaGraph');
      const result = await mod.exchangeCodeForToken('the-code');

      expect(result.access_token).toBe('short-lived-token');
      const url = vi.mocked(global.fetch).mock.calls[0][0] as string;
      expect(url).toContain('/oauth/access_token');
      expect(url).toContain('code=the-code');
      expect(url).toContain('client_secret=META_APP_SECRET');
    });

    it('throws on non-ok response', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({ ok: false, status: 400, text: () => Promise.resolve('bad') } as any);

      const mod = await import('./metaGraph');
      await expect(mod.exchangeCodeForToken('code')).rejects.toThrow('Meta code exchange failed');
    });
  });

  describe('exchangeForLongLivedToken', () => {
    it('exchanges a short-lived token for a long-lived one', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ access_token: 'long-lived-token' }),
      } as any);

      const mod = await import('./metaGraph');
      const result = await mod.exchangeForLongLivedToken('short-lived-token');

      expect(result.access_token).toBe('long-lived-token');
      const url = vi.mocked(global.fetch).mock.calls[0][0] as string;
      expect(url).toContain('grant_type=fb_exchange_token');
      expect(url).toContain('fb_exchange_token=short-lived-token');
    });
  });

  describe('getUserPages', () => {
    it('returns pages including linked IG business accounts', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          data: [
            {
              id: 'page-1',
              name: 'ConvoCX',
              access_token: 'page-token-1',
              instagram_business_account: { id: 'ig-1', username: 'convocx' },
            },
            { id: 'page-2', name: 'Other', access_token: 'page-token-2', instagram_business_account: null },
          ],
        }),
      } as any);

      const mod = await import('./metaGraph');
      const pages = await mod.getUserPages('user-token');

      expect(pages).toHaveLength(2);
      expect(pages[0].instagramBusinessAccount?.id).toBe('ig-1');
    });

    it('throws on Meta error payload', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: () => Promise.resolve('{}'),
      } as any);

      const mod = await import('./metaGraph');
      await expect(mod.getUserPages('token')).rejects.toThrow('Meta /me/accounts failed');
    });
  });

  describe('getInstagramBusinessAccount', () => {
    it('returns the linked IG account from page data', async () => {
      const mod = await import('./metaGraph');
      const ig = await mod.getInstagramBusinessAccount(
        { id: 'page-1', name: 'X', instagramBusinessAccount: { id: 'ig-1', username: 'u' } },
        'token',
      );
      expect(ig).toEqual({ id: 'ig-1', username: 'u' });
    });

    it('falls back to a page-node lookup when not in list payload', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ instagram_business_account: { id: 'ig-2', username: 'v' } }),
      } as any);

      const mod = await import('./metaGraph');
      const ig = await mod.getInstagramBusinessAccount({ id: 'page-2', name: 'Y' }, 'token');

      expect(ig).toEqual({ id: 'ig-2', username: 'v' });
    });
  });

  describe('verifyMetaWebhookSignature', () => {
    it('accepts a valid HMAC signature', async () => {
      const mod = await import('./metaGraph');
      const body = Buffer.from('{"hello":"world"}');
      const expected = `sha256=${require('crypto').createHmac('sha256', 'META_APP_SECRET').update(body).digest('hex')}`;
      expect(mod.verifyMetaWebhookSignature(body, expected)).toBe(true);
    });

    it('rejects a mismatched signature', async () => {
      const mod = await import('./metaGraph');
      expect(mod.verifyMetaWebhookSignature(Buffer.from('payload'), 'sha256=deadbeef')).toBe(false);
    });
  });

  describe('buildMessengerAuthorizeUrl', () => {
    it('builds a Facebook OAuth dialog URL with Messenger scopes and state', async () => {
      const mod = await import('./metaGraph');
      const url = mod.buildMessengerAuthorizeUrl('state-abc');
      expect(url).toContain('https://www.facebook.com/v21.0/dialog/oauth');
      expect(url).toContain('client_id=META_APP_ID');
      expect(url).toContain('state=state-abc');
      expect(url).toContain('response_type=code');
      expect(url).toContain('pages_messaging');
      expect(url).toContain('pages_show_list');
    });
  });

  describe('getGrantedScopes', () => {
    it('returns the scopes Meta reports', async () => {
      global.fetch = vi.fn(async () => ({
        ok: true,
        json: async () => ({ data: { scopes: ['pages_messaging', 'instagram_basic'] } }),
      })) as unknown as typeof fetch;
      const mod = await import('./metaGraph');
      expect(await mod.getGrantedScopes('user-token')).toEqual(['pages_messaging', 'instagram_basic']);
    });

    it('returns [] when Graph is unreachable or the payload is empty', async () => {
      global.fetch = vi.fn(async () => { throw new Error('down'); }) as unknown as typeof fetch;
      const mod = await import('./metaGraph');
      expect(await mod.getGrantedScopes('user-token')).toEqual([]);
      global.fetch = vi.fn(async () => ({ ok: false })) as unknown as typeof fetch;
      expect(await mod.getGrantedScopes('user-token')).toEqual([]);
    });
  });

  describe('validatePageAccessToken', () => {
    it('returns valid with page identity when Graph responds', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ id: '101234567890', name: 'ConvoCX Page' }),
      } as any);

      const mod = await import('./metaGraph');
      const result = await mod.validatePageAccessToken('EAA-token', '101234567890');
      expect(result.valid).toBe(true);
      expect(result.reachable).toBe(true);
      expect(result.pageName).toBe('ConvoCX Page');
    });

    it('returns invalid + reachable when Graph rejects the token', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: () => Promise.resolve({ error: { message: 'Invalid OAuth access token' } }),
      } as any);

      const mod = await import('./metaGraph');
      const result = await mod.validatePageAccessToken('EAA-bad', '101234567890');
      expect(result.valid).toBe(false);
      expect(result.reachable).toBe(true);
      expect(result.error).toContain('Invalid OAuth access token');
    });

    it('returns invalid + unreachable on network failure', async () => {
      vi.mocked(global.fetch).mockRejectedValueOnce(new TypeError('fetch failed'));

      const mod = await import('./metaGraph');
      const result = await mod.validatePageAccessToken('EAA-token', '101234567890');
      expect(result.valid).toBe(false);
      expect(result.reachable).toBe(false);
    });
  });

  describe('sendMessengerMessage', () => {
    it('sends a message via the Graph Send API', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ message_id: 'mid.123' }),
      } as any);

      const mod = await import('./metaGraph');
      const result = await mod.sendMessengerMessage('EAA-page', 'psid-1', 'Hello!');
      expect(result.messageId).toBe('mid.123');
      const [url, init] = vi.mocked(global.fetch).mock.calls[0];
      expect(String(url)).toContain('/me/messages');
      const body = JSON.parse((init as RequestInit).body as string);
      expect(body.recipient.id).toBe('psid-1');
      expect(body.message.text).toBe('Hello!');
    });

    it('sends a Messenger reply_to mid when quoting', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ message_id: 'mid.q' }),
      } as any);
      const mod = await import('./metaGraph');
      await mod.sendMessengerMessage('EAA-page', 'psid-1', 'Quoted', { replyToMid: 'mid.orig' });
      const body = JSON.parse((vi.mocked(global.fetch).mock.calls[0][1] as RequestInit).body as string);
      expect(body.message.reply_to).toEqual({ mid: 'mid.orig' });
    });

    it('returns an error when the send fails', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: () => Promise.resolve({ error: { message: 'Invalid recipient' } }),
      } as any);

      const mod = await import('./metaGraph');
      const result = await mod.sendMessengerMessage('EAA-page', 'psid-1', 'Hi');
      expect(result.error).toContain('Invalid recipient');
    });
  });

  describe('getAppVerificationStatus', () => {
    it('reports pending status when configured', async () => {
      const mod = await import('./metaGraph');
      const s = mod.getAppVerificationStatus();
      expect(s.status).toBe('pending');
      expect(s.configured).toBe(true);
      expect(s.note).toContain('pending');
    });
  });
});
describe('webhook signature accepts Meta and standalone Instagram secrets', () => {
  beforeEach(() => vi.clearAllMocks());
  it('accepts signatures from either app secret', async () => {
    const mod = await import('./metaGraph');
    const body = Buffer.from('{"object":"instagram"}');
    const metaSig = `sha256=${crypto.createHmac('sha256', 'META_APP_SECRET').update(body).digest('hex')}`;
    const igSig = `sha256=${crypto.createHmac('sha256', 'IG_APP_SECRET').update(body).digest('hex')}`;
    expect(mod.verifyMetaWebhookSignature(body, metaSig)).toBe(true);
    expect(mod.verifyMetaWebhookSignature(body, igSig)).toBe(true);
    expect(mod.verifyMetaWebhookSignature(body, 'sha256=bad')).toBe(false);
  });
});

describe('standalone Instagram Login send helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('sends text via graph.instagram.com with a Bearer token', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true, json: () => Promise.resolve({ message_id: 'm_1' }),
    } as never);
    const mod = await import('./metaGraph');
    const res = await mod.sendInstagramMessage('1784', 'ig-token', 'igsid-9', 'Hello', { standalone: true });
    expect(res).toEqual({ messageId: 'm_1' });
    const [url, init] = vi.mocked(global.fetch).mock.calls[0];
    expect(String(url)).toBe('https://graph.instagram.com/v21.0/1784/messages');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer ig-token');
    expect(JSON.parse(String(init?.body))).toMatchObject({ recipient: { id: 'igsid-9' }, message: { text: 'Hello' } });
  });

  it('sends an Instagram reply_to mid when quoting', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true, json: () => Promise.resolve({ message_id: 'm_q' }),
    } as never);
    const mod = await import('./metaGraph');
    await mod.sendInstagramMessage('1784', 'ig-token', 'igsid-9', 'Quoted', { replyToMid: 'mid.orig' });
    const body = JSON.parse(String((vi.mocked(global.fetch).mock.calls[0][1] as RequestInit).body));
    expect(body.message.reply_to).toEqual({ mid: 'mid.orig' });
  });

  it('sends standalone reactions with the Instagram Login payload shape', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({}) } as never);
    const mod = await import('./metaGraph');
    const res = await mod.sendMetaReaction('1784', 'ig-token', 'igsid-9', 'mid-1', '❤️', { standalone: true });
    expect(res.ok).toBe(true);
    const [url, init] = vi.mocked(global.fetch).mock.calls[0];
    expect(String(url)).toBe('https://graph.instagram.com/v21.0/1784/messages');
    expect(JSON.parse(String(init?.body))).toEqual({
      recipient: { id: 'igsid-9' },
      sender_action: 'react',
      payload: { message_id: 'mid-1', reaction: '❤️' },
    });
  });
});
