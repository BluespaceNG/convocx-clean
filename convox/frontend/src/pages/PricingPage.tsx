import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import type { PlansResponse, PlanDefinition, CheckoutResponse, BillingInterval } from '../api/types';
import { plansAsMap } from '../api/types';
import { Spinner } from '../components/Spinner';
import { ErrorDisplay } from '../components/ErrorDisplay';

export function PricingPage() {
  const { token, account } = useAuth();
  const navigate = useNavigate();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const [plans, setPlans] = useState<PlansResponse | null>(null);
  const [interval, setInterval] = useState<BillingInterval>('month');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState<string | null>(null);

  const fetchPlans = () => {
    setLoading(true);
    setError(null);
    get<PlansResponse>('/plans')
      .then(setPlans)
      .catch((err) => setError(err.message || 'Failed to load plans'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchPlans();
  }, []);

  const handleSelectPlan = async (plan: PlanDefinition) => {
    if (!token || !account) {
      navigate('/checkout?plan=' + plan.tier + '&interval=' + interval);
      return;
    }

    setCheckoutLoading(plan.tier);
    setCheckoutError(null);
    try {
      const result = await post<CheckoutResponse>('/billing/checkout', {
        accountId: account.accountId,
        accountName: account.accountName,
        userEmail: account.userEmail,
        plan: plan.tier,
        interval,
      }, token);

      window.location.href = result.url;
    } catch (err: any) {
      setCheckoutError(err.message || 'Failed to start checkout');
    } finally {
      setCheckoutLoading(null);
    }
  };

  const price = (plan: PlanDefinition) => interval === 'year' ? plan.annual : plan.monthly;

  const formatPrice = (amount: number, currency?: string) => {
    if (amount === 0) return 'Free';
    const symbol = currency === 'NGN' ? '₦' : '$';
    return `${symbol}${amount.toLocaleString()}`;
  };
  const currentTier = account?.plan.tier;

  const plansMap = plans ? plansAsMap(plans.plans) : null;

  const currentPlanPrice = account && currentTier && plansMap
    ? (interval === 'year' ? plansMap[currentTier].annual : plansMap[currentTier].monthly)
    : 0;

  const getProrationEstimate = (newPlan: PlanDefinition): number | null => {
    if (!account || !currentTier || currentTier === 'starter' || !account.nextPaymentDate) return null;
    const currentLevel = { starter: 0, growth: 1, business: 2 }[currentTier];
    const newLevel = { starter: 0, growth: 1, business: 2 }[newPlan.tier];
    if (newLevel <= currentLevel) return null;
    const now = new Date();
    const nextPayment = new Date(account.nextPaymentDate);
    const msLeft = nextPayment.getTime() - now.getTime();
    if (msLeft <= 0) return null;
    const daysLeft = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
    const daysInPeriod = 30;
    const credit = Math.round((currentPlanPrice / daysInPeriod) * daysLeft * 100) / 100;
    const newPrice = price(newPlan);
    const charge = Math.max(0, Math.round((newPrice - credit) * 100) / 100);
    return charge > 0 ? charge : null;
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 'var(--space-16)' }}>
        <Spinner size="lg" />
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', marginTop: 'var(--space-4)' }}>
          Loading plans...
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <ErrorDisplay message={error} onRetry={fetchPlans} />
    );
  }

  return (
    <div style={{ maxWidth: 'var(--container-lg)', margin: '0 auto' }}>
      <div style={{ textAlign: 'center', marginBottom: 'var(--space-12)' }}>
        {checkoutError && (
          <div style={{ marginBottom: 'var(--space-4)' }}>
            <ErrorDisplay message={checkoutError} onRetry={() => setCheckoutError(null)} inline />
          </div>
        )}
        <h1 style={{
          fontSize: 'var(--text-4xl)',
          fontWeight: 'var(--font-weight-bold)',
          margin: '0 0 var(--space-3)',
          color: 'var(--text-primary)',
          letterSpacing: '-0.02em',
        }}>
          Choose your plan
        </h1>
        <p style={{
          fontSize: 'var(--text-lg)',
          color: 'var(--text-secondary)',
          margin: '0 0 var(--space-6)',
        }}>
          Start free, upgrade as you grow.
        </p>

        <div style={{
          display: 'inline-flex',
          background: 'var(--bg-surface)',
          borderRadius: 'var(--radius-pill)',
          padding: '3px',
        }}>
          <button
            onClick={() => setInterval('month')}
            style={{
              padding: 'var(--space-2) var(--space-4)',
              borderRadius: 'var(--radius-pill)',
              border: 'none',
              background: interval === 'month' ? 'var(--interactive-primary)' : 'transparent',
              color: interval === 'month' ? 'var(--text-on-primary)' : 'var(--text-secondary)',
              cursor: 'pointer',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-medium)',
              transition: 'all var(--duration-quick) var(--ease-standard)',
            }}
          >
            Monthly
          </button>
          <button
            onClick={() => setInterval('year')}
            style={{
              padding: 'var(--space-2) var(--space-4)',
              borderRadius: 'var(--radius-pill)',
              border: 'none',
              background: interval === 'year' ? 'var(--interactive-primary)' : 'transparent',
              color: interval === 'year' ? 'var(--text-on-primary)' : 'var(--text-secondary)',
              cursor: 'pointer',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-medium)',
              transition: 'all var(--duration-quick) var(--ease-standard)',
            }}
          >
            Annual (save ~17%)
          </button>
        </div>
      </div>

      <div style={{
        display: 'grid',
        gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, 1fr)',
        gap: 'var(--space-6)',
      }}>
        {plansMap && (['starter', 'growth', 'business'] as const).map((tier) => {
          const plan = plansMap[tier];
          const isCurrent = !!(token && currentTier === tier);
          const p = price(plan);

          return (
            <div
              key={tier}
              style={{
                background: 'var(--bg-surface)',
                border: `1px solid ${isCurrent ? 'var(--interactive-primary)' : 'var(--border-default)'}`,
                borderRadius: 'var(--radius-xl)',
                padding: 'var(--space-8)',
                display: 'flex',
                flexDirection: 'column',
                position: 'relative',
              }}
            >
              {isCurrent && (
                <span style={{
                  position: 'absolute',
                  top: '-10px',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  background: 'var(--interactive-primary)',
                  color: 'var(--text-on-primary)',
                  fontSize: 'var(--text-xs)',
                  fontWeight: 'var(--font-weight-semibold)',
                  padding: '2px 12px',
                  borderRadius: 'var(--radius-pill)',
                }}>
                  Current Plan
                </span>
              )}

              <h3 style={{
                fontSize: 'var(--text-xl)',
                fontWeight: 'var(--font-weight-bold)',
                margin: '0 0 var(--space-1)',
                color: 'var(--text-primary)',
                textTransform: 'capitalize',
              }}>
                {plan.name}
              </h3>

              <div style={{ marginBottom: 'var(--space-6)', marginTop: 'var(--space-4)' }}>
                <span style={{ fontSize: 'var(--text-4xl)', fontWeight: 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
                  {formatPrice(p, plan.currency)}
                </span>
                {p > 0 && (
                  <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                    /{interval}
                  </span>
                )}
              </div>

              <button
                onClick={() => handleSelectPlan(plan)}
                disabled={isCurrent || checkoutLoading !== null}
                style={{
                  width: '100%',
                  padding: 'var(--space-3) var(--space-6)',
                  borderRadius: 'var(--radius-md)',
                  border: isCurrent ? '1px solid var(--border-default)' : 'none',
                  background: isCurrent ? 'transparent' : 'var(--interactive-primary)',
                  color: isCurrent ? 'var(--text-secondary)' : 'var(--text-on-primary)',
                  cursor: isCurrent || checkoutLoading !== null ? 'default' : 'pointer',
                  fontSize: 'var(--text-sm)',
                  fontWeight: 'var(--font-weight-semibold)',
                  marginBottom: 'var(--space-6)',
                  transition: 'background var(--duration-quick) var(--ease-standard)',
                  opacity: isCurrent || checkoutLoading !== null ? 0.7 : 1,
                }}
              >
                {isCurrent ? 'Current Plan' : checkoutLoading === tier ? 'Loading...' : p === 0 ? 'Start Free' : 'Subscribe'}
              </button>

              {!isCurrent && p > 0 && (() => {
                const proratedCharge = getProrationEstimate(plan);
                if (proratedCharge === null) return null;
                const credit = Math.round((currentPlanPrice - (price(plan) - proratedCharge)) * 100) / 100;
                return (
                  <div style={{
                    fontSize: 'var(--text-xs)',
                    color: 'var(--status-success-fg)',
                    background: 'var(--status-success-bg)',
                    padding: 'var(--space-2) var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    marginBottom: 'var(--space-6)',
                    textAlign: 'center',
                  }}>
                    <span style={{ fontWeight: 'var(--font-weight-semibold)' }}>Prorated upgrade</span>
                    <br />
                    {credit > 0 ? `${formatPrice(credit, plan.currency)} credit` : 'No charge'} &mdash; you'll be charged {formatPrice(proratedCharge, plan.currency)} today
                  </div>
                );
              })()}

              <div style={{
                borderTop: '1px solid var(--border-default)',
                paddingTop: 'var(--space-4)',
                flex: 1,
              }}>
                <span style={{
                  fontSize: 'var(--text-xs)',
                  fontWeight: 'var(--font-weight-semibold)',
                  color: 'var(--text-muted)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                }}>
                  Features
                </span>
                <ul style={{
                  listStyle: 'none',
                  padding: 0,
                  margin: 'var(--space-3) 0 0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-2)',
                }}>
                  {plan.limits.features.map((f) => (
                    <li key={f} style={{
                      fontSize: 'var(--text-sm)',
                      color: 'var(--text-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 'var(--space-2)',
                    }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--status-success-fg)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12"/>
                      </svg>
                      {formatFeature(f)}
                    </li>
                  ))}
                </ul>

                <div style={{ marginTop: 'var(--space-4)' }}>
                  <span style={{
                    fontSize: 'var(--text-xs)',
                    fontWeight: 'var(--font-weight-semibold)',
                    color: 'var(--text-muted)',
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                  }}>
                    Limits
                  </span>
                  <ul style={{
                    listStyle: 'none',
                    padding: 0,
                    margin: 'var(--space-3) 0 0',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--space-2)',
                  }}>
                    <LimitItem label="Channels" value={formatLimit(plan.limits.channels)} />
                    <LimitItem label="Conversations/day" value={formatLimit(plan.limits.conversationsPerDay)} />
                    <LimitItem label="Users" value={formatLimit(plan.limits.users)} />
                  </ul>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LimitItem({ label, value }: { label: string; value: string }) {
  return (
    <li style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
      <span>{label}</span>
      <span style={{ color: 'var(--text-secondary)', fontWeight: 'var(--font-weight-medium)' }}>{value}</span>
    </li>
  );
}

function formatFeature(f: string): string {
  const names: Record<string, string> = {
    unified_inbox: 'Unified inbox',
    analytics: 'Analytics dashboard',
    canned_responses: 'Canned responses',
    custom_branding: 'Custom branding',
    priority_support: 'Priority support',
    api_access: 'API access',
  };
  return names[f] || f;
}

function formatLimit(n: number): string {
  return n === Infinity ? 'Unlimited' : String(n);
}
