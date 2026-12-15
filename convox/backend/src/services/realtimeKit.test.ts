import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  getRealtimeKitConfig,
  realtimeKitConfigured,
  createRealtimeKitMeeting,
  addRealtimeKitParticipant,
} from './realtimeKit';

describe('realtimeKit config', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  it('reports unconfigured without account/token/app', () => {
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    delete process.env.CLOUDFLARE_API_TOKEN;
    delete process.env.REALTIMEKIT_APP_ID;
    expect(realtimeKitConfigured()).toBe(false);
  });

  it('reads platform env config with preset defaults', () => {
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acc1';
    process.env.CLOUDFLARE_API_TOKEN = 'tok1';
    process.env.REALTIMEKIT_APP_ID = 'app1';
    const cfg = getRealtimeKitConfig();
    expect(realtimeKitConfigured()).toBe(true);
    expect(cfg.presetHost).toBeTruthy();
    expect(cfg.presetParticipant).toBeTruthy();
  });
});

describe('realtimeKit API calls', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; vi.unstubAllGlobals(); });

  function setupEnv() {
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acc1';
    process.env.CLOUDFLARE_API_TOKEN = 'tok1';
    process.env.REALTIMEKIT_APP_ID = 'app1';
  }

  it('creates a meeting via the Cloudflare REST API', async () => {
    setupEnv();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: { id: 'meet-1' } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const id = await createRealtimeKitMeeting('Support call');
    expect(id).toBe('meet-1');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/accounts/acc1/realtime/kit/app1/meetings');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok1');
  });

  it('adds a participant and returns its auth token', async () => {
    setupEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: { id: 'p1', token: 'auth-xyz' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const res = await addRealtimeKitParticipant('meet-1', { customParticipantId: 'agent-u1', name: 'Ada', presetName: 'group_call_host' });
    expect(res.authToken).toBe('auth-xyz');
    expect(res.participantId).toBe('p1');
  });

  it('surfaces Cloudflare errors verbatim', async () => {
    setupEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, errors: [{ message: 'preset not found' }] }), { status: 400, headers: { 'Content-Type': 'application/json' } })));
    await expect(createRealtimeKitMeeting('x')).rejects.toThrow(/preset not found/);
  });
});
