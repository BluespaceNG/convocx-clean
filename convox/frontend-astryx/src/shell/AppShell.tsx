// ConvoCX app shell — post-login frame (CON-853, shell polish CON-853 v2).
// Single brand instance (logo + "ConvoCX" wordmark live in the sidebar header
// only), workspace switcher under the logo, theme toggle as an icon button at
// the top-right, and the signed-in identity behind a profile dropdown. Hash
// routing to the FR-12.5 pages. SEO: semantic landmarks + per-route titles.

import { useEffect, useMemo, useState } from 'react';
import {
  AppShell,
  TopNav,
  SideNav,
  SideNavSection,
  SideNavItem,
  MobileNav,
  MobileNavToggle,
  Button,
  TextInput,
  Badge,
  Avatar,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuDivider,
} from '@astryxdesign/core';
import { ChatBubbleLogo, CONVOX_WORDMARK } from '../brand/Logo';
import { useAuth } from '../inbox/auth';
import { api, tokenPayload, setToken } from '../inbox/api';
import { useHashRoute, routeByName, DEFAULT_ROUTE, type ShellRoute } from './router';
import { usePageMeta } from './usePageMeta';
import { visibleNavSections, isAdminRole, isSuperAdminRole, moduleForRoute, NAV_ICONS } from './navigation';
import { pageFor } from './pages';
import { ComposeConversationDialog } from './pages/ComposeConversation';
import { GlobalSearch } from './GlobalSearch';
import { applyWorkspaceAppearance, clearWorkspaceAppearance } from '../theme/appearance';
import './shell.css';
import './pages/pages.css';

export interface ShellProps {
  mode: 'dark' | 'light';
  onToggleMode: () => void;
}

