import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { post } from '../api/client';
import { useMediaQuery } from '../hooks/useMediaQuery';

interface ResetPasswordResponse {
  message: string;
}

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const isMobile = useMediaQuery('(max-width: 767px)');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }

    setLoading(true);

    try {
      await post<ResetPasswordResponse>('/auth/reset-password', { token, password });
      setSuccess(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to reset password');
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
            Password Reset
          </h2>
          <p style={{
            color: 'var(--text-secondary)',
            fontSize: 'var(--text-sm)',
            margin: '0 0 var(--space-6)',
            lineHeight: '1.6',
          }}>
            Your password has been reset successfully.
          </p>
          <Link
            to="/login"
            style={{
              display: 'inline-block',
              padding: 'var(--space-3) var(--space-6)',
              borderRadius: 'var(--radius-md)',
              background: 'var(--interactive-primary)',
              color: 'var(--text-on-primary)',
              textDecoration: 'none',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-semibold)',
            }}
          >
            Sign In
          </Link>
        </div>
      </div>
    );
  }

  if (!token) {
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
            Invalid Reset Link
          </h2>
          <p style={{
            color: 'var(--text-secondary)',
            fontSize: 'var(--text-sm)',
            margin: '0 0 var(--space-6)',
          }}>
            This password reset link is invalid or missing. Please request a new one.
          </p>
          <Link
            to="/forgot-password"
            style={{
              color: 'var(--text-link)',
              textDecoration: 'underline',
              textUnderlineOffset: '0.2em',
              fontWeight: 'var(--font-weight-medium)',
              fontSize: 'var(--text-sm)',
            }}
          >
            Request a new reset link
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
          Set New Password
        </h2>
        <p style={{
          color: 'var(--text-secondary)',
          fontSize: 'var(--text-sm)',
          margin: '0 0 var(--space-6)',
        }}>
          Enter your new password below.
        </p>

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 'var(--space-4)' }}>
            <label style={{
              display: 'block',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-medium)',
              color: 'var(--text-secondary)',
              marginBottom: 'var(--space-2)',
            }}>
              New Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min. 8 characters"
              autoComplete="new-password"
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

          <div style={{ marginBottom: 'var(--space-6)' }}>
            <label style={{
              display: 'block',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-medium)',
              color: 'var(--text-secondary)',
              marginBottom: 'var(--space-2)',
            }}>
              Confirm Password
            </label>
            <input
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat your password"
              autoComplete="new-password"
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
            <div style={{
              padding: 'var(--space-3)',
              borderRadius: 'var(--radius-md)',
              background: 'var(--color-error-bg)',
              color: 'var(--status-danger-fg)',
              fontSize: 'var(--text-sm)',
              marginBottom: 'var(--space-4)',
            }}>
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
            {loading ? 'Resetting...' : 'Reset Password'}
          </button>
        </form>

        <p style={{
          fontSize: 'var(--text-sm)',
          color: 'var(--text-muted)',
          textAlign: 'center',
          marginTop: 'var(--space-4)',
          marginBottom: 0,
        }}>
          <Link to="/login" style={{ color: 'var(--text-link)', textDecoration: 'underline', textUnderlineOffset: '0.2em', fontWeight: 'var(--font-weight-medium)' }}>
            Back to Sign In
          </Link>
        </p>
      </div>
    </div>
  );
}
