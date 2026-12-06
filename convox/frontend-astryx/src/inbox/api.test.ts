// CON-853 — API client tests for multi-select conversation filters.
// Verifies array-valued status/channel filters are serialized as comma-joined
// query params (the contract the backend splits back into an OR list).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { api } from './api';

describe('api.listConversations multi-select filters', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ data: [], total: 0, limit: 50, offset: 0 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function calledUrl(): string {
    return String(fetchMock.mock.calls[0][0]);
  }

  it('joins an array of statuses into a comma-separated status param', async () => {
    await api.listConversations({ status: ['open', 'pending'] });
    expect(decodeURIComponent(calledUrl())).toContain('status=open,pending');
  });

  it('joins an array of channels into a comma-separated channel_id param', async () => {
    await api.listConversations({ channel_id: ['whatsapp', 'email'] });
    expect(decodeURIComponent(calledUrl())).toContain('channel_id=whatsapp,email');
  });

  it('still accepts a single status value', async () => {
    await api.listConversations({ status: 'resolved' });
    expect(decodeURIComponent(calledUrl())).toContain('status=resolved');
  });

  it('omits filter params when no filters are set', async () => {
    await api.listConversations({ archived: false });
    const url = decodeURIComponent(calledUrl());
    expect(url).not.toContain('status=');
    expect(url).not.toContain('channel_id=');
    expect(url).toContain('archived=false');
  });
});
