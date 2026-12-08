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

// Icons — the exact Heroicons (v2, 24 outline, stroke 1.5) AllPost ships.
// Mixpost renders these at 20px (size-5) in nav items and menus with
// text-fg-neutral-secondary; the separator slash is Mixpost's own mark.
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

function ChevronUpDownIcon() {
  return strokeIcon(<path d="M8.25 15 12 18.75 15.75 15m-7.5-6L12 5.25 15.75 9" />, 16);
}

function PlusIcon() {
  return strokeIcon(<path d="M12 4.5v15m7.5-7.5h-15" />);
}


function CheckIcon() {
  return strokeIcon(<path d="M4.5 12.75l6 6 9-13.5" />);
}

function CreditCardIcon() {
  return strokeIcon(<path d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 0 0 2.25-2.25V6.75A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25v10.5A2.25 2.25 0 0 0 4.5 19.5Z" />);
}

function CogIcon() {
  return strokeIcon(<><path d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" /><path d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" /></>);
}

function HelpCircleIcon() {
  return strokeIcon(<path d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z" />);
}

function UserCircleIcon() {
  return strokeIcon(<path d="M17.982 18.725A7.488 7.488 0 0 0 12 15.75a7.488 7.488 0 0 0-5.982 2.975m11.963 0a9 9 0 1 0-11.963 0m11.963 0A8.966 8.966 0 0 1 12 21a8.966 8.966 0 0 1-5.982-2.275M15 9.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />);
}

function KeyIcon() {
  return strokeIcon(<path d="M15.75 5.25a3 3 0 0 1 3 3m3 0a6 6 0 0 1-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1 1 21.75 8.25Z" />);
}

function PuzzleIcon() {
  return strokeIcon(<path d="M14.25 6.087c0-.355.186-.676.401-.959.221-.29.349-.634.349-1.003 0-1.036-1.007-1.875-2.25-1.875s-2.25.84-2.25 1.875c0 .369.128.713.349 1.003.215.283.401.604.401.959v0a.64.64 0 0 1-.657.643 48.39 48.39 0 0 1-4.163-.3c.186 1.613.293 3.25.315 4.907a.656.656 0 0 1-.658.663v0c-.355 0-.676-.186-.959-.401a1.647 1.647 0 0 0-1.003-.349c-1.036 0-1.875 1.007-1.875 2.25s.84 2.25 1.875 2.25c.369 0 .713-.128 1.003-.349.283-.215.604-.401.959-.401v0c.31 0 .555.26.532.57a48.039 48.039 0 0 1-.642 5.056c1.518.19 3.058.309 4.616.354a.64.64 0 0 0 .657-.643v0c0-.355-.186-.676-.401-.959a1.647 1.647 0 0 1-.349-1.003c0-1.035 1.008-1.875 2.25-1.875 1.243 0 2.25.84 2.25 1.875 0 .369-.128.713-.349 1.003-.215.283-.4.604-.4.959v0c0 .333.277.599.61.58a48.1 48.1 0 0 0 5.427-.63 48.05 48.05 0 0 0 .582-4.717.532.532 0 0 0-.533-.57v0c-.355 0-.676.186-.959.401-.29.221-.634.349-1.003.349-1.035 0-1.875-1.007-1.875-2.25s.84-2.25 1.875-2.25c.37 0 .713.128 1.003.349.283.215.604.401.96.401v0a.656.656 0 0 0 .658-.663 48.422 48.422 0 0 0-.37-5.36c-1.886.342-3.81.574-5.766.689a.578.578 0 0 1-.61-.58v0Z" />);
}

function ShieldCheckIcon() {
  return strokeIcon(<path d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z" />);
}

function SignOutIcon() {
  return strokeIcon(<path d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3 0 3-3m0 0-3-3m3 3H9" />);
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

/** Workspace menu — AllPost topbar-left (Mixpost `sc` menu, sequence and
 *  icons from the vendor bundle): Settings, Subscription, Help Centre,
 *  then the workspace list with "Add new workspace". */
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
        endContent: <ChevronUpDownIcon />,
      }}
    >
      <DropdownMenuItem label={`${wsName} — current`} icon={<CheckIcon />} isDisabled />
      <DropdownMenuDivider />
      <DropdownMenuItem label="Settings" icon={<CogIcon />} onClick={() => onNavigate('/settings')} data-testid="shell-menu-settings" />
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

/** Profile menu — AllPost topbar-right (Mixpost `Profile` component
 *  sequence): My Settings, API, Integrations, then Admin Console (admins)
 *  and Sign Out. The trigger is [chevron-up-down][avatar] — no name text,
 *  chevron on the LEFT of the picture. */
function ProfileMenu({ onNavigate }: { onNavigate: (to: string) => void }) {
  const { user, logout } = useAuth();
  const name = user?.displayName || user?.email || 'Agent';
  const isAdmin = isAdminRole(user?.role);

  return (
    <DropdownMenu
      data-testid="shell-profile-menu"
      menuWidth={240}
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
      <DropdownMenuItem label="My Settings" icon={<UserCircleIcon />} onClick={() => onNavigate('/settings')} data-testid="shell-menu-my-settings" />
      <DropdownMenuItem label="API" icon={<KeyIcon />} onClick={() => onNavigate('/api')} data-testid="shell-menu-api" />
      <DropdownMenuItem label="Integrations" icon={<PuzzleIcon />} onClick={() => onNavigate('/channels')} data-testid="shell-menu-integrations" />
      {isAdmin && (
        <DropdownMenuItem label="Admin Console" icon={<ShieldCheckIcon />} onClick={() => onNavigate('/reports')} data-testid="shell-menu-admin" />
      )}
      <DropdownMenuDivider />
      <DropdownMenuItem label="Sign Out" variant="destructive" icon={<SignOutIcon />} onClick={logout} />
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
              <SlashSeparatorIcon />
              <WorkspaceMenu onNavigate={(to) => navigate(to)} />
            </div>
          }
          startContent={<span className="ccx-shell__page-title">{route.title}</span>}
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