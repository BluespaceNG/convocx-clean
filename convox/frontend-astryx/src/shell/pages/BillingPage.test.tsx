import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { setHostModeForTests } from '../../brand/hostMode';
import { BillingPage } from './BillingPage';

const mockListPlans = vi.fn();
const mockGetAccount = vi.fn();
const mockStartCheckout = vi.fn();
const mockCancelSubscription = vi.fn();

vi.mock('../../inbox/api', () => ({
  api: {
    listPlans: (...args: unknown[]) => mockListPlans(...args),
    getAccount: (...args: unknown[]) => mockGetAccount(...args),
    startCheckout: (...args: unknown[]) => mockStartCheckout(...args),
    cancelSubscription: (...args: unknown[]) => mockCancelSubscription(...args),
  },
}));

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

describe('BillingPage standalone vs bundle host', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setHostModeForTests(null);
    mockListPlans.mockResolvedValue({
      plans: [{ tier: 'starter', name: 'Starter', monthly: 0, annual: 0, currency: 'NGN', limits: {} }],
    });
    mockGetAccount.mockResolvedValue({
      account: {
        accountId: 'acc-1',
        accountName: 'Acme',
        plan: { tier: 'starter', status: 'active' },
        ssoLinked: true,
        mixpostWorkspaceUuid: 'mx-ws-1',
        mixpostPlan: { planName: 'Team', monthlyAmount: 10000, free: false },
      },
    });
  });

  afterEach(() => {
    setHostModeForTests(null);
  });

  it('keeps standalone ConvoCX billing local with no AllPost-managed banner', async () => {
    setHostModeForTests('app.convocx.com');
    render(<Harness><BillingPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('billing-current')).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByTestId('billing-allpost-managed')).toBeNull();
    expect(screen.queryByText(/Managed by AllPost/i)).toBeNull();
    expect(screen.getByTestId('billing-plan-starter')).toBeTruthy();
  });

  it('shows the AllPost-managed section on the inbox.allpost.co bundle host', async () => {
    setHostModeForTests('inbox.allpost.co');
    render(<Harness><BillingPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('billing-allpost-managed')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('billing-allpost-open')).toBeTruthy();
  });
});
