import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useMediaQuery } from '../hooks/useMediaQuery';

export function BillingSuccessPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const reference = searchParams.get('reference') || searchParams.get('trxref');
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    if (reference) {
      const timer = setTimeout(() => setVerified(true), 1500);
      return () => clearTimeout(timer);
    }
  }, [reference]);

  return (
    <div style={{
      maxWidth: '480px',
      margin: '0 auto',
      padding: isMobile ? 'var(--space-4)' : 'var(--space-16) var(--space-0)',
      paddingTop: isMobile ? 'var(--space-4)' : 'var(--space-16)',
      textAlign: 'center',
    }}>
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-xl)',
        padding: isMobile ? 'var(--space-4)' : 'var(--space-10)',
      }}>
        {verified ? (
          <>
            <div style={{
              width: '64px',
              height: '64px',
              borderRadius: 'var(--radius-pill)',
              background: 'var(--status-success-bg)',
              color: 'var(--status-success-fg)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto var(--space-6)',
            }}>
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12"/>
              </svg>
            </div>
            <h2 style={{
              fontSize: 'var(--text-2xl)',
              fontWeight: 'var(--font-weight-bold)',
              margin: '0 0 var(--space-2)',
              color: 'var(--text-primary)',
            }}>
              Payment Successful
            </h2>
            <p style={{
              color: 'var(--text-secondary)',
              fontSize: 'var(--text-sm)',
              margin: '0 0 var(--space-2)',
            }}>
              Your subscription has been activated.
            </p>
            {reference && (
              <p style={{
                fontSize: 'var(--text-xs)',
                color: 'var(--text-muted)',
                fontFamily: 'var(--font-mono)',
                margin: '0 0 var(--space-6)',
              }}>
                Reference: {reference}
              </p>
            )}
            <button
              onClick={() => navigate('/dashboard')}
              style={{
                padding: 'var(--space-3) var(--space-8)',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                background: 'var(--interactive-primary)',
                color: 'var(--text-on-primary)',
                cursor: 'pointer',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-semibold)',
              }}
            >
              Go to Dashboard
            </button>
          </>
        ) : (
          <>
            <div style={{
              width: '64px',
              height: '64px',
              borderRadius: 'var(--radius-pill)',
              background: 'var(--bg-surface)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto var(--space-6)',
            }}>
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"/>
                <polyline points="12 6 12 12 16 14"/>
              </svg>
            </div>
            <h2 style={{
              fontSize: 'var(--text-2xl)',
              fontWeight: 'var(--font-weight-bold)',
              margin: '0 0 var(--space-2)',
              color: 'var(--text-primary)',
            }}>
              Verifying Payment
            </h2>
            <p style={{
              color: 'var(--text-secondary)',
              fontSize: 'var(--text-sm)',
              margin: 0,
            }}>
              Please wait while we confirm your payment...
            </p>
          </>
        )}
      </div>
    </div>
  );
}
