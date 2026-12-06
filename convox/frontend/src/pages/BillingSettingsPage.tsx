import React, { useEffect, useState, useCallback } from 'react';
import { get, post } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import type { AccountInfo, PlanUsage } from '../api/types';
import { Spinner } from '../components/Spinner';
import { ErrorDisplay } from '../components/ErrorDisplay';

export function BillingSettingsPage() {
  const { token } = useAuth();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [usage, setUsage] = useState<PlanUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const fetchBilling = useCallback(() => {
    if (!token) {
      // Unauthenticated visitors should see the sign-in prompt, not a spinner.
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    Promise.all([
      get<AccountInfo>('/account', token),
      get<PlanUsage>('/account/limits', token),
    ])
      .then(([acc, usg]) => {
        setAccount(acc);
        setUsage(usg);
      })
      .catch((err) => setError(err.message || 'Failed to load billing information'))
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    fetchBilling();
  }, [fetchBilling]);

  const handleCancel = async () => {
    if (!window.confirm('Are you sure you want to cancel your subscription? You will still have access until the end of your billing period.')) {
      return;
    }

    setCancelLoading(true);
    setMessage(null);

    try {
      await post('/billing/cancel', {
        accountId: account!.accountId,
      }, token!);
      setMessage({ type: 'success', text: 'Subscription canceled. Access continues until the end of your billing period.' });
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to cancel subscription' });
    } finally {
      setCancelLoading(false);
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 'var(--space-16)' }}>
        <Spinner size="lg" />
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', marginTop: 'var(--space-4)' }}>
          Loading billing information...
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <ErrorDisplay message={error} onRetry={fetchBilling} />
    );
  }

  if (!account) {
    return (
      <div style={{ textAlign: 'center', padding: 'var(--space-16)' }}>
        <p style={{ color: 'var(--text-secondary)', marginBottom: 'var(--space-4)' }}>
          Sign in to manage your billing.
        </p>
        <a
          href="/pricing"
          style={{
            display: 'inline-block',
            padding: 'var(--space-3) var(--space-6)',
            background: 'var(--interactive-primary)',
            color: 'var(--text-on-primary)',
            borderRadius: 'var(--radius-md)',
            textDecoration: 'none',
            fontWeight: 'var(--font-weight-semibold)',
            fontSize: 'var(--text-sm)',
          }}
        >
          View Plans
        </a>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 'var(--container-md)', margin: '0 auto' }}>
      <h1 style={{
        fontSize: 'var(--text-2xl)',
        fontWeight: 'var(--font-weight-bold)',
        margin: '0 0 var(--space-8)',
        color: 'var(--text-primary)',
      }}>
        Billing Settings
      </h1>

      {message && (
        <div style={{
          padding: 'var(--space-4)',
          borderRadius: 'var(--radius-md)',
          background: message.type === 'success' ? 'var(--status-success-bg)' : 'var(--status-danger-bg)',
          color: message.type === 'success' ? 'var(--status-success-fg)' : 'var(--status-danger-fg)',
          fontSize: 'var(--text-sm)',
          marginBottom: 'var(--space-6)',
        }}>
          {message.text}
        </div>
      )}

      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-lg)',
        padding: 'var(--space-6)',
        marginBottom: 'var(--space-6)',
      }}>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 'var(--space-4)',
        }}>
          <div>
            <h2 style={{
              fontSize: 'var(--text-lg)',
              fontWeight: 'var(--font-weight-semibold)',
              margin: '0 0 var(--space-1)',
              color: 'var(--text-primary)',
              textTransform: 'capitalize',
            }}>
              {account.plan.tier} Plan
            </h2>
            <span style={{
              fontSize: 'var(--text-sm)',
              color: account.plan.status === 'active' ? 'var(--status-success-fg)' : 'var(--status-warning-fg)',
              textTransform: 'capitalize',
            }}>
              {account.plan.status.replace('_', ' ')}
            </span>
          </div>
          {account.plan.tier !== 'business' && account.plan.status === 'active' && (
            <a
              href="/pricing"
              style={{
                padding: 'var(--space-2) var(--space-4)',
                borderRadius: 'var(--radius-md)',
                background: 'var(--interactive-primary)',
                color: 'var(--text-on-primary)',
                textDecoration: 'none',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-medium)',
              }}
            >
              Upgrade
            </a>
          )}
        </div>

        <div style={{
          display: 'grid',
          gridTemplateColumns: isMobile ? '1fr' : 'repeat(2, 1fr)',
          gap: 'var(--space-4)',
          paddingTop: 'var(--space-4)',
          borderTop: '1px solid var(--border-default)',
        }}>
          <InfoField label="Account" value={account.accountName} />
          <InfoField label="Email" value={account.userEmail} />
        </div>
      </div>

      {usage && (
        <div style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--space-6)',
          marginBottom: 'var(--space-6)',
        }}>
          <h3 style={{
            fontSize: 'var(--text-base)',
            fontWeight: 'var(--font-weight-semibold)',
            margin: '0 0 var(--space-4)',
            color: 'var(--text-primary)',
          }}>
            Plan Usage
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            <UsageBar label="Channels" used={usage.channels.used} limit={usage.channels.limit} />
            <UsageBar label="Conversations (today)" used={usage.conversationsPerDay.used} limit={usage.conversationsPerDay.limit} />
            <UsageBar label="Users" used={usage.users.used} limit={usage.users.limit} />
          </div>
        </div>
      )}

      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-lg)',
        padding: 'var(--space-6)',
        marginBottom: 'var(--space-6)',
      }}>
        <h3 style={{
          fontSize: 'var(--text-base)',
          fontWeight: 'var(--font-weight-semibold)',
          margin: '0 0 var(--space-4)',
          color: 'var(--text-primary)',
        }}>
          Invoices
        </h3>
        <div style={{ textAlign: 'center', padding: 'var(--space-12)', color: 'var(--text-muted)' }}>
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginBottom: 'var(--space-3)', opacity: 0.3 }}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
          </svg>
          <p style={{ fontSize: 'var(--text-sm)', margin: 0 }}>No invoices yet</p>
        </div>
      </div>

      {account.plan.tier !== 'starter' && account.plan.status === 'active' && (
        <div style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--space-6)',
        }}>
          <h3 style={{
            fontSize: 'var(--text-base)',
            fontWeight: 'var(--font-weight-semibold)',
            margin: '0 0 var(--space-2)',
            color: 'var(--text-primary)',
          }}>
            Cancel Subscription
          </h3>
          <p style={{
            fontSize: 'var(--text-sm)',
            color: 'var(--text-secondary)',
            margin: '0 0 var(--space-4)',
          }}>
            You'll still have access until the end of your current billing period.
          </p>
          <button
            onClick={handleCancel}
            disabled={cancelLoading}
            style={{
              padding: 'var(--space-2) var(--space-4)',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--status-danger-fg)',
              background: 'transparent',
              color: 'var(--status-danger-fg)',
              cursor: cancelLoading ? 'not-allowed' : 'pointer',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-medium)',
              opacity: cancelLoading ? 0.6 : 1,
            }}
          >
            {cancelLoading ? 'Canceling...' : 'Cancel Subscription'}
          </button>
        </div>
      )}
    </div>
  );
}

