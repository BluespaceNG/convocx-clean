import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';

type ConsentChoice = 'accepted' | 'declined';

export function CookieConsent() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem('cookie_consent');
    if (!stored) {
      setVisible(true);
    }
  }, []);

  const handleChoice = useCallback((choice: ConsentChoice) => {
    localStorage.setItem('cookie_consent', choice);
    setVisible(false);
  }, []);

  if (!visible) return null;

  const bannerStyle: React.CSSProperties = {
    position: 'fixed',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 'var(--z-modal)',
    background: 'var(--bg-surface)',
    borderTop: '1px solid var(--border-default)',
    padding: 'var(--space-4) var(--space-6)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 'var(--space-4)',
    flexWrap: 'wrap',
    boxShadow: '0 -4px 24px rgba(0, 0, 0, 0.4)',
    fontSize: 'var(--text-sm)',
    color: 'var(--text-secondary)',
    lineHeight: 1.6,
  };

  const textStyle: React.CSSProperties = {
    flex: 1,
    minWidth: 0,
  };

  const actionsStyle: React.CSSProperties = {
    display: 'flex',
    gap: 'var(--space-3)',
    alignItems: 'center',
    flexShrink: 0,
  };

  const acceptBtnStyle: React.CSSProperties = {
    padding: 'var(--space-2) var(--space-4)',
    background: 'var(--interactive-primary)',
                color: 'var(--text-on-primary)',
    border: 'none',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
    fontSize: 'var(--text-sm)',
    fontWeight: 'var(--font-weight-semibold)',
    whiteSpace: 'nowrap',
    minHeight: '36px',
    minWidth: 'auto',
  };

  const declineBtnStyle: React.CSSProperties = {
    padding: 'var(--space-2) var(--space-4)',
    background: 'transparent',
    color: 'var(--text-muted)',
    border: '1px solid var(--border-default)',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
    fontSize: 'var(--text-sm)',
    whiteSpace: 'nowrap',
    minHeight: '36px',
    minWidth: 'auto',
  };

  return (
    <div style={bannerStyle} role="alertdialog" aria-label="Cookie consent">
      <div style={textStyle}>
        We use essential cookies for authentication and session management.
        By continuing, you agree to our{' '}
        <Link
          to="/privacy"
          style={{
            color: 'var(--text-link)',
            textDecoration: 'underline',
            textUnderlineOffset: '0.2em',
            fontWeight: 'var(--font-weight-medium)',
          }}
        >
          Privacy Policy
        </Link>.
      </div>
      <div style={actionsStyle}>
        <button
          style={declineBtnStyle}
          onClick={() => handleChoice('declined')}
        >
          Decline
        </button>
        <button
          style={acceptBtnStyle}
          onClick={() => handleChoice('accepted')}
        >
          Accept All
        </button>
      </div>
    </div>
  );
}
