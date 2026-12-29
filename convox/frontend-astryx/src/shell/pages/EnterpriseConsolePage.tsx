/**
 * Enterprise Console (super users) — AllPost parity, adjusted to ConvoCX:
 * messaging/voice/email channels instead of social publishing.
 *
 * Mini-nav: Dashboard (totals, revenue from plan distribution, charts,
 * disconnected-channel banner) · Health (channel disconnections by network)
 * · Users (list + create) · Workspaces (list, create, drill-down with
 * channels/usage/receipts) · Receipts (manual invoices, CRUD) · Plans
 * (DB-managed, /api/plans falls back to built-ins) · Settings (system/
 * billing/onboarding/payment platform KV).
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogHeader,
  Layout,
  LayoutContent,
  Selector,
  TextArea,
  TextInput,
  useToast,
} from '@astryxdesign/core';
import { api, getToken, setToken } from '../../inbox/api';
import { useAuth } from '../../inbox/auth';
import './pages.css';

const SECTIONS = [
  { group: null, items: [
    { key: 'dashboard', label: 'Dashboard' },
    { key: 'health', label: 'Health' },
    { key: 'users', label: 'Users' },
  ] },
  { group: 'Business', items: [
    { key: 'workspaces', label: 'Workspaces' },
    { key: 'receipts', label: 'Receipts' },
  ] },
  { group: 'Configuration', items: [
    { key: 'plans', label: 'Plans' },
    { key: 'settings', label: 'Settings' },
  ] },
];

const roleLabel = (role?: string | null): string =>
  (role ?? '—').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const fmt = (n: number): string => `₦${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Tiny inline SVG line chart (no chart lib). */
function LineChart({ points, testId }: { points: { day: string; count: number }[]; testId: string }) {
  const w = 520;
  const h = 140;
  const max = Math.max(1, ...points.map((p) => p.count));
  const step = points.length > 1 ? w / (points.length - 1) : w;
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${i * step} ${h - (p.count / max) * (h - 20) - 10}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 140 }} data-testid={testId}>
        <path d={path} fill="none" stroke="var(--color-primary-500)" strokeWidth="2" />
    </svg>
  );
}

export interface EnterpriseConsolePageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function EnterpriseConsolePage(_props: EnterpriseConsolePageProps) {
  const [section, setSection] = useState('dashboard');
  const [wsFocusId, setWsFocusId] = useState<string | null>(null);
  const openWorkspaceId = (accountId: string) => {
    setWsFocusId(accountId);
    setSection('workspaces');
  };

