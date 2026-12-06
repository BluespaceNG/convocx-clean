// ConvoCX web chat widget — unit tests (FR-3.2.1)
// Covers the offline queue + API client; the shadow-DOM render path is
// exercised via jsdom in a separate smoke test.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  readQueue,
  appendToQueue,
  removeFromQueue,
  flushQueue,
} from './offlineQueue';
import { normalizeApiBase, fetchWidgetConfig, postWidgetMessage } from './api';

const SITE_KEY = 'sitekey-12345678';

describe('offlineQueue', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    localStorage.clear();
  });

  it('persists and reads queued messages per site key', () => {
    appendToQueue({ id: 'm1', siteKey: SITE_KEY, body: 'hello', queuedAt: new Date().toISOString() });
    appendToQueue({ id: 'm2', siteKey: SITE_KEY, body: 'world', queuedAt: new Date().toISOString() });
    expect(readQueue(SITE_KEY)).toHaveLength(2);
  });

  it('does not mix site keys', () => {
    appendToQueue({ id: 'm1', siteKey: SITE_KEY, body: 'a', queuedAt: '' });
    appendToQueue({ id: 'm1', siteKey: 'other-key', body: 'b', queuedAt: '' });
    expect(readQueue(SITE_KEY)).toHaveLength(1);
    expect(readQueue('other-key')).toHaveLength(1);
  });

  it('removes delivered messages from the queue', () => {
    appendToQueue({ id: 'm1', siteKey: SITE_KEY, body: 'a', queuedAt: '' });
    appendToQueue({ id: 'm2', siteKey: SITE_KEY, body: 'b', queuedAt: '' });
    removeFromQueue(SITE_KEY, 'm1');
    expect(readQueue(SITE_KEY).map((m) => m.id)).toEqual(['m2']);
  });

  it('flushes the queue in order and stops on first failure', async () => {
    appendToQueue({ id: 'm1', siteKey: SITE_KEY, body: 'a', queuedAt: '' });
    appendToQueue({ id: 'm2', siteKey: SITE_KEY, body: 'b', queuedAt: '' });
    const sent: string[] = [];
    const send = vi.fn(async (msg: { id: string }) => {
      if (msg.id === 'm2') throw new Error('network');
      sent.push(msg.id);
    });

    await flushQueue(SITE_KEY, send);
    expect(sent).toEqual(['m1']);
    // m2 stays queued
    expect(readQueue(SITE_KEY).map((m) => m.id)).toEqual(['m2']);
  });
});

describe('widget API client', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes apiBase trailing slashes', () => {
    expect(normalizeApiBase('https://app.convocx.com/api/')).toBe('https://app.convocx.com/api');
    expect(normalizeApiBase()).toBe('/api');
  });

  it('postWidgetMessage forwards identity JWT as a bearer header', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ ok: true, conversation_id: 'c1', message_id: 'm1' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await postWidgetMessage(
      { siteKey: SITE_KEY, apiBase: 'https://x/api', identityJwt: 'jwt-token' },
      { siteKey: SITE_KEY, body: 'hello' },
    );
    expect(res.conversation_id).toBe('c1');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://x/api/widget/messages');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jwt-token');
  });

  it('returns null for a 404 config (widget not found)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: 'Widget not found or disabled' }),
    }));

    const res = await fetchWidgetConfig({ siteKey: SITE_KEY, apiBase: 'https://x/api' });
    expect(res).toBeNull();
  });
});