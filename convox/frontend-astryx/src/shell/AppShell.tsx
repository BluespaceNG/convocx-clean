// ConvoCX app shell — post-login frame (CON-853, shell polish CON-853 v2).
// Single brand instance (logo + "ConvoCX" wordmark live in the sidebar header
// only), workspace switcher under the logo, theme toggle as an icon button at
// the top-right, and the signed-in identity behind a profile dropdown. Hash
// routing to the FR-12.5 pages. SEO: semantic landmarks + per-route titles.

import { useEffect, useMemo, useState } from 'react';
import {
  AppShell,
  TopNav,
  TopNavHeading,
  SideNav,
  SideNavSection,
  SideNavItem,
  MobileNav,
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
import { api } from '../inbox/api';
import { useHashRoute, routeByName, DEFAULT_ROUTE, type ShellRoute } from './router';
import { usePageMeta } from './usePageMeta';
import { visibleNavSections, isAdminRole } from './navigation';
import { pageFor } from './pages';
import './shell.css';

export interface ShellProps {
  mode: 'dark' | 'light';
  onToggleMode: () => void;
}

const strokeIcon = (children: React.ReactNode, size = 16) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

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

function PlusIcon() {
  return strokeIcon(<><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>);
}

function ChevronDownIcon() {
  return strokeIcon(<path d="M6 9l6 6 6-6" />, 14);
}

function CheckIcon() {
  return strokeIcon(<path d="M20 6L9 17l-5-5" />);
}

function CreditCardIcon() {
  return strokeIcon(<><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></>);
}

function SettingsIcon() {
  return strokeIcon(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1 1.51H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></>);
}

function HelpCircleIcon() {
  return strokeIcon(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><circle cx="12" cy="10" r="3" /></>);
}

function KeyIcon() {
  return strokeIcon(<><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" /></>);
}

function PlugIcon() {
  return strokeIcon(<><path d="M9 7v4a3 3 0 0 0 6 0V7" /><rect x="7" y="2" width="10" height="5" rx="1" /><path d="M12 12v3m0 0a5 5 0 0 1-5 5h-1a3 3 0 0 0-3 3" /></>);
}

function ShieldIcon() {
  return strokeIcon(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></>);
}

/** Open-conversation count for the Inbox nav badge (LibreDesk-style queue
 * counts). Best-effort: a failed fetch simply renders no badge. */
function useOpenConversationCount(): number | null {
  const { token } = useAuth();
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    if (!token) {
      setCount(null);
      return;
    }
    let cancelled = false;
    api
      .listConversations({ status: 'open' })
      .then((res) => {
        if (!cancelled) setCount(res.total);
      })
      .catch(() => {
        if (!cancelled) setCount(null);
      });
    return () => {
      cancelled = true;
    };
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
  const sections = useMemo(() => visibleNavSections(user?.role), [user?.role]);

  return (
    <>
      {sections.map((section) => (
        <SideNavSection key={section.title} title={section.title}>
          {section.items.map((item) => {
            const active = currentPath === item.href.replace(/^#/, '');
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

/** Workspace dropdown — AllPost topbar-left cell (Mixpost `sc` component):
 *  current workspace header, Settings, Subscription (Billing), Help Centre,
 *  divider, then the workspace list with "Add new workspace". */
function WorkspaceMenu({ onNavigate }: { onNavigate: (to: string) => void }) {
  const { user, createWorkspace } = useAuth();
  const wsName = user?.accountName || 'Workspace';
  const [open, setOpen] = useState(false);
  const [prompting, setPrompting] = useState(false);
  const [name, setName] = useState('');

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
        endContent: <ChevronDownIcon />,
      }}
    >
      <DropdownMenuItem label={`${wsName} — current`} icon={<CheckIcon />} isDisabled />
      <DropdownMenuDivider />
      <DropdownMenuItem label="Settings" icon={<SettingsIcon />} onClick={() => onNavigate('/settings')} data-testid="shell-menu-settings" />
      <DropdownMenuItem label="Subscription" icon={<CreditCardIcon />} onClick={() => onNavigate('/billing')} data-testid="shell-menu-billing" />
      <DropdownMenuItem label="Help Centre" icon={<HelpCircleIcon />} onClick={() => onNavigate('/help')} data-testid="shell-menu-help" />
      <DropdownMenuDivider />
      {prompting ? (
        <div className="ccx-shell__workspace-form" data-testid="shell-workspace-create">
          <TextInput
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
        <DropdownMenuItem label="Add new workspace" icon={<PlusIcon />} hasCloseOnSelect={false} onClick={() => setPrompting(true)} />
      )}
    </DropdownMenu>
  );
}

/** Profile dropdown — AllPost topbar-right (Mixpost `Profile` component):
 *  Integrations, My Settings, API, Sign Out; Admin Console for admins. */
function ProfileMenu({ onNavigate }: { onNavigate: (to: string) => void }) {
  const { user, logout } = useAuth();
  const name = user?.displayName || user?.email || 'Agent';
  const email = user?.email ?? '';
  const isAdmin = isAdminRole(user?.role);

  return (
    <DropdownMenu
      data-testid="shell-profile-menu"
      menuWidth={240}
      button={{
        label: name,
        icon: <Avatar name={name} size="sm" />,
        variant: 'ghost',
      }}
    >
      <DropdownMenuItem label="Integrations" icon={<PlugIcon />} onClick={() => onNavigate('/channels')} data-testid="shell-menu-integrations" />
      <DropdownMenuItem label="My Settings" icon={<SettingsIcon />} onClick={() => onNavigate('/settings')} data-testid="shell-menu-my-settings" />
      <DropdownMenuItem label="API" icon={<KeyIcon />} onClick={() => onNavigate('/api')} data-testid="shell-menu-api" />
      {isAdmin && (
        <DropdownMenuItem label="Admin Console" icon={<ShieldIcon />} onClick={() => onNavigate('/reports')} data-testid="shell-menu-admin" />
      )}
      <DropdownMenuDivider />
      <DropdownMenuItem label={email} isDisabled />
      <DropdownMenuItem label="Sign Out" variant="destructive" onClick={logout} />
    </DropdownMenu>
  );
}

export function Shell({ mode, onToggleMode }: ShellProps) {
  const { user } = useAuth();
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
  const adminOnly = ['teams', 'channels', 'templates', 'canned', 'labels', 'knowledge', 'csat', 'settings', 'billing'].includes(route.name);
  const isAdmin = isAdminRole(user?.role);
  if (adminOnly && !isAdmin) {
    route = routeByName(DEFAULT_ROUTE);
  }
  usePageMeta(route.title, route.description);

  // A role-gated nav item may be hidden for the current role; fall back to the
  // inbox route when the hash points at a hidden/unknown page.
  useEffect(() => {
    if (route.name === routeName) return;
    navigate(`#/${route.name}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeName, route.name]);

  const Page = pageFor(route.name);

  return (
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
              <ChatBubbleLogo size={20} />
              <WorkspaceMenu onNavigate={(to) => navigate(to)} />
            </div>
          }
          centerContent={<TopNavHeading heading={route.title} />}
          endContent={
            <>
              <ThemeToggle mode={mode} onToggleMode={onToggleMode} />
              <ProfileMenu onNavigate={(to) => navigate(to)} />
            </>
          }
        />
      }
      sideNav={
        <SideNav
          data-testid="shell-sidenav"
          topContent={<SideActions onNewConversation={() => navigate('#/inbox')} />}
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
            <SideActions onNewConversation={() => navigate('#/inbox')} />
            <NavContent currentPath={path} counts={counts} />
          </MobileNav>
        ),
      }}
    >
      <Page mode={mode} onToggleMode={onToggleMode} />
    </AppShell>
  );
}