import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ChannelsPage } from './ChannelsPage';

const { useAuth } = vi.hoisted(() => ({
  useAuth: vi.fn(),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth,
}));

const mockChannel = {
  id: 'ch-1',
  name: 'WhatsApp Business',
  platform: 'whatsapp',
  platformMetadata: {},
  isActive: true,
  connectionStatus: 'connected',
  portalInboxId: null, // LEGAL: external inbox removed; always null
  connectionError: null,
  lastConnectedAt: '2026-06-01T00:00:00Z',
  createdAt: '2026-06-01T00:00:00Z',
  updatedAt: '2026-06-01T00:00:00Z',
};

const mockPlatform = {
  id: 'email',
  name: 'Email',
  description: 'Connect your email inbox via SMTP/IMAP.',
  icon: 'mail',
  fields: [
    { key: 'host', label: 'SMTP Host', type: 'text', required: true },
    { key: 'email', label: 'Email Address', type: 'email', required: true, placeholder: 'you@example.com' },
    { key: 'password', label: 'Password', type: 'password', required: true },
  ],
};

function mockAuth(overrides: Record<string, any> = {}) {
  return {
    token: null,
    account: {
      accountId: 'acc-1',
      accountName: 'Test',
      userEmail: 'test@test.com',
      plan: { tier: 'growth', status: 'active' },
      limits: { channels: 5, users: 5 },
    },
    loading: false,
    error: null,
    plan: 'growth',
    planStatus: 'active',
    ...overrides,
  };
}

describe('ChannelsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading state when unauthenticated (auth gate handled by ProtectedRoute)', () => {
    useAuth.mockReturnValue(mockAuth({ token: null, account: null }));
    render(
      <MemoryRouter>
        <ChannelsPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Loading channels...')).toBeDefined();
  });

  it('shows loading state', () => {
    vi.useFakeTimers();
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;

    render(
      <MemoryRouter>
        <ChannelsPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Loading channels...')).toBeDefined();
    vi.useRealTimers();
  });

  it('shows empty state', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ channels: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ platforms: [mockPlatform] }),
      });

    render(
      <MemoryRouter>
        <ChannelsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/No channels connected/)).toBeDefined();
    });
  });

  it('shows connected channels', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ channels: [mockChannel] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ platforms: [mockPlatform] }),
      });

    render(
      <MemoryRouter>
        <ChannelsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('WhatsApp Business')).toBeDefined();
      expect(screen.getByText('Connected')).toBeDefined();
    });
  });

  it('shows channel count', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ channels: [mockChannel] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ platforms: [mockPlatform] }),
      });

    render(
      <MemoryRouter>
        <ChannelsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/1 \/ 5/)).toBeDefined();
    });
  });

  it('shows error banner', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ error: 'Server error' }),
    });

    render(
      <MemoryRouter>
        <ChannelsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Server error/)).toBeDefined();
    });
  });

  it('opens connect form modal when clicking a platform', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ channels: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ platforms: [mockPlatform] }),
      });

    render(
      <MemoryRouter>
        <ChannelsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Connect a channel')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => {
      expect(screen.getByText('Connect Email')).toBeDefined();
      expect(screen.getByText('SMTP Host')).toBeDefined();
      expect(screen.getByText('Email Address')).toBeDefined();
      expect(screen.getByText('Password')).toBeDefined();
    });
  });

  it('shows Disconnect button for connected channels', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ channels: [mockChannel] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ platforms: [mockPlatform] }),
      });

    render(
      <MemoryRouter>
        <ChannelsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Disconnect')).toBeDefined();
    });
  });

  it('shows limit reached warning', async () => {
    const limitedAccount = {
      accountId: 'acc-1',
      accountName: 'Test',
      userEmail: 'test@test.com',
      plan: { tier: 'starter', status: 'active' },
      limits: { channels: 1, users: 1 },
    };
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1', account: limitedAccount }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ channels: [mockChannel] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ platforms: [] }),
      });

    render(
      <MemoryRouter>
        <ChannelsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Channel limit reached/)).toBeDefined();
      expect(screen.getByText('Upgrade plan').closest('a')).toHaveAttribute('href', '/pricing');
    });
  });
});
