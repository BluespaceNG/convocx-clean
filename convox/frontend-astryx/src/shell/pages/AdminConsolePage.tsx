/**
 * Admin Console (platform super admins) — AllPost parity.
 *
 * Mini-nav: Home (counts + warnings) · Status (system status with SMTP/S3
 * test buttons) · Webhooks (app-level, distinct from workspace webhooks) ·
 * Super Admins (stage management) · Users (impersonation targets).
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, Dialog, DialogHeader, Layout, LayoutContent, Selector, TextInput, useToast } from '@astryxdesign/core';
import { api, setToken, getToken } from '../../inbox/api';
import { useAuth } from '../../inbox/auth';
import type { SuperAdminUser } from '../../inbox/types';
import './pages.css';

const PREV_TOKEN_KEY = 'convox_prev_token';

const SECTIONS = [
  { group: null, items: [
    { key: 'home', label: 'Home' },
    { key: 'status', label: 'Status' },
  ] },
  { group: 'System', items: [
    { key: 'webhooks', label: 'Webhooks' },
    { key: 'discovery', label: 'Discovery providers' },
  ] },
  { group: 'Access', items: [
    { key: 'superadmins', label: 'Super Admins' },
    { key: 'users', label: 'Users' },
    { key: 'roles', label: 'Roles & Permissions' },
  ] },
];

export interface AdminConsolePageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function AdminConsolePage(_props: AdminConsolePageProps) {
  const [section, setSection] = useState<string>('home');
  const go = (key: string) => setSection(key);

  return (
    <div className="ccx-adminconsole ccx-page" data-testid="admin-console">
      <div className="ccx-page__header" data-testid="ccx-adminconsole-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Admin Console</h1>
          <p className="ccx-page__desc">System status, users, workspaces and webhooks.</p>
        </div>
      </div>

      <div className="ccx-adminconsole__body" data-testid="admin-body">
      <aside className="ccx-wssettings__nav" aria-label="Admin sections">
        {SECTIONS.map((g, gi) => (
          <div className="ccx-wssettings__group" key={g.group ?? gi}>
            {g.group && <span className="ccx-wssettings__group-label">{g.group}</span>}
            {g.items.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`ccx-wssettings__item${section === item.key ? ' is-active' : ''}`}
                onClick={() => go(item.key)}
                data-testid={`admin-nav-${item.key}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        ))}
      </aside>
      <div className="ccx-wssettings__content">
        {section === 'home' && <HomeSection onGo={go} />}
        {section === 'status' && <StatusSection />}
        {section === 'webhooks' && <SystemWebhooksSection />}
        {section === 'discovery' && <DiscoveryProvidersSection />}
        {section === 'superadmins' && <SuperAdminsSection />}
        {section === 'users' && <UsersSection />}
        {section === 'roles' && <RolesSection />}
      </div>
      </div>
    </div>
  );
}

/* ── Platform discovery provider keys (super admin fallback) ─────────── */
function DiscoveryProvidersSection() {
  const toast = useToast();
  const [providers, setProviders] = useState<Array<{ key: string; label: string; configured: boolean; platformConfigured: boolean; envConfigured: boolean; source: string; keyHint: string | null; note: string }>>([]);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.adminDiscoveryProviders();
      setProviders(res.providers ?? []);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not load discovery providers', type: 'error' });
    }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  const save = async (key: string, clear = false) => {
    const typed = key as 'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house';
    const value = (keys[key] ?? '').trim();
    if (!clear && !value) {
      toast({ body: 'Paste an API key first', type: 'error' });
      return;
    }
    setSaving(key);
    try {
      const res = await api.adminSaveDiscoveryProviders({
        providers: { [typed]: clear ? { clearKey: true, enabled: false } : { apiKey: value, enabled: true } },
      });
      setProviders(res.providers ?? []);
      if (!clear) setKeys((p) => ({ ...p, [key]: '' }));
      toast({ body: clear ? 'Platform discovery key removed' : 'Platform discovery key saved' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save platform discovery key', type: 'error' });
    } finally {
      setSaving(null);
    }
  };

  return (
    <section className="ccx-wssettings__card" data-testid="admin-discovery-providers">
      <h2 className="ccx-templates__wa-title">Discovery providers (platform fallback)</h2>
      <p className="ccx-channels__cred-desc">
        Optional super-admin fallback keys used after workspace keys, encrypted at rest. Managed fallback usage requires the managed_discovery plan feature and is metered monthly per workspace. Environment keys remain last-resort fallback.
      </p>
      <div className="ccx-growth__discovery-list">
        {providers.map((p) => (
          <div className="ccx-growth__discovery-row" key={p.key} data-testid={`admin-discovery-row-${p.key}`}>
            <div className="ccx-growth__discovery-info">
              <strong>{p.label}</strong>
              <small>{p.note}</small>
            </div>
            <span className="ccx-growth__pill ccx-growth__pill--muted" data-testid={`admin-discovery-status-${p.key}`}>
              {p.platformConfigured ? `Platform key ending ${p.keyHint ?? ''}` : (p.envConfigured ? 'Environment key configured' : 'Not configured')}
            </span>
            <div className="ccx-growth__discovery-controls">
              <input
                type="password"
                autoComplete="off"
                className="ccx-growth__text-input"
                value={keys[p.key] ?? ''}
                onChange={(e) => setKeys((prev) => ({ ...prev, [p.key]: e.target.value }))}
                placeholder={p.platformConfigured ? `Saved platform key ending ${p.keyHint ?? ''}` : `Paste ${p.label} platform API key`}
                data-testid={`admin-discovery-key-${p.key}`}
              />
              <Button label={saving === p.key ? 'Saving…' : 'Save platform key'} size="sm" variant="primary" isDisabled={saving === p.key} onClick={() => void save(p.key)} data-testid={`admin-discovery-save-${p.key}`} />
              {p.platformConfigured && (
                <Button label="Remove key" size="sm" variant="ghost" isDisabled={saving === p.key} onClick={() => void save(p.key, true)} data-testid={`admin-discovery-clear-${p.key}`} />
              )}
            </div>
          </div>
        ))}
        {providers.length === 0 && <div className="ccx-channels__state">Loading discovery providers…</div>}
      </div>
    </section>
  );
}

/* ── Roles & Permissions matrix (workspace roles; platform roles read-only) ── */
function RolesSection() {
  const toast = useToast();
  const [roles, setRoles] = useState<Awaited<ReturnType<typeof api.listRbacRoles>>['roles']>([]);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [rolePerms, setRolePerms] = useState<string[]>(['inbox.view', 'inbox.respond', 'inbox.assign', 'analytics.view']);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const { roles: rows } = await api.listRbacRoles();
      setRoles(rows ?? []);
    } catch { /* empty */ }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const workspaceRoles = roles.filter((r) => r.scope === 'workspace');
  const platformRoles = roles.filter((r) => r.scope !== 'workspace');
  const allPerms: Array<{ key: string; name: string; category: string }> = [];
  const seen = new Set<string>();
  for (const r of roles) for (const perm of r.permissions) {
    if (!seen.has(perm.key)) { seen.add(perm.key); allPerms.push(perm); }
  }
  allPerms.sort((a, b) => a.category.localeCompare(b.category) || a.key.localeCompare(b.key));

  const createRole = async (preset?: { name: string; perms: string[] }) => {
    const name = (preset?.name ?? roleName).trim();
    if (!name) return;
    setCreating(true);
    try {
      await api.createRbacRole({
        name,
        description: roleDesc.trim() || (preset ? 'Custom workspace role' : undefined),
        permissions: preset?.perms ?? rolePerms,
      });
      toast({ body: `Role “${name}” created` });
      setCreateOpen(false);
      setRoleName(''); setRoleDesc('');
      setRolePerms(['inbox.view', 'inbox.respond', 'inbox.assign', 'analytics.view']);
      await load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not create role', type: 'error' });
    } finally {
      setCreating(false);
    }
  };

  const removeRole = async (roleKey: string, name: string) => {
    try {
      await api.deleteRbacRole(roleKey);
      toast({ body: `Role “${name}” deleted — members fall back to Agent` });
      await load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not delete role', type: 'error' });
    }
  };

  const toggle = async (roleKey: string, permissionKey: string, enabled: boolean) => {
    const key = `${roleKey}:${permissionKey}`;
    setSavingKey(key);
    // optimistic
    setRoles((prev) => prev.map((r) => r.key !== roleKey ? r : {
      ...r,
      permissions: r.permissions.map((p) => (p.key === permissionKey ? { ...p, enabled } : p)),
    }));
    try {
      await api.setRbacPermission(roleKey, permissionKey, enabled);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update permission', type: 'error' });
      void load();
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <section className="ccx-wssettings__card" data-testid="admin-roles">
      <h2 className="ccx-templates__wa-title">Roles & permissions</h2>
      <p className="ccx-channels__cred-desc">
        Workspace role permissions, enforced on write routes. Platform (super admin) roles are managed in Super Admins and shown read-only.
      </p>
      <div className="ccx-channels__cred-actions" style={{ marginBottom: 10 }}>
        <Button label="New custom role" variant="primary" size="sm" onClick={() => setCreateOpen(true)} data-testid="admin-roles-new" />
        {workspaceRoles.filter((r) => !r.isSystem).map((r) => (
          <span key={r.key} className="ccx-notifications__row" data-testid={`admin-custom-role-${r.key}`}>
            <span className="ccx-notifications__text"><strong>{r.name}</strong> · {r.key}</span>
            <Button label={`Delete ${r.name}`} variant="ghost" size="sm" onClick={() => void removeRole(r.key, r.name)} data-testid={`admin-custom-role-delete-${r.key}`} />
          </span>
        ))}
      </div>
      <div className="ccx-table-scroll">
        <table className="ccx-webhooks__table" data-testid="admin-roles-table">
          <thead>
            <tr>
              <th>Permission</th>
              {workspaceRoles.map((r) => <th key={r.key}>{r.name}</th>)}
              {platformRoles.map((r) => <th key={r.key}>{r.name} (platform)</th>)}
            </tr>
          </thead>
          <tbody>
            {allPerms.map((perm) => (
              <tr key={perm.key}>
                <td>{perm.name} <span className="ccx-channels__cred-desc">· {perm.key}</span></td>
                {workspaceRoles.map((r) => {
                  const cell = r.permissions.find((x) => x.key === perm.key);
                  const toggleKey = `${r.key}:${perm.key}`;
                  return (
                    <td key={r.key}>
                      <input
                        type="checkbox"
                        checked={!!cell?.enabled}
                        disabled={savingKey === toggleKey}
                        onChange={(e) => void toggle(r.key, perm.key, e.target.checked)}
                        aria-label={`${perm.name} for ${r.name}`}
                        data-testid={`rbac-toggle-${r.key}-${perm.key}`}
                      />
                    </td>
                  );
                })}
                {platformRoles.map((r) => {
                  const cell = r.permissions.find((x) => x.key === perm.key);
                  return <td key={r.key}>{cell?.enabled ? '✓' : '·'}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {roles.length === 0 && <div className="ccx-channels__state">Loading roles…</div>}
      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={520}>
        <Layout
          header={<DialogHeader title="New custom role" onOpenChange={() => setCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <p className="ccx-channels__cred-desc">Create a workspace role such as <strong>Department lead</strong> or <strong>Supervisor</strong>. Permissions are enforced on write routes; assign the role to members in Enterprise → Workspace members or Team.</p>
                <div className="ccx-channels__cred-actions">
                  <Button label="Preset: Supervisor" variant="ghost" size="sm" onClick={() => void createRole({ name: 'Supervisor', perms: ['inbox.view', 'inbox.respond', 'inbox.assign', 'analytics.view', 'phone.view', 'phone.manage', 'qa.review', 'growth.manage', 'growth.reassign'] })} data-testid="admin-role-preset-supervisor" />
                  <Button label="Preset: Department lead" variant="ghost" size="sm" onClick={() => void createRole({ name: 'Department lead', perms: ['inbox.view', 'inbox.respond', 'inbox.assign', 'analytics.view', 'team.manage'] })} data-testid="admin-role-preset-lead" />
                </div>
                <TextInput autoComplete="off" label="Role name" value={roleName} onChange={setRoleName} placeholder="e.g. Department lead" data-testid="admin-role-name" />
                <TextInput autoComplete="off" label="Description (optional)" value={roleDesc} onChange={setRoleDesc} data-testid="admin-role-desc" />
                <div data-testid="admin-role-permissions">
                  {allPerms.filter((p) => p.key !== 'impersonate' && p.key !== 'platform.manage').map((perm) => (
                    <label className="ccx-notifications__pref" key={perm.key}>
                      <input
                        type="checkbox"
                        checked={rolePerms.includes(perm.key)}
                        onChange={(e) => setRolePerms((prev) => e.target.checked ? [...prev, perm.key] : prev.filter((k) => k !== perm.key))}
                        data-testid={`admin-role-perm-${perm.key}`}
                      />
                      <span className="ccx-notifications__pref-text"><strong>{perm.name}</strong><span>{perm.key}</span></span>
                    </label>
                  ))}
                </div>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label="Create role" variant="primary" isDisabled={creating || !roleName.trim()} onClick={() => void createRole()} data-testid="admin-role-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </section>
  );
}

/* ── Home: counts + create shortcuts + warnings ───────────────────────── */
function HomeSection({ onGo }: { onGo: (key: string) => void }) {
  const [overview, setOverview] = useState<{ users: number; workspaces: number; conversations: number; warnings: string[] } | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setOverview(await api.adminOverview());
      } catch { /* section shows zeros */ }
    })();
  }, []);

  return (
    <>
      <div className="ccx-adminconsole__cards" data-testid="admin-overview">
        <div className="ccx-csat__card">
          <span className="ccx-csat__label">Users</span>
          <span className="ccx-csat__value">{overview?.users ?? '—'}</span>
        </div>
        <div className="ccx-csat__card">
          <span className="ccx-csat__label">Workspaces</span>
          <span className="ccx-csat__value">{overview?.workspaces ?? '—'}</span>
        </div>
        <div className="ccx-csat__card">
          <span className="ccx-csat__label">Conversations</span>
          <span className="ccx-csat__value">{overview?.conversations ?? '—'}</span>
        </div>
      </div>
      {(overview?.warnings?.length ?? 0) > 0 && (
        <section className="ccx-wssettings__card" data-testid="admin-warnings">
          <h2 className="ccx-templates__wa-title">System</h2>
          {overview!.warnings.map((w) => (
            <div className="ccx-adminconsole__warning" key={w}>
              <span>⚠️ {w}</span>
              <Button label="Open system status" variant="ghost" size="sm" onClick={() => onGo('status')} />
            </div>
          ))}
        </section>
      )}
    </>
  );
}

/* ── Status: system status sections with SMTP/S3 test buttons ─────────── */
function StatusSection() {
  const toast = useToast();
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.adminSystemStatus>> | null>(null);
  const [mailTo, setMailTo] = useState('');
  const [mailBusy, setMailBusy] = useState(false);
  const [storageBusy, setStorageBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        setStatus(await api.adminSystemStatus());
      } catch { /* header shows errors */ }
    })();
  }, []);

  const testMail = async () => {
    setMailBusy(true);
    try {
      const r = await api.adminTestMail(mailTo.trim());
      toast({ body: r.message ?? 'Test email sent' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Test failed', type: 'error' });
    } finally {
      setMailBusy(false);
    }
  };

  const testStorage = async () => {
    setStorageBusy(true);
    try {
      const r = await api.adminTestStorage();
      toast({ body: r.message ?? 'Storage reachable' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Test failed', type: 'error' });
    } finally {
      setStorageBusy(false);
    }
  };

  const renderRows = (title: string, rows: { label: string; value: string }[], testId: string, extra?: React.ReactNode) => (
    <section className="ccx-wssettings__card" data-testid={testId}>
      <h2 className="ccx-templates__wa-title">{title}</h2>
      {rows.map((r) => (
        <div className="ccx-adminconsole__row" key={r.label}>
          <span className="ccx-adminconsole__row-label">{r.label}</span>
          <span className="ccx-adminconsole__row-value">{r.value}</span>
        </div>
      ))}
      {extra}
    </section>
  );

  return (
    <div className="ccx-adminconsole__sections">
      {status ? (
        <>
          {renderRows('Health', status.health, 'admin-status-health')}
          {status.warnings.length > 0 && (
            <section className="ccx-wssettings__card" data-testid="admin-status-warnings">
              <h2 className="ccx-templates__wa-title">Warnings <span className="ccx-templates__group-count">{status.warnings.length}</span></h2>
              {status.warnings.map((w) => (
                <div className="ccx-adminconsole__warning" key={w.key}>
                  <span>⚠️ {w.message}</span>
                </div>
              ))}
            </section>
          )}
          {renderRows('Versions', status.versions, 'admin-status-versions')}
          {renderRows('Server & Drivers', status.server, 'admin-status-server')}
          {renderRows('Uploads & Media', status.uploads, 'admin-status-uploads', (
            <Button label={storageBusy ? 'Testing…' : 'Test storage connectivity'} variant="ghost" isDisabled={storageBusy} onClick={() => void testStorage()} data-testid="admin-test-storage" />
          ))}
          {renderRows('Features', status.features.map((f) => ({ label: `${f.label} (${f.key})`, value: f.value })), 'admin-status-features')}
          {renderRows('Mail', status.mail, 'admin-status-mail', (
            <div className="ccx-brandvoice__test-row" data-testid="admin-mail-test">
              <input
                className="ccx-api__name-input"
                placeholder="Recipient email"
                value={mailTo}
                onChange={(e) => setMailTo(e.target.value)}
                data-testid="admin-mail-recipient"
              />
              <Button label={mailBusy ? 'Sending…' : 'Send test email'} variant="primary" isDisabled={mailBusy || !mailTo.trim()} onClick={() => void testMail()} data-testid="admin-test-mail" />
            </div>
          ))}
        </>
      ) : (
        <div className="ccx-channels__state">Loading system status…</div>
      )}
    </div>
  );
}

/* ── System webhooks (app-level, distinct from workspace webhooks) ────── */
function SystemWebhooksSection() {
  const toast = useToast();
  const [webhooks, setWebhooks] = useState<{ id: string; name: string; url: string; active: boolean; events: string[] }[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftUrl, setDraftUrl] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const { webhooks: rows } = await api.listSystemWebhooks();
      setWebhooks(rows ?? []);
    } catch { /* empty */ }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (!draftName.trim() || !draftUrl.trim()) return;
    setSaving(true);
    try {
      await api.createSystemWebhook({ name: draftName.trim(), url: draftUrl.trim() });
      toast({ body: 'System webhook created' });
      setCreateOpen(false);
      setDraftName('');
      setDraftUrl('');
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Create failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const destroy = async (id: string, name: string) => {
    try {
      await api.deleteSystemWebhook(id);
      toast({ body: `${name} deleted` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
    }
  };

  return (
    <section className="ccx-wssettings__card" data-testid="admin-webhooks">
      <div className="ccx-wssettings__card-head">
        <div>
          <h2 className="ccx-templates__wa-title">Webhooks</h2>
          <p className="ccx-channels__cred-desc">App-level webhooks — notify external services about events across every workspace. Distinct from the per-workspace webhooks.</p>
        </div>
        <Button label="Create webhook" variant="primary" onClick={() => setCreateOpen(true)} data-testid="admin-webhooks-create" />
      </div>
      {webhooks.length === 0 ? (
        <div className="ccx-channels__state">No app-level webhooks yet.</div>
      ) : (
        <table className="ccx-webhooks__table" data-testid="admin-webhooks-table">
          <thead><tr><th>Name</th><th>Callback URL</th><th>Status</th><th /></tr></thead>
          <tbody>
            {webhooks.map((w) => (
              <tr key={w.id} data-testid="admin-webhooks-row">
                <td>{w.name}</td>
                <td className="ccx-webhooks__url">{w.url}</td>
                <td><span className={`ccx-webhooks__status${w.active ? ' ccx-webhooks__status--on' : ''}`}>{w.active ? 'Active' : 'Paused'}</span></td>
                <td className="ccx-webhooks__actions">
                  <Button label={`Delete ${w.name}`} variant="ghost" size="sm" onClick={() => void destroy(w.id, w.name)} data-testid={`admin-webhooks-delete-${w.id}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={480}>
        <Layout
          header={<DialogHeader title="Create webhook" onOpenChange={() => setCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Name" value={draftName} onChange={setDraftName} data-testid="admin-webhooks-name" />
                <TextInput autoComplete="off" label="Callback URL" placeholder="https://example.com/webhook" value={draftUrl} onChange={setDraftUrl} data-testid="admin-webhooks-url" />
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label="Create" variant="primary" isDisabled={saving} onClick={() => void create()} data-testid="admin-webhooks-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </section>
  );
}

/* ── Super Admins (stage management) ──────────────────────────────────── */
function SuperAdminsSection() {
  const toast = useToast();
  const { user } = useAuth();
  const [superAdmins, setSuperAdmins] = useState<{ userId: string; email: string; displayName: string; stage: number }[]>([]);
  const [stageBusyId, setStageBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { superAdmins: rows } = await api.listSuperAdmins();
      setSuperAdmins(rows ?? []);
    } catch { /* empty */ }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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

  return (
    <section className="ccx-wssettings__card" data-testid="admin-superadmins">
      <h2 className="ccx-templates__wa-title">Super admin stages</h2>
        <p className="ccx-channels__cred-desc">Stage 1 may impersonate; stage 2 has platform control without impersonation. You cannot change your own stage or revoke the last super admin.</p>
      {superAdmins.length === 0 ? (
        <div className="ccx-channels__state">No super admins yet.</div>
      ) : (
        <div data-testid="admin-superadmins-list">
          {superAdmins.map((s) => (
            <div className="ccx-notifications__row" key={s.userId} data-testid="admin-superadmin-row">
              <span className="ccx-notifications__text"><strong>{s.displayName}</strong> · {s.email}</span>
              <span className="ccx-templates__row-actions">
                <select
                  className="ccx-templates__wa-select"
                  value={String(s.stage)}
                  disabled={stageBusyId === s.userId || s.userId === user?.id}
                  title={s.userId === user?.id ? 'You cannot change your own super admin stage or impersonation ability' : undefined}
                  onChange={(e) => void setStage(s.userId, e.target.value === 'none' ? null : Number(e.target.value))}
                  data-testid={`admin-stage-${s.userId}`}
                >
                  <option value="1">Stage 1 (impersonate)</option>
                  <option value="2">Stage 2</option>
                  <option value="none">Revoke</option>
                </select>
                {s.userId === user?.id && <span className="ccx-channels__cred-desc" data-testid="admin-stage-self-note"> (you)</span>}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ── Users (impersonation) ────────────────────────────────────────────── */
function UsersSection() {
  const toast = useToast();
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<SuperAdminUser[]>([]);
  const [search, setSearch] = useState('');
  const [impersonatingId, setImpersonatingId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draftEmail, setDraftEmail] = useState('');
  const [draftName, setDraftName] = useState('');
  const [draftPassword, setDraftPassword] = useState('');
  const [draftWorkspace, setDraftWorkspace] = useState('');
  const [draftRole, setDraftRole] = useState<'agent' | 'workspace_admin' | 'super_admin_s1' | 'super_admin_s2'>('agent');

  const createUser = async () => {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(draftEmail.trim())) {
      toast({ body: 'Enter a valid email address', type: 'error' });
      return;
    }
    if (draftPassword.length < 8) {
      toast({ body: 'Password must be at least 8 characters', type: 'error' });
      return;
    }
    setCreating(true);
    try {
      const res = await api.createPlatformUser({
        email: draftEmail.trim(),
        password: draftPassword,
        displayName: draftName.trim() || undefined,
        role: draftRole,
        accountName: draftWorkspace.trim() || undefined,
      });
      toast({ body: `User created: ${res.user.email} (${res.user.role})` });
      setCreateOpen(false);
      setDraftEmail(''); setDraftName(''); setDraftPassword(''); setDraftWorkspace(''); setDraftRole('agent');
      await load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not create user', type: 'error' });
    } finally {
      setCreating(false);
    }
  };

  const load = useCallback(async () => {
    try {
      const { users: rows } = await api.superAdminUsers();
      setUsers(rows ?? []);
    } catch { /* empty */ }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const impersonate = async (user: SuperAdminUser) => {
    setImpersonatingId(user.id);
    try {
      const { token } = await api.impersonate(user.id);
      try {
        const prev = getToken();
        if (prev) localStorage.setItem(PREV_TOKEN_KEY, prev);
      } catch { /* storage unavailable */ }
      setToken(token);
      toast({ body: `Signing in as ${user.email}…` });
      setTimeout(() => window.location.reload(), 600);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Impersonation failed', type: 'error' });
      setImpersonatingId(null);
    }
  };

  const q = search.trim().toLowerCase();
  const visible = q ? users.filter((u) => u.email.toLowerCase().includes(q) || (u.accountName ?? '').toLowerCase().includes(q)) : users;

  return (
    <section className="ccx-wssettings__card" data-testid="admin-users">
      <div className="ccx-wssettings__card-head">
        <h2 className="ccx-templates__wa-title">Platform users</h2>
        <Button label="Create user" variant="primary" size="sm" onClick={() => setCreateOpen(true)} data-testid="admin-create-user" />
      </div>
        <p className="ccx-channels__cred-desc">Impersonation signs you in as the user for 1 hour; every action is audited against your super admin id.</p>
      <input
        className="ccx-api__name-input"
        placeholder="Search by email or account…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        data-testid="admin-user-search"
        style={{ marginBottom: 10, maxWidth: 380 }}
      />
      {visible.length === 0 ? (
        <div className="ccx-channels__state">No users match.</div>
      ) : (
        <div className="ccx-templates__list" data-testid="admin-users-list">
          {visible.map((u) => (
            <div className="ccx-templates__row" key={u.id} data-testid="admin-user-row">
              <div className="ccx-templates__row-main">
                <span className="ccx-templates__name">{u.displayName}</span>
                <span className="ccx-templates__body-preview">{u.email}</span>
                <span className="ccx-templates__wa-meta">{u.accountName ?? 'No account'} · {u.role}</span>
              </div>
              <span className="ccx-templates__row-actions">
                {u.id !== currentUser?.id ? (
                  <Button
                    label={`Sign in as ${u.email}`}
                    variant="ghost"
                    size="sm"
                    isDisabled={impersonatingId === u.id}
                    onClick={() => void impersonate(u)}
                    data-testid={`admin-impersonate-${u.id}`}
                  />
                ) : (
                  <span className="ccx-channels__cred-desc" data-testid="admin-impersonate-self-note">You (can’t impersonate yourself)</span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={480}>
        <Layout
          header={<DialogHeader title="Create user" onOpenChange={setCreateOpen} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Email address" type="email" value={draftEmail} onChange={setDraftEmail} placeholder="person@company.com" isRequired data-testid="admin-create-email" />
                <TextInput autoComplete="off" label="Display name" value={draftName} onChange={setDraftName} placeholder="Full name" data-testid="admin-create-name" />
                <TextInput autoComplete="new-password" label="Password" type="password" value={draftPassword} onChange={setDraftPassword} placeholder="At least 8 characters" isRequired data-testid="admin-create-password" />
                <TextInput autoComplete="off" label="Workspace / company name (optional)" value={draftWorkspace} onChange={setDraftWorkspace} placeholder="Defaults to the person's name" data-testid="admin-create-workspace" />
                <Selector
                  label="Role"
                  value={draftRole}
                  onChange={(v) => setDraftRole(v as typeof draftRole)}
                  options={[
                    { value: 'agent', label: 'Agent' },
                    { value: 'workspace_admin', label: 'Workspace admin' },
                    { value: 'super_admin_s1', label: 'Super admin (stage 1 — can impersonate)' },
                    { value: 'super_admin_s2', label: 'Super admin (stage 2)' },
                  ]}
                  data-testid="admin-create-role"
                />
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label="Create user" variant="primary" isDisabled={creating} onClick={() => void createUser()} data-testid="admin-create-submit" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </section>
  );
}
