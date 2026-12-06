import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export function MaintenancePage() {
  const { token } = useAuth();
  const navigate = useNavigate();

  const isAdmin = token && token.length > 0;

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'var(--bg-canvas)',
      fontFamily: 'var(--font-sans)',
      padding: 'var(--space-8)',
      textAlign: 'center',
    }}>
      <div style={{
        maxWidth: '480px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 'var(--space-6)',
      }}>
        <div style={{
          width: 64,
          height: 64,
          borderRadius: 'var(--radius-2xl)',
          background: 'var(--interactive-primary-subtle)',
          color: 'var(--interactive-primary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            <line x1="12" y1="8" x2="12" y2="12"/>
            <line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
        </div>
        <div>
          <h1 style={{
            fontSize: 'var(--text-2xl)',
            fontWeight: 'var(--font-weight-bold)',
            margin: '0 0 var(--space-2)',
            color: 'var(--text-primary)',
          }}>
            We'll be right back
          </h1>
          <p style={{
            fontSize: 'var(--text-sm)',
            color: 'var(--text-secondary)',
            margin: 0,
            lineHeight: 1.6,
          }}>
            ConvoCX is currently undergoing scheduled maintenance. We'll be back shortly.
            Thank you for your patience.
          </p>
        </div>

        {isAdmin && (
          <div style={{
            padding: 'var(--space-3) var(--space-4)',
            background: 'var(--status-warning-bg)',
            border: '1px solid var(--color-warning-100)',
            borderRadius: 'var(--radius-md)',
            fontSize: 'var(--text-sm)',
            color: 'var(--status-warning-fg)',
            width: '100%',
          }}>
            You are seeing this page because maintenance mode is enabled. Logged-in admins can still access the app.
          </div>
        )}

        <div style={{
          display: 'flex',
          gap: 'var(--space-3)',
          flexWrap: 'wrap',
          justifyContent: 'center',
        }}>
          {isAdmin && (
            <button
              onClick={() => navigate('/admin/settings')}
              style={{
                padding: 'var(--space-3) var(--space-6)',
                background: 'var(--interactive-primary)',
                color: 'var(--text-on-primary)',
                border: 'none',
                borderRadius: 'var(--radius-md)',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-semibold)',
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              Go to Admin Settings
            </button>
          )}
          <button
            onClick={() => navigate('/')}
            style={{
              padding: 'var(--space-3) var(--space-6)',
              background: 'transparent',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border-default)',
              borderRadius: 'var(--radius-md)',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-medium)',
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            Back to Home
          </button>
        </div>

        <div style={{
          fontSize: 'var(--text-xs)',
          color: 'var(--text-muted)',
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-2)',
        }}>
          <span style={{
            display: 'inline-block',
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: 'var(--status-warning-fg)',
            animation: 'convox-pulse 2s ease-in-out infinite',
          }} />
          Maintenance in progress
        </div>
      </div>
    </div>
  );
}
