// ConvoCX unified inbox — auth context (CON-845).
// Manages the JWT session: login, logout, token persistence, and the
// "no session" gate that shows a login view before the inbox mounts.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from './api';
import type { LoginResponse, MeResponse } from './types';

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
  /** Re-fetch /api/auth/me so workspace changes (e.g. disabled modules) apply immediately. */
  refreshUser: () => Promise<void>;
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
  refreshUser: async () => {},
});

function mapMeUser(res: MeResponse): NonNullable<AuthContextValue['user']> {
  return {
    id: res.user.id,
    email: res.user.email,
    displayName: res.user.displayName || res.user.email,
    // Belt-and-braces: derive the super role from stage flags even if
    // an older backend returns the raw workspace_admin column.
    role: res.user.isSuperAdmin
      ? (res.user.superAdminStage === 2 ? 'super_admin_s2' : 'super_admin_s1')
      : res.user.role,
    roleLabel: res.user.roleLabel,
    permissions: res.user.permissions ?? [],
    isSuperAdmin: res.user.isSuperAdmin,
    superAdminStage: res.user.superAdminStage ?? null,
    canImpersonate: res.user.canImpersonate,
    accountId: res.account.id,
    accountName: res.account.name,
    plan: res.account.plan,
    disabledModules: res.disabledModules ?? res.user.disabledModules ?? [],
    csatVisibleToAgents: res.csatVisibleToAgents === true,
  };
}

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

  // Dead session (401/expired): clear everything and show the gate reason.
  const expireSession = useCallback(() => {
    setToken(null);
    setTokenState(null);
    setUser(null);
    setSessionExpired(true);
    try {
      window.sessionStorage.setItem(SSO_SKIP_KEY, '1');
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    // Restore the authoritative profile from GET /api/auth/me. The JWT
    // payload carries no `role`, so identity must come from /me — and it
    // must be RE-applied on every success (the old `prev ??` guard plus a
    // one-shot JWT fallback with role:'' permanently hid the admin/super
    // menus after a single failed /me: "consoles disappear after some time").
    const loadMe = async () => {
      try {
        const res = await api.me();
        if (cancelled || getToken() !== token) return;
        attempt = 0;
        setUser(mapMeUser(res));
      } catch (err: unknown) {
        if (cancelled || getToken() !== token) return;
        const status = (err as { status?: number })?.status;
        if (status === 401) {
          expireSession();
          return;
        }
        // Transient failure (deploy restart, network blip): retry with
        // backoff instead of stranding a role-less zombie user. The shell
        // shows its loading gate while !user, which is the honest state.
        attempt += 1;
        const delay = Math.min(30000, 1000 * Math.pow(3, attempt - 1));
        timer = setTimeout(() => { void loadMe(); }, delay);
      }
    };
    void loadMe();
    // Refresh on focus: stage/role changes made elsewhere (another admin
    // tab, impersonation exit in another window) take effect without
    // needing a re-login.
    const onFocus = () => { void loadMe(); };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [token, expireSession]);

  const login = useCallback(async (email: string, password: string, remember = true) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.login(email, password);
      setToken(res.token, remember);
      setTokenState(res.token);
      setUser({ ...res.user, disabledModules: res.user.disabledModules ?? [] });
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
      setUser({ ...res.user, disabledModules: res.user.disabledModules ?? [] });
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
      setUser({ ...res.user, disabledModules: res.user.disabledModules ?? [] });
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

  const refreshUser = useCallback(async () => {
    const res = await api.me();
    setUser(mapMeUser(res));
  }, []);

  const value = useMemo(
    () => ({ token, user, loading, error, sessionExpired, login, register, createWorkspace, logout, refreshUser }),
    [token, user, loading, error, sessionExpired, login, register, createWorkspace, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}