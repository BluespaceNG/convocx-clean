import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { getRoles, setRolePermission } from '../api/rbac';
import type { RoleInfo } from '../api/types';
import { SettingsNav } from '../components/SettingsNav';

const CATEGORY_LABELS: Record<string, string> = {
  inbox: 'Inbox',
  channels: 'Channels',
  team: 'Team',
  settings: 'Settings',
  billing: 'Billing',
  analytics: 'Analytics',
  api: 'API & Webhooks',
  platform: 'Platform',
};

function Toggle({ label, checked, disabled, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  const toggle = () => {
    if (!disabled) onChange(!checked);
  };
  return (
    <div
      className="toggle-switch"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      tabIndex={disabled ? -1 : 0}
      onClick={toggle}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !disabled) {
          toggle();
          e.preventDefault();
        }
      }}
      style={disabled ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
    />
  );
}

export function RolesPage() {
  const { token, logout, isSuperAdmin, role } = useAuth();
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const canManage = isSuperAdmin || role === 'workspace_admin';

  const fetchData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getRoles(token);
      setRoles(res.roles);
    } catch (err: any) {
      if (err.status === 401 || err.status === 403) {
        setError('You need workspace admin or super admin access to manage roles.');
      } else {
        setError(err.message || 'Failed to load roles');
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleToggle = useCallback(async (roleKey: string, permissionKey: string, enabled: boolean) => {
    if (!token || !canManage) return;
    const key = `${roleKey}:${permissionKey}`;
    setSavingKey(key);
    setError(null);
    try {
      await setRolePermission(roleKey, permissionKey, enabled, token);
      setRoles((prev) =>
        prev.map((r) =>
          r.key === roleKey
            ? { ...r, permissions: r.permissions.map((p) => (p.key === permissionKey ? { ...p, enabled } : p)) }
            : r,
        ),
      );
      setToast({ kind: 'success', message: 'Permission updated' });
      setTimeout(() => setToast(null), 2500);
    } catch (err: any) {
      if (err.status === 401) { logout(); return; }
      if (err.status === 403) {
        setError('Only super admins may manage platform roles.');
      } else {
        setError(err.message || 'Failed to update permission');
      }
      setTimeout(() => setError(null), 3500);
    } finally {
      setSavingKey(null);
    }
  }, [token, canManage, logout]);

  let body: React.ReactNode;

  if (!canManage) {
    body = (
      <div style={{ textAlign: 'center', padding: 'var(--space-16) var(--space-6)' }} role="alert">
        <p style={{ color: 'var(--text-secondary)', marginBottom: 'var(--space-4)' }}>
          You need workspace admin or super admin access to manage roles and permissions.
        </p>
      </div>
    );
  } else if (loading) {
    body = (
      <div aria-busy="true" aria-label="Loading roles">
        <div style={{ marginBottom: 'var(--space-6)' }}>
          <div className="skeleton skeleton-text" style={{ width: 180, height: 24, marginBottom: 12 }} />
          <div className="skeleton skeleton-text skeleton-text-short" />
        </div>
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="channel-card" style={{ marginBottom: 'var(--space-4)' }}>
            <div className="skeleton skeleton-text" style={{ width: 120 }} />
          </div>
        ))}
      </div>
    );
  } else if (error && roles.length === 0) {
    body = (
      <div style={{ textAlign: 'center', padding: 'var(--space-16) var(--space-6)' }} role="alert">
        <p style={{ color: 'var(--color-error-fg)', marginBottom: 'var(--space-4)' }}>{error}</p>
        <button className="btn btn-primary btn-sm" onClick={fetchData}>Retry</button>
      </div>
    );
  } else {
    body = (
      <>
        <p className="section-desc">
          Control what each role can do. Toggles apply immediately to everyone assigned to the role.
        </p>

        {roles.map((r) => {
          const byCategory = r.permissions.reduce<Record<string, typeof r.permissions>>((acc, p) => {
            (acc[p.category] ??= []).push(p);
            return acc;
          }, {});
          const isPlatformRole = r.scope === 'platform';
          const lockPlatform = !isSuperAdmin && isPlatformRole;

          return (
            <section key={r.key} style={{ marginBottom: 'var(--space-8)' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--space-3)', marginBottom: 'var(--space-2)' }}>
                <h2 style={{ margin: 0, fontSize: 'var(--text-lg)', fontWeight: 'var(--font-weight-semibold)' }}>
                  {r.name}
                </h2>
                {lockPlatform && (
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                    (super admin managed)
                  </span>
                )}
              </div>
              {r.description && (
                <p className="section-desc" style={{ marginBottom: 'var(--space-4)' }}>{r.description}</p>
              )}

              {Object.entries(byCategory).map(([category, perms]) => (
                <div key={category} style={{ marginBottom: 'var(--space-4)' }}>
                  <div className="label" style={{ textTransform: 'uppercase', fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginBottom: 'var(--space-2)' }}>
                    {CATEGORY_LABELS[category] ?? category}
                  </div>
                  <div className="card" style={{ padding: 'var(--space-2) var(--space-4)' }}>
                    {perms.map((p) => {
                      const disabled = lockPlatform || savingKey === `${r.key}:${p.key}`;
                      return (
                        <div className="toggle-row" key={p.key}>
                          <div className="toggle-info">
                            <div className="label">{p.name}</div>
                          </div>
                          <Toggle
                            label={`${r.name}: ${p.name}`}
                            checked={p.enabled}
                            disabled={disabled}
                            onChange={(v) => handleToggle(r.key, p.key, v)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </section>
          );
        })}

        {error && (
          <div style={{ color: 'var(--color-error-fg)', fontSize: 'var(--text-sm)', marginTop: 'var(--space-2)' }} role="alert">
            {error}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="settings-layout">
      <SettingsNav active="roles" />
      <main className="settings-content">
        <header className="page-header">
          <h1>Roles &amp; Permissions</h1>
          <p className="page-subtitle">Configure what each role can access in ConvoCX.</p>
        </header>
        {body}
        {toast && (
          <div className={`toast toast-${toast.kind} show`} role="status" aria-live="polite">
            {toast.message}
          </div>
        )}
      </main>
    </div>
  );
}