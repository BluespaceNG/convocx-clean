import React from 'react';
import { Link } from 'react-router-dom';

interface Props {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;

      return (
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh',
          padding: 'var(--space-8)',
          textAlign: 'center',
          background: 'var(--bg-canvas)',
          color: 'var(--text-primary)',
          fontFamily: 'var(--font-sans)',
        }}>
          <div style={{
            fontSize: 'var(--text-lg)',
            marginBottom: 'var(--space-8)',
            letterSpacing: '-0.4px',
          }}>
            <span style={{ fontWeight: 'var(--font-weight-semibold)' }}>Convo</span>
            <span style={{ fontWeight: 'var(--font-weight-extrabold)', color: 'var(--interactive-primary)' }}>CX</span>
          </div>
          <div style={{
            width: 56,
            height: 56,
            borderRadius: 'var(--radius-2xl)',
            background: 'var(--status-danger-bg)',
            color: 'var(--status-danger-fg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 'var(--space-6)',
          }}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <h1 style={{
            fontSize: 'var(--text-xl)',
            fontWeight: 'var(--font-weight-bold)',
            margin: '0 0 var(--space-2)',
          }}>
            Something went wrong
          </h1>
          <p style={{
            color: 'var(--text-secondary)',
            fontSize: 'var(--text-sm)',
            margin: '0 0 var(--space-6)',
            maxWidth: 400,
          }}>
            An unexpected error occurred. Please try refreshing the page.
          </p>
          <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              onClick={() => window.location.reload()}
              style={{
                padding: 'var(--space-3) var(--space-6)',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                background: 'var(--interactive-primary)',
                color: 'var(--text-on-primary)',
                cursor: 'pointer',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-semibold)',
                fontFamily: 'inherit',
              }}
            >
              Refresh Page
            </button>
            <Link
              to="/"
              style={{
                padding: 'var(--space-3) var(--space-6)',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-default)',
                background: 'transparent',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-medium)',
                textDecoration: 'none',
                fontFamily: 'inherit',
              }}
            >
              Back to Home
            </Link>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