function InfoField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{label}</span>
      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-primary)', margin: 'var(--space-1) 0 0', fontWeight: 'var(--font-weight-medium)' }}>
        {value}
      </p>
    </div>
  );
}

function UsageBar({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = limit === Infinity ? 0 : Math.min(100, (used / limit) * 100);
  const isNearLimit = pct >= 80 && limit !== Infinity;
  const isAtLimit = pct >= 100;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-1)' }}>
        <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>{label}</span>
        <span style={{
          fontSize: 'var(--text-sm)',
          color: isAtLimit ? 'var(--status-danger-fg)' : isNearLimit ? 'var(--status-warning-fg)' : 'var(--text-secondary)',
          fontWeight: 'var(--font-weight-medium)',
        }}>
          {used} / {limit === Infinity ? 'Unlimited' : limit}
        </span>
      </div>
      <div style={{
        width: '100%',
        height: '6px',
        background: 'var(--bg-surface-sunken)',
        borderRadius: 'var(--radius-pill)',
        overflow: 'hidden',
      }}>
        <div style={{
          width: `${pct}%`,
          height: '100%',
          background: isAtLimit ? 'var(--status-danger-fg)' : isNearLimit ? 'var(--status-warning-fg)' : 'var(--interactive-primary)',
          borderRadius: 'var(--radius-pill)',
          transition: 'width var(--duration-quick) var(--ease-standard)',
        }}/>
      </div>
    </div>
  );
}
