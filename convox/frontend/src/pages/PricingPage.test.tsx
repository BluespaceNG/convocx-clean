import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { PricingPage } from './PricingPage';

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

const { useAuth } = vi.hoisted(() => ({
  useAuth: vi.fn(),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth,
}));

vi.mock('../api/client', () => ({
  get: vi.fn(),
  post: vi.fn(),
}));

const { get } = await import('../api/client');

const mockPlans = {
  plans: {
    starter: {
      tier: 'starter',
      name: 'Starter',
      monthly: 0,
      annual: 0,
      currency: 'NGN',
      limits: {
        channels: 1,
        conversationsPerDay: 50,
        users: 1,
        features: ['unified_inbox'],
      },
    },
    growth: {
      tier: 'growth',
      name: 'Growth',
      monthly: 7900,
      annual: 79000,
      currency: 'NGN',
      limits: {
        channels: 5,
        conversationsPerDay: 500,
        users: 5,
        features: ['unified_inbox', 'analytics', 'canned_responses'],
      },
    },
    business: {
      tier: 'business',
      name: 'Business',
      monthly: 19500,
      annual: 195000,
      currency: 'NGN',
      limits: {
        channels: Infinity,
        conversationsPerDay: Infinity,
        users: Infinity,
        features: ['unified_inbox', 'analytics', 'canned_responses', 'custom_branding', 'priority_support', 'api_access'],
      },
    },
  },
};

function renderPage() {
  return render(
    <MemoryRouter>
      <PricingPage />
    </MemoryRouter>,
  );
}

describe('PricingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({ token: null, account: null });
    (get as any).mockResolvedValue(mockPlans);
  });

  it('shows loading state initially', () => {
    (get as any).mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText('Loading plans...')).toBeDefined();
  });

  it('renders plan names after loading', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Starter')).toBeDefined();
    });
    expect(screen.getByText('Growth')).toBeDefined();
    expect(screen.getByText('Business')).toBeDefined();
  });

  it('renders the heading and subheading', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Choose your plan')).toBeDefined();
    });
    expect(screen.getByText('Start free, upgrade as you grow.')).toBeDefined();
  });

  it('shows Monthly and Annual toggle buttons', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Monthly')).toBeDefined();
    });
    expect(screen.getByText(/Annual/)).toBeDefined();
  });

  it('shows Free for starter plan', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Free')).toBeDefined();
    });
  });

  it('shows NGN prices for paid plans in monthly mode', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('₦7,900')).toBeDefined();
    });
    expect(screen.getByText('₦19,500')).toBeDefined();
  });

  it('shows Subscribe buttons for paid plans', async () => {
    renderPage();
    await waitFor(() => {
      const buttons = screen.getAllByText('Subscribe');
      expect(buttons).toHaveLength(2);
    });
  });

  it('shows Start Free button for starter plan', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Start Free')).toBeDefined();
    });
  });

  it('navigates to checkout when unauthenticated user clicks Subscribe', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Growth')).toBeDefined();
    });

    const subscribeButtons = screen.getAllByText('Subscribe');
    await userEvent.click(subscribeButtons[0]);

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.stringContaining('/checkout?plan=growth&interval=month'),
    );
  });

  it('shows Current Plan badge for authenticated user with matching plan', async () => {
    useAuth.mockReturnValue({
      token: 'jwt',
      account: {
        accountId: 'acc-1',
        accountName: 'Test',
        userEmail: 'test@test.com',
        plan: { tier: 'starter', status: 'active' },
        nextPaymentDate: null,
      },
    });

    renderPage();
    await waitFor(() => {
      const badges = screen.getAllByText('Current Plan');
      expect(badges.length).toBeGreaterThanOrEqual(1);
    });
  });

  it('toggles to annual pricing when Annual button clicked', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Growth')).toBeDefined();
    });

    const annualButton = screen.getByText(/Annual/);
    await userEvent.click(annualButton);

    await waitFor(() => {
      expect(screen.getByText('₦79,000')).toBeDefined();
    });
  });

  it('renders feature lists for each plan', async () => {
    renderPage();
    await waitFor(() => {
      const features = screen.getAllByText('Unified inbox');
      expect(features.length).toBeGreaterThanOrEqual(1);
    });
    const analytics = screen.getAllByText('Analytics dashboard');
    expect(analytics.length).toBeGreaterThanOrEqual(1);
    const canned = screen.getAllByText('Canned responses');
    expect(canned.length).toBeGreaterThanOrEqual(1);
  });

  it('renders limit sections', async () => {
    renderPage();
    await waitFor(() => {
      const limitsHeaders = screen.getAllByText('Limits');
      expect(limitsHeaders.length).toBeGreaterThanOrEqual(1);
    });
    const channelLabels = screen.getAllByText('Channels');
    expect(channelLabels.length).toBeGreaterThanOrEqual(1);
    const userLabels = screen.getAllByText('Users');
    expect(userLabels.length).toBeGreaterThanOrEqual(1);
  });

  it('shows Unlimited for business plan limits', async () => {
    renderPage();
    await waitFor(() => {
      const unlimitedItems = screen.getAllByText('Unlimited');
      expect(unlimitedItems.length).toBeGreaterThanOrEqual(1);
    });
  });
});

// The backend now returns plans as an ARRAY (tier embedded, PR #34 fix).
describe('PricingPage with the array-shaped /api/plans response', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (useAuth as ReturnType<typeof vi.fn>).mockReturnValue({
      token: 'tok',
      account: null,
      refreshAccount: vi.fn(),
    });
    const arrayPlans = {
      plans: Object.values((mockPlans as { plans: Record<string, unknown> }).plans),
    };
    (get as ReturnType<typeof vi.fn>).mockImplementation((path: string) => {
      if (path === '/plans') return Promise.resolve(arrayPlans);
      if (path === '/account') return Promise.resolve({ trial: null, nextPaymentDate: null });
      return Promise.resolve({});
    });
  });

  it('renders the three plan tiers from the array response', async () => {
    render(
      <MemoryRouter>
        <PricingPage />
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Starter/i })).toBeTruthy();
      expect(screen.getByRole('heading', { name: /Growth/i })).toBeTruthy();
      expect(screen.getByRole('heading', { name: /Business/i })).toBeTruthy();
    });
  });
});
