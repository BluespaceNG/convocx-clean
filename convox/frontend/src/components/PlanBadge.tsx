import React from 'react';
import { useAuth } from '../context/AuthContext';

const planColors: Record<string, { bg: string; text: string }> = {
  starter: { bg: 'var(--bg-surface)', text: 'var(--text-secondary)' },
  growth: { bg: 'var(--status-success-bg)', text: 'var(--status-success-fg)' },
  business: { bg: 'var(--interactive-primary-subtle)', text: 'var(--text-primary)' },
};

const statusColors: Record<string, string> = {
  active: 'var(--status-success-fg)',
  past_due: 'var(--status-warning-fg)',
  canceled: 'var(--status-danger-fg)',
};

export function PlanBadge() {
  const { plan, planStatus } = useAuth();
  if (!plan) return null;

  const colors = planColors[plan] || planColors.starter;

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      gap: 'var(--space-2)',
    }}>
      <span style={{
        fontSize: 'var(--text-xs)',
        fontWeight: 'var(--font-weight-semibold)',
        textTransform: 'uppercase',
        letterSpacing: '0.05em',
        padding: '2px 8px',
        borderRadius: 'var(--radius-pill)',
        background: colors.bg,
        color: colors.text,
      }}>
        {plan}
      </span>
      {planStatus && planStatus !== 'active' && (
        <span style={{
          fontSize: 'var(--text-xs)',
          padding: '2px 8px',
          borderRadius: 'var(--radius-pill)',
          background: 'var(--status-danger-bg)',
          color: statusColors[planStatus] || 'var(--status-danger-fg)',
        }}>
          {planStatus.replace('_', ' ')}
        </span>
      )}
    </div>
  );
}
