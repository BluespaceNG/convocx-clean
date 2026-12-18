/**
 * Billing — plans, current subscription, and the Paystack checkout flow
 * (AllPost/LibreDesk parity). Live over /api/plans + /api/billing/* and
 * /api/account (current plan + trial state).
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { PlanInfo, PlanTier } from '../../inbox/types';
import { isAllPostBundleHost } from '../../brand/hostMode';
import './pages.css';

const stroke = (children: React.ReactNode, size = 20) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);

const CheckIcon = () => stroke(<path d="M4.5 12.75l6 6 9-13.5" />, 16);

interface AccountState {
  accountId?: string;
  accountName?: string;
  userEmail?: string;
  plan?: { tier: string; status?: string };
  trial?: { daysLeft: number } | null;
  nextPaymentDate?: string | null;
}

export interface BillingPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

const LIMIT_ROWS: { key: string; label: string }[] = [
  { key: 'users', label: 'Team members' },
  { key: 'channels', label: 'Connected channels' },
  { key: 'conversations', label: 'Conversations / month' },
];

export function BillingPage(_props: BillingPageProps) {
  const toast = useToast();
  const bundleHost = isAllPostBundleHost();
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [account, setAccount] = useState<AccountState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cycle, setCycle] = useState<'monthly' | 'annual'>('monthly');
  const [busyTier, setBusyTier] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, acc] = await Promise.all([api.listPlans(), api.getAccount()]);
      setPlans(p.plans);
      setAccount(acc.account as unknown as AccountState);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load billing');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const currentTierRaw = ((account?.plan as { tier?: string } | undefined)?.tier ?? 'starter');
  const currentTier = currentTierRaw;
  const currentPlanLabel = currentTierRaw === 'unlimited' ? 'Enterprise Unlimited' : currentTierRaw;
  const ssoLinked = (account as unknown as { ssoLinked?: boolean } | null)?.ssoLinked === true;
  const mixpostWorkspaceUuid = (account as unknown as { mixpostWorkspaceUuid?: string | null } | null)?.mixpostWorkspaceUuid ?? null;
  // AllPost Enterprise billing lives at /in/{workspaceUuid}/billing (NOT /in/billing).
  const allpostBillingUrl = mixpostWorkspaceUuid
    ? `https://app.allpost.co/in/${mixpostWorkspaceUuid}/billing`
    : 'https://app.allpost.co/in';
  const mixpostPlan = (account as unknown as { mixpostPlan?: { planName: string | null; monthlyAmount: number | null; free: boolean } | null } | null)?.mixpostPlan ?? null;
  const trialDaysLeft = account?.trial?.daysLeft ?? 0;

  const checkout = async (tier: PlanTier) => {
    setBusyTier(tier);
    try {
      const res = await api.startCheckout({ plan: tier, cycle });
      const url = res.checkout_url ?? res.authorization_url;
      if (url) {
        window.location.href = url;
        return;
      }
      toast({ body: `Checkout started for ${tier}` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Checkout failed', type: 'error' });
    } finally {
      setBusyTier(null);
    }
  };

  const cancel = async () => {
    setBusyTier(currentTier);
    try {
      await api.cancelSubscription();
      toast({ body: 'Subscription cancelled' });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Cancel failed', type: 'error' });
    } finally {
      setBusyTier(null);
    }
  };

  const money = (amount: number, currency: string) =>
    currency === 'NGN' ? `₦${amount.toLocaleString()}` : `${currency} ${amount.toLocaleString()}`;

  return (
    <div className="ccx-billing ccx-page">
      <div className="ccx-page__header" data-testid="ccx-billing-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Billing</h1>
          <p className="ccx-page__desc">Plans, current subscription and checkout.</p>
        </div>
      </div>
      {bundleHost && ssoLinked && (
        <section className="ccx-wssettings__card" data-testid="billing-allpost-managed" style={{ margin: '0 24px 16px' }}>
          <h2 className="ccx-templates__wa-title">Managed by AllPost</h2>
          <p className="ccx-channels__cred-desc">
            This workspace is linked to AllPost, so one subscription covers both AllPost publishing and this inbox.
            {mixpostPlan ? <> Current AllPost plan: <strong>{mixpostPlan.planName ?? '—'}</strong>{mixpostPlan.free ? ' (free/comped)' : mixpostPlan.monthlyAmount ? ` · ₦${Number(mixpostPlan.monthlyAmount).toLocaleString()}/mo` : ''}.</> : null}
          </p>
          <div className="ccx-channels__cred-actions">
            <Button label="Open AllPost billing" variant="primary" size="sm" onClick={() => { window.location.href = allpostBillingUrl; }} data-testid="billing-allpost-open" />
          </div>
          <p className="ccx-channels__cred-desc">Plan changes made here for standalone workspaces still apply; linked workspaces follow the AllPost plan automatically.</p>
        </section>
      )}
    {loading ? (
      <div className="ccx-channels__state" data-testid="billing-loading">Loading billing…</div>
    ) : error ? (
      <div className="ccx-channels__state ccx-channels__state--error" data-testid="billing-error">
        {error}
        <Button label="Retry" variant="ghost" onClick={() => void load()} />
      </div>
    ) : (
      <>
        <div className="ccx-services__card ccx-billing__current" data-testid="billing-current">
          <div>
            <h4 className="ccx-services__card-title">
              Current plan: <span className="ccx-billing__plan-name">{currentPlanLabel}</span>
            </h4>
            {trialDaysLeft > 0 && (
              <div className="ccx-billing__trial" data-testid="billing-trial">
                Trial — {trialDaysLeft} day{trialDaysLeft === 1 ? '' : 's'} left
              </div>
            )}
          </div>
          {currentTier !== 'starter' && currentTier !== 'unlimited' && (
            <Button
              label="Cancel subscription"
              variant="destructive"
              isDisabled={busyTier === currentTier}
              onClick={() => void cancel()}
              data-testid="billing-cancel"
            />
          )}
        </div>

        <div className="ccx-billing__cycle" data-testid="billing-cycle">
          <Button
            label="Monthly"
            size="sm"
            variant={cycle === 'monthly' ? 'primary' : 'ghost'}
            onClick={() => setCycle('monthly')}
          />
          <Button
            label="Annual (2 months free)"
            size="sm"
            variant={cycle === 'annual' ? 'primary' : 'ghost'}
            onClick={() => setCycle('annual')}
          />
        </div>

        <div className="ccx-billing__plans" data-testid="billing-plans">
          {plans.map((plan) => {
            const isCurrent = plan.tier === currentTier;
            const listAmount = cycle === 'monthly' ? plan.monthly : plan.annual;
            const amount = cycle === 'monthly'
              ? ((plan as { discountedMonthly?: number }).discountedMonthly ?? listAmount)
              : ((plan as { discountedAnnual?: number }).discountedAnnual ?? listAmount);
            const discountPct = cycle === 'monthly'
              ? (plan as { discountPercentMonthly?: number }).discountPercentMonthly
              : (plan as { discountPercentYearly?: number }).discountPercentYearly;
            return (
              <div className={`ccx-billing__plan${isCurrent ? ' is-current' : ''}`} key={plan.tier} data-testid={`billing-plan-${plan.tier}`}>
                <div className="ccx-billing__plan-head">
                  <span className="ccx-billing__plan-title">{plan.name}</span>
                  {isCurrent && <span className="ccx-billing__plan-current">Current</span>}
                </div>
                <div className="ccx-billing__plan-price">
                  {discountPct ? <s>{money(listAmount, plan.currency)}</s> : null} {money(amount, plan.currency)}
                  <span className="ccx-billing__plan-period">/{cycle === 'monthly' ? 'mo' : 'yr'}</span>
                  {discountPct ? <span className="ccx-channels__cred-desc"> (-{discountPct}% applied at checkout)</span> : null}
                </div>
                <div className="ccx-billing__plan-limits">
                  {LIMIT_ROWS.map(({ key, label }) => {
                    const v = (plan.limits as Record<string, number | undefined>)[key];
                    if (v == null) return null;
                    return (
                      <div className="ccx-billing__limit" key={key}>
                        <CheckIcon />
                        <span>{v === Infinity || v <= 0 ? `${label}: unlimited` : `${label}: ${v}`}</span>
                      </div>
                    );
                  })}
                </div>
                <Button
                  label={isCurrent ? 'Current plan' : plan.tier === 'starter' ? 'Downgrade' : 'Upgrade'}
                  variant={isCurrent ? 'ghost' : 'primary'}
                  isDisabled={isCurrent || busyTier === plan.tier}
                  onClick={() => void checkout(plan.tier)}
                  data-testid={`billing-checkout-${plan.tier}`}
                />
              </div>
            );
          })}
        </div>
      </>
    )}
  </div>
  );
}
