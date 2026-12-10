// ChannelsPage tests — list, connect dialog (X close + scroll), kebab menu
// (reconnect / re-auth / rename / copy ID / delete), one-click OAuth.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi, describe } from 'vitest';
import { ChannelsPage } from './ChannelsPage';

function mockApi(responses: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    for (const [path, body] of Object.entries(responses)) {
      if (url.endsWith(path)) {
        if (typeof body === 'function') return (body as (u: string, i?: RequestInit) => unknown)(url, init);
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return new Response(JSON.stringify({ error: 'Not found: ' + url }), { status: 404 });
  });
}

const channel = {
  id: 'ch-1',
  name: 'Support WhatsApp',
  platform: 'whatsapp',
  platformMetadata: null,
  isActive: true,
  connectionStatus: 'connected',
  portalInboxId: null,
  connectionError: null,
  lastConnectedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const platforms = [
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    description: 'Cloud API',
    fields: [{ key: 'token', label: 'API token', type: 'password', required: true }],
  },
  {
    id: 'facebook',
    name: 'Facebook',
    description: 'Messenger',
    oauth: true,
    fields: [{ key: 'pageId', label: 'Page ID', type: 'text', required: true }],
  },
  { id: 'website', name: 'Website', description: 'Live chat', fields: [] },
];

