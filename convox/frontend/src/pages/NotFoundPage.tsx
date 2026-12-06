import React from 'react';
import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'var(--bg-canvas)',
      fontFamily: 'var(--font-sans)',
      padding: 'var(--space-8)',
    }}>
      <div style={{
        textAlign: 'center',
        maxWidth: '400px',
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
          fontSize: 'var(--text-display)',
          fontWeight: 'var(--font-weight-extrabold)',
          color: 'var(--text-secondary)',
          lineHeight: 1,
          marginBottom: 'var(--space-4)',
        }}>404</div>
        <h1 style={{
          fontSize: 'var(--text-2xl)',
          fontWeight: 'var(--font-weight-bold)',
          margin: '0 0 var(--space-2)',
          color: 'var(--text-primary)',
        }}>Page not found</h1>
        <p style={{
          fontSize: 'var(--text-sm)',
          color: 'var(--text-secondary)',
          margin: '0 0 var(--space-8)',
        }}>
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link to="/" style={{
            padding: 'var(--space-3) var(--space-6)',
            background: 'var(--interactive-primary)',
            color: 'var(--text-on-primary)',
            borderRadius: 'var(--radius-md)',
            textDecoration: 'none',
            fontSize: 'var(--text-sm)',
            fontWeight: 'var(--font-weight-semibold)',
          }}>Back to Home</Link>
          <Link to="/dashboard" style={{
            padding: 'var(--space-3) var(--space-6)',
            background: 'transparent',
            color: 'var(--text-secondary)',
            border: '1px solid var(--border-default)',
            borderRadius: 'var(--radius-md)',
            textDecoration: 'none',
            fontSize: 'var(--text-sm)',
            fontWeight: 'var(--font-weight-medium)',
          }}>Go to Dashboard</Link>
        </div>
      </div>
    </div>
  );
}
