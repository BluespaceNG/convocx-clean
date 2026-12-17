import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../theme/convocx';
import { GlobalSearch, searchResultHref } from './GlobalSearch';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

describe('GlobalSearch', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.location.hash = '#/inbox';
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/search')) {
        return new Response(JSON.stringify({
          query: 'order',
          results: [
            { type: 'conversation', id: 'conv-9', title: 'Order issue', subtitle: 'Ada · Email · open', conversationId: 'conv-9' },
            { type: 'contact', id: 'ct-2', title: 'Ada Lovelace', subtitle: 'ada@example.com' },
            { type: 'company', id: 'co-3', title: 'Analytical Engines', subtitle: 'ae.test' },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.location.hash = '';
  });

  it('builds deep links for each search result type', () => {
    expect(searchResultHref({ type: 'conversation', id: 'c1', title: 'C', conversationId: 'c1' })).toBe('#/inbox?conversation=c1');
    expect(searchResultHref({ type: 'message', id: 'm1', title: 'M', conversationId: 'c1' })).toBe('#/inbox?conversation=c1');
    expect(searchResultHref({ type: 'contact', id: 'ct1', title: 'A' })).toBe('#/contacts?contact=ct1');
    expect(searchResultHref({ type: 'company', id: 'co1', title: 'Acme' })).toBe('#/contacts?tab=companies&company=co1');
    expect(searchResultHref({ type: 'article', id: 'kb1', title: 'K' })).toBe('#/knowledge?article=kb1');
    expect(searchResultHref({ type: 'template', id: 't1', title: 'T' })).toBe('#/templates?template=t1');
    expect(searchResultHref({ type: 'campaign', id: 'cp1', title: 'C' })).toBe('#/campaigns?campaign=cp1');
  });

  it('opens with Cmd/Ctrl+K, searches server-side and deep-links on selection', async () => {
    render(<Harness><GlobalSearch /></Harness>);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(await screen.findByTestId('global-search-dialog')).toBeTruthy();
    fireEvent.change(screen.getByTestId('global-search-input'), { target: { value: 'order' } });
    await waitFor(() => expect(screen.getByTestId('global-search-result-conversation-conv-9')).toBeTruthy(), { timeout: 3000 });
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/search?q=order'))).toBe(true);
    expect(screen.getByTestId('global-search-result-contact-ct-2')).toBeTruthy();
    fireEvent.click(screen.getByTestId('global-search-result-conversation-conv-9'));
    await waitFor(() => expect(window.location.hash).toBe('#/inbox?conversation=conv-9'));
    expect(screen.queryByTestId('global-search-dialog')).toBeNull();
  });

  it('opens from the top-nav trigger and closes with Escape', async () => {
    render(<Harness><GlobalSearch /></Harness>);
    fireEvent.click(screen.getByTestId('shell-global-search-trigger'));
    expect(await screen.findByTestId('global-search-dialog')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('global-search-dialog')).toBeNull());
  });
});
