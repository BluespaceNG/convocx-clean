import React from 'react';
import { useAuth } from '../context/AuthContext';
import type { PlanTier } from '../api/types';

const PLAN_LEVEL: Record<PlanTier, number> = { starter: 0, growth: 1, business: 2 };

interface FeatureGateProps {
  minPlan: PlanTier;
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

export function FeatureGate({ minPlan, children, fallback }: FeatureGateProps) {
  const { plan, planStatus } = useAuth();
  const currentLevel = plan ? PLAN_LEVEL[plan] : 0;
  const requiredLevel = PLAN_LEVEL[minPlan];

  if (planStatus !== 'active' || currentLevel < requiredLevel) {
    if (fallback) return <>{fallback}</>;
    return <UpgradePrompt currentPlan={plan ?? 'starter'} requiredPlan={minPlan} />;
  }

  return <>{children}</>;
}

interface UpgradePromptProps {
  currentPlan: PlanTier;
  requiredPlan: PlanTier;
  featureName?: string;
}

export function UpgradePrompt({ currentPlan, requiredPlan, featureName }: UpgradePromptProps) {
  return (
    <div style={{
      background: 'var(--bg-surface)',
      border: '1px solid var(--border-default)',
      borderRadius: 'var(--radius-lg)',
      padding: 'var(--space-6)',
      textAlign: 'center',
    }}>
      <div style={{
        width: '48px',
        height: '48px',
        borderRadius: 'var(--radius-pill)',
        background: 'var(--interactive-primary-subtle)',
        color: 'var(--interactive-primary)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 'var(--text-xl)',
        fontWeight: 'var(--font-weight-bold)',
        margin: '0 auto var(--space-4)',
      }}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
        </svg>
      </div>
      <h3 style={{
        fontSize: 'var(--text-lg)',
        fontWeight: 'var(--font-weight-semibold)',
        color: 'var(--text-primary)',
        margin: '0 0 var(--space-2)',
      }}>
        {featureName ? `${featureName} requires ${requiredPlan}` : `Upgrade to ${requiredPlan}`}
      </h3>
      <p style={{
        color: 'var(--text-secondary)',
        fontSize: 'var(--text-sm)',
        margin: '0 0 var(--space-4)',
      }}>
        You're on the <strong>{currentPlan}</strong> plan. Upgrade to unlock this feature.
      </p>
      <a
        href="/pricing"
        style={{
          display: 'inline-block',
          padding: 'var(--space-2) var(--space-6)',
          background: 'var(--interactive-primary)',
                  color: 'var(--text-on-primary)',
          borderRadius: 'var(--radius-md)',
          fontWeight: 'var(--font-weight-semibold)',
          fontSize: 'var(--text-sm)',
          textDecoration: 'none',
        }}
      >
        View Plans
      </a>
    </div>
  );
}