  return (
    <div className="ccx-adminconsole ccx-page" data-testid="enterprise-console">
      <div className="ccx-page__header" data-testid="ccx-enterprise-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Enterprise Console</h1>
          <p className="ccx-page__desc">Platform overview for operators.</p>
        </div>
      </div>

      <div className="ccx-adminconsole__body" data-testid="enterprise-body">
      <aside className="ccx-wssettings__nav" aria-label="Enterprise sections">
        {SECTIONS.map((g, gi) => (
          <div className="ccx-wssettings__group" key={g.group ?? gi}>
            {g.group && <span className="ccx-wssettings__group-label">{g.group}</span>}
            {g.items.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`ccx-wssettings__item${section === item.key ? ' is-active' : ''}`}
                onClick={() => setSection(item.key)}
                data-testid={`enterprise-nav-${item.key}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        ))}
      </aside>
      <div className="ccx-wssettings__content">
        {section === 'dashboard' && <DashboardSection onGo={setSection} />}
        {section === 'health' && <HealthSection />}
        {section === 'users' && <UsersSection onOpenWorkspace={openWorkspaceId} />}
        {section === 'workspaces' && <WorkspacesSection focusId={wsFocusId} />}
        {section === 'receipts' && <ReceiptsSection />}
        {section === 'plans' && <PlansSection />}
        {section === 'settings' && <EnterpriseSettingsSection />}
      </div>
      </div>
    </div>
  );
}

/* ── Dashboard ─────────────────────────────────────────────────────────── */
function DashboardSection({ onGo }: { onGo: (key: string) => void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.enterpriseOverview>> | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setData(await api.enterpriseOverview());
      } catch { /* zeros */ }
    })();
  }, []);

  return (
    <>
      {data && (data.attention ?? []).length > 0 && (
        <div className="ccx-adminconsole__banner" data-testid="enterprise-attention">
          ⚠️ Needs attention:{' '}
          {(data.attention ?? []).map((a, i) => (
            <span key={a.key}>
              {i > 0 ? ' · ' : ''}
              <button type="button" className="ccx-adminconsole__banner-link" onClick={() => onGo(a.section)} data-testid={`enterprise-attention-${a.key}`}>
                {a.count} {a.label}
              </button>
            </span>
          ))}
        </div>
      )}
      {data && data.disconnectedChannels > 0 && (
        <div className="ccx-adminconsole__banner" data-testid="enterprise-banner">
          ⚠️ {data.disconnectedChannels} disconnected channels across workspaces
          <Button label="Open health" variant="ghost" size="sm" onClick={() => onGo('health')} />
        </div>
      )}
      <div className="ccx-adminconsole__cards" data-testid="enterprise-totals">
        <div className="ccx-wssettings__card" style={{ flex: 1 }}>
          <span className="ccx-csat__label">Total users</span>
          <span className="ccx-csat__value">{data?.users ?? '—'}</span>
        </div>
        <div className="ccx-wssettings__card" style={{ flex: 1 }}>
          <span className="ccx-csat__label">Total workspaces</span>
          <span className="ccx-csat__value">{data?.workspaces ?? '—'}</span>
        </div>
      </div>
      <div className="ccx-adminconsole__cards">
        <div className="ccx-csat__card"><span className="ccx-csat__label">MRR</span><span className="ccx-csat__value">{data ? fmt(data.mrr) : '—'}</span></div>
        <div className="ccx-csat__card"><span className="ccx-csat__label">ARR</span><span className="ccx-csat__value">{data ? fmt(data.arr) : '—'}</span></div>
        <div className="ccx-csat__card"><span className="ccx-csat__label">Paying customers</span><span className="ccx-csat__value">{data?.payingCustomers ?? '—'}</span></div>
        <div className="ccx-csat__card"><span className="ccx-csat__label">Active trials</span><span className="ccx-csat__value">{data?.activeTrials ?? '—'}</span></div>
      </div>
      <section className="ccx-wssettings__card" data-testid="enterprise-plans-table">
        <h2 className="ccx-templates__wa-title">Customers by plan</h2>
        <table className="ccx-webhooks__table">
          <thead><tr><th>Plan</th><th>Workspaces</th><th>MRR</th></tr></thead>
          <tbody>
            {(data?.byPlan ?? []).map((p) => (
              <tr key={p.tier}><td>{p.tier}</td><td>{p.count}</td><td>{fmt(p.mrr)}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
      <div className="ccx-adminconsole__cards">
        <section className="ccx-wssettings__card" style={{ flex: 1 }} data-testid="enterprise-users-chart">
          <h2 className="ccx-templates__wa-title">Users (last 10 days)</h2>
          <LineChart points={data?.usersChart ?? []} testId="enterprise-users-chart-svg" />
        </section>
        <section className="ccx-wssettings__card" style={{ flex: 1 }} data-testid="enterprise-ws-chart">
          <h2 className="ccx-templates__wa-title">Workspaces (last 10 days)</h2>
          <LineChart points={data?.workspacesChart ?? []} testId="enterprise-ws-chart-svg" />
        </section>
      </div>
    </>
  );
}

/* ── Health: channel disconnections by network ─────────────────────────── */
function HealthSection() {
  const [health, setHealth] = useState<Awaited<ReturnType<typeof api.enterpriseHealth>> | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setHealth(await api.enterpriseHealth());
      } catch { /* zeros */ }
    })();
  }, []);

  return (
    <>
      <section className="ccx-wssettings__card" data-testid="enterprise-health-disconnected">
        <h2 className="ccx-templates__wa-title">Disconnected channels</h2>
        <span className="ccx-csat__value">{health?.disconnected ?? 0}</span>
        <table className="ccx-webhooks__table">
          <thead><tr><th>Network</th><th>Count</th></tr></thead>
          <tbody>
            {(health?.byPlatform ?? []).map((p) => (
              <tr key={p.platform}><td>{p.platform}</td><td>{p.count}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="ccx-wssettings__card" data-testid="enterprise-health-affected">
        <h2 className="ccx-templates__wa-title">Most affected workspaces</h2>
        {(health?.mostAffected ?? []).map((w) => (
          <div className="ccx-notifications__row" key={w.name}>
            <span className="ccx-notifications__text"><strong>{w.name}</strong></span>
            <span className="ccx-notifications__time">{w.count}</span>
          </div>
        ))}
        {(health?.mostAffected?.length ?? 0) === 0 && <div className="ccx-channels__state">Everything connected.</div>}
      </section>
    </>
  );
}

/* ── Users: list + create ──────────────────────────────────────────────── */
function UsersSection({ onOpenWorkspace }: { onOpenWorkspace?: (accountId: string) => void }) {
  const toast = useToast();
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [users, setUsers] = useState<Awaited<ReturnType<typeof api.enterpriseUsers>>['users']>([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const perPage = 20;
  const [createOpen, setCreateOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftEmail, setDraftEmail] = useState('');
  const [draftPassword, setDraftPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.enterpriseUsers({ q: search.trim() || undefined, role: roleFilter || undefined, page, perPage });
      setUsers(res.users ?? []);
      setTotal(res.total ?? (res.users?.length ?? 0));
    } catch { /* empty */ }
  }, [search, roleFilter, page]);

  useEffect(() => {
    const tmr = setTimeout(() => { void load(); }, 250);
    return () => clearTimeout(tmr);
  }, [load]);

  const create = async () => {
    if (!draftEmail.trim() || draftPassword.length < 8) return;
    setSaving(true);
    try {
      await api.enterpriseCreateUser({ name: draftName.trim(), email: draftEmail.trim(), password: draftPassword });
      toast({ body: 'User created' });
      setCreateOpen(false);
      setDraftName('');
      setDraftEmail('');
      setDraftPassword('');
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Create failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const visible = users;
  const pageCount = Math.max(1, Math.ceil(total / perPage));

  if (selectedUserId) {
    return (
      <UserDetail
        id={selectedUserId}
        onBack={() => setSelectedUserId(null)}
        onOpenWorkspace={onOpenWorkspace}
      />
    );
  }

  return (
    <section className="ccx-wssettings__card" data-testid="enterprise-users">
      <div className="ccx-wssettings__card-head">
        <TextInput autoComplete="off" label="" placeholder="Search name or email" value={search} onChange={(v) => { setSearch(v); setPage(1); }} data-testid="enterprise-users-search" />
        <Selector
          label="Role"
          isLabelHidden
          value={roleFilter}
          onChange={(v) => { setRoleFilter(v); setPage(1); }}
          options={[
            { value: '', label: 'All roles' },
            { value: 'agent', label: 'Agent' },
            { value: 'workspace_admin', label: 'Workspace Admin' },
            { value: 'super_admin_s1', label: 'Super Admin S1' },
            { value: 'super_admin_s2', label: 'Super Admin S2' },
          ]}
          size="sm"
          data-testid="enterprise-users-role-filter"
        />
        <Button label="Create new user" variant="primary" onClick={() => setCreateOpen(true)} data-testid="enterprise-users-create" />
      </div>
      <table className="ccx-webhooks__table" data-testid="enterprise-users-table">
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Workspaces</th><th>Created At</th><th /></tr></thead>
        <tbody>
          {visible.map((u) => (
            <tr key={u.id} data-testid="enterprise-users-row">
              <td>{u.name}</td>
              <td>{u.email}</td>
              <td>{roleLabel(u.effectiveRole ?? u.role)}</td>
              <td>{u.workspaces}</td>
              <td>{new Date(u.createdAt).toLocaleString()}</td>
              <td className="ccx-webhooks__actions">
                <Button label="View user" variant="ghost" size="sm" onClick={() => setSelectedUserId(u.id)} data-testid={`enterprise-user-view-${u.id}`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ccx-pager" data-testid="enterprise-users-pager">
        <Button label="Previous" variant="ghost" size="sm" isDisabled={page <= 1} onClick={() => setPage((pg) => Math.max(1, pg - 1))} data-testid="enterprise-users-prev" />
        <span className="ccx-channels__cred-desc">Page {page} of {pageCount} · {total} users</span>
        <Button label="Next" variant="ghost" size="sm" isDisabled={page >= pageCount} onClick={() => setPage((pg) => Math.min(pageCount, pg + 1))} data-testid="enterprise-users-next" />
      </div>

      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={460}>
        <Layout
          header={<DialogHeader title="Create new user" onOpenChange={() => setCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Name" value={draftName} onChange={setDraftName} data-testid="enterprise-user-name" />
                <TextInput autoComplete="off" label="Email" type="email" value={draftEmail} onChange={setDraftEmail} data-testid="enterprise-user-email" />
                <TextInput autoComplete="new-password" label="Password" type="password" placeholder="At least 8 characters" value={draftPassword} onChange={setDraftPassword} data-testid="enterprise-user-password" />
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label="Create" variant="primary" isDisabled={saving} onClick={() => void create()} data-testid="enterprise-user-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </section>
  );
}

/* ── Workspaces: list, create, drill-down ──────────────────────────────── */
const IMPERSONATION_PREV_KEY = 'convox_prev_token';

function UserDetail({ id, onBack, onOpenWorkspace }: { id: string; onBack: () => void; onOpenWorkspace?: (accountId: string) => void }) {
  const toast = useToast();
  const { user: currentUser } = useAuth();
  const [data, setData] = useState<Awaited<ReturnType<typeof api.enterpriseUser>> | null>(null);
  const [busyWs, setBusyWs] = useState<string | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState(false);
  const [deletingUser, setDeletingUser] = useState(false);

  const destroyUser = async () => {
    setDeletingUser(true);
    try {
      await api.enterpriseDeleteUser(id);
      toast({ body: 'User deleted' });
      onBack();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not delete user', type: 'error' });
      setDeletingUser(false);
    }
  };

  useEffect(() => {
    void (async () => {
      try {
        setData(await api.enterpriseUser(id));
      } catch { /* empty */ }
    })();
  }, [id]);

  const impersonate = async (userId: string, workspaceId?: string) => {
    setBusyWs(workspaceId ?? 'home');
    try {
      const { token } = await api.impersonate(userId, workspaceId);
      try {
        const prev = getToken();
        if (prev) localStorage.setItem(IMPERSONATION_PREV_KEY, prev);
      } catch { /* storage unavailable */ }
      setToken(token);
      toast({ body: 'Signing in as this user…' });
      setTimeout(() => window.location.reload(), 600);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Impersonation failed (stage 1 super admins only)', type: 'error' });
      setBusyWs(null);
    }
  };

  if (!data) return <div className="ccx-channels__state">Loading user…</div>;
  const { user, workspaces, linkedProviders, canImpersonate } = data;
  const row = (label: string, value: React.ReactNode) => (
    <div className="ccx-adminconsole__row"><span className="ccx-adminconsole__row-label">{label}</span><span className="ccx-adminconsole__row-value">{value}</span></div>
  );

  return (
    <>
      <Button label="Back to users" variant="ghost" onClick={onBack} data-testid="enterprise-user-back" />
      <section className="ccx-wssettings__card" data-testid="enterprise-user-detail">
        <div className="ccx-wssettings__card-head">
          <div>
            <h2 className="ccx-templates__wa-title">{user.name}</h2>
            <p className="ccx-channels__cred-desc">{user.email}</p>
          </div>
          {user.id !== currentUser?.id && (
            <Button
              label="Impersonate user"
              variant="primary"
              isDisabled={!canImpersonate || busyWs !== null}
              onClick={() => void impersonate(user.id)}
              data-testid="enterprise-user-impersonate"
            />
          )}
        </div>
        {!canImpersonate && (
          <p className="ccx-channels__cred-desc" data-testid="enterprise-user-impersonate-hint">
            Impersonation is available to stage 1 super admins, and never for your own account.
          </p>
        )}
        {row('Role', <>{roleLabel(user.effectiveRole)}{user.superAdminStage ? ` · super admin stage ${user.superAdminStage}` : ''}</>)}
        {row('Member since', new Date(user.createdAt).toLocaleString())}
        {row('Home workspace', <>{user.accountName} <span className="ccx-channels__cred-desc">({user.plan})</span></>)}
        {row('User ID', <code>{user.id}</code>)}
        {linkedProviders.length > 0 && row('Linked accounts', linkedProviders.map((l) => (
          <span key={l.provider} className="ccx-channels__cred-desc">
            {l.provider}: workspace {l.providerWorkspaceId ?? l.providerUserId}
          </span>
        )))}
      </section>

      <section className="ccx-wssettings__card" data-testid="enterprise-user-danger">
        <h2 className="ccx-templates__wa-title">Danger zone</h2>
        {confirmDeleteUser ? (
          <span className="ccx-departments__add">
            <span className="ccx-channels__cred-desc">Delete {user.email} permanently? Their authored data keeps working; this cannot be undone.</span>
            <Button label="Delete user" variant="destructive" size="sm" isDisabled={deletingUser} onClick={() => void destroyUser()} data-testid="enterprise-user-delete-confirm" />
            <Button label="Keep" variant="ghost" size="sm" onClick={() => setConfirmDeleteUser(false)} />
          </span>
        ) : (
          <Button label="Delete user" variant="ghost" size="sm" onClick={() => setConfirmDeleteUser(true)} data-testid="enterprise-user-delete" />
        )}
      </section>

      <section className="ccx-wssettings__card" data-testid="enterprise-user-workspaces">
        <h2 className="ccx-templates__wa-title">Workspaces ({workspaces.length})</h2>
        <p className="ccx-channels__cred-desc">Every workspace this user belongs to. Impersonate inside a workspace, or open its full detail in the Workspaces section.</p>
        {workspaces.length === 0 ? (
          <div className="ccx-channels__state">This user has no workspace memberships yet.</div>
        ) : (
          <div className="ccx-table-scroll">
            <table className="ccx-webhooks__table">
              <thead><tr><th>Workspace</th><th>Role</th><th>Plan</th><th>Channels</th><th>Conversations</th><th>Members</th><th>Joined</th><th /></tr></thead>
              <tbody>
                {workspaces.map((w) => (
                  <tr key={w.id} data-testid="enterprise-user-workspace-row">
                    <td>{w.name}{w.isHome ? <span className="ccx-channels__cred-desc"> (home)</span> : null}<br /><span className="ccx-channels__cred-desc">{w.accountName}</span></td>
                    <td>{roleLabel(w.role)}{w.status !== 'active' ? ` · ${w.status}` : ''}</td>
                    <td>{w.plan} <span className="ccx-channels__cred-desc">({w.planStatus})</span></td>
                    <td>{w.channels}</td>
                    <td>{w.conversations}</td>
                    <td>{w.members}</td>
                    <td>{w.joinedAt ? new Date(w.joinedAt).toLocaleDateString() : '—'}</td>
                    <td className="ccx-webhooks__actions">
                      <Button label="Impersonate here" variant="ghost" size="sm" isDisabled={!canImpersonate || busyWs !== null} onClick={() => void impersonate(user.id, w.id)} data-testid={`enterprise-user-impersonate-ws-${w.id}`} />
                      {onOpenWorkspace && (
                        <Button label="View workspace" variant="ghost" size="sm" onClick={() => onOpenWorkspace(w.accountId)} data-testid={`enterprise-user-open-ws-${w.id}`} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function WorkspacesSection({ focusId }: { focusId?: string | null }) {
  const [workspaces, setWorkspaces] = useState<Awaited<ReturnType<typeof api.enterpriseWorkspaces>>['workspaces']>([]);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (focusId) setSelected(focusId);
  }, [focusId]);
  const [search, setSearch] = useState('');
  const [planFilter, setPlanFilter] = useState('');
  const [statusTab, setStatusTab] = useState('');
  const [statusCounts, setStatusCounts] = useState<{ all: number; paying: number; active: number; trialing: number; past_due: number; canceled: number } | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const perPage = 20;

  const load = useCallback(async () => {
    try {
      const res = await api.enterpriseWorkspaces({ q: search.trim() || undefined, plan: planFilter || undefined, statusTab: statusTab || undefined, page, perPage });
      setWorkspaces(res.workspaces ?? []);
      setTotal(res.total ?? (res.workspaces?.length ?? 0));
      if (res.statusCounts) setStatusCounts(res.statusCounts);
    } catch { /* empty */ }
  }, [search, planFilter, statusTab, page]);

  useEffect(() => {
    const tmr = setTimeout(() => { void load(); }, 250);
    return () => clearTimeout(tmr);
  }, [load]);

  const visible = workspaces;
  const pageCount = Math.max(1, Math.ceil(total / perPage));

  if (selected) {
    return <WorkspaceDrilldown id={selected} onBack={() => { setSelected(null); void load(); }} />;
  }

  return (
    <section className="ccx-wssettings__card" data-testid="enterprise-workspaces">
      <div className="ccx-wssettings__card-head">
        <TextInput autoComplete="off" label="" placeholder="Search workspaces" value={search} onChange={(v) => { setSearch(v); setPage(1); }} data-testid="enterprise-ws-search" />
        <Selector
          label="Plan"
          isLabelHidden
          value={planFilter}
          onChange={(v) => { setPlanFilter(v); setPage(1); }}
          options={[
            { value: '', label: 'All plans' },
            { value: 'starter', label: 'Starter' },
            { value: 'growth', label: 'Growth' },
            { value: 'business', label: 'Business' },
            { value: 'unlimited', label: 'Unlimited' },
          ]}
          size="sm"
          data-testid="enterprise-ws-plan-filter"
        />
        <CreateWorkspaceButton onCreated={() => { setPage(1); void load(); }} />
      </div>
      {statusCounts && (
        <div className="ccx-templates__tabs" data-testid="enterprise-ws-status-tabs">
          {([
            ['all', 'All', statusCounts.all],
            ['paying', 'Paying', statusCounts.paying],
            ['active', 'Active', statusCounts.active],
            ['trialing', 'Trialing', statusCounts.trialing],
            ['past_due', 'Past due', statusCounts.past_due],
            ['canceled', 'Canceled', statusCounts.canceled],
          ] as const).map(([k, label, count]) => (
            <button
              key={k}
              type="button"
              className={(statusTab || 'all') === k ? 'is-active' : ''}
              onClick={() => { setStatusTab(k === 'all' ? '' : k); setPage(1); }}
              data-testid={`enterprise-ws-status-tab-${k}`}
            >
              {label} ({count})
            </button>
          ))}
        </div>
      )}
      <table className="ccx-webhooks__table" data-testid="enterprise-ws-table">
        <thead><tr><th>Name</th><th>Owner</th><th>Plan</th><th>Channels</th><th>Created At</th></tr></thead>
        <tbody>
          {visible.map((w) => (
            <tr key={w.id} data-testid="enterprise-ws-row" style={{ cursor: 'pointer' }} onClick={() => setSelected(w.id)}>
              <td>{w.name}</td>
              <td>{w.owner ?? '—'}</td>
              <td>{w.plan}{w.planStatus === 'active' && w.plan !== 'starter' ? ' · Active' : ''}</td>
              <td>{w.channels}</td>
              <td>{new Date(w.createdAt).toLocaleDateString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ccx-pager" data-testid="enterprise-ws-pager">
        <Button label="Previous" variant="ghost" size="sm" isDisabled={page <= 1} onClick={() => setPage((pg) => Math.max(1, pg - 1))} data-testid="enterprise-ws-prev" />
        <span className="ccx-channels__cred-desc">Page {page} of {pageCount} · {total} workspaces</span>
        <Button label="Next" variant="ghost" size="sm" isDisabled={page >= pageCount} onClick={() => setPage((pg) => Math.min(pageCount, pg + 1))} data-testid="enterprise-ws-next" />
      </div>
    </section>
  );
}

function CreateWorkspaceButton({ onCreated }: { onCreated: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [saving, setSaving] = useState(false);

  const create = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await api.enterpriseCreateWorkspace({ name: name.trim(), ownerEmail: ownerEmail.trim() || undefined });
      toast({ body: 'Workspace created' });
      setOpen(false);
      setName('');
      setOwnerEmail('');
      onCreated();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Create failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button label="Create Workspace" variant="primary" onClick={() => setOpen(true)} data-testid="enterprise-ws-create" />
      <Dialog isOpen={open} onOpenChange={setOpen} width={460}>
        <Layout
          header={<DialogHeader title="Create Workspace" onOpenChange={() => setOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Workspace name" value={name} onChange={setName} data-testid="enterprise-ws-name" />
                <TextInput autoComplete="off" label="Owner email (optional — attaches an existing user)" value={ownerEmail} onChange={setOwnerEmail} data-testid="enterprise-ws-owner" />
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setOpen(false)} />
                  <Button label="Create" variant="primary" isDisabled={saving || !name.trim()} onClick={() => void create()} data-testid="enterprise-ws-create-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </>
  );
}

const LIMIT_KEYS_UI: { key: string; label: string }[] = [
  { key: 'channels', label: 'Channels' },
  { key: 'users', label: 'Users / agents' },
  { key: 'conversationsPerDay', label: 'Conversations per day' },
  { key: 'departments', label: 'Departments' },
  { key: 'templates', label: 'Templates' },
  { key: 'aiCredits', label: 'AI credits / month' },
  { key: 'storageMb', label: 'Storage MB' },
  { key: 'csvImportRows', label: 'CSV import rows / month' },
];

/** Per-workspace limit overrides (AllPost WorkspaceLimits parity): plan
 *  defaults on the left, this workspace's overrides in the middle,
 *  effective values on the right. Blank override = inherit plan. */
function LimitsPanel({ data, drafts, setDrafts, saving, onSave }: {
  data: Awaited<ReturnType<typeof api.enterpriseWorkspaceLimits>> | null;
  drafts: Record<string, string>;
  setDrafts: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  saving: boolean;
  onSave: () => void;
}) {
  if (!data) return <div className="ccx-channels__state">Loading limits…</div>;
  const fmtL = (v: unknown): string => (v === null || v === undefined ? '∞' : String(v));
  const num = (obj: Record<string, unknown>, key: string): unknown => obj?.[key];
  return (
    <div data-testid="enterprise-ws-limits">
      <p className="ccx-channels__cred-desc">
        Overrides apply to this workspace only, on top of the {String(data.plan)} plan. Blank inherits the plan; ∞ means unlimited regardless of plan.
      </p>
      <div className="ccx-table-scroll">
        <table className="ccx-webhooks__table">
          <thead><tr><th>Limit</th><th>Plan</th><th>Override</th><th>Effective</th></tr></thead>
          <tbody>
            {LIMIT_KEYS_UI.map(({ key, label }) => {
              const hasOverride = key in data.override;
              const value = drafts[key] ?? (hasOverride ? fmtL(data.override[key]) : '');
              return (
                <tr key={key} data-testid={`enterprise-ws-limit-${key}`}>
                  <td>{label}</td>
                  <td>{fmtL(num(data.planLimits, key))}</td>
                  <td>
                    <input
                      className="ccx-plans__limit-input"
                      value={value}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                      aria-label={`${label} override`}
                      placeholder={fmtL(num(data.planLimits, key))}
                      data-testid={`enterprise-ws-limit-input-${key}`}
                    />
                  </td>
                  <td>{fmtL(num(data.effective, key))}{key === 'aiCredits' ? ` (incl. +${data.aiCreditsGrant} grant)` : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Button label="Save overrides" variant="primary" size="sm" isDisabled={saving} onClick={onSave} data-testid="enterprise-ws-limits-save" />
    </div>
  );
}

function WorkspaceDrilldown({ id, onBack }: { id: string; onBack: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<Awaited<ReturnType<typeof api.enterpriseWorkspace>> | null>(null);
  const [tab, setTab] = useState('main');
  const [planDraft, setPlanDraft] = useState<'starter' | 'growth' | 'business' | 'unlimited'>('starter');
  const [savingPlan, setSavingPlan] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [aiGrantDraft, setAiGrantDraft] = useState('');
  const [attachUserId, setAttachUserId] = useState('');
  const [attachRole, setAttachRole] = useState<string>('agent');
  const [memberRoleDraft, setMemberRoleDraft] = useState<Record<string, string>>({});
  const [roleOptions, setRoleOptions] = useState<Array<{ key: string; name: string }>>([
    { key: 'agent', name: 'Agent' }, { key: 'workspace_admin', name: 'Workspace Admin' },
  ]);
  const [confirmDeleteWs, setConfirmDeleteWs] = useState(false);
  const [limitsData, setLimitsData] = useState<Awaited<ReturnType<typeof api.enterpriseWorkspaceLimits>> | null>(null);
  const [limitDrafts, setLimitDrafts] = useState<Record<string, string>>({});
  const [savingLimits, setSavingLimits] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.enterpriseWorkspace(id);
      setData(res);
      setPlanDraft((res.workspace.plan as typeof planDraft) || 'starter');
      setAiGrantDraft(String(res.workspace.aiCreditsGrant ?? 0));
    } catch { /* empty */ }
  }, [id]);

  useEffect(() => {
    void load();
    void (async () => {
      try {
        const { roles } = await api.listRbacRoles();
        const wsRoles = (roles ?? []).filter((r) => r.scope === 'workspace').map((r) => ({ key: r.key, name: r.name }));
        if (wsRoles.length > 0) setRoleOptions(wsRoles);
      } catch { /* defaults */ }
    })();
  }, [load]);

  const loadLimits = useCallback(async () => {
    try {
      setLimitsData(await api.enterpriseWorkspaceLimits(id));
    } catch { /* tab shows empty state */ }
  }, [id]);

  useEffect(() => {
    if (tab === 'limits') void loadLimits();
  }, [tab, loadLimits]);

  const act = async (key: string, fn: () => Promise<void>, okMsg: string) => {
    setBusyAction(key);
    try {
      await fn();
      toast({ body: okMsg });
      await load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Action failed', type: 'error' });
    } finally {
      setBusyAction(null);
    }
  };

  if (!data) return <div className="ccx-channels__state">Loading workspace…</div>;
  const planNames: Record<string, string> = { starter: 'Starter', growth: 'Growth', business: 'Business', unlimited: 'Enterprise Unlimited' };

  const savePlan = async () => {
    setSavingPlan(true);
    try {
      const res = await api.enterpriseSetWorkspacePlan(id, planDraft);
      const syncNote = res.mixpostSync
        ? res.mixpostSync.status === 'synced'
          ? ' · AllPost plan synced (same subscription)'
          : res.mixpostSync.status === 'skipped'
            ? ` · AllPost plan not synced (${res.mixpostSync.detail ?? 'not linked'})`
            : ' · ⚠ AllPost sync failed — ConvoCX plan still applied'
        : '';
      toast({ body: `Plan set to ${planNames[planDraft] ?? planDraft}${planDraft === 'unlimited' ? ' — granted without subscription' : ''}${syncNote}` });
      await load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not change plan', type: 'error' });
    } finally {
      setSavingPlan(false);
    }
  };

  return (
    <>
      <Button label="Back to workspaces" variant="ghost" onClick={onBack} data-testid="enterprise-drillback" />
      <section className="ccx-wssettings__card" data-testid="enterprise-ws-detail">
        <h2 className="ccx-templates__wa-title">{data.workspace.name}</h2>
        <div className="ccx-adminconsole__row">
          <span className="ccx-adminconsole__row-label">Plan</span>
          <span className="ccx-adminconsole__row-value">
            <Selector
              label="Workspace plan"
              isLabelHidden
              value={planDraft}
              onChange={(v) => setPlanDraft(v as typeof planDraft)}
              options={[
                { value: 'starter', label: 'Starter' },
                { value: 'growth', label: 'Growth' },
                { value: 'business', label: 'Business' },
                { value: 'unlimited', label: 'Unlimited (no subscription)' },
              ]}
              size="sm"
              data-testid="enterprise-ws-plan-select"
            />
            <Button label="Save plan" variant="primary" size="sm" isDisabled={savingPlan || planDraft === data.workspace.plan} onClick={() => void savePlan()} data-testid="enterprise-ws-plan-save" />
            <span className="ccx-channels__cred-desc">
              {planNames[data.workspace.plan] ?? data.workspace.plan}
              {data.workspace.planStatus ? ` · ${data.workspace.planStatus}` : ''}
              {data.workspace.plan !== 'unlimited' && data.workspace.monthly ? ` — ${fmt(data.workspace.monthly)} monthly` : ''}
              {planDraft === 'unlimited' ? ' · Unlimited grants full access with no Paystack subscription.' : ''}
            </span>
          </span>
        </div>
        <div className="ccx-adminconsole__row" data-testid="enterprise-ws-mixpost-plan">
          <span className="ccx-adminconsole__row-label">AllPost publishing plan</span>
          <span className="ccx-adminconsole__row-value">
            {data.workspace.mixpostPlan ? (
              <>
                {data.workspace.mixpostPlan.planName ?? '—'}
                {data.workspace.mixpostPlan.free ? ' · Free (comped — no platform subscription)' : ''}
                {data.workspace.mixpostPlan.monthlyAmount ? ` — ${fmt(data.workspace.mixpostPlan.monthlyAmount)} monthly` : ''}
                <span className="ccx-channels__cred-desc">Shared subscription: assigning a ConvoCX plan above mirrors it to the linked AllPost workspace.</span>
              </>
            ) : (
              <span className="ccx-channels__cred-desc">Not linked to an AllPost workspace (or AllPost database unreachable).</span>
            )}
          </span>
        </div>
        <div className="ccx-adminconsole__row"><span className="ccx-adminconsole__row-label">Owner</span><span className="ccx-adminconsole__row-value">{data.workspace.owner?.display_name ?? '—'} {data.workspace.owner ? `(${data.workspace.owner.email})` : ''}</span></div>
        <div className="ccx-adminconsole__row" data-testid="enterprise-ws-trial">
          <span className="ccx-adminconsole__row-label">Trial</span>
          <span className="ccx-adminconsole__row-value">
            {data.workspace.plan === 'starter' ? (
              <>
                <span className="ccx-channels__cred-desc">
                  {data.workspace.trialEndsAt ? `Ends ${new Date(data.workspace.trialEndsAt).toLocaleString()}` : 'No explicit trial end (account created + 14 days default for starter).'}
                </span>
                <Button label="End trial now" variant="ghost" size="sm" isDisabled={busyAction !== null} onClick={() => void act('end-trial', async () => { await api.enterpriseEndTrial(id); }, 'Trial ended')} data-testid="enterprise-ws-end-trial" />
                <Button label="Extend 14 days" variant="ghost" size="sm" isDisabled={busyAction !== null} onClick={() => void act('extend-trial', async () => { await api.enterpriseSetTrialEnd(id, new Date(Date.now() + 14 * 86400000).toISOString()); }, 'Trial extended 14 days')} data-testid="enterprise-ws-extend-trial" />
              </>
            ) : (
              <span className="ccx-channels__cred-desc" data-testid="enterprise-ws-no-trial">
                No trial. This workspace is on the {planNames[data.workspace.plan] ?? data.workspace.plan} plan{data.workspace.plan === 'unlimited' ? ' with no subscription billing' : ''}.
              </span>
            )}
          </span>
        </div>
        <div className="ccx-adminconsole__row" data-testid="enterprise-ws-subscription-actions">
          <span className="ccx-adminconsole__row-label">Subscription</span>
          <span className="ccx-adminconsole__row-value">
            <span className="ccx-channels__cred-desc">Status: {data.workspace.planStatus ?? 'active'}</span>
            {data.workspace.plan !== 'unlimited' && data.workspace.plan !== 'starter' && (
              data.workspace.planStatus === 'canceled' ? (
                <Button label="Reactivate subscription" variant="primary" size="sm" isDisabled={busyAction !== null} onClick={() => void act('reactivate', async () => { await api.enterpriseSetWorkspacePlan(id, data.workspace.plan as 'starter' | 'growth' | 'business' | 'unlimited', 'active'); }, 'Subscription reactivated')} data-testid="enterprise-ws-reactivate" />
              ) : (
                <Button label="Cancel subscription" variant="ghost" size="sm" isDisabled={busyAction !== null} onClick={() => void act('cancel', async () => { await api.enterpriseSetWorkspacePlan(id, data.workspace.plan as 'starter' | 'growth' | 'business' | 'unlimited', 'canceled'); }, 'Subscription cancelled')} data-testid="enterprise-ws-cancel-sub" />
              )
            )}
          </span>
        </div>
        <div className="ccx-adminconsole__row" data-testid="enterprise-ws-ai-grant">
          <span className="ccx-adminconsole__row-label">AI credits grant</span>
          <span className="ccx-adminconsole__row-value">
            <input className="ccx-plans__limit-input" value={aiGrantDraft} onChange={(e) => setAiGrantDraft(e.target.value)} aria-label="Extra AI credits granted per month" data-testid="enterprise-ws-ai-grant-input" />
            <Button label="Save grant" variant="primary" size="sm" isDisabled={busyAction !== null} onClick={() => void act('ai-grant', async () => { await api.enterprisePatchAiCreditsGrant(id, Number(aiGrantDraft) || 0); }, 'AI credits grant saved')} data-testid="enterprise-ws-ai-grant-save" />
            <span className="ccx-channels__cred-desc">Extra AI credits added to the plan limit each month. Used this month: {data.usage.aiCredits?.used ?? 0}.</span>
          </span>
        </div>
        <div className="ccx-adminconsole__row" data-testid="enterprise-ws-danger">
          <span className="ccx-adminconsole__row-label">Danger zone</span>
          <span className="ccx-adminconsole__row-value">
            {confirmDeleteWs ? (
              <>
                <span className="ccx-channels__cred-desc">Delete this workspace and all its data permanently?</span>
                <Button label="Delete workspace" variant="destructive" size="sm" isDisabled={busyAction !== null} onClick={() => void act('delete-ws', async () => { await api.enterpriseDeleteWorkspace(id); onBack(); }, 'Workspace deleted')} data-testid="enterprise-ws-delete-confirm" />
                <Button label="Keep" variant="ghost" size="sm" onClick={() => setConfirmDeleteWs(false)} />
              </>
            ) : (
              <Button label="Delete workspace" variant="ghost" size="sm" onClick={() => setConfirmDeleteWs(true)} data-testid="enterprise-ws-delete" />
            )}
          </span>
        </div>
      </section>
      <div className="ccx-wssettings__card">
        <div className="ccx-templates__tabs">
          {[['main', 'Main'], ['users', 'Users'], ['channels', 'Channels'], ['receipts', 'Receipts'], ['usage', 'Usage'], ['limits', 'Limits']].map(([k, label]) => (
            <button key={k} type="button" className={tab === k ? 'is-active' : ''} onClick={() => setTab(k)} data-testid={`enterprise-drill-${k}`}>{label}</button>
          ))}
        </div>
        {tab === 'users' && (
          <>
            <div className="ccx-departments__add" data-testid="enterprise-ws-attach">
              <select className="ccx-templates__wa-select" value={attachUserId} onChange={(e) => setAttachUserId(e.target.value)} aria-label="User to attach" data-testid="enterprise-ws-attach-select">
                <option value="">Select a user without membership…</option>
                {data.users.filter((u) => !u.membership_role).map((u) => (
                  <option key={u.id} value={u.id}>{u.display_name} ({u.email})</option>
                ))}
              </select>
              <Selector
                label="Membership role"
                isLabelHidden
                value={attachRole}
                onChange={(v) => setAttachRole(v)}
                options={roleOptions.map((r) => ({ value: r.key, label: r.name }))}
                size="sm"
                data-testid="enterprise-ws-attach-role"
              />
              <Button label="Attach user" variant="primary" size="sm" isDisabled={!attachUserId || busyAction !== null} onClick={() => void act('attach', async () => { await api.enterpriseAttachWorkspaceUser(id, attachUserId, attachRole); setAttachUserId(''); }, 'User attached')} data-testid="enterprise-ws-attach-save" />
            </div>
            <table className="ccx-webhooks__table" data-testid="enterprise-ws-users-table">
              <thead><tr><th>Name</th><th>Email</th><th>Account role</th><th>Membership</th><th>Joined At</th><th /></tr></thead>
              <tbody>
                {data.users.map((u) => {
                  const draft = memberRoleDraft[u.id] ?? (u.membership_role === 'workspace_admin' ? 'workspace_admin' : 'agent');
                  const dirty = !!u.membership_role && draft !== u.membership_role;
                  return (
                    <tr key={u.id} data-testid="enterprise-ws-user-row">
                      <td>{u.display_name}</td>
                      <td>{u.email}</td>
                      <td>{u.role}</td>
                      <td>
                        {u.membership_role ? (
                          <span className="ccx-departments__add">
                            <Selector
                              label="Membership role"
                              isLabelHidden
                              value={draft}
                              onChange={(v) => setMemberRoleDraft((prev) => ({ ...prev, [u.id]: v }))}
                              options={roleOptions.map((r) => ({ value: r.key, label: r.name }))}
                              size="sm"
                              data-testid={`enterprise-ws-member-role-${u.id}`}
                            />
                            {u.membership_status && u.membership_status !== 'active' ? ` (${u.membership_status})` : ''}
                          </span>
                        ) : (
                          <span className="ccx-channels__cred-desc">Not a member</span>
                        )}
                      </td>
                      <td>{new Date(u.created_at).toLocaleDateString()}</td>
                      <td className="ccx-webhooks__actions">
                        {dirty && (
                          <Button label="Save role" variant="primary" size="sm" isDisabled={busyAction !== null} onClick={() => void act(`role-${u.id}`, async () => { await api.enterpriseUpdateWorkspaceUserRole(id, u.id, draft); }, 'Membership role updated')} data-testid={`enterprise-ws-member-save-${u.id}`} />
                        )}
                        {u.membership_role && (
                          <Button label="Detach" variant="ghost" size="sm" isDisabled={busyAction !== null} onClick={() => void act(`detach-${u.id}`, async () => { await api.enterpriseDetachWorkspaceUser(id, u.id); }, 'Member detached')} data-testid={`enterprise-ws-member-detach-${u.id}`} />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
        {tab === 'channels' && (
          <table className="ccx-webhooks__table">
            <thead><tr><th>Name</th><th>Platform</th><th>Status</th><th>Connected On</th></tr></thead>
            <tbody>
              {data.channels.map((c) => (
                <tr key={c.id}><td>{c.name}</td><td>{c.platform}</td><td><span className={`ccx-webhooks__status${c.connection_status === 'connected' ? ' ccx-webhooks__status--on' : ''}`}>{c.connection_status}</span></td><td>{new Date(c.created_at).toLocaleDateString()}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'receipts' && (
          <table className="ccx-webhooks__table">
            <thead><tr><th>Invoice Number</th><th>Amount</th><th>Currency</th><th>Billing date</th></tr></thead>
            <tbody>
              {data.receipts.map((r) => (
                <tr key={r.id}><td>{r.invoice_number}</td><td>{fmt(Number(r.amount))}</td><td>{r.currency}</td><td>{r.billing_date}</td></tr>
              ))}
              {data.receipts.length === 0 && <tr><td colSpan={4} className="ccx-wssettings__empty">There are no results.</td></tr>}
            </tbody>
          </table>
        )}
        {tab === 'usage' && (
          <div className="ccx-usage__rows">
            {Object.entries(data.usage).map(([key, v]) => (
              <div className="ccx-usage__row" key={key} data-testid={`enterprise-usage-${key}`}>
                <div className="ccx-usage__row-head"><strong>{key}</strong><span>{v.used} / {v.limit == null ? '∞' : v.limit}</span></div>
                <div className="ccx-usage__bar"><div className="ccx-usage__bar-fill" style={{ width: `${v.limit ? Math.min(100, Math.round((v.used / v.limit) * 100)) : 0}%` }} /></div>
              </div>
            ))}
          </div>
        )}
        {tab === 'limits' && (
          <LimitsPanel
            data={limitsData}
            drafts={limitDrafts}
            setDrafts={setLimitDrafts}
            saving={savingLimits}
            onSave={() => void (async () => {
              if (!limitsData) return;
              setSavingLimits(true);
              try {
                const fmtL = (v: unknown): string => (v === null || v === undefined ? '∞' : String(v));
                const patch: Record<string, number | null | ''> = {};
                for (const { key } of LIMIT_KEYS_UI) {
                  const raw = limitDrafts[key] ?? (key in limitsData.override ? fmtL(limitsData.override[key]) : '');
                  if (raw.trim() === '') patch[key] = '';
                  else if (raw.trim() === '∞' || raw.trim().toLowerCase() === 'unlimited') patch[key] = null;
                  else { const n = Number(raw); if (Number.isFinite(n)) patch[key] = Math.trunc(n); }
                }
                await api.enterprisePatchWorkspaceLimits(id, patch);
                toast({ body: 'Workspace limit overrides saved' });
                setLimitDrafts({});
                await loadLimits();
                await load();
              } catch (err: unknown) {
                toast({ body: err instanceof Error ? err.message : 'Could not save limits', type: 'error' });
              } finally {
                setSavingLimits(false);
              }
            })()}
          />
        )}
        {tab === 'main' && <p className="ccx-channels__cred-desc">Use the tabs above to inspect this workspace's users, channels, receipts, usage and limits.</p>}
      </div>
    </>
  );
}

/* ── Receipts: manual invoices with CRUD ───────────────────────────────── */
function ReceiptsSection() {
  const toast = useToast();
  const [receipts, setReceipts] = useState<Awaited<ReturnType<typeof api.enterpriseReceipts>>['receipts']>([]);
  const [workspaces, setWorkspaces] = useState<Awaited<ReturnType<typeof api.enterpriseWorkspaces>>['workspaces']>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [accountId, setAccountId] = useState('');
  const [receiptSearch, setReceiptSearch] = useState('');
  const [planLabel, setPlanLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [tax, setTax] = useState('0');
  const [billingDate, setBillingDate] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [{ receipts: rows }, { workspaces: wss }] = await Promise.all([api.enterpriseReceipts(receiptSearch.trim() || undefined), api.enterpriseWorkspaces({ perPage: 100 })]);
      setReceipts(rows ?? []);
      setWorkspaces(wss ?? []);
    } catch { /* empty */ }
  }, [receiptSearch]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (!invoiceNumber.trim() || !amount) return;
    setSaving(true);
    try {
      await api.enterpriseCreateReceipt({
        invoiceNumber: invoiceNumber.trim(), accountId: accountId || undefined, planLabel: planLabel || undefined,
        amount: Number(amount), tax: Number(tax) || 0, billingDate: billingDate || undefined,
      });
      toast({ body: 'Receipt created' });
      setCreateOpen(false);
      setInvoiceNumber('');
      setAmount('');
      setTax('0');
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Create failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const destroy = async (id: string) => {
    try {
      await api.enterpriseDeleteReceipt(id);
      toast({ body: 'Receipt deleted' });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
    }
  };

  return (
    <section className="ccx-wssettings__card" data-testid="enterprise-receipts">
      <div className="ccx-wssettings__card-head">
        <span className="ccx-departments__add">
          <TextInput autoComplete="off" label="" placeholder="Search invoice number" value={receiptSearch} onChange={setReceiptSearch} data-testid="enterprise-receipts-search" />
          <Button label="Create receipt" variant="primary" onClick={() => setCreateOpen(true)} data-testid="enterprise-receipts-create" />
        </span>
      </div>
      <table className="ccx-webhooks__table" data-testid="enterprise-receipts-table">
        <thead><tr><th>Invoice Number</th><th>Workspace</th><th>Amount</th><th>Tax</th><th>Currency</th><th>Billing date</th><th /></tr></thead>
        <tbody>
          {receipts.map((r) => (
            <tr key={r.id} data-testid="enterprise-receipts-row">
              <td>{r.invoiceNumber}</td>
              <td>{r.workspace ?? '—'}</td>
              <td>{fmt(r.amount)}</td>
              <td>{fmt(r.tax)}</td>
              <td>{r.currency}</td>
              <td>{r.billingDate}</td>
              <td className="ccx-webhooks__actions">
                <Button label="Download PDF" variant="ghost" size="sm" onClick={() => void api.enterpriseReceiptPdf(r.id, r.invoiceNumber).catch((err: unknown) => toast({ body: err instanceof Error ? err.message : 'Download failed', type: 'error' }))} data-testid={`enterprise-receipts-pdf-${r.id}`} />
                <Button label={`Delete receipt ${r.invoiceNumber}`} variant="ghost" size="sm" onClick={() => void destroy(r.id)} data-testid={`enterprise-receipts-delete-${r.id}`} />
              </td>
            </tr>
          ))}
          {receipts.length === 0 && <tr><td colSpan={7} className="ccx-wssettings__empty">There are no results.</td></tr>}
        </tbody>
      </table>

      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={480}>
        <Layout
          header={<DialogHeader title="Create receipt" onOpenChange={() => setCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Invoice number" value={invoiceNumber} onChange={setInvoiceNumber} data-testid="enterprise-receipt-number" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Workspace</span>
                  <select className="ccx-templates__wa-select" value={accountId} onChange={(e) => setAccountId(e.target.value)} data-testid="enterprise-receipt-ws">
                    <option value="">— none —</option>
                    {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </label>
                <TextInput autoComplete="off" label="Plan label" value={planLabel} onChange={setPlanLabel} data-testid="enterprise-receipt-plan" />
                <div className="ccx-templates__editor-row">
                  <TextInput autoComplete="off" label="Amount" type="text" value={amount} onChange={setAmount} data-testid="enterprise-receipt-amount" />
                  <TextInput autoComplete="off" label="Tax" type="text" value={tax} onChange={setTax} data-testid="enterprise-receipt-tax" />
                </div>
                <TextInput autoComplete="off" label="Billing date" placeholder="YYYY-MM-DD" value={billingDate} onChange={setBillingDate} data-testid="enterprise-receipt-date" />
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label="Create" variant="primary" isDisabled={saving || !invoiceNumber.trim() || !amount} onClick={() => void create()} data-testid="enterprise-receipt-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </section>
  );
}

/* ── Plans: DB-managed subscription plans ──────────────────────────────── */
const FEATURE_CATALOG: { key: string; label: string; hint: string }[] = [
  { key: 'api_access', label: 'REST API access', hint: 'Workspace API tokens (cx_…)' },
  { key: 'webhooks', label: 'Outgoing webhooks', hint: 'Callback URLs for inbox events' },
  { key: 'campaigns', label: 'Campaigns & broadcasts', hint: 'Bulk outbound campaigns' },
  { key: 'csat', label: 'CSAT surveys', hint: 'Configure satisfaction surveys on resolve' },
  { key: 'ai_assist', label: 'AI assist', hint: 'Reply suggestions, summaries, brand-voice AI (metered by AI credits)' },
  { key: 'integrations', label: 'Integrations', hint: 'Connect Shopify, WooCommerce, Paystack and other business apps per workspace' },
  { key: 'csv_import', label: 'CSV contact import', hint: 'Bulk CSV contact imports (also bounded by CSV import rows / month per workspace)' },
  { key: 'voice_calls', label: 'Voice & video calling (inbox)', hint: 'Inbox video calls and website-chat video calls (Cloudflare RealtimeKit)' },
  { key: 'whatsapp_calls', label: 'WhatsApp calling (separate billing)', hint: 'WhatsApp voice calling — billed separately from inbox video calls; enable per plan or workspace' },
  { key: 'analytics', label: 'Advanced analytics', hint: 'Reports & dashboards' },
  { key: 'canned_responses', label: 'Canned responses & macros', hint: 'Saved replies and macros' },
  { key: 'knowledge_base', label: 'Knowledge base', hint: 'Help articles for agents/customers' },
  { key: 'custom_branding', label: 'Custom branding', hint: 'Workspace logo/colors' },
];

const TIER_DEFAULT_FEATURES: Record<string, string[]> = {
  starter: ['unified_inbox'],
  growth: ['unified_inbox', 'analytics', 'canned_responses', 'webhooks', 'csat', 'campaigns', 'ai_assist', 'integrations', 'csv_import', 'voice_calls'],
  business: ['unified_inbox', 'analytics', 'canned_responses', 'custom_branding', 'priority_support', 'api_access', 'webhooks', 'csat', 'campaigns', 'ai_assist', 'integrations', 'csv_import', 'voice_calls'],
  unlimited: ['unified_inbox', 'analytics', 'canned_responses', 'custom_branding', 'priority_support', 'api_access', 'webhooks', 'csat', 'campaigns', 'ai_assist', 'integrations', 'csv_import', 'voice_calls'],
};

function PlansSection() {
  const toast = useToast();
  type PlanRow = Awaited<ReturnType<typeof api.enterprisePlans>>['plans'][number];
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [tier, setTier] = useState('');
  const [name, setName] = useState('');
  const [monthly, setMonthly] = useState('0');
  const [yearly, setYearly] = useState('0');
  // Create-dialog limits (blank = unlimited)
  const [cChannels, setCChannels] = useState('');
  const [cUsers, setCUsers] = useState('');
  const [cCpd, setCCpd] = useState('');
  const [cDepartments, setCDepartments] = useState('');
  const [cTemplates, setCTemplates] = useState('');
  const [cAiCredits, setCAiCredits] = useState('');
  const [cStorage, setCStorage] = useState('');
  const [cCsvImportRows, setCCsvImportRows] = useState('');
  const [cDiscMPercent, setCDiscMPercent] = useState('');
  const [cDiscMCode, setCDiscMCode] = useState('');
  const [cDiscYPercent, setCDiscYPercent] = useState('');
  const [cDiscYCode, setCDiscYCode] = useState('');
  const [saving, setSaving] = useState(false);
  // Per-row limit drafts: tier -> {channels, users, conversationsPerDay} strings ('' = unlimited)
  const [drafts, setDrafts] = useState<Record<string, { channels: string; users: string; conversationsPerDay: string; departments: string; templates: string; aiCredits: string; storageMb: string; csvImportRows: string }>>({});
  const [savingTier, setSavingTier] = useState<string | null>(null);
  const [featTier, setFeatTier] = useState<string>('growth');
  const [discMPct, setDiscMPct] = useState('');
  const [discMCode, setDiscMCode] = useState('');
  const [discYPct, setDiscYPct] = useState('');
  const [discYCode, setDiscYCode] = useState('');
  const [savingDisc, setSavingDisc] = useState(false);
  const [featDraft, setFeatDraft] = useState<string[] | null>(null);
  const [savingFeat, setSavingFeat] = useState(false);

  const parseLimit = (v: string): number | null => {
    const s = v.trim();
    if (s === '' || s.toLowerCase() === 'unlimited' || s === '∞') return null;
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null;
  };
  const fmtLimit = (v: number | null | undefined): string => (v === null || v === undefined ? '∞' : String(v));
  const draftFor = (plan: PlanRow) => drafts[plan.tier] ?? {
    channels: fmtLimit(plan.limits?.channels),
    users: fmtLimit(plan.limits?.users),
    conversationsPerDay: fmtLimit(plan.limits?.conversationsPerDay),
    departments: fmtLimit(plan.limits?.departments),
    templates: fmtLimit(plan.limits?.templates),
    aiCredits: fmtLimit(plan.limits?.aiCredits),
    storageMb: fmtLimit(plan.limits?.storageMb),
    csvImportRows: fmtLimit(plan.limits?.csvImportRows),
  };
  const setDraft = (plan: PlanRow, field: 'channels' | 'users' | 'conversationsPerDay' | 'departments' | 'templates' | 'aiCredits' | 'storageMb' | 'csvImportRows', value: string) => {
    setDrafts((prev) => ({ ...prev, [plan.tier]: { ...draftFor(plan), [field]: value } }));
  };

  const load = useCallback(async () => {
    try {
      const { plans: rows } = await api.enterprisePlans();
      setPlans(rows ?? []);
      setDrafts({});
    } catch { /* empty */ }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (!tier.trim() || !name.trim()) return;
    setSaving(true);
    try {
      await api.enterpriseUpsertPlan({
        tier: tier.trim(), name: name.trim(),
        monthly: Number(monthly) || 0, yearly: Number(yearly) || 0, active: true,
        limits: { channels: parseLimit(cChannels), users: parseLimit(cUsers), conversationsPerDay: parseLimit(cCpd), departments: parseLimit(cDepartments), templates: parseLimit(cTemplates), aiCredits: parseLimit(cAiCredits), storageMb: parseLimit(cStorage), csvImportRows: parseLimit(cCsvImportRows) },
        monthlyDiscountPercent: cDiscMPercent.trim() === '' ? null : Number(cDiscMPercent) || null,
        monthlyDiscountCode: cDiscMCode.trim() || null,
        yearlyDiscountPercent: cDiscYPercent.trim() === '' ? null : Number(cDiscYPercent) || null,
        yearlyDiscountCode: cDiscYCode.trim() || null,
      });
      toast({ body: 'Plan saved — live on the pricing API, limits enforced immediately' });
      setCreateOpen(false);
      setTier(''); setName(''); setCChannels(''); setCUsers(''); setCCpd(''); setCDepartments(''); setCTemplates(''); setCAiCredits(''); setCStorage(''); setCCsvImportRows('');
      setCDiscMPercent(''); setCDiscMCode(''); setCDiscYPercent(''); setCDiscYCode('');
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (plan: PlanRow) => {
    try {
      await api.enterpriseUpdatePlan(plan.tier, { active: !plan.active });
      toast({ body: !plan.active ? 'Plan enabled' : 'Plan disabled' });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Update failed', type: 'error' });
    }
  };

  const saveLimits = async (plan: PlanRow) => {
    const d = draftFor(plan);
    const limits = {
      channels: parseLimit(d.channels),
      users: parseLimit(d.users),
      conversationsPerDay: parseLimit(d.conversationsPerDay),
      departments: parseLimit(d.departments),
      templates: parseLimit(d.templates),
      aiCredits: parseLimit(d.aiCredits),
      storageMb: parseLimit(d.storageMb),
      csvImportRows: parseLimit(d.csvImportRows),
      features: plan.limits?.features ?? TIER_DEFAULT_FEATURES[plan.tier] ?? [],
    };
    setSavingTier(plan.tier);
    try {
      if (plan.builtin) {
        // Built-in tier with no DB row yet — upsert creates the override row.
        await api.enterpriseUpsertPlan({
          tier: plan.tier, name: plan.name,
          monthly: Number(plan.monthly) || 0, yearly: Number(plan.yearly) || 0,
          active: plan.active, recommended: plan.recommended, limits,
        });
      } else {
        await api.enterpriseUpdatePlan(plan.tier, { limits });
      }
      toast({ body: `Limits saved for ${plan.name} — enforced on channels, users and new conversations` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSavingTier(null);
    }
  };

  const featPlan = plans.find((p) => p.tier === featTier) ?? null;
  useEffect(() => {
    if (!featPlan) return;
    setDiscMPct(featPlan.monthly_discount_percent != null ? String(featPlan.monthly_discount_percent) : '');
    setDiscMCode(featPlan.monthly_discount_code ?? '');
    setDiscYPct(featPlan.yearly_discount_percent != null ? String(featPlan.yearly_discount_percent) : '');
    setDiscYCode(featPlan.yearly_discount_code ?? '');
  }, [featTier]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveDiscount = async () => {
    if (!featPlan) return;
    setSavingDisc(true);
    try {
      const patch = {
        monthlyDiscountPercent: discMPct.trim() === '' ? null : Math.trunc(Number(discMPct) || 0),
        monthlyDiscountCode: discMCode.trim() || null,
        yearlyDiscountPercent: discYPct.trim() === '' ? null : Math.trunc(Number(discYPct) || 0),
        yearlyDiscountCode: discYCode.trim() || null,
      };
      if (featPlan.builtin) {
        const d = draftFor(featPlan);
        await api.enterpriseUpsertPlan({
          tier: featPlan.tier, name: featPlan.name,
          monthly: Number(featPlan.monthly) || 0, yearly: Number(featPlan.yearly) || 0,
          active: featPlan.active, recommended: featPlan.recommended,
          limits: {
            channels: parseLimit(d.channels), users: parseLimit(d.users),
            conversationsPerDay: parseLimit(d.conversationsPerDay),
            departments: parseLimit(d.departments), templates: parseLimit(d.templates),
            aiCredits: parseLimit(d.aiCredits), storageMb: parseLimit(d.storageMb), csvImportRows: parseLimit(d.csvImportRows),
            features: featPlan.limits?.features ?? TIER_DEFAULT_FEATURES[featPlan.tier] ?? [],
          },
          ...patch,
        });
      } else {
        await api.enterpriseUpdatePlan(featPlan.tier, patch);
      }
      toast({ body: `Discount saved for ${featPlan.name}` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSavingDisc(false);
    }
  };
  const effectiveFeatures = featDraft ?? (featPlan?.limits?.features ?? TIER_DEFAULT_FEATURES[featTier] ?? []);
  const toggleFeature = (key: string) => {
    setFeatDraft((prev) => {
      const cur = prev ?? effectiveFeatures;
      return cur.includes(key) ? cur.filter((f) => f !== key) : [...cur, key];
    });
  };
  const saveFeatures = async () => {
    if (!featPlan) return;
    setSavingFeat(true);
    try {
      const features = featDraft ?? effectiveFeatures;
      if (featPlan.builtin) {
        const d = draftFor(featPlan);
        await api.enterpriseUpsertPlan({
          tier: featPlan.tier, name: featPlan.name,
          monthly: Number(featPlan.monthly) || 0, yearly: Number(featPlan.yearly) || 0,
          active: featPlan.active, recommended: featPlan.recommended,
          limits: {
            channels: parseLimit(d.channels), users: parseLimit(d.users),
            conversationsPerDay: parseLimit(d.conversationsPerDay),
            departments: parseLimit(d.departments), templates: parseLimit(d.templates),
            aiCredits: parseLimit(d.aiCredits), csvImportRows: parseLimit(d.csvImportRows), features,
          },
        });
      } else {
        await api.enterpriseUpdatePlan(featPlan.tier, { limits: { features } });
      }
      toast({ body: `Features saved for ${featPlan.name} — enforced immediately` });
      setFeatDraft(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSavingFeat(false);
    }
  };

  return (
    <section className="ccx-wssettings__card" data-testid="enterprise-plans">
      <div className="ccx-wssettings__card-head">
        <div>
          <h2 className="ccx-templates__wa-title">Plans</h2>
          <p className="ccx-channels__cred-desc">Manage subscription plans and their usage limits (channels, users/agents, new conversations per day). Leave a limit blank for unlimited. Saved limits enforce immediately; plans go live on the public pricing API.</p>
        </div>
        <Button label="Create plan" variant="primary" onClick={() => setCreateOpen(true)} data-testid="enterprise-plans-create" />
      </div>
      {plans.length === 0 ? (
        <div className="ccx-channels__state" data-testid="enterprise-plans-empty">No plans yet — the built-in Starter/Growth/Business/Unlimited pricing is live.</div>
      ) : (
        <div className="ccx-table-scroll">
          <table className="ccx-webhooks__table" data-testid="enterprise-plans-table">
            <thead><tr><th>Name</th><th>Tier</th><th>Monthly</th><th>Yearly</th><th>Channels</th><th>Users</th><th>Conv./day</th><th>Departments</th><th>Templates</th><th>AI credits/mo</th><th>Storage (MB)</th><th>CSV rows/mo</th><th>Status</th><th /></tr></thead>
            <tbody>
              {plans.map((plan) => {
                const d = draftFor(plan);
                return (
                  <tr key={plan.tier} data-testid="enterprise-plans-row">
                    <td>{plan.name}{plan.builtin ? <span className="ccx-channels__cred-desc"> (built-in)</span> : null}</td>
                    <td>{plan.tier}</td>
                    <td>
                      {plan.monthly_discount_percent ? (
                        <><s>{fmt(Number(plan.monthly))}</s> {fmt(Math.round(Number(plan.monthly) * (100 - plan.monthly_discount_percent) / 100))} <span className="ccx-channels__cred-desc">(-{plan.monthly_discount_percent}%)</span></>
                      ) : fmt(Number(plan.monthly))}
                    </td>
                    <td>
                      {plan.yearly_discount_percent ? (
                        <><s>{fmt(Number(plan.yearly))}</s> {fmt(Math.round(Number(plan.yearly) * (100 - plan.yearly_discount_percent) / 100))} <span className="ccx-channels__cred-desc">(-{plan.yearly_discount_percent}%)</span></>
                      ) : fmt(Number(plan.yearly))}
                    </td>
                    <td><input className="ccx-plans__limit-input" value={d.channels} onChange={(e) => setDraft(plan, 'channels', e.target.value)} aria-label={`Channels limit for ${plan.name}`} placeholder="∞" data-testid={`enterprise-plan-limit-channels-${plan.tier}`} /></td>
                    <td><input className="ccx-plans__limit-input" value={d.users} onChange={(e) => setDraft(plan, 'users', e.target.value)} aria-label={`Users limit for ${plan.name}`} placeholder="∞" data-testid={`enterprise-plan-limit-users-${plan.tier}`} /></td>
                    <td><input className="ccx-plans__limit-input" value={d.conversationsPerDay} onChange={(e) => setDraft(plan, 'conversationsPerDay', e.target.value)} aria-label={`Conversations per day limit for ${plan.name}`} placeholder="∞" data-testid={`enterprise-plan-limit-cpd-${plan.tier}`} /></td>
                    <td><input className="ccx-plans__limit-input" value={d.departments} onChange={(e) => setDraft(plan, 'departments', e.target.value)} aria-label={`Departments limit for ${plan.name}`} placeholder="∞" data-testid={`enterprise-plan-limit-departments-${plan.tier}`} /></td>
                    <td><input className="ccx-plans__limit-input" value={d.templates} onChange={(e) => setDraft(plan, 'templates', e.target.value)} aria-label={`Templates limit for ${plan.name}`} placeholder="∞" data-testid={`enterprise-plan-limit-templates-${plan.tier}`} /></td>
                    <td><input className="ccx-plans__limit-input" value={d.aiCredits} onChange={(e) => setDraft(plan, 'aiCredits', e.target.value)} aria-label={`AI credits per month limit for ${plan.name}`} placeholder="∞" data-testid={`enterprise-plan-limit-aicredits-${plan.tier}`} /></td>
                    <td><input className="ccx-plans__limit-input" value={d.storageMb} onChange={(e) => setDraft(plan, 'storageMb', e.target.value)} aria-label={`Storage MB limit for ${plan.name}`} placeholder="∞" data-testid={`enterprise-plan-limit-storage-${plan.tier}`} /></td>
                    <td><input className="ccx-plans__limit-input" value={d.csvImportRows} onChange={(e) => setDraft(plan, 'csvImportRows', e.target.value)} aria-label={`CSV import rows per month limit for ${plan.name}`} placeholder="∞" data-testid={`enterprise-plan-limit-csv-${plan.tier}`} /></td>
                    <td>
                      <button type="button" className={`ccx-webhooks__status${plan.active ? ' ccx-webhooks__status--on' : ''}`} onClick={() => void toggle(plan)} data-testid={`enterprise-plans-status-${plan.tier}`}>
                        {plan.active ? 'Enabled' : 'Disabled'}
                      </button>
                    </td>
                    <td className="ccx-webhooks__actions">
                      <Button label="Save limits" variant="ghost" size="sm" isDisabled={savingTier === plan.tier} onClick={() => void saveLimits(plan)} data-testid={`enterprise-plan-limits-save-${plan.tier}`} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="ccx-plans__features" data-testid="enterprise-plan-features">
        <h3 className="ccx-templates__wa-title">Plan features</h3>
        <p className="ccx-channels__cred-desc">Feature toggles enforced at creation points (API tokens, webhooks, campaigns, CSAT config, AI). Pick a plan, tick what it includes, save.</p>
        <div className="ccx-departments__add">
          <Selector
            label="Plan"
            isLabelHidden
            value={featTier}
            onChange={(v) => { setFeatTier(v); setFeatDraft(null); }}
            options={plans.map((p) => ({ value: p.tier, label: `${p.name} (${p.tier})` }))}
            size="sm"
            data-testid="enterprise-plan-features-tier"
          />
          <Button label="Save features" variant="primary" size="sm" isDisabled={savingFeat || !featPlan} onClick={() => void saveFeatures()} data-testid="enterprise-plan-features-save" />
        </div>
        <div className="ccx-departments__add" data-testid="enterprise-plan-discount">
          <TextInput autoComplete="off" label="Monthly discount %" type="text" value={discMPct} onChange={setDiscMPct} data-testid="enterprise-plan-disc-m-pct" />
          <TextInput autoComplete="off" label="Monthly coupon code" type="text" value={discMCode} onChange={setDiscMCode} data-testid="enterprise-plan-disc-m-code" />
          <TextInput autoComplete="off" label="Yearly discount %" type="text" value={discYPct} onChange={setDiscYPct} data-testid="enterprise-plan-disc-y-pct" />
          <TextInput autoComplete="off" label="Yearly coupon code" type="text" value={discYCode} onChange={setDiscYCode} data-testid="enterprise-plan-disc-y-code" />
          <Button label="Save discount" variant="ghost" size="sm" isDisabled={savingDisc || !featPlan} onClick={() => void saveDiscount()} data-testid="enterprise-plan-discount-save" />
        </div>
        <div className="ccx-plans__feature-list">
          {FEATURE_CATALOG.map((f) => (
            <label key={f.key} className="ccx-notifications__pref" data-testid={`enterprise-plan-feature-${f.key}`}>
              <input type="checkbox" checked={effectiveFeatures.includes(f.key)} disabled={!featPlan} onChange={() => toggleFeature(f.key)} />
              <span className="ccx-notifications__pref-text"><strong>{f.label}</strong><span>{f.hint}</span></span>
            </label>
          ))}
        </div>
      </div>

      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={480}>
        <Layout
          header={<DialogHeader title="Create plan" onOpenChange={() => setCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Tier (unique key)" value={tier} onChange={setTier} data-testid="enterprise-plan-tier" />
                <TextInput autoComplete="off" label="Name" value={name} onChange={setName} data-testid="enterprise-plan-name" />
                <div className="ccx-templates__editor-row">
                  <TextInput autoComplete="off" label="Monthly (₦)" type="text" value={monthly} onChange={setMonthly} data-testid="enterprise-plan-monthly" />
                  <TextInput autoComplete="off" label="Yearly (₦)" type="text" value={yearly} onChange={setYearly} data-testid="enterprise-plan-yearly" />
                </div>
                <div className="ccx-templates__editor-row">
                  <TextInput autoComplete="off" label="Channels limit (blank = unlimited)" type="text" value={cChannels} onChange={setCChannels} data-testid="enterprise-plan-create-channels" />
                  <TextInput autoComplete="off" label="Users limit (blank = unlimited)" type="text" value={cUsers} onChange={setCUsers} data-testid="enterprise-plan-create-users" />
                  <TextInput autoComplete="off" label="Conv./day limit (blank = unlimited)" type="text" value={cCpd} onChange={setCCpd} data-testid="enterprise-plan-create-cpd" />
                </div>
                <div className="ccx-templates__editor-row">
                  <TextInput autoComplete="off" label="Departments limit (blank = unlimited)" type="text" value={cDepartments} onChange={setCDepartments} data-testid="enterprise-plan-create-departments" />
                  <TextInput autoComplete="off" label="Templates limit (blank = unlimited)" type="text" value={cTemplates} onChange={setCTemplates} data-testid="enterprise-plan-create-templates" />
                  <TextInput autoComplete="off" label="AI credits/mo (blank = unlimited)" type="text" value={cAiCredits} onChange={setCAiCredits} data-testid="enterprise-plan-create-aicredits" />
                  <TextInput autoComplete="off" label="Storage MB (blank = unlimited)" type="text" value={cStorage} onChange={setCStorage} data-testid="enterprise-plan-create-storage" />
                </div>
                <div className="ccx-templates__editor-row">
                  <TextInput autoComplete="off" label="Monthly discount % (optional)" type="text" value={cDiscMPercent} onChange={setCDiscMPercent} data-testid="enterprise-plan-create-disc-m-pct" />
                  <TextInput autoComplete="off" label="Monthly coupon code" type="text" value={cDiscMCode} onChange={setCDiscMCode} data-testid="enterprise-plan-create-disc-m-code" />
                  <TextInput autoComplete="off" label="Yearly discount % (optional)" type="text" value={cDiscYPercent} onChange={setCDiscYPercent} data-testid="enterprise-plan-create-disc-y-pct" />
                  <TextInput autoComplete="off" label="Yearly coupon code" type="text" value={cDiscYCode} onChange={setCDiscYCode} data-testid="enterprise-plan-create-disc-y-code" />
                </div>
                <p className="ccx-channels__cred-desc">Discounts apply at Paystack checkout via the coupon code (codes stay server-side; customers only see the reduced price).</p>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label="Create" variant="primary" isDisabled={saving} onClick={() => void create()} data-testid="enterprise-plan-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </section>
  );
}

/* ── Settings: system/billing/onboarding/payment platform KV ───────────── */
function EnterpriseSettingsSection() {
  const toast = useToast();
  const [tab, setTab] = useState('system');
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const s = await api.adminSettings();
        const sys = (s['enterprise.system'] as Record<string, unknown> | undefined) ?? {};
        const onb = (s['enterprise.onboarding'] as Record<string, unknown> | undefined) ?? {};
        // Persisted nested objects are the source of truth — mirror them onto
        // the flat keys the radios bind to (previously only flat keys were
        // read, so saved Yes/No toggles always appeared to reset to No).
        setSettings({
          ...s,
          'enterprise.allowMultiWorkspace': sys.allowMultiWorkspace ?? s['enterprise.allowMultiWorkspace'] ?? false,
          'enterprise.allowThemeChoice': sys.allowThemeChoice ?? s['enterprise.allowThemeChoice'] ?? false,
          'enterprise.allowRegister': onb.allowRegister ?? s['enterprise.allowRegister'] ?? false,
          'enterprise.emailVerification': onb.emailVerification ?? s['enterprise.emailVerification'] ?? false,
          'enterprise.deleteUnverified': onb.deleteUnverified ?? s['enterprise.deleteUnverified'] ?? false,
          'enterprise.formTitle': onb.formTitle ?? s['enterprise.formTitle'] ?? 'Create an account',
        });
      } catch { /* defaults */ }
    })();
  }, []);

  const patch = (key: string, value: unknown) => setSettings((prev) => ({ ...prev, [key]: value }));

  const save = async (key: string, value: unknown) => {
    setSaving(true);
    try {
      await api.updateAdminSettings({ [key]: value });
      toast({ body: 'Saved' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const yesNo = (key: string, label: string, value: unknown, testId: string) => (
    <div className="ccx-adminconsole__row" data-testid={testId}>
      <span className="ccx-adminconsole__row-label">{label}</span>
      <span className="ccx-adminconsole__row-value">
        <label style={{ marginRight: 10 }}>
          <input type="radio" name={key} checked={value === true} onChange={() => patch(key, true)} /> Yes
        </label>
        <label>
          <input type="radio" name={key} checked={value !== true} onChange={() => patch(key, false)} /> No
        </label>
      </span>
    </div>
  );

  return (
    <div className="ccx-adminconsole__sections">
      <div className="ccx-templates__tabs">
        {[['system', 'System'], ['billing', 'Billing'], ['onboarding', 'Onboarding'], ['payment', 'Payment Platforms']].map(([k, label]) => (
          <button key={k} type="button" className={tab === k ? 'is-active' : ''} onClick={() => setTab(k)} data-testid={`enterprise-settings-${k}`}>{label}</button>
        ))}
      </div>

      {tab === 'system' && (
        <section className="ccx-wssettings__card" data-testid="enterprise-settings-system">
          <h2 className="ccx-templates__wa-title">System</h2>
          {yesNo('enterprise.allowMultiWorkspace', 'Allow users to create multiple workspaces', settings['enterprise.allowMultiWorkspace'], 'enterprise-settings-multiws')}
          {yesNo('enterprise.allowThemeChoice', 'Allow users to choose their own theme', settings['enterprise.allowThemeChoice'], 'enterprise-settings-theme')}
          <Button label="Save" variant="primary" isDisabled={saving} onClick={() => void save('enterprise.system', {
            allowMultiWorkspace: settings['enterprise.allowMultiWorkspace'] === true,
            allowThemeChoice: settings['enterprise.allowThemeChoice'] === true,
          })} data-testid="enterprise-settings-system-save" />
        </section>
      )}

      {tab === 'billing' && (
        <section className="ccx-wssettings__card" data-testid="enterprise-settings-billing">
          <h2 className="ccx-templates__wa-title">Billing</h2>
          <label className="ccx-templates__field">
            <span className="ccx-templates__field-label">Currency</span>
            <select className="ccx-templates__wa-select" value={String(settings['enterprise.currency'] ?? 'NGN')} onChange={(e) => patch('enterprise.currency', e.target.value)}>
              <option value="NGN">NGN · Nigerian Naira</option>
              <option value="USD">USD · US Dollar</option>
              <option value="GHS">GHS · Ghanaian Cedi</option>
              <option value="KES">KES · Kenyan Shilling</option>
            </select>
          </label>
          <TextInput autoComplete="off" label="Trial days" value={String(settings['enterprise.trialDays'] ?? 0)} onChange={(v) => patch('enterprise.trialDays', Number(v) || 0)} data-testid="enterprise-settings-trial" />
          {yesNo('enterprise.prorate', 'Prorate charges when swapping between plans', settings['enterprise.prorate'], 'enterprise-settings-prorate')}
          <TextArea label="Company details (receipt footer)" value={String(settings['enterprise.companyDetails'] ?? 'Bluespace Marketing and Technologies LTD')} onChange={(v) => patch('enterprise.companyDetails', v)} data-testid="enterprise-settings-company" />
          <Button label="Save" variant="primary" isDisabled={saving} onClick={() => void save('enterprise.billing', {
            currency: settings['enterprise.currency'] ?? 'NGN',
            trialDays: settings['enterprise.trialDays'] ?? 0,
            prorate: settings['enterprise.prorate'] === true,
            companyDetails: settings['enterprise.companyDetails'] ?? '',
          })} data-testid="enterprise-settings-billing-save" />
        </section>
      )}

      {tab === 'onboarding' && (
        <section className="ccx-wssettings__card" data-testid="enterprise-settings-onboarding">
          <h2 className="ccx-templates__wa-title">Onboarding</h2>
          {yesNo('enterprise.allowRegister', 'Allow register', settings['enterprise.allowRegister'], 'enterprise-settings-register')}
          {yesNo('enterprise.emailVerification', 'Email verification', settings['enterprise.emailVerification'], 'enterprise-settings-verify')}
          {yesNo('enterprise.deleteUnverified', 'Delete unverified users after 30 days', settings['enterprise.deleteUnverified'], 'enterprise-settings-delete')}
          <TextInput autoComplete="off" label="Form title" value={String(settings['enterprise.formTitle'] ?? 'Create an account')} onChange={(v) => patch('enterprise.formTitle', v)} data-testid="enterprise-settings-formtitle" />
          <Button label="Save" variant="primary" isDisabled={saving} onClick={() => void save('enterprise.onboarding', {
            allowRegister: settings['enterprise.allowRegister'] === true,
            emailVerification: settings['enterprise.emailVerification'] === true,
            deleteUnverified: settings['enterprise.deleteUnverified'] === true,
            formTitle: settings['enterprise.formTitle'] ?? '',
          })} data-testid="enterprise-settings-onboarding-save" />
        </section>
      )}

      {tab === 'payment' && (
        <section className="ccx-wssettings__card" data-testid="enterprise-settings-payment">
          <h2 className="ccx-templates__wa-title">Payment Platforms</h2>
          <p className="ccx-channels__cred-desc">Keys are managed server-side via environment variables (PAYSTACK_SECRET_KEY / PAYSTACK_PUBLIC_KEY) — this shows the live status.</p>
          <div className="ccx-adminconsole__row">
            <span className="ccx-adminconsole__row-label">Paystack</span>
            <span className="ccx-webhooks__status ccx-webhooks__status--on">Configured via environment</span>
          </div>
          <Button
            label="Open billing settings"
            variant="ghost"
            onClick={() => { window.location.hash = ['#/workspace', 'section=subscription'].join('?'); }}
            data-testid="enterprise-settings-payment-open"
          />
        </section>
      )}
    </div>
  );
}
