import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { Link } from 'react-router-dom';

export function TrialBanner() {
  const { account } = useAuth();
  const [dismissed, setDismissed] = useState(false);

  if (!account?.trial || dismissed) return null;

  const { daysLeft } = account.trial;
  const totalDays = 14;
  const pct = Math.max(0, Math.min(100, (daysLeft / totalDays) * 100));
  const isEnding = daysLeft <= 3;

  return (
    <div style={{
      background: isEnding
        ? 'linear-gradient(135deg, color-mix(in srgb, var(--status-danger-fg) 15%, transparent), color-mix(in srgb, var(--status-warning-fg) 10%, transparent))'
        : 'linear-gradient(135deg, color-mix(in srgb, var(--interactive-primary) 12%, transparent), color-mix(in srgb, var(--color-accent-400) 8%, transparent))',
      borderBottom: `1px solid ${isEnding ? 'color-mix(in srgb, var(--status-danger-fg) 20%, transparent)' : 'color-mix(in srgb, var(--interactive-primary) 15%, transparent)'}`,
      padding: 'var(--space-3) var(--space-6)',
      display: 'flex',
      alignItems: 'center',
      gap: 'var(--space-4)',
      fontSize: 'var(--text-sm)',
    }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-3)',
        flex: 1,
      }}>
        <span style={{ fontSize: 'var(--text-base)' }}>
          {isEnding ? '\u{1F6A8}' : '\u{1F389}'}
        </span>
        <span style={{ color: 'var(--text-primary)', fontWeight: 'var(--font-weight-medium)' }}>
          {isEnding
            ? `Trial ending soon — ${daysLeft} day${daysLeft !== 1 ? 's' : ''} left`
            : `${daysLeft} day${daysLeft !== 1 ? 's' : ''} left in your free trial`}
        </span>

        <div style={{
          width: '100px',
          height: '4px',
          background: 'var(--bg-surface)',
          borderRadius: 'var(--radius-pill)',
          overflow: 'hidden',
          flexShrink: 0,
        }}>
          <div style={{
            width: `${pct}%`,
            height: '100%',
            background: isEnding ? 'var(--status-danger-fg)' : 'var(--interactive-primary)',
            borderRadius: 'var(--radius-pill)',
            transition: 'width var(--duration-quick) var(--ease-standard)',
          }}/>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
        <Link
          to="/pricing"
          style={{
            padding: 'var(--space-1) var(--space-3)',
            borderRadius: 'var(--radius-md)',
            background: isEnding ? 'var(--status-danger-fg)' : 'var(--interactive-primary)',
            color: 'var(--text-on-primary)',
            fontSize: 'var(--text-xs)',
            fontWeight: 'var(--font-weight-semibold)',
            textDecoration: 'none',
          }}
        >
          Upgrade Now
        </Link>
        <button
          onClick={() => setDismissed(true)}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-muted)',
            cursor: 'pointer',
            padding: 'var(--space-1)',
            fontSize: 'var(--text-sm)',
            lineHeight: 1,
          }}
          title="Dismiss"
          aria-label="Dismiss"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
    </div>
  );
}
