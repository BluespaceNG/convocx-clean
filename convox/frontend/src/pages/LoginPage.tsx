import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { post } from '../api/client';
import { ssoStart } from '../api/rbac';
import { useAuth } from '../context/AuthContext';
import { ThemeToggle } from '../components/AppShell';
import { BrandLogo } from '../components/BrandLogo';
import '../styles/auth.css';

interface LoginResponse {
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

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [ssoMsg, setSsoMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const result = await post<LoginResponse>('/auth/login', { email, password });
      await login(result.token);
      navigate('/onboarding');
    } catch (err: any) {
      setError(err.message || 'Invalid email or password');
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

  return (
    <div className="auth-page">
      <ThemeToggle />
      <main className="login-card">
        <div className="brand">
          <BrandLogo size={40} />
          <h1>Convo<strong>CX</strong></h1>
        </div>
        <p className="tagline">Every conversation, one inbox.</p>

        <div className={`error-banner${error ? ' show' : ''}`} role="alert" id="login-error">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" />
          </svg>
          {error || 'Invalid email or password'}
        </div>

        <form onSubmit={handleSubmit} style={{ marginBottom: 0 }} noValidate>
          <div className="form-group">
            <label htmlFor="login-email">Email address</label>
            <div className="input-wrapper">
              <input
                type="email"
                id="login-email"
                placeholder="you@company.com"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={error ? 'input-error' : undefined}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'login-error' : undefined}
              />
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="login-password">Password</label>
            <div className="input-wrapper">
              <input
                type={showPassword ? 'text' : 'password'}
                id="login-password"
                placeholder="Enter your password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={error ? 'input-error' : undefined}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'login-error' : undefined}
              />
              <button
                type="button"
                className="toggle-password"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
                  </svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                )}
              </button>
            </div>
          </div>
          <div className="form-options">
            <label htmlFor="login-remember">
              <input type="checkbox" id="login-remember" /> Remember me
            </label>
            <Link to="/forgot-password">Forgot password?</Link>
          </div>
          <button type="submit" className="btn-primary" disabled={loading}>
            <span>{loading ? 'Signing in...' : 'Sign in'}</span>
            {loading && <span className="spinner" aria-hidden="true" />}
          </button>
        </form>

        <div className="divider">or continue with</div>

        <div className="social-buttons">
          <button type="button" className="btn-social" aria-label="Sign in with Google" onClick={() => handleSso('google')}>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" />
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
            </svg>
            Google
          </button>
          <button type="button" className="btn-social" aria-label="Sign in with Microsoft" onClick={() => handleSso('microsoft')}>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="2" y="2" width="9" height="9" fill="#F25022" />
              <rect x="13" y="2" width="9" height="9" fill="#7FBA00" />
              <rect x="2" y="13" width="9" height="9" fill="#00A4EF" />
              <rect x="13" y="13" width="9" height="9" fill="#FFB900" />
            </svg>
            Microsoft
          </button>
          <button type="button" className="btn-social" aria-label="Sign in with OIDC" onClick={() => handleSso('oidc')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <path d="M8 12h8M12 8l4 4-4 4" />
            </svg>
            OIDC
          </button>
        </div>
        {ssoMsg && (
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 'var(--space-2)', textAlign: 'center' }}>
            {ssoMsg}
          </p>
        )}

        <p className="signup-link">
          Don't have an account? <Link to="/register">Sign up</Link>
        </p>
      </main>
    </div>
  );
}
