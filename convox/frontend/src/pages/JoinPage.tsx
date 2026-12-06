import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { get, post } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useMediaQuery } from '../hooks/useMediaQuery';

interface InviteInfo {
  accountName: string;
  email: string;
  role: string;
}

interface JoinResponse {
  token: string;
  user: { id: string; email: string; displayName: string; role: string };
}

export function JoinPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const navigate = useNavigate();
  const { login } = useAuth();
  const isMobile = useMediaQuery('(max-width: 767px)');

  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [joinLoading, setJoinLoading] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setError('No invite token provided');
      setLoading(false);
      return;
    }

    get<InviteInfo>(`/teams/join/${token}`)
      .then((data) => {
        setInvite(data);
        setDisplayName(data.email.split('@')[0]);
      })
      .catch((err: any) => {
        setError(err.message || 'Invalid or expired invite link');
      })
      .finally(() => setLoading(false));
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (password !== confirmPassword) {
      setJoinError('Passwords do not match');
      return;
    }

    if (password.length < 8) {
      setJoinError('Password must be at least 8 characters');
      return;
    }

    setJoinLoading(true);
    setJoinError(null);

    try {
      const result = await post<JoinResponse>('/teams/join', {
        token,
        password,
        displayName,
      });
      await login(result.token);
      navigate('/dashboard');
    } catch (err: any) {
      setJoinError(err.message || 'Failed to join');
      setJoinLoading(false);
    }
  };

  if (loading) {
    return (
      <div style={{
        maxWidth: '480px',
        margin: '0 auto',
        paddingTop: isMobile ? 'var(--space-4)' : 'var(--space-10)',
        textAlign: 'center',
      }}>
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
          Verifying invite...
        </p>
      </div>
    );
  }

  if (error || !invite) {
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
          borderRadius: 'var(--radius-xl)',
          padding: isMobile ? 'var(--space-4)' : 'var(--space-8)',
          textAlign: 'center',
        }}>
          <div style={{
            width: '48px',
            height: '48px',
            borderRadius: 'var(--radius-pill)',
            background: 'var(--color-error-bg)',
            color: 'var(--color-error-fg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto var(--space-4)',
          }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>
            </svg>
          </div>
          <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--font-weight-bold)', color: 'var(--text-primary)', margin: '0 0 var(--space-2)' }}>
            Invalid Invite
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', margin: '0 0 var(--space-4)' }}>
            {error}
          </p>
          <Link to="/register" style={{ color: 'var(--text-link)', fontSize: 'var(--text-sm)' }}>
            Create a new account instead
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
        borderRadius: 'var(--radius-xl)',
        padding: isMobile ? 'var(--space-4)' : 'var(--space-8)',
      }}>
        <h2 style={{
          fontSize: 'var(--text-2xl)',
          fontWeight: 'var(--font-weight-bold)',
          margin: '0 0 var(--space-2)',
          color: 'var(--text-primary)',
        }}>
          Join {invite.accountName}
        </h2>
        <p style={{
          color: 'var(--text-secondary)',
          fontSize: 'var(--text-sm)',
          margin: '0 0 var(--space-2)',
        }}>
          You've been invited as <strong>{invite.role}</strong>
        </p>
        <p style={{
          color: 'var(--text-muted)',
          fontSize: 'var(--text-xs)',
          margin: '0 0 var(--space-6)',
        }}>
          {invite.email}
        </p>

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 'var(--space-4)' }}>
            <label
              htmlFor="join-display-name"
              style={{
                display: 'block',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-medium)',
                color: 'var(--text-secondary)',
                marginBottom: 'var(--space-2)',
              }}
            >
              Your Name
            </label>
            <input
              id="join-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Jane Doe"
              aria-invalid={joinError ? true : undefined}
              aria-describedby={joinError ? 'join-error' : undefined}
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

          <div style={{ marginBottom: 'var(--space-4)' }}>
            <label
              htmlFor="join-password"
              style={{
                display: 'block',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-medium)',
                color: 'var(--text-secondary)',
                marginBottom: 'var(--space-2)',
              }}
            >
              Password
            </label>
            <input
              id="join-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              autoComplete="new-password"
              aria-invalid={joinError ? true : undefined}
              aria-describedby={joinError ? 'join-error' : undefined}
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
            <label
              htmlFor="join-confirm-password"
              style={{
                display: 'block',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-medium)',
                color: 'var(--text-secondary)',
                marginBottom: 'var(--space-2)',
              }}
            >
              Confirm Password
            </label>
            <input
              id="join-confirm-password"
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              autoComplete="new-password"
              aria-invalid={joinError ? true : undefined}
              aria-describedby={joinError ? 'join-error' : undefined}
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

          {joinError && (
            <div
              id="join-error"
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
              {joinError}
            </div>
          )}

          <button
            type="submit"
            disabled={joinLoading}
            style={{
              width: '100%',
              padding: 'var(--space-3) var(--space-6)',
              borderRadius: 'var(--radius-md)',
              border: 'none',
              background: 'var(--interactive-primary)',
              color: 'var(--text-on-primary)',
              cursor: joinLoading ? 'not-allowed' : 'pointer',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-semibold)',
              opacity: joinLoading ? 0.7 : 1,
            }}
          >
            {joinLoading ? 'Joining...' : `Join ${invite.accountName}`}
          </button>
        </form>
      </div>
    </div>
  );
}
