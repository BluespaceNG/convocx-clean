import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockConfig = vi.hoisted(() => ({
  x: { clientId: 'XID', clientSecret: 'XSECRET', redirectUri: 'https://staging.convocx.com/api/channels/oauth/x/callback', allowedHosts: ['staging.convocx.com'] },
  tiktok: { clientKey: 'TTK', clientSecret: 'TTS', redirectUri: 'https://staging.convocx.com/api/channels/oauth/tiktok/callback' },
  bluesky: { handle: 'bot.test', appPassword: 'xxxx-dm-grant' },
  jwt: { secret: 'test-secret-at-least-32-chars-long!!' },
}));

vi.mock('../config', () => ({ config: mockConfig }));
vi.mock('../config/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('xdm', () => {
  it('builds a PKCE authorize URL with dm scopes', async () => {
    const mod = await import('./xdm');
    expect(mod.isXConfigured()).toBe(true);
    const url = mod.buildXAuthorizeUrl('s1');
    expect(url).toContain('x.com/i/oauth2/authorize');
    expect(url).toContain('dm.read');
    expect(url).toContain('dm.write');
  });

  it('lookups map events and tolerate failure', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: [{ event_id: 'e1', dm_conversation_id: 'c1', sender_id: 'u1', text: 'hi', created_at: '2026-01-01T00:00:00Z' }] }),
    })) as unknown as typeof fetch;
    const mod = await import('./xdm');
    const { events } = await mod.lookupXDMs('tok');
    expect(events[0]).toMatchObject({ eventId: 'e1', conversationId: 'c1', text: 'hi' });
    global.fetch = vi.fn(async () => ({ ok: false, status: 500, text: async () => 'err' })) as unknown as typeof fetch;
    expect((await mod.lookupXDMs('tok')).events).toEqual([]);
  });

  it('send returns event id or honest error', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ data: { dm_event_id: 'e9' } }) })) as unknown as typeof fetch;
    const mod = await import('./xdm');
    expect((await mod.sendXDM('t', 'c', 'hi')).eventId).toBe('e9');
    global.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ title: 'Forbidden' }) })) as unknown as typeof fetch;
    expect((await mod.sendXDM('t', 'c', 'hi')).error).toContain('Forbidden');
  });
});

describe('tiktokdm', () => {
  it('reports configured only with both keys', async () => {
    const mod = await import('./tiktokdm');
    expect(mod.isTikTokConfigured()).toBe(true);
    mockConfig.tiktok.clientKey = '';
    expect(mod.isTikTokConfigured()).toBe(false);
    mockConfig.tiktok.clientKey = 'TTK';
  });

  it('lists conversations/messages best-effort', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: { conversations: [{ conversation_id: 'c1', participant: { nickname: 'shop' }, update_time: 1700000000 }] } }),
    })) as unknown as typeof fetch;
    const mod = await import('./tiktokdm');
    const convos = await mod.listTikTokConversations('tok');
    expect(convos[0]).toMatchObject({ conversationId: 'c1' });
    global.fetch = vi.fn(async () => { throw new Error('down'); }) as unknown as typeof fetch;
    expect(await mod.listTikTokConversations('tok')).toEqual([]);
  });
});

describe('blueskydm', () => {
  it('requires handle + app password', async () => {
    const mod = await import('./blueskydm');
    expect(mod.isBlueskyConfigured()).toBe(true);
  });

  it('poller returns [] when session fails', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 401, text: async () => 'bad' })) as unknown as typeof fetch;
    const mod = await import('./blueskydm');
    expect(await mod.pollBlueskyInbox()).toEqual([]);
  });

  it('lists convos and sends via proxy', async () => {
    const calls: string[] = [];
    global.fetch = vi.fn(async (url: unknown) => {
      calls.push(String(url));
      if (String(url).includes('createSession')) {
        return { ok: true, json: async () => ({ accessJwt: 'jwt', did: 'did:1' }) };
      }
      if (String(url).includes('listConvos')) {
        return { ok: true, json: async () => ({ convos: [{ id: 'c1', members: [{ did: 'did:2', displayName: 'Ann' }], unreadCount: 1 }] }) };
      }
      if (String(url).includes('sendMessage')) {
        return { ok: true, json: async () => ({ id: 'm1' }) };
      }
      return { ok: true, json: async () => ({ messages: [] }) };
    }) as unknown as typeof fetch;
    const mod = await import('./blueskydm');
    const inbox = await mod.pollBlueskyInbox();
    expect(inbox[0].convo.convoId).toBe('c1');
    expect((await mod.sendBlueskyMessage('hi', 'c1')).id).toBe('m1');
    expect(calls.some((u) => u.includes('chat.bsky.convo'))).toBe(true);
  });
});
