// ConvoCX unified inbox — auth context (CON-845).
// Manages the JWT session: login, logout, token persistence, and the
// "no session" gate that shows a login view before the inbox mounts.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from './api';
import type { LoginResponse } from './types';

// Silent SSO bookkeeping (PRD B-1.1): after the first explicit AllPost
// connection we remember it per browser (localStorage survives tabs) and
// auto-resume future visits with zero clicks. Email-only users are never
// bounced — they have no linked flag. Explicit logout opts the tab out
// (sessionStorage dies with the tab, so the next fresh visit resumes).
const SSO_LINKED_KEY = 'convox_sso_allpost_linked';
const SSO_SKIP_KEY = 'convox_sso_skip_auto';

interface AuthContextValue {
  token: string | null;
  user: LoginResponse['user'] | null;
  loading: boolean;
  error: string | null;
  /** Set when the server rejects the session (401) — the gate explains instead of looping. */
  sessionExpired: boolean;
  login: (email: string, password: string, remember?: boolean) => Promise<boolean>;
  register: (payload: { accountName: string; email: string; password: string; displayName?: string }) => Promise<boolean>;
  createWorkspace: (name: string) => Promise<boolean>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  token: null,
  user: null,
  loading: true,
  error: null,
  sessionExpired: false,
  login: async () => false,
  register: async () => false,
  createWorkspace: async () => false,
  logout: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [user, setUser] = useState<LoginResponse['user'] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  // OAuth finish: the AllPost callback redirects back to /#sso=done&token=…
  // (hash, so the token never touches server logs). Claim it once on boot.
  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash.startsWith('sso=')) return;
    const params = new URLSearchParams(hash);
    const done = params.get('sso') === 'done' ? params.get('token') : null;
    const reason = params.get('sso') === 'error' ? params.get('reason') : null;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (done) {
      try {
        window.localStorage.setItem(SSO_LINKED_KEY, '1');
        // Clear any skip flag: the next token expiry in this tab should
        // auto-resume too. Explicit logout re-sets it (see logout()).
        window.sessionStorage.removeItem(SSO_SKIP_KEY);
      } catch {
        // private mode — silent SSO just won't auto-start next visit
      }
      setToken(done, true);
      setTokenState(done);
    } else if (reason) {
      setError(reason);
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    // Restore the authoritative profile from GET /api/auth/me. The JWT payload
    // carries no `role`, so rebuilding identity from it alone made the sidebar
    // fall back to the reduced (agent) menu on every reload. Decoding the JWT
    // stays as a last-resort fallback when /me is unavailable.
    api
      .me()
      .then((res) => {
        if (cancelled) return;
        // Skip when login/register already seeded the user this session.
        setUser((prev) =>
          prev ?? {
            id: res.user.id,
            email: res.user.email,
            displayName: res.user.displayName || res.user.email,
            role: res.user.role,
            accountId: res.account.id,
            accountName: res.account.name,
            plan: res.account.plan,
          },
        );
      })
      .catch(() => {
        try {
          const parts = token.split('.');
          if (parts.length === 3) {
            const payload = JSON.parse(atob(parts[1])) as { userId?: string; email?: string };
            if (!cancelled) {
              setUser((prev) => prev ?? { id: payload.userId ?? '', email: payload.email ?? '', displayName: payload.email ?? '', role: '', accountId: '', accountName: '', plan: '' });
            }
          }
        } catch {
          // not a JWT we can decode — leave user null
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const login = useCallback(async (email: string, password: string, remember = true) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.login(email, password);
      setToken(res.token, remember);
      setTokenState(res.token);
      setUser(res.user);
      try {
        // Email login (e.g. super admin) opts this tab out of silent SSO so
        // a browser-level AllPost link never hijacks the session back.
        window.sessionStorage.setItem(SSO_SKIP_KEY, '1');
      } catch {
        // ignore storage failures
      }
      return true;
    } catch (err: any) {
      setError(err?.message ?? 'Login failed');
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const register = useCallback(async (payload: { accountName: string; email: string; password: string; displayName?: string }) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.register(payload);
      setToken(res.token, true);
      setTokenState(res.token);
      setUser(res.user);
      return true;
    } catch (err: any) {
      setError(err?.message ?? 'Sign-up failed');
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const createWorkspace = useCallback(async (name: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.createWorkspace(name);
      setToken(res.token, true);
      setTokenState(res.token);
      setUser(res.user);
      return true;
    } catch (err: any) {
      setError(err?.message ?? 'Workspace creation failed');
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(() => {
    try {
      // Explicit logout opts this tab out of silent SSO: without this the
      // login gate would immediately bounce the user back in.
      window.sessionStorage.setItem(SSO_SKIP_KEY, '1');
    } catch {
      // ignore storage failures — worst case is one extra SSO attempt
    }
    setToken(null);
    setTokenState(null);
    setUser(null);
    setError(null);
    setSessionExpired(false);
  }, []);

  // A 401 from any authenticated call means the session is dead server-side
  // (revoked, expired, password rotated). Surface it once on the gate rather
  // than looping retries or showing a blank inbox.
  useEffect(() => {
    const onExpired = () => {
      setToken(null);
      setTokenState(null);
      setUser(null);
      setSessionExpired(true);
      try {
        // Don't auto-SSO straight back in: show the reason first. The user
        // re-links with one click; the next visit resumes silently.
        window.sessionStorage.setItem(SSO_SKIP_KEY, '1');
      } catch {
        // ignore
      }
    };
    window.addEventListener('convox:session-expired', onExpired);
    return () => window.removeEventListener('convox:session-expired', onExpired);
  }, []);

  const value = useMemo(
    () => ({ token, user, loading, error, sessionExpired, login, register, createWorkspace, logout }),
    [token, user, loading, error, sessionExpired, login, register, createWorkspace, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}