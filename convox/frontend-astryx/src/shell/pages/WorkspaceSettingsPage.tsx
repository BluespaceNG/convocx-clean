/**
 * Workspace Settings (AllPost parity) — one shell, AllPost's secondary nav.
 *
 * Sections (left mini-nav inside the page, AllPost order):
 *   Workspace: Settings · Team
 *   Billing:   Subscription · Usage · Receipts
 *   Security:  Delete workspace
 *
 * Sections live on #/workspace?section=<name> so the hash router's query
 * stripping keeps them on one route. Data: /api/account, /api/account/limits,
 * team members/invites, workspace rename/delete. Receipts render an honest
 * empty state until payment history lands in the backend.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogHeader,
  Layout,
  LayoutContent,
  TextInput,
  useToast,
} from '@astryxdesign/core';
import { api, setToken } from '../../inbox/api';
import type { Department, TeamMember } from '../../inbox/types';
import { AddMemberDialog, DepartmentsPanel, MemberRowActions } from './DepartmentsPanel';
import { PageHeader } from '../ui';
import { MODULE_KEYS, MODULE_LABELS } from '../navigation';
import { useAuth } from '../../inbox/auth';
import { applyWorkspaceAppearance, normalizeWorkspaceAppearance, type WorkspaceAppearance } from '../../theme/appearance';
import './pages.css';

const SECTIONS = [
  { group: 'Workspace', items: [
    { key: 'settings', label: 'Settings' },
    { key: 'modules', label: 'Features' },
    { key: 'team', label: 'Team' },
    { key: 'appearance', label: 'Appearance' },
  ] },
  { group: 'Billing', items: [
    { key: 'subscription', label: 'Subscription' },
    { key: 'usage', label: 'Usage' },
    { key: 'receipts', label: 'Receipts' },
  ] },
  { group: 'Security', items: [
    { key: 'security', label: 'Delete workspace' },
  ] },
];

export interface WorkspaceSettingsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

function readSection(): string {
  const hash = window.location.hash;
  const m = hash.match(/[?&]section=([a-z]+)/);
  return m ? m[1] : 'settings';
}

export function WorkspaceSettingsPage(_props: WorkspaceSettingsPageProps) {
  const [section, setSection] = useState<string>(readSection);

  useEffect(() => {
    const onHash = () => setSection(readSection());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = (key: string) => {
    window.location.hash = key === 'settings' ? '#/workspace' : `#/workspace?section=${key}`;
    setSection(key);
  };

  return (
    <div className="ccx-wssettings ccx-page">
      <PageHeader
        title="Workspace Settings"
        description="Workspace name, avatar, members and runtime appearance."
        testId="ccx-wssettings-page-header"
      />
    <aside className="ccx-wssettings__nav" data-testid="ws-settings-nav">
      {SECTIONS.map((g) => (
        <div className="ccx-wssettings__group" key={g.group}>
          <span className="ccx-wssettings__group-label">{g.group}</span>
          {g.items.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`ccx-wssettings__item${section === item.key ? ' is-active' : ''}`}
              onClick={() => go(item.key)}
              data-testid={`ws-nav-${item.key}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      ))}
    </aside>
    <div className="ccx-wssettings__content">
      {section === 'settings' && <SettingsSection />}
      {section === 'modules' && <ModulesSection />}
      {section === 'team' && <TeamSection />}
      {section === 'appearance' && <AppearanceSection />}
      {section === 'subscription' && <SubscriptionSection />}
      {section === 'usage' && <UsageSection />}
      {section === 'receipts' && <ReceiptsSection />}
      {section === 'security' && <SecuritySection />}
    </div>
  </div>
  );
}

/* ── Workspace feature toggles (module visibility / enterprise focus) ── */
function ModulesSection() {
  const toast = useToast();
  const { refreshUser } = useAuth();
  const [disabled, setDisabled] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.workspaceSettings()
      .then((settings) => {
        if (cancelled) return;
        const raw = (settings as { disabledModules?: unknown }).disabledModules;
        const list = Array.isArray(raw) ? raw.map((v) => String(v)) : [];
        setDisabled(list.filter((key) => MODULE_KEYS.includes(key)));
      })
      .catch(() => { if (!cancelled) setDisabled([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const toggle = (key: string) => {
    setDisabled((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.updateWorkspaceSettings({ disabledModules: disabled });
      await refreshUser().catch(() => undefined);
      toast({ body: 'Workspace features updated' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update workspace features', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="ccx-wssettings__card" data-testid="ws-modules">
      <div className="ccx-wssettings__card-head">
        <div>
          <h2 className="ccx-templates__wa-title">Workspace features</h2>
          <p className="ccx-channels__cred-desc">
            Turn off optional modules to keep the workspace focused. Disabled modules disappear from navigation,
            deep links return to Inbox, and their APIs return 403 MODULE_DISABLED. Core Inbox, Contacts, Channels
            and Workspace settings always stay on. On the AllPost bundle host, the platform can also disable
            modules with <code>ALLPOST_DISABLED_MODULES</code>.
          </p>
        </div>
        <Button
          label={saving ? 'Saving…' : 'Save features'}
          variant="primary"
          isDisabled={saving || loading}
          onClick={() => void save()}
          data-testid="ws-modules-save"
        />
      </div>
      {loading ? (
        <div className="ccx-channels__state">Loading workspace features…</div>
      ) : (
        <div className="ccx-wssettings__modules" data-testid="ws-modules-list">
          {MODULE_LABELS.map((m) => {
            const enabled = !disabled.includes(m.key);
            return (
              <label key={m.key} className="ccx-wssettings__module">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={() => toggle(m.key)}
                  data-testid={`ws-module-${m.key}`}
                />
                <span>
                  <strong>{m.label}</strong>
                  <small>{m.description}</small>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ── Settings: details (avatar placeholder, name, save) + Usage in API ── */
function SettingsSection() {
  const toast = useToast();
  const [account, setAccount] = useState<Record<string, unknown> | null>(null);
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
    const acc = await api.getAccount();
    setAccount(acc.account);
    setName(String((acc.account as { accountName?: string }).accountName ?? ''));
    setAvatar(((acc.account as { avatarUrl?: string }).avatarUrl) ?? null);
    } catch (err: unknown) {
    toast({ body: err instanceof Error ? err.message : 'Failed to load workspace', type: 'error' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Resize the chosen image to 256px (square) and return a data URL. */
  const pickAvatar = async (file: File) => {
    try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Could not read the file'));
      reader.readAsDataURL(file);
    });
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) throw new Error('Canvas unavailable');
    const side = Math.min(img.width, img.height);
    ctx2d.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
    setAvatar(canvas.toDataURL('image/jpeg', 0.82));
    setDirty(true);
    } catch (err: unknown) {
    toast({ body: err instanceof Error ? err.message : 'Avatar failed', type: 'error' });
    }
  };

  const save = async () => {
    const trimmed = name.trim() || String((account as { accountName?: string })?.accountName ?? '');
    if (!trimmed) return;
    setSaving(true);
    try {
    const { token } = await api.renameWorkspace(trimmed, avatar);
    setToken(token);
    toast({ body: 'Workspace updated' });
    setTimeout(() => window.location.reload(), 500);
    } catch (err: unknown) {
    toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
    setSaving(false);
    }
  };

  const copyId = async () => {
    try {
    await navigator.clipboard.writeText(String((account as { accountId?: string })?.accountId ?? ''));
    toast({ body: 'Workspace ID copied' });
    } catch {
    toast({ body: 'Clipboard unavailable', type: 'error' });
    }
  };

  return (
  <>
    <section className="ccx-wssettings__card" data-testid="ws-settings-details">
    <h2 className="ccx-templates__wa-title">Details</h2>
    <p className="ccx-channels__cred-desc">You can change basic information.</p>
    <div className="ccx-wssettings__detail-row">
      <span className="ccx-wssettings__detail-label">Avatar</span>
      {avatar ? (
        <img className="ccx-wssettings__avatar" src={avatar} alt="Workspace avatar" data-testid="ws-settings-avatar" />
      ) : (
        <span className="ccx-wssettings__avatar">{(name || 'W').charAt(0).toUpperCase()}</span>
      )}
      <span className="ccx-wssettings__avatar-actions">
        <Button label="Replace" variant="ghost" size="sm" onClick={() => fileRef.current?.click()} data-testid="ws-avatar-replace" />
        {avatar && (
          <Button label="Remove" variant="ghost" size="sm" onClick={() => { setAvatar(null); setDirty(true); }} data-testid="ws-avatar-remove" />
        )}
      </span>
      <span className="ccx-channels__cred-desc">A square image works best. JPG, PNG, GIF or WebP, up to 5 MB.</span>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void pickAvatar(f);
          e.target.value = '';
        }}
        data-testid="ws-avatar-input"
      />
    </div>
    <div className="ccx-wssettings__detail-row">
      <span className="ccx-wssettings__detail-label">Name</span>
      <div style={{ flex: 1, maxWidth: 380 }}>
        <TextInput autoComplete="off" label="" value={name} onChange={setName} data-testid="ws-settings-name" />
      </div>
    </div>
    <Button label="Save" variant="primary" isDisabled={saving || (!name.trim() && !dirty)} onClick={() => void save()} data-testid="ws-settings-save" />
    </section>

    <section className="ccx-wssettings__card" data-testid="ws-settings-api">
      <h2 className="ccx-templates__wa-title">Usage in API</h2>
      <div className="ccx-wssettings__api-row">
        <code>{String((account as { accountId?: string })?.accountId ?? '')}</code>
        <Button label="Copy workspace ID" variant="ghost" size="sm" onClick={() => void copyId()} data-testid="ws-settings-copy-id" />
      </div>
    </section>
  </>
  );
}

/* ── Team: members table + invite dialog (AllPost parity) ─────────────── */
/* ── Appearance: runtime per-workspace theming (no rebuild) ────────────── */
const APPEARANCE_DEFAULTS: Required<WorkspaceAppearance> = {
  primaryColor: '#1db954',
  accentColor: '#1db954',
  radius: 'default',
  density: 'comfortable',
  defaultMode: 'light',
};

function AppearanceSection() {
  const toast = useToast();
  const [appearance, setAppearance] = useState<Required<WorkspaceAppearance>>(APPEARANCE_DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const settings = await api.workspaceSettings();
        if (cancelled) return;
        const stored = normalizeWorkspaceAppearance((settings as { appearance?: unknown }).appearance);
        setAppearance({ ...APPEARANCE_DEFAULTS, ...stored });
      } catch {
        /* appearance is optional */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const patch = (p: Partial<WorkspaceAppearance>) => {
    setAppearance((prev) => ({ ...prev, ...p }));
    setDirty(true);
  };

  const save = async (next: Required<WorkspaceAppearance> = appearance, clear = false) => {
    setSaving(true);
    try {
      const clean = clear ? {} : normalizeWorkspaceAppearance(next);
      await api.updateWorkspaceSettings({ appearance: clean });
      const applied = applyWorkspaceAppearance(clean);
      window.dispatchEvent(new CustomEvent('ccx:workspace-appearance', { detail: applied }));
      if (clear) setAppearance(APPEARANCE_DEFAULTS);
      setDirty(false);
      toast({ body: clear ? 'Appearance reset to the default brand theme' : 'Appearance saved — applied to this workspace now' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save appearance', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="ccx-wssettings__card" data-testid="ws-appearance">
      <h2 className="ccx-templates__wa-title">Appearance</h2>
      <p className="ccx-channels__cred-desc">
        Brand colours, corner radius, density and default mode apply instantly across this workspace — no rebuild or redeploy.
      </p>
      {loading ? (
        <div className="ccx-channels__state">Loading appearance…</div>
      ) : (
        <div className="ccx-appearance">
          <div className="ccx-appearance__grid">
            <label className="ccx-appearance__field">
              <span className="ccx-templates__field-label">Primary colour</span>
              <span className="ccx-appearance__color-row">
                <input
                  type="color"
                  value={appearance.primaryColor}
                  onChange={(e) => patch({ primaryColor: e.target.value })}
                  aria-label="Primary colour"
                  data-testid="appearance-primary-color"
                />
                <input
                  type="text"
                  className="ccx-api__name-input"
                  value={appearance.primaryColor}
                  onChange={(e) => { if (/^#[0-9a-fA-F]{0,6}$/.test(e.target.value)) patch({ primaryColor: e.target.value }); }}
                  aria-label="Primary colour hex"
                  data-testid="appearance-primary-hex"
                />
              </span>
            </label>
            <label className="ccx-appearance__field">
              <span className="ccx-templates__field-label">Accent colour</span>
              <span className="ccx-appearance__color-row">
                <input
                  type="color"
                  value={appearance.accentColor}
                  onChange={(e) => patch({ accentColor: e.target.value })}
                  aria-label="Accent colour"
                  data-testid="appearance-accent-color"
                />
                <input
                  type="text"
                  className="ccx-api__name-input"
                  value={appearance.accentColor}
                  onChange={(e) => { if (/^#[0-9a-fA-F]{0,6}$/.test(e.target.value)) patch({ accentColor: e.target.value }); }}
                  aria-label="Accent colour hex"
                  data-testid="appearance-accent-hex"
                />
              </span>
            </label>
            <label className="ccx-appearance__field">
              <span className="ccx-templates__field-label">Corner radius</span>
              <select
                className="ccx-templates__wa-select"
                value={appearance.radius}
                onChange={(e) => patch({ radius: e.target.value as WorkspaceAppearance['radius'] })}
                data-testid="appearance-radius"
              >
                <option value="sharp">Sharp</option>
                <option value="default">Default</option>
                <option value="rounded">Rounded</option>
              </select>
            </label>
            <label className="ccx-appearance__field">
              <span className="ccx-templates__field-label">Density</span>
              <select
                className="ccx-templates__wa-select"
                value={appearance.density}
                onChange={(e) => patch({ density: e.target.value as WorkspaceAppearance['density'] })}
                data-testid="appearance-density"
              >
                <option value="comfortable">Comfortable</option>
                <option value="compact">Compact</option>
              </select>
            </label>
            <label className="ccx-appearance__field">
              <span className="ccx-templates__field-label">Default mode</span>
              <select
                className="ccx-templates__wa-select"
                value={appearance.defaultMode}
                onChange={(e) => patch({ defaultMode: e.target.value as WorkspaceAppearance['defaultMode'] })}
                data-testid="appearance-default-mode"
              >
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
          </div>
          <div className="ccx-appearance__preview" data-testid="appearance-preview">
            <span className="ccx-appearance__preview-swatch" style={{ background: 'var(--color-primary-500)' }} />
            <span className="ccx-appearance__preview-swatch ccx-appearance__preview-swatch--accent" style={{ background: 'var(--color-accent)' }} />
            <span>
              Primary <code>{appearance.primaryColor}</code> · Accent <code>{appearance.accentColor}</code> · {appearance.radius} corners · {appearance.density}
            </span>
          </div>
          <div className="ccx-channels__cred-actions">
            <Button
              label="Reset to default"
              variant="ghost"
              isDisabled={saving}
              onClick={() => void save(APPEARANCE_DEFAULTS, true)}
              data-testid="appearance-reset"
            />
            <Button
              label={saving ? 'Saving…' : dirty ? 'Save appearance' : 'Saved'}
              variant="primary"
              isDisabled={saving || !dirty}
              onClick={() => void save()}
              data-testid="appearance-save"
            />
          </div>
        </div>
      )}
    </section>
  );
}

function TeamSection() {
  const toast = useToast();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'agent'>('agent');
  const [inviteDepartmentId, setInviteDepartmentId] = useState('');
  const [inviting, setInviting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
    const { members: rows } = await api.listTeamMembers();
    setMembers(rows ?? []);
    try {
      const { departments: deptRows } = await api.listDepartments();
      setDepartments(deptRows ?? []);
    } catch { /* departments panel shows its own empty state */ }
    try {
      const acc = await api.getAccount();
      setIsAdmin(/admin|super/i.test(String(acc.account.role ?? '')));
    } catch { /* keep non-admin UI; backend still enforces */ }
    } catch (err: unknown) {
    toast({ body: err instanceof Error ? err.message : 'Failed to load members', type: 'error' });
    } finally {
    setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const invite = async () => {
    if (!inviteEmail.trim()) return;
    setInviting(true);
    try {
    await api.inviteMember({ email: inviteEmail.trim(), role: inviteRole, ...(inviteDepartmentId ? { departmentId: inviteDepartmentId } : {}) });
    toast({ body: 'Invite sent' });
    setInviteOpen(false);
    setInviteEmail('');
    setInviteDepartmentId('');
    void load();
    } catch (err: unknown) {
    toast({ body: err instanceof Error ? err.message : 'Invite failed', type: 'error' });
    } finally {
    setInviting(false);
    }
  };

  return (
  <>
  <section className="ccx-wssettings__card" data-testid="ws-team">
    <div className="ccx-wssettings__card-head">
      <div>
        <h2 className="ccx-templates__wa-title">Members</h2>
        <p className="ccx-channels__cred-desc">Agents (users) who work this workspace's inbox. Invite by email, or add a user directly as an admin.</p>
      </div>
      <span className="ccx-wssettings__team-actions">
        {isAdmin && (
          <Button label="Add user" variant="primary" onClick={() => setAddOpen(true)} data-testid="ws-team-add" />
        )}
        <Button label="Invite member" variant="ghost" className="ccx-wssettings__invite-btn" onClick={() => setInviteOpen(true)} data-testid="ws-team-invite" />
      </span>
    </div>
    {loading ? (
      <div className="ccx-channels__state">Loading members…</div>
    ) : (
      <table className="ccx-webhooks__table" data-testid="ws-team-table">
        <thead>
          <tr><th>Name</th><th>Email</th><th>Role</th><th>Departments</th><th>Joined At</th><th>Actions</th></tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.id} data-testid="ws-team-row">
              <td>{m.displayName}</td>
              <td>{m.email}</td>
              <td><span className={`ccx-wssettings__role${m.role.includes('admin') ? ' ccx-wssettings__role--admin' : ''}`}>{m.role.includes('admin') ? 'Admin' : 'Agent'}</span></td>
              <td>{(m.departments ?? []).length > 0 ? m.departments!.map((d) => d.name).join(', ') : '—'}</td>
              <td>{m.createdAt ? new Date(m.createdAt).toLocaleDateString() : '—'}</td>
              <td><MemberRowActions member={m} isAdmin={isAdmin} isSelf={false} onChanged={() => void load()} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    )}

    <Dialog isOpen={inviteOpen} onOpenChange={setInviteOpen} width={460}>
      <Layout
        header={<DialogHeader title="Invite member" onOpenChange={() => setInviteOpen(false)} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              <p className="ccx-channels__cred-desc">Invite: the person joins via email link and sets their own password. Use “Add user” (admins) to create the account instantly with a temporary password instead.</p>
              <TextInput autoComplete="off" label="Email" placeholder="Enter email address" value={inviteEmail} onChange={setInviteEmail} data-testid="ws-invite-email" />
              <label className="ccx-notifications__pref" data-testid="ws-invite-role-admin">
                <input type="radio" name="invite-role" checked={inviteRole === 'admin'} onChange={() => setInviteRole('admin')} />
                <span className="ccx-notifications__pref-text"><strong>Admin</strong><span>Can access and edit everything.</span></span>
              </label>
              <label className="ccx-notifications__pref" data-testid="ws-invite-role-member">
                <input type="radio" name="invite-role" checked={inviteRole === 'agent'} onChange={() => setInviteRole('agent')} />
                <span className="ccx-notifications__pref-text"><strong>Agent</strong><span>Can access and work conversations, but cannot change workspace configuration.</span></span>
              </label>
              {departments.length > 0 && (
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Department (optional)</span>
                  <select className="ccx-templates__wa-select" value={inviteDepartmentId} onChange={(e) => setInviteDepartmentId(e.target.value)} data-testid="ws-invite-department">
                    <option value="">No department</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                </label>
              )}
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setInviteOpen(false)} />
                <Button label="Invite" variant="primary" isDisabled={inviting || !inviteEmail.trim()} onClick={() => void invite()} data-testid="ws-invite-submit" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>

    <AddMemberDialog open={addOpen} onClose={() => setAddOpen(false)} departments={departments} onAdded={() => void load()} />
  </section>

  <DepartmentsPanel members={members} isAdmin={isAdmin} onChanged={() => void load()} />
  </>
  );
}

/* ── Subscription: current plan + payment method + cancel ─────────────── */
function SubscriptionSection() {
  const toast = useToast();
  const [account, setAccount] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
    const acc = await api.getAccount();
    setAccount(acc.account as unknown as Record<string, unknown>);
    } catch (err: unknown) {
    toast({ body: err instanceof Error ? err.message : 'Failed to load subscription', type: 'error' });
    } finally {
    setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const plan = (account?.plan as { tier?: string; status?: string } | undefined) ?? {};
  const planNames: Record<string, string> = { starter: 'Starter', growth: 'Growth', business: 'Business', unlimited: 'Enterprise Unlimited' };
  const planPrices: Record<string, string> = { starter: 'Free', growth: '₦7,900', business: '₦19,500', unlimited: 'No subscription needed' };
  const hasSubscription = Boolean(plan.tier && plan.tier !== 'starter' && plan.tier !== 'unlimited');
  const isUnlimited = plan.tier === 'unlimited';

  const downgrade = async () => {
    setCancelling(true);
    try {
    await api.cancelSubscription();
    toast({ body: 'Subscription cancelled — active until the end of the billing period' });
    void load();
    } catch (err: unknown) {
    toast({ body: err instanceof Error ? err.message : 'Cancel failed', type: 'error' });
    } finally {
    setCancelling(false);
    setConfirmCancel(false);
    }
  };

  return (
  <>
    <section className="ccx-wssettings__card" data-testid="ws-subscription-current">
      <h2 className="ccx-templates__wa-title">Current plan</h2>
      {loading ? (
        <div className="ccx-channels__state">Loading…</div>
      ) : hasSubscription ? (
        <>
          <div className="ccx-wssettings__plan-name">{planNames[plan.tier ?? ''] ?? plan.tier}</div>
          <div className="ccx-wssettings__plan-price">{planPrices[plan.tier ?? '']} monthly</div>
          <span className="ccx-wssettings__badge-active">Active</span>
          <div className="ccx-wssettings__plan-actions">
            <Button label="Change subscription plan" variant="primary" onClick={() => { window.location.hash = '#/billing'; }} data-testid="ws-subscription-change" />
            <Button label="Downgrade to free plan" variant="ghost" className="ccx-wssettings__downgrade" onClick={() => setConfirmCancel(true)} data-testid="ws-subscription-downgrade" />
          </div>
        </>
      ) : isUnlimited ? (
        <>
          <div className="ccx-wssettings__plan-name">Enterprise Unlimited</div>
          <div className="ccx-wssettings__plan-price">Unlimited access, no Paystack subscription or trial.</div>
          <span className="ccx-wssettings__badge-active">Active</span>
          <p className="ccx-channels__cred-desc" data-testid="ws-subscription-unlimited">
            This workspace is provisioned directly by the platform admin. There is no trial countdown and nothing to cancel.
          </p>
        </>
      ) : (
        <>
          <p className="ccx-channels__cred-desc">This workspace is on the free Starter plan. It starts with a 14-day Growth trial.</p>
          <Button label="Subscribe" variant="primary" onClick={() => { window.location.hash = '#/billing'; }} data-testid="ws-subscription-subscribe" />
        </>
      )}
    </section>

    {hasSubscription && (
      <section className="ccx-wssettings__card" data-testid="ws-subscription-payment">
        <h2 className="ccx-templates__wa-title">Payment Method</h2>
        <p className="ccx-channels__cred-desc">
          Cards are managed by Paystack. Use the secure checkout to update your card — the subscription keeps running on the new card.
        </p>
        <Button
          label="Update payment method"
          variant="primary"
          onClick={() => { window.location.hash = '#/billing'; }}
          data-testid="ws-subscription-update-payment"
        />
      </section>
    )}

    {!isUnlimited && (
    <section className="ccx-wssettings__card" data-testid="ws-subscription-cancel">
      <h2 className="ccx-templates__wa-title">Cancel subscription</h2>
        <p className="ccx-channels__cred-desc">You can cancel your subscription at any time. It stays active until the end of the current billing period.</p>
      {hasSubscription && (
        <Button label="Cancel subscription" variant="destructive" onClick={() => setConfirmCancel(true)} data-testid="ws-subscription-cancel" />
      )}
    </section>
    )}

    <Dialog isOpen={confirmCancel} onOpenChange={(o) => !o && setConfirmCancel(false)}>
      <Layout
        header={<DialogHeader title="Cancel subscription?" onOpenChange={() => setConfirmCancel(false)} />}
        content={
          <LayoutContent>
            <div className="ccx-channels__dialog-body">
              <p className="ccx-channels__cred-desc">The subscription stays active until the end of the current billing period, then the workspace moves to the free Starter plan.</p>
              <div className="ccx-channels__cred-actions">
                <Button label="Keep subscription" variant="ghost" onClick={() => setConfirmCancel(false)} />
                <Button label="Cancel subscription" variant="destructive" isDisabled={cancelling} onClick={() => void downgrade()} data-testid="ws-subscription-cancel-confirm" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  </>
  );
}

/* ── Usage: plan resource bars (AllPost parity) ───────────────────────── */
function UsageSection() {
  const toast = useToast();
  const [limits, setLimits] = useState<Record<string, { used: number; limit: number | null }> | null>(null);
  const [plan, setPlan] = useState<string>('');
  const [aiUsage, setAiUsage] = useState<Awaited<ReturnType<typeof api.aiUsage>> | null>(null);

  useEffect(() => {
    void (async () => {
    try {
      const l = await api.getAccountLimits();
      setLimits(l as unknown as Record<string, { used: number; limit: number | null }>);
      setPlan(String((l as { plan?: string }).plan ?? ''));
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load usage', type: 'error' });
    }
    })();
    void api.aiUsage(50).then(setAiUsage).catch(() => setAiUsage(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = limits ? [
    { label: 'Connected channels', used: limits.channels?.used ?? 0, limit: limits.channels?.limit ?? null, hint: 'The maximum number of channels a workspace can connect.' },
    { label: 'Conversations per day', used: limits.conversationsPerDay?.used ?? 0, limit: limits.conversationsPerDay?.limit ?? null, hint: 'New conversations the workspace can start each day.' },
    { label: 'Workspace members', used: limits.users?.used ?? 0, limit: limits.users?.limit ?? null, hint: 'The maximum number of members in a workspace.' },
    { label: 'Departments', used: limits.departments?.used ?? 0, limit: limits.departments?.limit ?? null, hint: 'Teams (shared inboxes) in this workspace.' },
    { label: 'Message templates', used: limits.templates?.used ?? 0, limit: limits.templates?.limit ?? null, hint: 'Saved message templates.' },
    { label: 'AI credits this month', used: limits.aiCredits?.used ?? 0, limit: limits.aiCredits?.limit ?? null, hint: 'AI assist calls used this calendar month.' },
    { label: 'Attachment storage (MB)', used: limits.storageMb?.used ?? 0, limit: limits.storageMb?.limit ?? null, hint: 'Storage used by message attachments.' },
  ] : [];

  return (
  <section className="ccx-wssettings__card" data-testid="ws-usage">
    <h2 className="ccx-templates__wa-title">Usage</h2>
    <p className="ccx-channels__cred-desc">How much of each plan resource this workspace is currently using.</p>
    {!limits ? (
      <div className="ccx-channels__state">Loading usage…</div>
    ) : rows.every((r) => r.limit === null) ? (
        <p className="ccx-channels__cred-desc" data-testid="ws-usage-unlimited">
        {plan ? `The ${plan} plan has no hard usage limits — everything is unlimited while your subscription is active.` : 'No usage limits on this plan.'}
      </p>
    ) : (
      <div className="ccx-usage__rows" data-testid="ws-usage-rows">
        {rows.map((r) => {
          const pct = r.limit ? Math.min(100, Math.round((r.used / r.limit) * 100)) : 0;
          return (
            <div className="ccx-usage__row" key={r.label} data-testid="ws-usage-row">
              <div className="ccx-usage__row-head">
                <strong>{r.label}</strong>
                <span>{r.used} / {r.limit == null ? '∞' : `${r.limit}${r.label.includes('hannels') ? ' channels' : r.label.includes('embers') ? ' members' : r.label.includes('torage') ? ' MB' : r.label.includes('epartments') ? ' teams' : r.label.includes('emplates') ? ' templates' : r.label.includes('AI credits') ? ' credits' : ' conversations'}`}</span>
              </div>
              <span className="ccx-channels__cred-desc">{r.hint}</span>
              <div className="ccx-usage__bar">
                <div className="ccx-usage__bar-fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    )}
    <div className="ccx-aiusage" data-testid="ws-ai-usage">
      <h3 className="ccx-templates__wa-title">AI token-mode ledger</h3>
      <p className="ccx-channels__cred-desc">Per-call model, token and credit usage across assistant replies, summaries, Brand Voice and widget AI.</p>
      {!aiUsage ? (
        <div className="ccx-channels__state">Loading AI usage…</div>
      ) : (
        <>
          <div className="ccx-aiusage__summary" data-testid="ws-ai-usage-summary">
            <span><strong>{aiUsage.summary.calls}</strong> calls</span>
            <span><strong>{aiUsage.summary.tokenCalls}</strong> token-mode</span>
            <span><strong>{aiUsage.summary.ruleCalls}</strong> rules fallback</span>
            <span><strong>{aiUsage.summary.promptTokens.toLocaleString()}</strong> prompt tokens</span>
            <span><strong>{aiUsage.summary.completionTokens.toLocaleString()}</strong> completion tokens</span>
            <span><strong>{aiUsage.summary.totalTokens.toLocaleString()}</strong> total tokens</span>
            <span><strong>{aiUsage.summary.creditsUsed}</strong> credits</span>
          </div>
          {aiUsage.rows.length === 0 ? (
            <div className="ccx-channels__state" data-testid="ws-ai-ledger-empty">No AI calls recorded yet.</div>
          ) : (
            <div className="ccx-table-scroll">
              <table className="ccx-webhooks__table" data-testid="ws-ai-ledger">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Feature</th>
                    <th>Mode</th>
                    <th>Model</th>
                    <th>Prompt</th>
                    <th>Completion</th>
                    <th>Total</th>
                    <th>Credits</th>
                    <th>Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {aiUsage.rows.slice(0, 25).map((row) => (
                    <tr key={row.id} data-testid="ws-ai-usage-row">
                      <td>{new Date(row.created_at).toLocaleString()}</td>
                      <td>{row.feature}</td>
                      <td>{row.mode}{row.success ? '' : ' · failed'}</td>
                      <td>{row.model || row.provider}</td>
                      <td>{row.prompt_tokens}</td>
                      <td>{row.completion_tokens}</td>
                      <td>{row.total_tokens}</td>
                      <td>{row.credits_used}</td>
                      <td>{row.latency_ms != null ? `${row.latency_ms} ms` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  </section>
  );
}

/* ── Receipts: honest empty table until payment history lands ─────────── */
function ReceiptsSection() {
  return (
  <section className="ccx-wssettings__card" data-testid="ws-receipts">
    <table className="ccx-webhooks__table">
      <thead>
        <tr><th>Invoice Number</th><th>Billing date</th><th>Amount</th><th aria-label="Download" /></tr>
      </thead>
      <tbody>
        <tr>
          <td colSpan={4} className="ccx-wssettings__empty" data-testid="ws-receipts-empty">
            There are no results. Receipts appear here after your first payment.
          </td>
        </tr>
      </tbody>
    </table>
  </section>
  );
}

/* ── Security: delete workspace (guarded, confirm by name) ────────────── */
function SecuritySection() {
  const toast = useToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [wsName, setWsName] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    void (async () => {
    try {
      const acc = await api.getAccount();
      setWsName(String(acc.account.accountName ?? ''));
    } catch { /* header still shows the name */ }
    })();
  }, []);

  const destroy = async () => {
    setDeleting(true);
    try {
    await api.deleteWorkspace();
    toast({ body: `${wsName} deleted` });
    setConfirmOpen(false);
    setToken(null);
    window.location.hash = '#/inbox';
    window.location.reload();
    } catch (err: unknown) {
    toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
    setConfirmOpen(false);
    } finally {
    setDeleting(false);
    }
  };

  return (
  <section className="ccx-wssettings__card" data-testid="ws-security">
    <h2 className="ccx-templates__wa-title">Delete workspace</h2>
    <p className="ccx-channels__cred-desc">Deleting this workspace will delete all data.</p>
    <Button label="Delete workspace" variant="destructive" onClick={() => setConfirmOpen(true)} data-testid="ws-security-delete" />

    <Dialog isOpen={confirmOpen} onOpenChange={(o) => !o && setConfirmOpen(false)}>
      <Layout
        header={<DialogHeader title={`Delete ${wsName}?`} onOpenChange={() => setConfirmOpen(false)} />}
        content={
          <LayoutContent>
            <div className="ccx-channels__dialog-body">
              <p className="ccx-channels__cred-desc">
                This permanently deletes the workspace and everything in it: channels, conversations, templates and campaigns. This cannot be undone.
              </p>
              <TextInput autoComplete="off"
                label={`Type "${wsName}" to confirm`}
                value={confirmText}
                onChange={setConfirmText}
                data-testid="ws-security-confirm-input"
              />
              <div className="ccx-channels__cred-actions">
                <Button label="Keep workspace" variant="ghost" onClick={() => setConfirmOpen(false)} />
                <Button
                  label="Delete forever"
                  variant="destructive"
                  isDisabled={deleting || confirmText.trim() !== wsName}
                  onClick={() => void destroy()}
                  data-testid="ws-security-delete-confirm"
                />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  </section>
  );
}
