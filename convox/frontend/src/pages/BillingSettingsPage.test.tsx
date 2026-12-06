import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BillingSettingsPage } from './BillingSettingsPage';

const { mockGet } = vi.hoisted(() => ({
  mockGet: vi.fn(),
}));

const { useAuth } = vi.hoisted(() => ({
  useAuth: vi.fn(),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth,
}));

vi.mock('../api/client', () => ({
  get: mockGet,
  post: vi.fn(),
}));

const mockAccount = {
  accountId: 'acc-1',
  accountName: 'Acme Corp',
  userEmail: 'admin@acme.com',
  plan: { tier: 'growth', status: 'active' },
  limits: {
    channels: 5,
    conversationsPerDay: 500,
    users: 5,
    features: ['unified_inbox', 'analytics', 'canned_responses'],
  },
  trial: null,
  nextPaymentDate: '2026-07-15T00:00:00.000Z',
};

const mockUsage = {
  plan: 'growth',
  status: 'active',
  channels: { used: 3, limit: 5 },
  conversationsPerDay: { used: 120, limit: 500 },
  users: { used: 2, limit: 5 },
};

function renderPage() {
  return render(
    <MemoryRouter>
      <BillingSettingsPage />
    </MemoryRouter>,
  );
}

describe('BillingSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({ token: 'jwt-token' });
    mockGet.mockImplementation((path: string) => {
      if (path === '/account') return Promise.resolve(mockAccount);
      if (path === '/account/limits') return Promise.resolve(mockUsage);
      return Promise.resolve({});
    });
  });

  it('shows loading state initially', () => {
    mockGet.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText('Loading billing information...')).toBeDefined();
  });

  it('shows Billing Settings heading after loading', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Billing Settings')).toBeDefined();
    });
  });

  it('renders account name after loading', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Acme Corp')).toBeDefined();
    });
  });

  it('renders plan tier text', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('growth Plan')).toBeDefined();
    });
  });

  it('renders plan status', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('active')).toBeDefined();
    });
  });

  it('renders Plan Usage heading', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Plan Usage')).toBeDefined();
    });
  });

  it('renders usage counts', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('3 / 5')).toBeDefined();
      expect(screen.getByText('120 / 500')).toBeDefined();
      expect(screen.getByText('2 / 5')).toBeDefined();
    });
  });

  it('renders Cancel Subscription section for paid plans', async () => {
    renderPage();
    await waitFor(() => {
      const headings = screen.getAllByText('Cancel Subscription');
      expect(headings.length).toBeGreaterThanOrEqual(1);
    });
  });

  it('shows sign-in prompt when no token is provided', () => {
    useAuth.mockReturnValue({ token: null });
    mockGet.mockResolvedValue({});
    renderPage();
    expect(screen.getByText('Sign in to manage your billing.')).toBeDefined();
    expect(screen.getByText('View Plans')).toBeDefined();
  });
});
