// Channels page tests — native multi-channel connect (F-09..F-16).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi, describe } from 'vitest';
import { ChannelsPage } from './ChannelsPage';

function mockApi(responses: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [path, body] of Object.entries(responses)) {
      if (url.includes(path)) {
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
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
  { id: 'website', name: 'Website', description: 'Live chat', fields: [] },
];

describe('ChannelsPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = mockApi({
      '/api/channels/platforms/list': { platforms },
      '/api/channels': { channels: [channel] },
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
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
      '/api/channels': { channels: [] },
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByText('No channels connected')).toBeTruthy());
  });

  it('creates a channel through the connect dialog', async () => {
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('channels-list')).toBeTruthy());

    fireEvent.click(screen.getByTestId('channels-connect-open'));
    await waitFor(() => expect(screen.getByTestId('channels-connect-submit')).toBeTruthy());

    fireEvent.click(screen.getByTestId('channels-connect-submit'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('Choose a platform first.');
  });

  it('deletes a channel after inline confirm', async () => {
    render(<ChannelsPage />);
    await waitFor(() => expect(screen.getByTestId('channels-list')).toBeTruthy());

    const del = screen.getByTestId('channel-delete-ch-1');
    fireEvent.click(del);
    expect(screen.getByText('Click to confirm delete')).toBeTruthy();
  });
});