// Icons — the exact Heroicons (v2, 24 outline, stroke 1.5) AllPost ships.
// AllPost renders these at 20px (size-5) in nav items and menus with
// text-fg-neutral-secondary; the separator slash is AllPost's own mark.
const strokeIcon = (children: React.ReactNode, size = 20) => (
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

function SlashSeparatorIcon() {
  return strokeIcon(<path d="m9 20.247 6-16.5" />, 16);
}

function ChevronDownMiniIcon() {
  return strokeIcon(<path d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z" />, 16);
}

function ChevronUpDownIcon() {
  return strokeIcon(<path d="M8.25 15 12 18.75 15.75 15m-7.5-6L12 5.25 15.75 9" />, 16);
}

function PlusIcon() {
  return strokeIcon(<path d="M12 4.5v15m7.5-7.5h-15" />);
}



/* Icons below are the EXACT paths from the AllPost vendor bundle. */
function CreditCardIcon() {
  return strokeIcon(<path d="M2.5 4A1.5 1.5 0 0 0 1 5.5V6h18v-.5A1.5 1.5 0 0 0 17.5 4h-15ZM19 8.5H1v6A1.5 1.5 0 0 0 2.5 16h15a1.5 1.5 0 0 0 1.5-1.5v-6ZM3 13.25a.75.75 0 0 1 .75-.75h1.5a.75.75 0 0 1 0 1.5h-1.5a.75.75 0 0 1-.75-.75Zm4.75-.75a.75.75 0 0 0 0 1.5h3.5a.75.75 0 0 0 0-1.5h-3.5Z" />);
}

function CogIcon() {
  return strokeIcon(<path d="M7.84 1.804A1 1 0 0 1 8.82 1h2.36a1 1 0 0 1 .98.804l.331 1.652a6.993 6.993 0 0 1 1.929 1.115l1.598-.54a1 1 0 0 1 1.186.447l1.18 2.044a1 1 0 0 1-.205 1.251l-1.267 1.113a7.047 7.047 0 0 1 0 2.228l1.267 1.113a1 1 0 0 1 .206 1.25l-1.18 2.045a1 1 0 0 1-1.187.447l-1.598-.54a6.993 6.993 0 0 1-1.929 1.115l-.33 1.652a1 1 0 0 1-.98.804H8.82a1 1 0 0 1-.98-.804l-.331-1.652a6.993 6.993 0 0 1-1.929-1.115l-1.598.54a1 1 0 0 1-1.186-.447l-1.18-2.044a1 1 0 0 1 .205-1.251l1.267-1.114a7.05 7.05 0 0 1 0-2.227L1.821 7.773a1 1 0 0 1-.206-1.25l1.18-2.045a1 1 0 0 1 1.187-.447l1.598.54A6.992 6.992 0 0 1 7.51 3.456l.33-1.652ZM10 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />);
}


function DocSearchIcon() {
  return strokeIcon(<path d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />);
}

function PuzzleIcon() {
  return strokeIcon(<path d="M13.5 16.875h3.375m0 0h3.375m-3.375 0V13.5m0 3.375v3.375M6 10.5h2.25a2.25 2.25 0 0 0 2.25-2.25V6a2.25 2.25 0 0 0-2.25-2.25H6A2.25 2.25 0 0 0 3.75 6v2.25A2.25 2.25 0 0 0 6 10.5Zm0 9.75h2.25A2.25 2.25 0 0 0 10.5 18v-2.25a2.25 2.25 0 0 0-2.25-2.25H6a2.25 2.25 0 0 0-2.25 2.25V18A2.25 2.25 0 0 0 6 20.25Zm9.75-9.75H18a2.25 2.25 0 0 0 2.25-2.25V6A2.25 2.25 0 0 0 18 3.75h-2.25A2.25 2.25 0 0 0 13.5 6v2.25a2.25 2.25 0 0 0 2.25 2.25Z" />);
}

function AdminConsoleIcon() {
  return strokeIcon(<path d="M4 16.5v-13h-.25a.75.75 0 0 1 0-1.5h12.5a.75.75 0 0 1 0 1.5H16v13h.25a.75.75 0 0 1 0 1.5h-3.5a.75.75 0 0 1-.75-.75v-2.5a.75.75 0 0 0-.75-.75h-2.5a.75.75 0 0 0-.75.75v2.5a.75.75 0 0 1-.75.75h-3.5a.75.75 0 0 1 0-1.5H4Zm3-11a.5.5 0 0 1 .5-.5h1a.5.5 0 0 1 .5.5v1a.5.5 0 0 1-.5.5h-1a.5.5 0 0 1-.5-.5v-1ZM7.5 9a.5.5 0 0 0-.5.5v1a.5.5 0 0 0 .5.5h1a.5.5 0 0 0 .5-.5v-1a.5.5 0 0 0-.5-.5h-1ZM11 5.5a.5.5 0 0 1 .5-.5h1a.5.5 0 0 1 .5.5v1a.5.5 0 0 1-.5.5h-1a.5.5 0 0 1-.5-.5v-1Zm.5 3.5a.5.5 0 0 0-.5.5v1a.5.5 0 0 0 .5.5h1a.5.5 0 0 0 .5-.5v-1a.5.5 0 0 0-.5-.5h-1Z" />);
}

function SignOutIcon() {
  return strokeIcon(<path d="M3 4.25A2.25 2.25 0 0 1 5.25 2h5.5A2.25 2.25 0 0 1 13 4.25v2a.75.75 0 0 1-1.5 0v-2a.75.75 0 0 0-.75-.75h-5.5a.75.75 0 0 0-.75.75v11.5c0 .414.336.75.75.75h5.5a.75.75 0 0 0 .75-.75v-2a.75.75 0 0 1 1.5 0v2A2.25 2.25 0 0 1 10.75 18h-5.5A2.25 2.25 0 0 1 3 15.75V4.25Z" />);
}

function SunIcon() {
  return strokeIcon(
    <>
      <circle cx="12" cy="12" r="5" />
      <line x1="12" y1="1" x2="12" y2="3" />
      <line x1="12" y1="21" x2="12" y2="23" />
      <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
      <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
      <line x1="1" y1="12" x2="3" y2="12" />
      <line x1="21" y1="12" x2="23" y2="12" />
      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
      <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
    </>,
  );
}

function MoonIcon() {
  return strokeIcon(<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />);
}










/** Unread inbound customer messages for the Inbox nav badge. Opening and
 * reading a conversation clears its unread count and broadcasts the new total. */
function useOpenConversationCount(): number | null {
  const { token } = useAuth();
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    if (!token) {
      setCount(null);
      return;
    }
    let cancelled = false;
    const load = () => {
      api
        .conversationUnreadCount()
        .then((res) => {
          if (!cancelled) setCount(Number(res.unread) || 0);
        })
        .catch(() => {
          if (!cancelled && count === null) setCount(null);
        });
    };
    const onLocalCount = (ev: Event) => {
      const detail = (ev as CustomEvent<{ count?: unknown }>).detail;
      if (detail && Number.isFinite(Number(detail.count))) setCount(Math.max(0, Number(detail.count)));
    };
    load();
    window.addEventListener('convox:unread-count', onLocalCount as EventListener);
    window.addEventListener('focus', load);
    window.addEventListener('visibilitychange', load);
    window.addEventListener('convox:refetch-conversations', load);
    return () => {
      cancelled = true;
      window.removeEventListener('convox:unread-count', onLocalCount as EventListener);
      window.removeEventListener('focus', load);
      window.removeEventListener('visibilitychange', load);
      window.removeEventListener('convox:refetch-conversations', load);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return count;
}

function SideActions({ onNewConversation }: { onNewConversation: () => void }) {
  return (
    <div className="ccx-shell__side-actions">
      <Button
        label="New conversation"
        variant="primary"
        icon={<PlusIcon />}
        width="100%"
        onClick={onNewConversation}
        data-testid="shell-new-conversation"
      />
    </div>
  );
}

function NavContent({ currentPath, counts }: { currentPath: string; counts?: Record<string, number> }) {
  const { user } = useAuth();
  const sections = useMemo(
    () => visibleNavSections(user?.role, user?.disabledModules),
    [user?.role, user?.disabledModules],
  );

  return (
    <>
      {sections.map((section) => (
        <SideNavSection key={section.title} title={section.title}>
          {section.items.map((item) => {
            const hrefPath = item.href.replace(/^#/, '');
            const active = currentPath === hrefPath
              || (item.name === 'ai-assistant' && ['/ai', '/ai-assistant', '/brandvoice'].includes(currentPath));
            const count = counts?.[item.name];
            return (
              <SideNavItem
                key={item.name}
                label={item.label}
                icon={item.icon}
                href={item.href}
                isSelected={active}
                endContent={count != null && count > 0 ? <Badge variant="neutral" label={String(count)} /> : undefined}
                data-testid={`shell-nav-${item.name}`}
              />
            );
          })}
        </SideNavSection>
      ))}
    </>
  );
}

function ThemeToggle({ mode, onToggleMode }: { mode: 'dark' | 'light'; onToggleMode: () => void }) {
  return (
    <Button
      label={mode === 'dark' ? 'Switch to light' : 'Switch to dark'}
      icon={mode === 'dark' ? <SunIcon /> : <MoonIcon />}
      isIconOnly
      variant="ghost"
      onClick={onToggleMode}
      aria-pressed={mode === 'dark'}
      data-testid="theme-toggle"
    />
  );
}

/** Workspace menu — AllPost topbar-left (sequence + icons from the live
 *  screenshots): [workspace header] Settings, Subscription, then
 *  "Switch workspaces" + the workspace list, then "Create workspace". */
/** Top-left label: the workspace name normally, the console name while a
 *  console page is open (AllPost: 'Admin Console' in the top-left). */
function consoleLabel(routeName: string, wsName: string): string {
  if (routeName === 'super' || routeName.startsWith('admin')) return 'Admin Console';
  if (routeName === 'enterprise') return 'Enterprise Console';
  return wsName;
}

function WorkspaceMenu({ routeName }: { routeName: string }) {
  const { user, createWorkspace } = useAuth();
  const { navigate } = useHashRoute();
  const wsName = consoleLabel(routeName, user?.accountName || 'Workspace');
  const [open, setOpen] = useState(false);
  const [prompting, setPrompting] = useState(false);
  const [name, setName] = useState('');
  const [switchList, setSwitchList] = useState<Array<{ id: string; workspaceId?: string | null; name: string; role: string; current: boolean }>>([]);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    void api.listWorkspaces().then((r) => setSwitchList(r.workspaces ?? [])).catch(() => setSwitchList([]));
  }, [open]);

  const switchTo = async (accountId: string) => {
    setSwitchingId(accountId);
    try {
      const { token } = await api.switchWorkspace(accountId);
      setToken(token);
      window.location.reload();
    } catch {
      setSwitchingId(null);
    }
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    await createWorkspace(trimmed);
    setOpen(false);
    setPrompting(false);
    setName('');
  };

  return (
    <DropdownMenu
      data-testid="shell-workspace-switcher"
      menuWidth={260}
      isMenuOpen={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setPrompting(false);
      }}
      button={{
        label: wsName,
        size: 'sm',
        variant: 'ghost',
        endContent: <ChevronDownMiniIcon />,
      }}
    >
      {(routeName === 'super' || routeName === 'enterprise') && (
        <DropdownMenuItem label="Back to workspace" onClick={() => navigate('/inbox')} data-testid="shell-menu-back" />
      )}
      <DropdownMenuDivider />
      <DropdownMenuItem label="Settings" icon={<CogIcon />} onClick={() => navigate('/workspace')} data-testid="shell-menu-settings" />
      <DropdownMenuItem label="Subscription" icon={<CreditCardIcon />} onClick={() => navigate('/workspace?section=subscription')} data-testid="shell-menu-billing" />
      <DropdownMenuDivider />
      <DropdownMenuItem label="Switch workspaces" isDisabled />
      {switchList.length > 0 ? switchList.map((w) => (
        <DropdownMenuItem
          key={w.id}
          label={`${w.name}${w.current ? ' (current)' : ''}`}
          icon={<span className="ccx-shell__ws-avatar" aria-hidden="true">{w.name.charAt(0).toUpperCase()}</span>}
          isDisabled={w.current || switchingId === w.id}
          onClick={() => void switchTo(w.id)}
          data-testid={`shell-menu-switch-${w.id}`}
        />
      )) : (
        <DropdownMenuItem
          label={wsName}
          icon={<span className="ccx-shell__ws-avatar" aria-hidden="true">{wsName.charAt(0).toUpperCase()}</span>}
          onClick={() => setOpen(false)}
          data-testid="shell-menu-current-workspace"
        />
      )}
      {prompting ? (
        <div className="ccx-shell__workspace-form" data-testid="shell-workspace-create">
          <TextInput autoComplete="off"
            label="Workspace name"
            isLabelHidden
            placeholder="e.g. Acme Support"
            value={name}
            onChange={setName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <Button label="Create workspace" variant="primary" size="sm" onClick={() => void submit()} />
        </div>
      ) : (
        <DropdownMenuItem
          label="Create workspace"
          icon={<PlusIcon />}
          hasCloseOnSelect={false}
          onClick={() => setPrompting(true)}
          className="ccx-menu-create"
          data-testid="shell-menu-create-workspace"
        />
      )}
    </DropdownMenu>
  );
}

/** Profile menu — AllPost topbar-right (sequence + icons from the live
 *  screenshots): [avatar + name + email header] Admin Console, My Settings,
 *  API, Integrations, Sign Out. Trigger is [chevron][avatar] — no name. */
function ProfileMenu() {
  const { user, logout } = useAuth();
  const { navigate } = useHashRoute();
  const name = user?.displayName || user?.email || 'Agent';
  const email = user?.email ?? '';
  const isSuperAdmin = isSuperAdminRole(user?.role);
  const impersonation = useImpersonation();

  return (
    <DropdownMenu
      data-testid="shell-profile-menu"
      menuWidth={250}
      button={{
        // icon-only: the chevron sits left of the avatar, no name text
        label: name,
        isIconOnly: true,
        variant: 'ghost',
        icon: (
          <span className="ccx-shell__profile-trigger" aria-hidden="true">
            <ChevronUpDownIcon />
            <Avatar name={name} size="sm" />
          </span>
        ),
      }}
    >
      {/* AllPost header: name, then email underneath */}
      <div className="ccx-shell__profile-header" data-testid="shell-menu-profile-header">
        <Avatar name={name} size="md" />
        <span className="ccx-shell__profile-header-text">
          <strong>{name}</strong>
          <span>{email}</span>
        </span>
      </div>
      {/* AllPost parity: impersonating badge right under the identity (their
          warning Badge), plus stop-impersonating as the LAST item so Sign Out
          stays logout-only. */}
      {impersonation.email && (
        <div className="ccx-shell__impersonating" data-testid="shell-menu-impersonating">
          <span className="ccx-shell__impersonating-badge">Impersonating</span>
          <span className="ccx-shell__impersonating-email">{impersonation.email}</span>
        </div>
      )}
      <DropdownMenuDivider />
      {isSuperAdmin && (
        <DropdownMenuItem label="Admin Console" icon={<AdminConsoleIcon />} onClick={() => navigate('/super')} data-testid="shell-menu-admin" />
      )}
      {isSuperAdmin && (
        <DropdownMenuItem label="Enterprise Console" icon={<PuzzleIcon />} onClick={() => navigate('/enterprise')} data-testid="shell-menu-enterprise" />
      )}
      {/* My Settings = USER settings (profile + password), not workspace */}
      <DropdownMenuItem label="My Settings" icon={<CogIcon />} onClick={() => navigate('/my-settings')} data-testid="shell-menu-my-settings" />
      <DropdownMenuItem label="API" icon={<DocSearchIcon />} onClick={() => navigate('/api')} data-testid="shell-menu-api" />
      {isSuperAdmin && (
        <DropdownMenuItem label="Services (OAuth apps)" icon={<CogIcon />} onClick={() => navigate('/services')} data-testid="shell-menu-services" />
      )}
      {impersonation.email && (
        <DropdownMenuItem label="Stop impersonating" icon={<SignOutIcon />} onClick={impersonation.exit} data-testid="shell-menu-stop-impersonation" />
      )}
      <DropdownMenuDivider />
      <DropdownMenuItem label="Sign Out" variant="destructive" icon={<SignOutIcon />} onClick={logout} />
    </DropdownMenu>
  );
}

const IMPERSONATION_PREV_KEY = 'convox_prev_token';

/** True when the current session token is an impersonation session
 *  (issued by the super admin console; audited with impersonatedBy). */
function useImpersonation(): { email: string | null; exit: () => void } {
  const payload = tokenPayload();
  const email = typeof payload?.email === 'string' ? payload.email : null;
  const impersonating = payload != null && 'impersonatedBy' in payload;
  const exit = () => {
    try {
      const prev = localStorage.getItem(IMPERSONATION_PREV_KEY);
      if (prev) {
        localStorage.removeItem(IMPERSONATION_PREV_KEY);
        setToken(prev);
      } else {
        setToken(null);
      }
    } catch {
      setToken(null);
    }
    window.location.hash = '#/inbox';
    window.location.reload();
  };
  return { email: impersonating ? email : null, exit };
}

export function Shell({ mode, onToggleMode }: ShellProps) {
  const { user, token } = useAuth();
  const impersonation = useImpersonation();
  const [composeOpen, setComposeOpen] = useState(false);
  const [sharedBody, setSharedBody] = useState<string | null>(null);

  // Runtime workspace appearance: load stored overrides after sign-in (and
  // clear them on logout) so a workspace's theme applies without a rebuild.
  useEffect(() => {
    if (!token) {
      clearWorkspaceAppearance();
      return;
    }
    let cancelled = false;
    api.workspaceSettings()
      .then((settings) => {
        if (cancelled) return;
        const raw = (settings as { appearance?: unknown }).appearance;
        const applied = applyWorkspaceAppearance(raw);
        window.dispatchEvent(new CustomEvent('ccx:workspace-appearance', { detail: applied }));
      })
      .catch(() => { /* workspace theming is optional */ });
    return () => { cancelled = true; };
  }, [token]);

  // Web Share Target: /share-target.html redirects to #/inbox?shared=<text>.
  // Open the compose dialog prefilled with the shared text, then clean the hash.
  useEffect(() => {
    const check = () => {
      const m = /[?&#]shared=([^&]+)/.exec(window.location.hash ?? '');
      if (!m) return;
      try {
        setSharedBody(decodeURIComponent(m[1]));
      } catch {
        setSharedBody(m[1]);
      }
      setComposeOpen(true);
      window.history.replaceState(null, '', '#/inbox');
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, []);
  const { path, navigate } = useHashRoute();
  const openConversations = useOpenConversationCount();
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    if (openConversations != null) c.inbox = openConversations;
    return c;
  }, [openConversations]);

  const routeName = path.replace(/^\//, '');
  let route: ShellRoute = routeByName(routeName);
  // Route-level role gating (least privilege): admin-only pages fall back to
  // the inbox for non-admin roles, matching the nav menu gating.
  const adminOnly = ['teams', 'channels', 'templates', 'canned', 'labels', 'knowledge', 'automations', 'csat', 'settings', 'billing', 'services', 'super', 'workspace', 'integrations', 'audit', 'ai-assistant', 'ai', 'brandvoice'].includes(route.name);
  const isAdmin = isAdminRole(user?.role);
  const isQaOnly = user?.role === 'qa_reviewer';
  if (adminOnly && !isAdmin) {
    route = routeByName(DEFAULT_ROUTE);
  }
  // QA Reviewers are a focused role: Phone & QA, Reports/CSAT, Notifications, Help and My Settings.
  if (isQaOnly && !['phone', 'reports', 'notifications', 'help', 'my-settings'].includes(route.name)) {
    route = routeByName('phone');
  }
  // Super-admin-only pages bounce non-super-admins with a clear notice
  // instead of an API 403 (Services / Super Admin console).
  if (['services', 'super', 'enterprise'].includes(route.name) && !isSuperAdminRole(user?.role)) {
    route = { ...routeByName(DEFAULT_ROUTE) };
  }
  // Workspace/host disabled modules: hide from nav + bounce deep links home.
  const disabledModules = user?.disabledModules ?? [];
  const routeModule = moduleForRoute(route.name);
  if (routeModule && disabledModules.includes(routeModule)) {
    route = routeByName(DEFAULT_ROUTE);
  }
  usePageMeta(route.title, route.description);

  // A role-gated nav item may be hidden for the current role; fall back to the
  // inbox route when the hash points at a hidden/unknown page.
  useEffect(() => {
    if (!user) return; // hold the redirect until the profile restores
    if (route.name === routeName) return;
    navigate(`#/${route.name}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeName, route.name, user]);

  const Page = pageFor(route.name);

  // Deep-link gate: the profile restores asynchronously after boot. Gating
  // admin routes before it resolves would bounce every direct admin load to
  // the inbox. Placed AFTER every hook so the render order stays stable.
  if (!user) {
    return <div className="ccx-shell__loading" data-testid="shell-loading" aria-busy="true" />;
  }

  return (
    <>
    {impersonation.email && (
      <div className="ccx-impersonation-banner" data-testid="impersonation-banner">
        <span>
          Impersonating <strong>{impersonation.email}</strong> — actions are audited against your super admin account.
        </span>
        <Button label="Exit impersonation" variant="ghost" size="sm" onClick={impersonation.exit} data-testid="impersonation-exit" />
      </div>
    )}
    <AppShell
      height="fill"
      contentPadding={0}
      // variant="section": nav areas get the surface background and the
      // 1px --color-border dividers (sidebar | body, bar | content) — the
      // classic AllPost chrome instead of the seamless default.
      variant="section"
      topNav={
        <TopNav
          label="Top navigation"
          data-testid="shell-topnav"
          heading={
            <div className="ccx-shell__top-left">
              <MobileNavToggle label="Open navigation" data-testid="shell-mobile-nav-toggle" />
              <ChatBubbleLogo size={20} />
              <span className="ccx-shell__top-slash" aria-hidden="true"><SlashSeparatorIcon /></span>
              <WorkspaceMenu routeName={path.replace(/^\//, '')} />
            </div>
          }
          startContent={<span className="ccx-shell__page-title">{route.title}</span>}
          endContent={
            <>
              <GlobalSearch />
              <ThemeToggle mode={mode} onToggleMode={onToggleMode} />
              <ProfileMenu />
            </>
          }
        />
      }
      sideNav={
        <SideNav
          data-testid="shell-sidenav"
          topContent={<SideActions onNewConversation={() => setComposeOpen(true)} />}
        >
          <NavContent currentPath={path} counts={counts} />
        </SideNav>
      }
      mobileNav={{
        breakpoint: 'md',
        content: (
          <MobileNav
            label="Navigation"
            header={
              <div className="ccx-shell__drawer-head">
                <ChatBubbleLogo size={22} />
                {CONVOX_WORDMARK}
                <span style={{ marginLeft: 'auto' }}>
                  <ThemeToggle mode={mode} onToggleMode={onToggleMode} />
                </span>
              </div>
            }
            width={320}
            data-testid="shell-mobile-nav"
          >
            <SideActions onNewConversation={() => setComposeOpen(true)} />
            <NavContent currentPath={path} counts={counts} />
          </MobileNav>
        ),
      }}
    >
      <Page mode={mode} onToggleMode={onToggleMode} />
    </AppShell>
    <nav className="ccx-mobile-tabs" aria-label="Primary" data-testid="mobile-tab-bar">
      {(() => {
        const mobileItems = user?.role === 'qa_reviewer'
          ? [
              { name: 'phone', label: 'QA', href: '#/phone', icon: NAV_ICONS.phone },
              { name: 'notifications', label: 'Alerts', href: '#/notifications', icon: NAV_ICONS.notifications },
            ]
          : [
              { name: 'inbox', label: 'Inbox', href: '#/inbox', icon: NAV_ICONS.inbox },
              { name: 'contacts', label: 'Contacts', href: '#/contacts', icon: NAV_ICONS.contacts },
              { name: 'phone', label: 'Phone', href: '#/phone', icon: NAV_ICONS.phone },
              { name: 'tasks', label: 'Tasks', href: '#/tasks', icon: NAV_ICONS.tasks },
            ].filter((item) => !disabledModules.includes(moduleForRoute(item.name) ?? ''));
        const left = mobileItems.slice(0, 2);
        const right = mobileItems.slice(2);
        return (
          <>
            {left.map((item) => (
              <a
                key={item.name}
                href={item.href}
                className={`ccx-mobile-tabs__item${route.name === item.name ? ' is-active' : ''}`}
                data-testid={`mobile-tab-${item.name}`}
                aria-current={route.name === item.name ? 'page' : undefined}
              >
                <span className="ccx-mobile-tabs__icon">{item.icon}</span>
                <span>{item.label}</span>
              </a>
            ))}
            {user?.role !== 'qa_reviewer' && (
              <button
                type="button"
                className="ccx-mobile-tabs__create"
                aria-label="New conversation"
                onClick={() => setComposeOpen(true)}
                data-testid="mobile-tab-new"
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 4.5v15m7.5-7.5h-15" /></svg>
              </button>
            )}
            {right.map((item) => (
              <a
                key={item.name}
                href={item.href}
                className={`ccx-mobile-tabs__item${route.name === item.name ? ' is-active' : ''}`}
                data-testid={`mobile-tab-${item.name}`}
                aria-current={route.name === item.name ? 'page' : undefined}
              >
                <span className="ccx-mobile-tabs__icon">{item.icon}</span>
                <span>{item.label}</span>
              </a>
            ))}
          </>
        );
      })()}
    </nav>
    <ComposeConversationDialog
      open={composeOpen}
      initialBody={sharedBody ?? undefined}
      onOpenChange={(open) => { setComposeOpen(open); if (!open) setSharedBody(null); }}
    />
    </>
  );
}