describe('ChannelsPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = mockApi({
      '/api/channels/platforms/list': { platforms },
      '/api/channels/allpost-accounts': { accounts: [] },
      '/api/channels': { channels: [channel] },
      '/api/channels/oauth/status': { platform: 'instagram', configured: false },
    });
    vi.stubGlobal('fetch', fetchMock);
    (navigator as any).clipboard = { writeText: vi.fn(async () => {}) };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (navigator as any).clipboard;
  });

  it('lists connected channels with status', async () => {
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('channels-list')).toBeTruthy());
    const row = screen.getByTestId('channel-row-ch-1');
    expect(row.textContent).toContain('Support WhatsApp');
    expect(row.textContent).toContain('whatsapp');
    expect(row.textContent).toContain('connected');
  });

  it('shows the empty state when no channels are connected', async () => {
    fetchMock = mockApi({
      '/api/channels/platforms/list': { platforms },
      '/api/channels/allpost-accounts': { accounts: [] },
      '/api/channels': { channels: [] },
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByText('No channels connected')).toBeTruthy());
  });

  it('closes the connect dialog with the X button', async () => {
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('channels-list')).toBeTruthy());
    fireEvent.click(screen.getByTestId('channels-connect-open'));
    await waitFor(() => expect(screen.getByTestId('channels-connect-submit')).toBeTruthy());
    expect(document.querySelector('.ccx-dialog__body')).toBeTruthy();
    fireEvent.click(screen.getByTestId('channels-dialog-close'));
    // Native <dialog> stays mounted; closed = no open attribute.
    await waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull());
  });

  it('validates the connect form before submitting', async () => {
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('channels-list')).toBeTruthy());
    fireEvent.click(screen.getByTestId('channels-connect-open'));
    await waitFor(() => expect(screen.getByTestId('channels-connect-submit')).toBeTruthy());
    fireEvent.click(screen.getByTestId('channels-connect-submit'));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('alert')
          .map((el) => el.textContent ?? '')
          .join(' '),
      ).toContain('Choose a platform first.'),
    );
  });

  it('lists borrowed AllPost accounts for one-click linking', async () => {
    fetchMock = mockApi({
      '/api/channels/platforms/list': { platforms },
      '/api/channels/allpost-accounts': {
        accounts: [
          {
            uuid: 'a-1', workspaceUuid: 'w-1', name: 'Bluespace', username: 'bluespace',
            provider: 'facebook_page', providerId: '109', avatarUrl: null, authorized: true,
            platform: 'facebook', manageable: true, manageUrl: 'https://app.allpost.co/in/accounts',
          },
        ],
      },
      '/api/channels': { channels: [] },
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('borrow-list')).toBeTruthy());
    expect(screen.getByTestId('borrow-row-a-1').textContent).toContain('Bluespace');
    expect(screen.getByText('Manage in AllPost').getAttribute('href')).toBe(
      'https://app.allpost.co/in/accounts',
    );
  });

  it('links a borrowed account with one click', async () => {
    const calls: Array<[string, RequestInit?]> = [];
    fetchMock = mockApi({
      '/api/channels/platforms/list': { platforms },
      '/api/channels/allpost-accounts': {
        accounts: [
          {
            uuid: 'a-1', workspaceUuid: 'w-1', name: 'Bluespace', username: null,
            provider: 'facebook_page', providerId: '109', avatarUrl: null, authorized: true,
            platform: 'facebook', manageable: true, manageUrl: 'https://app.allpost.co/in/accounts',
          },
        ],
      },
      '/api/channels': { channels: [] },
      '/api/channels/allpost-link': (url: string, init?: RequestInit) => {
        calls.push([url, init]);
        return { channel: { id: 'ch-9', name: 'Bluespace' }, reused: false };
      },
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('borrow-list')).toBeTruthy());
    fireEvent.click(screen.getByTestId('borrow-link-a-1'));
    await waitFor(() => {
      const post = calls.find(([u, i]) => u.endsWith('/api/channels/allpost-link') && i?.method === 'POST');
      expect(post).toBeTruthy();
      expect(String(post?.[1]?.body)).toContain('a-1');
    });
  });

  it('explains when SSO was never linked (no silent bounce)', async () => {
    fetchMock = (() => {
      const base = mockApi({
        '/api/channels/platforms/list': { platforms },
        '/api/channels': { channels: [] },
      });
      return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/channels/allpost-accounts')) {
          return new Response(JSON.stringify({ error: 'AllPost SSO not linked', code: 'ALLPOST_NOT_LINKED' }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return base(input, init);
      });
    })();
    vi.stubGlobal('fetch', fetchMock);
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByText(/Link AllPost SSO first/)).toBeTruthy());
  });

  it('opens the kebab menu with Mixpost-style actions', async () => {
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('channels-list')).toBeTruthy());
    const row = screen.getByTestId('channel-row-ch-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Channel actions' }));
    await waitFor(() => expect(screen.getByText('Reconnect')).toBeTruthy());
    expect(screen.getByText('Rename')).toBeTruthy();
    expect(screen.getByText('Copy ID')).toBeTruthy();
    expect(screen.getByText('Delete')).toBeTruthy();
    // WhatsApp has no backend OAuth app: no Re-authenticate entry.
    expect(screen.queryByText('Re-authenticate')).toBeNull();
  });

  it('renames a channel through the kebab menu', async () => {
    const calls: Array<[string, RequestInit?]> = [];
    fetchMock = mockApi({
      '/api/channels/platforms/list': { platforms },
      '/api/channels/allpost-accounts': { accounts: [] },
      '/api/channels': { channels: [channel] },
      '/api/channels/ch-1': (url: string, init?: RequestInit) => {
        calls.push([url, init]);
        return { channel: { ...channel, name: 'Support WA' } };
      },
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('channels-list')).toBeTruthy());
    const row = screen.getByTestId('channel-row-ch-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Channel actions' }));
    await waitFor(() => expect(screen.getByText('Rename')).toBeTruthy());
    fireEvent.click(screen.getByText('Rename'));
    await waitFor(() => expect(screen.getByTestId('channels-rename-submit')).toBeTruthy());
    fireEvent.click(screen.getByTestId('channels-rename-submit'));
    await waitFor(() => {
      const patch = calls.find(([u, i]) => u.endsWith('/api/channels/ch-1') && i?.method === 'PATCH');
      expect(patch).toBeTruthy();
    });
  });

  it('copies the channel ID from the kebab menu', async () => {
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('channels-list')).toBeTruthy());
    const row = screen.getByTestId('channel-row-ch-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Channel actions' }));
    await waitFor(() => expect(screen.getByText('Copy ID')).toBeTruthy());
    fireEvent.click(screen.getByText('Copy ID'));
    await waitFor(() =>
      expect((navigator as any).clipboard.writeText).toHaveBeenCalledWith('ch-1'),
    );
  });

  it('asks for inline confirm before deleting', async () => {
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('channels-list')).toBeTruthy());
    const row = screen.getByTestId('channel-row-ch-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Channel actions' }));
    await waitFor(() => expect(screen.getByText('Delete')).toBeTruthy());
    fireEvent.click(screen.getByText('Delete'));
    await waitFor(() => expect(screen.getByTestId('channel-delete-confirm-ch-1')).toBeTruthy());
    const calls: string[] = [];
    (fetchMock as ReturnType<typeof vi.fn>).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return new Response(JSON.stringify({ channels: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    fireEvent.click(screen.getByTestId('channel-delete-confirm-btn-ch-1'));
    await waitFor(() => {
      expect(calls.some((c) => c.startsWith('DELETE') && c.includes('/api/channels/ch-1'))).toBe(true);
    });
  });
});
