/**
 * Super Admin console (platform role, stage 1 / stage 2).
 *
 * - Lists every platform user across accounts (stage 1 may start an
 *   impersonation session for support: a 1-hour token bound to the super
 *   admin for audit; the shell shows a banner and an exit control).
 * - Manage super admin stages (promote to stage 1/2, revoke).
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import { api, setToken, getToken } from '../../inbox/api';
import type { SuperAdminUser } from '../../inbox/types';
import './pages.css';

const stroke = (children: React.ReactNode, size = 20) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);

const ShieldIcon = () => stroke(<path d="M12 3l8 3v5c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V6l8-3z" />);

const PREV_TOKEN_KEY = 'convox_prev_token';

export interface SuperAdminPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function SuperAdminPage(_props: SuperAdminPageProps) {
  const toast = useToast();
  const [users, setUsers] = useState<SuperAdminUser[]>([]);
  const [superAdmins, setSuperAdmins] = useState<{ userId: string; email: string; displayName: string; stage: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [impersonatingId, setImpersonatingId] = useState<string | null>(null);
  const [stageBusyId, setStageBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [{ users: u }, { superAdmins: sa }] = await Promise.all([
        api.superAdminUsers(),
        api.listSuperAdmins(),
      ]);
      setUsers(u ?? []);
      setSuperAdmins(sa ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load platform data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stageOf = (userId: string): number | null =>
    superAdmins.find((s) => s.userId === userId)?.stage ?? null;

  const impersonate = async (user: SuperAdminUser) => {
    setImpersonatingId(user.id);
    try {
      const { token } = await api.impersonate(user.id);
      try {
        const prev = getToken();
        if (prev) localStorage.setItem(PREV_TOKEN_KEY, prev);
      } catch {
        // storage unavailable
      }
      setToken(token);
      toast({ body: `Signing in as ${user.email}…` });
      setTimeout(() => window.location.reload(), 600);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Impersonation failed', type: 'error' });
      setImpersonatingId(null);
    }
  };

  const setStage = async (userId: string, stage: number | null) => {
    setStageBusyId(userId);
    try {
      await api.setSuperAdminStage(userId, stage);
      toast({ body: stage === null ? 'Super admin access revoked' : `Stage set to ${stage}` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Update failed', type: 'error' });
    } finally {
      setStageBusyId(null);
    }
  };

  const q = search.trim().toLowerCase();
  const visible = q
    ? users.filter((u) => u.email.toLowerCase().includes(q) || (u.accountName ?? '').toLowerCase().includes(q))
    : users;

  return (
    <div className="ccx-templates">
      <div className="ccx-notifications">
        <section className="ccx-notifications__feed">
          <h2 className="ccx-templates__wa-title">Platform users</h2>
          <p className="ccx-channels__cred-desc">
            Impersonation signs you in as the user for 1 hour; every action is audited against your super admin id, and the shell shows a banner with an exit control.
          </p>
          <div className="ccx-channels__toolbar-end" style={{ marginBottom: 10 }}>
            <input
              className="ccx-api__name-input"
              placeholder="Search by email or account…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="super-search"
            />
          </div>
          {loading ? (
            <div className="ccx-channels__state" data-testid="super-loading">Loading users…</div>
          ) : error ? (
            <div className="ccx-channels__state ccx-channels__state--error" data-testid="super-error">
              {error}
              <Button label="Retry" variant="ghost" onClick={() => void load()} />
            </div>
          ) : visible.length === 0 ? (
            <div className="ccx-channels__state" data-testid="super-empty">No users match.</div>
          ) : (
            <div className="ccx-templates__list" data-testid="super-users">
              {visible.map((u) => (
                <div className="ccx-templates__row" key={u.id} data-testid="super-user-row">
                  <div className="ccx-templates__row-main">
                    <span className="ccx-templates__name">{u.displayName}</span>
                    <span className="ccx-templates__body-preview">{u.email}</span>
                    <span className="ccx-templates__wa-meta">
                      {u.accountName ?? 'No account'} · {u.role}
                      {stageOf(u.id) !== null ? ` · Super admin stage ${stageOf(u.id)}` : ''}
                    </span>
                  </div>
                  <span className="ccx-templates__row-actions">
                    <Button
                      label={`Sign in as ${u.email}`}
                      icon={<ShieldIcon />}
                      variant="ghost"
                      size="sm"
                      isDisabled={impersonatingId === u.id}
                      onClick={() => void impersonate(u)}
                      data-testid={`super-impersonate-${u.id}`}
                    />
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="ccx-notifications__prefs">
          <h2 className="ccx-templates__wa-title">Super admin stages</h2>
          <p className="ccx-channels__cred-desc">
            Stage 1 may impersonate; stage 2 has platform control without impersonation.
          </p>
          {superAdmins.length === 0 ? (
            <div className="ccx-channels__state" data-testid="super-admins-empty">No super admins yet.</div>
          ) : (
            <div data-testid="super-admins-list">
              {superAdmins.map((s) => (
                <div className="ccx-notifications__row" key={s.userId} data-testid="super-admin-row">
                  <span className="ccx-notifications__text">
                    <strong>{s.displayName}</strong> · {s.email}
                  </span>
                  <span className="ccx-templates__row-actions">
                    <select
                      className="ccx-templates__wa-select"
                      value={String(s.stage)}
                      disabled={stageBusyId === s.userId}
                      onChange={(e) => void setStage(s.userId, e.target.value === 'none' ? null : Number(e.target.value))}
                      data-testid={`super-stage-${s.userId}`}
                    >
                      <option value="1">Stage 1 (impersonate)</option>
                      <option value="2">Stage 2</option>
                      <option value="none">Revoke</option>
                    </select>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
