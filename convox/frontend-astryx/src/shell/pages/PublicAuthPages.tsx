/**
 * Public auth pages ported from the legacy app (retired with it):
 * team invite join, forgot password, reset password. Rendered at
 * #/join?token=…, #/forgot-password, #/reset-password?token=… without a
 * session (App.tsx routes them before the auth gate, like CSAT).
 */
import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core';
import { setToken } from '../../inbox/api';
import './pages.css';

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="ccx-csat-page">
      <div className="ccx-csat__card ccx-public-auth" data-testid="public-auth">
        <div className="ccx-csat__brand">ConvoCX</div>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

async function postJson(path: string, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body: json };
}

export function JoinPage({ token }: { token: string }) {
  const [info, setInfo] = useState<{ accountName: string; email: string; role: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  useEffect(() => {
    fetch(`/api/teams/join/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { accountName?: string; email?: string; role?: string; error?: string };
        if (!r.ok) throw new Error(j.error ?? 'Invite link is invalid or expired.');
        setInfo({ accountName: j.accountName ?? '', email: j.email ?? '', role: j.role ?? 'agent' });
        setDisplayName((j.email ?? '').split('@')[0]);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Invite link is invalid or expired.'));
  }, [token]);

  const join = async () => {
    setError(null);
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('Passwords do not match.');
    const { status, body } = await postJson('/api/teams/join', { token, password, displayName: displayName || undefined });
    if (status >= 200 && status < 300 && typeof body.token === 'string') {
      setToken(body.token);
      window.location.hash = '#/inbox';
      window.location.reload();
      return;
    }
    setError(typeof body.error === 'string' ? body.error : 'Could not join — the invite may have expired.');
  };

  return (
    <Shell title="Join your team">
      {error && !info ? (
        <>
          <p>{error}</p>
          <a className="ccx-public-auth__link" href="#/">Back to sign in</a>
        </>
      ) : !info ? (
        <p>Checking your invite…</p>
      ) : (
        <>
          <p>You were invited to <strong>{info.accountName}</strong> as {info.role} ({info.email}). Set a password to join.</p>
          <div className="ccx-public-auth__fields">
            <label>Your name<input className="ccx-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} data-testid="join-name" /></label>
            <label>Password<input className="ccx-input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="join-password" /></label>
            <label>Confirm password<input className="ccx-input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="join-confirm" /></label>
          </div>
          {error && <p className="ccx-csat__error">{error}</p>}
          <Button label="Join workspace" variant="primary" width="fill" onClick={() => void join()} data-testid="join-submit" />
        </>
      )}
    </Shell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    const { status, body } = await postJson('/api/auth/forgot-password', { email: email.trim() });
    if (status >= 200 && status < 300) {
      setSent(true);
    } else {
      setError(typeof body.error === 'string' ? body.error : 'Could not send the reset email. Try again.');
    }
  };

  return (
    <Shell title="Forgot password">
      {sent ? (
        <>
          <p>If an account exists for <strong>{email}</strong>, a reset link is on its way. It expires in 1 hour.</p>
          <a className="ccx-public-auth__link" href="#/">Back to sign in</a>
        </>
      ) : (
        <>
          <p>Enter your email and we’ll send you a reset link.</p>
          <div className="ccx-public-auth__fields">
            <label>Email address<input className="ccx-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" data-testid="forgot-email" /></label>
          </div>
          {error && <p className="ccx-csat__error">{error}</p>}
          <Button label="Send reset link" variant="primary" width="fill" isDisabled={!email.trim()} onClick={() => void submit()} data-testid="forgot-submit" />
          <a className="ccx-public-auth__link" href="#/">Back to sign in</a>
        </>
      )}
    </Shell>
  );
}

export function ResetPasswordPage({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('Passwords do not match.');
    const { status, body } = await postJson('/api/auth/reset-password', { token, password });
    if (status >= 200 && status < 300) {
      setDone(true);
    } else {
      setError(typeof body.error === 'string' ? body.error : 'This reset link is invalid or has expired.');
    }
  };

  return (
    <Shell title="Set a new password">
      {done ? (
        <>
          <p>Password updated. You can sign in with your new password now.</p>
          <a className="ccx-public-auth__link" href="#/">Back to sign in</a>
        </>
      ) : (
        <>
          <div className="ccx-public-auth__fields">
            <label>New password<input className="ccx-input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="reset-password" /></label>
            <label>Confirm password<input className="ccx-input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="reset-confirm" /></label>
          </div>
          {error && <p className="ccx-csat__error">{error}</p>}
          <Button label="Update password" variant="primary" width="fill" onClick={() => void submit()} data-testid="reset-submit" />
          <a className="ccx-public-auth__link" href="#/">Back to sign in</a>
        </>
      )}
    </Shell>
  );
}
