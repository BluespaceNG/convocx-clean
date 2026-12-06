import React from 'react';

interface Props {
  message: string;
  onRetry?: () => void;
  inline?: boolean;
}

export function ErrorDisplay({ message, onRetry, inline }: Props) {
  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 'var(--space-4)',
      padding: inline ? 'var(--space-4)' : 'var(--space-16)',
      textAlign: 'center',
    }}>
      <svg
        width="32"
        height="32"
        viewBox="0 0 24 24"
        fill="none"
        stroke="var(--status-danger-fg)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: 0.7 }}
      >
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="8" x2="12" y2="12" />
        <line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
      <div>
        <p style={{
          color: 'var(--status-danger-fg)',
          fontSize: 'var(--text-sm)',
          margin: 0,
          fontWeight: 'var(--font-weight-medium)',
        }}>
          {message}
        </p>
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          aria-label="Try again"
          style={{
            padding: 'var(--space-2) var(--space-4)',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--status-danger-fg)',
            background: 'transparent',
            color: 'var(--status-danger-fg)',
            cursor: 'pointer',
            fontSize: 'var(--text-sm)',
            fontWeight: 'var(--font-weight-medium)',
          }}
        >
          Try Again
        </button>
      )}
    </div>
  );
}
