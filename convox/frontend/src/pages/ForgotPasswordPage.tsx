import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { post } from '../api/client';
import { useMediaQuery } from '../hooks/useMediaQuery';

interface ForgotPasswordResponse {
  message: string;
  resetUrl?: string;
}

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [resetUrl, setResetUrl] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const result = await post<ForgotPasswordResponse>('/auth/forgot-password', { email });
      setSuccess(true);
      if (result.resetUrl) {
        setResetUrl(result.resetUrl);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <div style={{
        maxWidth: '480px',
        margin: '0 auto',
        padding: isMobile ? 'var(--space-4)' : 'var(--space-10) var(--space-0)',
        paddingTop: isMobile ? 'var(--space-4)' : 'var(--space-10)',
      }}>
        <div style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-lg)',
          padding: isMobile ? 'var(--space-4)' : 'var(--space-8)',
          textAlign: 'center',
        }}>
          <h2 style={{
            fontSize: 'var(--text-2xl)',
            fontWeight: 'var(--font-weight-bold)',
            margin: '0 0 var(--space-4)',
            color: 'var(--text-primary)',
          }}>
            Check Your Email
          </h2>
          <p style={{
            color: 'var(--text-secondary)',
            fontSize: 'var(--text-sm)',
            margin: '0 0 var(--space-6)',
            lineHeight: '1.6',
          }}>
            If an account exists with that email, we've sent a password reset link.
          </p>
          {resetUrl && (
            <div style={{
              padding: 'var(--space-3)',
              borderRadius: 'var(--radius-md)',
              background: 'var(--status-success-bg)',
              color: 'var(--status-success-fg)',
              fontSize: 'var(--text-sm)',
              marginBottom: 'var(--space-4)',
            }}>
              Dev mode:{' '}
              <button
                onClick={() => navigate(resetUrl.replace(window.location.origin, ''))}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-link)',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                  fontSize: 'var(--text-sm)',
                  fontWeight: 'var(--font-weight-medium)',
                  padding: 0,
                  minHeight: '44px',
                  minWidth: 0,
                }}
              >
                Click here to reset password
              </button>
            </div>
          )}
          <Link
            to="/login"
            style={{
              color: 'var(--text-link)',
              textDecoration: 'underline',
              textUnderlineOffset: '0.2em',
              fontWeight: 'var(--font-weight-medium)',
              fontSize: 'var(--text-sm)',
            }}
          >
            Back to Sign In
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div style={{
      maxWidth: '480px',
      margin: '0 auto',
      padding: isMobile ? 'var(--space-4)' : 'var(--space-10) var(--space-0)',
      paddingTop: isMobile ? 'var(--space-4)' : 'var(--space-10)',
    }}>
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-lg)',
        padding: isMobile ? 'var(--space-4)' : 'var(--space-8)',
      }}>
        <h2 style={{
          fontSize: 'var(--text-2xl)',
          fontWeight: 'var(--font-weight-bold)',
          margin: '0 0 var(--space-2)',
          color: 'var(--text-primary)',
        }}>
          Forgot Password
        </h2>
        <p style={{
          color: 'var(--text-secondary)',
          fontSize: 'var(--text-sm)',
          margin: '0 0 var(--space-6)',
        }}>
          Enter your email and we'll send you a reset link.
        </p>

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 'var(--space-6)' }}>
            <label
              htmlFor="forgot-email"
              style={{
                display: 'block',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-medium)',
                color: 'var(--text-secondary)',
                marginBottom: 'var(--space-2)',
              }}
            >
              Email
            </label>
            <input
              id="forgot-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'forgot-error' : undefined}
              style={{
                width: '100%',
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-default)',
                background: 'var(--bg-surface-sunken)',
                color: 'var(--text-primary)',
                fontSize: 'var(--text-sm)',
                boxSizing: 'border-box',
              }}
            />
          </div>

          {error && (
            <div
              id="forgot-error"
              role="alert"
              style={{
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                background: 'var(--color-error-bg)',
                color: 'var(--color-error-fg)',
                fontSize: 'var(--text-sm)',
                marginBottom: 'var(--space-4)',
              }}
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{
              width: '100%',
              padding: 'var(--space-3) var(--space-6)',
              borderRadius: 'var(--radius-md)',
              border: 'none',
              background: 'var(--interactive-primary)',
              color: 'var(--text-on-primary)',
              cursor: loading ? 'not-allowed' : 'pointer',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-semibold)',
              opacity: loading ? 0.7 : 1,
            }}
          >
            {loading ? 'Sending...' : 'Send Reset Link'}
          </button>
        </form>

        <p style={{
          fontSize: 'var(--text-sm)',
          color: 'var(--text-muted)',
          textAlign: 'center',
          marginTop: 'var(--space-4)',
          marginBottom: 0,
        }}>
          <Link to="/login" style={{ color: 'var(--text-link)', textDecoration: 'none', fontWeight: 'var(--font-weight-medium)' }}>
            Back to Sign In
          </Link>
        </p>
      </div>
    </div>
  );
}
