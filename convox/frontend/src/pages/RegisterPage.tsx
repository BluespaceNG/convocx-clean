import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { post } from '../api/client';
import { ssoStart } from '../api/rbac';
import { useAuth } from '../context/AuthContext';
import { ThemeToggle } from '../components/AppShell';
import { BrandLogo } from '../components/BrandLogo';
import '../styles/auth.css';

interface RegisterResponse {
  token: string;
  user: { id: string; email: string; displayName: string; role: string };
  account: {
    id: string;
    name: string;
    plan: string;
    planStatus: string;
    limits: { channels: number; conversationsPerDay: number; users: number; features: string[] };
  };
}

export function RegisterPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    accountName: '',
    displayName: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [ssoMsg, setSsoMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (form.password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const result = await post<RegisterResponse>('/auth/register', {
        accountName: form.accountName,
        email: form.email,
        password: form.password,
        displayName: form.displayName || form.accountName,
      });
      await login(result.token);
      navigate('/onboarding');
    } catch (err: any) {
      setError(err.message || 'Registration failed');
      setLoading(false);
    }
  };

  const handleSso = async (provider: string) => {
    setSsoMsg(null);
    setError(null);
    try {
      const res = await ssoStart(provider);
      setSsoMsg(`${res.message} ${res.authUrl}`);
    } catch (err: any) {
      setError(err.message || 'SSO is not available yet');
    }
  };

  const update = (field: string, value: string) => {
    setForm({ ...form, [field]: value });
  };

  const inputClass = error ? 'input-error' : undefined;

  return (
    <div className="auth-page">
      <ThemeToggle />
      <main className="login-card">
        <div className="brand">
          <BrandLogo size={32} />
          <h1>Convo<strong>CX</strong></h1>
        </div>
        <p className="tagline">Start with a free Starter plan. No credit card required.</p>

        <div className={`error-banner${error ? ' show' : ''}`} role="alert" id="register-error">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" />
          </svg>
          {error || 'Registration failed'}
        </div>

        <form onSubmit={handleSubmit} style={{ marginBottom: 0 }}>
          <div className="form-group">
            <label htmlFor="register-account-name">Company or Team Name</label>
            <div className="input-wrapper">
              <input
                id="register-account-name"
                type="text"
                required
                value={form.accountName}
                onChange={(e) => update('accountName', e.target.value)}
                placeholder="My Company"
                className={inputClass}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'register-error' : undefined}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="register-display-name">Your Name</label>
            <div className="input-wrapper">
              <input
                id="register-display-name"
                type="text"
                value={form.displayName}
                onChange={(e) => update('displayName', e.target.value)}
                placeholder="Jane Doe"
                className={inputClass}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'register-error' : undefined}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="register-email">Email</label>
            <div className="input-wrapper">
              <input
                id="register-email"
                type="email"
                required
                value={form.email}
                onChange={(e) => update('email', e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                className={inputClass}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'register-error' : undefined}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="register-password">Password</label>
            <div className="input-wrapper">
              <input
                id="register-password"
                type="password"
                required
                value={form.password}
                onChange={(e) => update('password', e.target.value)}
                placeholder="At least 8 characters"
                autoComplete="new-password"
                className={inputClass}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'register-error' : undefined}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="register-confirm-password">Confirm Password</label>
            <div className="input-wrapper">
              <input
                id="register-confirm-password"
                type="password"
                required
                value={form.confirmPassword}
                onChange={(e) => update('confirmPassword', e.target.value)}
                placeholder="Re-enter password"
                autoComplete="new-password"
                className={inputClass}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'register-error' : undefined}
              />
            </div>
          </div>

          <button type="submit" className="btn-primary" disabled={loading}>
            <span>{loading ? 'Creating account...' : 'Create Account'}</span>
            {loading && <span className="spinner" aria-hidden="true" />}
          </button>
        </form>

        <div className="divider">or sign up with</div>

        <div className="social-buttons">
          <button type="button" className="btn-social" aria-label="Sign up with Google" onClick={() => handleSso('google')}>
            Google
          </button>
          <button type="button" className="btn-social" aria-label="Sign up with Microsoft" onClick={() => handleSso('microsoft')}>
            Microsoft
          </button>
          <button type="button" className="btn-social" aria-label="Sign up with OIDC" onClick={() => handleSso('oidc')}>
            OIDC
          </button>
        </div>
        {ssoMsg && (
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 'var(--space-2)', textAlign: 'center' }}>
            {ssoMsg}
          </p>
        )}

        <p className="signup-link">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </main>
    </div>
  );
}
