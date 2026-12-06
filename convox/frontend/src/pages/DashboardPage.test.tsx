import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardPage } from './DashboardPage';

const { useAuth } = vi.hoisted(() => ({
  useAuth: vi.fn(),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth,
}));

function mockAuth(overrides: Record<string, any> = {}) {
  return {
    token: null,
    account: null,
    loading: false,
    error: null,
    plan: 'starter',
    planStatus: 'active',
    ...overrides,
  };
}

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when unauthenticated (auth gate handled by ProtectedRoute)', () => {
    useAuth.mockReturnValue(mockAuth({ account: null, plan: null, planStatus: null }));
    const { container } = render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(container.textContent).toBe('');
  });

  it('shows welcome message with account name when authenticated', () => {
    useAuth.mockReturnValue(mockAuth({
      account: {
        accountId: 'acc-1',
        accountName: 'Acme Corp',
        userEmail: 'admin@acme.com',
        plan: { tier: 'growth', status: 'active' },
        nextPaymentDate: null,
      },
      plan: 'growth',
      planStatus: 'active',
    }));

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Welcome back, Acme Corp')).toBeDefined();
  });

  it('renders the tagline when authenticated', () => {
    useAuth.mockReturnValue(mockAuth({
      account: {
        accountId: 'acc-1',
        accountName: 'Acme Corp',
        userEmail: 'admin@acme.com',
        plan: { tier: 'growth', status: 'active' },
        nextPaymentDate: null,
      },
      plan: 'growth',
      planStatus: 'active',
    }));
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Every conversation, one inbox.')).toBeDefined();
  });

  it('renders Unified Inbox card for starter tier and above', () => {
    useAuth.mockReturnValue(mockAuth({
      account: {
        accountId: 'acc-1',
        accountName: 'Test',
        userEmail: 'test@test.com',
        plan: { tier: 'starter', status: 'active' },
        nextPaymentDate: null,
      },
      plan: 'starter',
      planStatus: 'active',
    }));

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Unified Inbox')).toBeDefined();
  });

  it('renders Analytics card for growth tier and above', () => {
    useAuth.mockReturnValue(mockAuth({
      account: {
        accountId: 'acc-1',
        accountName: 'Test',
        userEmail: 'test@test.com',
        plan: { tier: 'growth', status: 'active' },
        nextPaymentDate: null,
      },
      plan: 'growth',
      planStatus: 'active',
    }));

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Analytics')).toBeDefined();
    expect(screen.getByText('Canned Responses')).toBeDefined();
  });

  it('hides Analytics card for starter tier', () => {
    useAuth.mockReturnValue(mockAuth({
      account: {
        accountId: 'acc-1',
        accountName: 'Test',
        userEmail: 'test@test.com',
        plan: { tier: 'starter', status: 'active' },
        nextPaymentDate: null,
      },
      plan: 'starter',
      planStatus: 'active',
    }));

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(screen.queryByText('Analytics')).toBeNull();
  });

  it('renders business-tier cards for business plan', () => {
    useAuth.mockReturnValue(mockAuth({
      account: {
        accountId: 'acc-1',
        accountName: 'Test',
        userEmail: 'test@test.com',
        plan: { tier: 'business', status: 'active' },
        nextPaymentDate: null,
      },
      plan: 'business',
      planStatus: 'active',
    }));

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Custom Branding')).toBeDefined();
    expect(screen.getByText('API Access')).toBeDefined();
    expect(screen.getByText('Priority Support')).toBeDefined();
  });

  it('hides business-tier cards for starter plan', () => {
    useAuth.mockReturnValue(mockAuth({
      account: {
        accountId: 'acc-1',
        accountName: 'Test',
        userEmail: 'test@test.com',
        plan: { tier: 'starter', status: 'active' },
        nextPaymentDate: null,
      },
      plan: 'starter',
      planStatus: 'active',
    }));

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(screen.queryByText('Custom Branding')).toBeNull();
    expect(screen.queryByText('API Access')).toBeNull();
    expect(screen.queryByText('Priority Support')).toBeNull();
  });
});
