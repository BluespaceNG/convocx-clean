import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { FeatureGate } from '../components/FeatureGate';
import { Skeleton } from '../components/Skeleton';
import { ErrorDisplay } from '../components/ErrorDisplay';

export function DashboardPage() {
  const { account, loading, error } = useAuth();
  const navigate = useNavigate();

  if (loading) {
    return (
      <div style={{ maxWidth: 'var(--container-xl)', margin: '0 auto' }}>
        <div style={{ marginBottom: 'var(--space-8)' }}>
          <Skeleton variant="text" width="60%" height={28} count={1} />
          <div style={{ marginTop: 'var(--space-2)' }}>
            <Skeleton variant="text" width="40%" height={16} count={1} />
          </div>
        </div>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))',
          gap: 'var(--space-6)',
        }}>
          <Skeleton variant="card" count={6} />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ maxWidth: 'var(--container-xl)', margin: '0 auto' }}>
        <ErrorDisplay
          message="Unable to load your dashboard. Please check your connection and try again."
          onRetry={() => window.location.reload()}
        />
      </div>
    );
  }

  if (!account) return null;

  return (
    <div style={{ maxWidth: 'var(--container-xl)', margin: '0 auto' }}>
      <div style={{ marginBottom: 'var(--space-8)' }}>
        <h1 style={{
          fontSize: 'var(--text-3xl)',
          fontWeight: 'var(--font-weight-bold)',
          margin: '0 0 var(--space-2)',
          color: 'var(--text-primary)',
        }}>
          Welcome back, {account.accountName}
        </h1>
        <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
          Every conversation, one inbox.
        </p>
      </div>

      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
        gap: 'var(--space-4)',
        marginBottom: 'var(--space-8)',
      }}>
        {[
          { label: 'Conversations Today', value: '—', color: 'var(--interactive-primary)', change: '+12% from yesterday', positive: true, icon: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/> },
          { label: 'Avg Response Time', value: '—', color: 'var(--color-success-500)', change: '-3s from last week', positive: true, icon: <><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></> },
          { label: 'Resolution Rate', value: '—', color: 'var(--color-accent-400)', change: 'No change', positive: true, icon: <><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></> },
          { label: 'Team Online', value: '—', color: 'var(--color-warning-500)', change: 'Real-time', positive: true, icon: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></> },
        ].map((stat) => (
          <div key={stat.label} style={{
            background: 'var(--bg-surface)', border: '1px solid var(--border-default)',
            borderRadius: 'var(--radius-xl)', padding: 'var(--space-4)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', marginBottom: 'var(--space-3)' }}>
              <div style={{
                width: 40, height: 40, borderRadius: 'var(--radius-lg)',
                background: `${stat.color}15`, color: stat.color,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{stat.icon}</svg>
              </div>
              <div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{stat.label}</div>
                <div style={{ fontSize: 'var(--text-xl)', fontWeight: 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>{stat.value}</div>
              </div>
            </div>
            <div style={{ fontSize: 'var(--text-xs)', color: stat.positive ? 'var(--status-success-fg)' : 'var(--status-danger-fg)' }}>
              {stat.change}
            </div>
          </div>
        ))}
      </div>

      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))',
        gap: 'var(--space-6)',
        overflowX: 'auto',
      }}>
        <FeatureGate minPlan="starter">
          <DashboardCard
            title="Unified Inbox"
            description="View all your messages from WhatsApp, Telegram, Email, and Social in one place."
            icon="message"
            onClick={() => navigate('/inbox')}
          />
        </FeatureGate>

        <FeatureGate minPlan="growth">
          <DashboardCard
            title="Analytics"
            description="Track response times, conversation volumes, and team performance."
            icon="chart"
          />
        </FeatureGate>

        <FeatureGate minPlan="growth">
          <DashboardCard
            title="Canned Responses"
            description="Create and reuse message templates for faster replies."
            icon="template"
          />
        </FeatureGate>

        <FeatureGate minPlan="business">
          <DashboardCard
            title="Custom Branding"
            description="White-label the inbox with your own logo, colors, and domain."
            icon="brand"
          />
        </FeatureGate>

        <FeatureGate minPlan="business">
          <DashboardCard
            title="API Access"
            description="Integrate ConvoCX with your existing tools and workflows."
            icon="api"
          />
        </FeatureGate>

        <FeatureGate minPlan="business">
          <DashboardCard
            title="Priority Support"
            description="Get dedicated support with guaranteed response times."
            icon="support"
          />
        </FeatureGate>
      </div>
    </div>
  );
}

function DashboardCard({ title, description, icon, onClick }: { title: string; description: string; icon: string; onClick?: () => void }) {
  const icons: Record<string, JSX.Element> = {
    message: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>,
    chart: <><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></>,
    template: <><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></>,
    brand: <><polygon points="12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5 12 2"/><line x1="12" y1="22" x2="12" y2="15.5"/></>,
    api: <><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></>,
    support: <><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></>,
  };

  return (
    <div
      onClick={onClick}
      style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-lg)',
        padding: 'var(--space-6)',
        cursor: onClick ? 'pointer' : 'default',
        transition: 'border-color var(--duration-quick) var(--ease-standard)',
      }}
      onMouseEnter={(e) => { if (onClick) (e.currentTarget as HTMLDivElement).style.borderColor = 'var(--interactive-primary)'; }}
      onMouseLeave={(e) => { if (onClick) (e.currentTarget as HTMLDivElement).style.borderColor = 'var(--border-default)'; }}
    >
      <div style={{
        width: '40px',
        height: '40px',
        borderRadius: 'var(--radius-md)',
        background: 'var(--interactive-primary-subtle)',
        color: 'var(--interactive-primary)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 'var(--space-4)',
      }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {icons[icon]}
        </svg>
      </div>
      <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 'var(--font-weight-semibold)', margin: '0 0 var(--space-2)', color: 'var(--text-primary)' }}>
        {title}
      </h3>
      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', margin: 0, lineHeight: 'var(--text-base--lh)' }}>
        {description}
      </p>
    </div>
  );
}
