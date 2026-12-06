import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../api/client';
import type { AccountInfo, PlanTier, PlanStatus } from '../api/types';

interface AuthState {
  token: string | null;
  account: AccountInfo | null;
  loading: boolean;
  error: string | null;
  login: (token: string) => Promise<void>;
  logout: () => void;
  plan: PlanTier | null;
  planStatus: PlanStatus | null;
  role: string | null;
  roleLabel: string | null;
  permissions: string[];
  isSuperAdmin: boolean;
  hasPermission: (permission: string) => boolean;
  impersonatedBy: string | null;
}

const AuthContext = createContext<AuthState>({
  token: null,
  account: null,
  loading: true,
  error: null,
  login: async () => {},
  logout: () => {},
  plan: null,
  planStatus: null,
  role: null,
  roleLabel: null,
  permissions: [],
  isSuperAdmin: false,
  hasPermission: () => false,
  impersonatedBy: null,
});

function SessionExpiredModal({ onLogin }: { onLogin: () => void }) {
  return (
    <>
      <div style={{ position: 'fixed', inset: 0, background: 'var(--bg-overlay)', zIndex: 9998 }} />
      <div role="alertdialog" aria-modal="true" aria-label="Session expired" style={{
        position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
        zIndex: 9999, maxWidth: '400px', width: '90vw',
        background: 'var(--bg-surface-raised)', border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-2xl)', boxShadow: 'var(--shadow-xl)',
        fontFamily: 'var(--font-sans)',
      }}>
        <div style={{ padding: 'var(--space-6)', textAlign: 'center' }}>
          <div style={{
            width: 48, height: 48, borderRadius: 'var(--radius-xl)',
            background: 'var(--status-warning-bg)', color: 'var(--status-warning-fg)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            margin: '0 auto var(--space-4)',
          }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
            </svg>
          </div>
          <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--font-weight-semibold)', margin: '0 0 var(--space-2)' }}>
            Session Expired
          </h2>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', margin: '0 0 var(--space-6)' }}>
            Your session has expired. Please log in again to continue.
          </p>
          <button onClick={onLogin} style={{
            width: '100%', padding: 'var(--space-3) var(--space-6)',
            background: 'var(--interactive-primary)', color: 'var(--text-on-primary)',
            borderRadius: 'var(--radius-md)', border: 'none',
            fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-semibold)',
            cursor: 'pointer', fontFamily: 'inherit',
          }}>
            Log In Again
          </button>
        </div>
      </div>
    </>
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('convox_token'));
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showSessionExpired, setShowSessionExpired] = useState(false);
  const navigate = useNavigate();

  const fetchAccount = useCallback(async (t: string) => {
    try {
      setLoading(true);
      setError(null);
      const info = await get<AccountInfo>('/account', t);
      setAccount(info);
    } catch (err: any) {
      if (err.status === 401) {
        localStorage.removeItem('convox_token');
        setToken(null);
        setAccount(null);
        setShowSessionExpired(true);
      }
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (token) {
      fetchAccount(token);
    } else {
      setLoading(false);
      setAccount(null);
    }
  }, [token, fetchAccount]);

  const login = useCallback(async (t: string) => {
    localStorage.setItem('convox_token', t);
    setToken(t);
    setShowSessionExpired(false);
    await fetchAccount(t);
  }, [fetchAccount]);

  const logout = useCallback(() => {
    localStorage.removeItem('convox_token');
    setToken(null);
    setAccount(null);
    setError(null);
  }, []);

  useEffect(() => {
    const handleAuthExpired = () => {
      setShowSessionExpired(true);
      logout();
    };

    window.addEventListener('convox:auth-expired', handleAuthExpired);
    return () => {
      window.removeEventListener('convox:auth-expired', handleAuthExpired);
    };
  }, [logout]);

  const handleReLogin = useCallback(() => {
    navigate('/login');
  }, [navigate]);

  return (
    <AuthContext.Provider
      value={{
        token,
        account,
        loading,
        error,
        login,
        logout,
        plan: account?.plan.tier ?? null,
        planStatus: account?.plan.status ?? null,
        role: account?.role ?? null,
        roleLabel: account?.roleLabel ?? null,
        permissions: account?.permissions ?? [],
        isSuperAdmin: account?.isSuperAdmin ?? false,
        hasPermission: (permission: string) => (account?.permissions ?? []).includes(permission),
        impersonatedBy: account?.impersonatedBy ?? null,
      }}
    >
      {children}
      {showSessionExpired && <SessionExpiredModal onLogin={handleReLogin} />}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
