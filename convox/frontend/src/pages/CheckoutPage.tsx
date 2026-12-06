import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { post } from '../api/client';
import { useMediaQuery } from '../hooks/useMediaQuery';
import type { CheckoutResponse, PlanTier, BillingInterval } from '../api/types';

export function CheckoutPage() {
  const [searchParams] = useSearchParams();
  const plan = (searchParams.get('plan') || 'starter') as PlanTier;
  const interval = (searchParams.get('interval') || 'month') as BillingInterval;
  const isMobile = useMediaQuery('(max-width: 767px)');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    accountName: '',
    email: '',
  });

  const planNames = { starter: 'Starter', growth: 'Growth', business: 'Business' };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const accountId = crypto.randomUUID();
      const result = await post<CheckoutResponse>('/billing/checkout', {
        accountId,
        accountName: form.accountName,
        userEmail: form.email,
        plan,
        interval,
      });

      window.location.href = result.url;
    } catch (err: any) {
      setError(err.message || 'Failed to start checkout');
      setLoading(false);
    }
  };

  return (
    <div style={{
      maxWidth: '480px',
      margin: '0 auto',
      padding: isMobile ? 'var(--space-4)' : 'var(--space-10) var(--space-0)',
      paddingTop: isMobile ? 'var(--space-4)' : 'var(--space-10)',
    }}>
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-xl)',
        padding: isMobile ? 'var(--space-4)' : 'var(--space-8)',
      }}>
        <h2 style={{
          fontSize: 'var(--text-2xl)',
          fontWeight: 'var(--font-weight-bold)',
          margin: '0 0 var(--space-2)',
          color: 'var(--text-primary)',
        }}>
          Subscribe to {planNames[plan]}
        </h2>
        <p style={{
          color: 'var(--text-secondary)',
          fontSize: 'var(--text-sm)',
          margin: '0 0 var(--space-6)',
        }}>
          Billed {interval === 'year' ? 'annually' : 'monthly'}
        </p>

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 'var(--space-4)' }}>
            <label style={{
              display: 'block',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-medium)',
              color: 'var(--text-secondary)',
              marginBottom: 'var(--space-2)',
            }}>
              Account Name
            </label>
            <input
              type="text"
              required
              value={form.accountName}
              onChange={(e) => setForm({ ...form, accountName: e.target.value })}
              placeholder="My Company"
              style={{
                width: '100%',
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-default)',
                background: 'var(--bg-surface-sunken)',
                color: 'var(--text-primary)',
                fontSize: 'var(--text-sm)',
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div style={{ marginBottom: 'var(--space-6)' }}>
            <label style={{
              display: 'block',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-medium)',
              color: 'var(--text-secondary)',
              marginBottom: 'var(--space-2)',
            }}>
              Email
            </label>
            <input
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="you@example.com"
              style={{
                width: '100%',
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-default)',
                background: 'var(--bg-surface-sunken)',
                color: 'var(--text-primary)',
                fontSize: 'var(--text-sm)',
                boxSizing: 'border-box',
              }}
            />
          </div>

          {error && (
            <div style={{
              padding: 'var(--space-3)',
              borderRadius: 'var(--radius-md)',
              background: 'var(--color-error-bg)',
              color: 'var(--status-danger-fg)',
              fontSize: 'var(--text-sm)',
              marginBottom: 'var(--space-4)',
            }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{
              width: '100%',
              padding: 'var(--space-3) var(--space-6)',
              borderRadius: 'var(--radius-md)',
              border: 'none',
              background: 'var(--interactive-primary)',
              color: 'var(--text-on-primary)',
              cursor: loading ? 'not-allowed' : 'pointer',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-semibold)',
              opacity: loading ? 0.7 : 1,
            }}
          >
            {loading ? 'Redirecting to payment...' : 'Proceed to Payment'}
          </button>
        </form>

        <p style={{
          fontSize: 'var(--text-xs)',
          color: 'var(--text-muted)',
          textAlign: 'center',
          marginTop: 'var(--space-4)',
        }}>
          Secured by Paystack. You'll be redirected to complete your payment.
        </p>
      </div>
    </div>
  );
}
