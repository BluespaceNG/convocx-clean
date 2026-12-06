import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { TrialBanner } from './TrialBanner';
import { useAuth } from '../context/AuthContext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useCommandPalette } from './CommandPalette';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';

export function useTheme() {
  const [theme, setThemeState] = useState(() => {
    if (typeof window === 'undefined') return 'light';
    return document.documentElement.getAttribute('data-theme') || 'light';
  });

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('convocx-theme', next);
      return next;
    });
  }, []);

  return { theme, toggleTheme };
}

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button className="theme-toggle" aria-label="Toggle dark mode" aria-pressed={theme === 'dark'} onClick={toggleTheme}>
      <svg className="icon-sun" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
      </svg>
      <svg className="icon-moon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
      </svg>
    </button>
  );
}

const NAV_ICONS: Record<string, JSX.Element> = {
  inbox: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>,
  contacts: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
  channels: <><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></>,
  team: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
  analytics: <><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></>,
  reports: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82.33l.06.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></>,
  profile: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></>,
  billing: <><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></>,
};

function NavIcon({ name }: { name: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {NAV_ICONS[name]}
    </svg>
  );
}

const NAV_SECTIONS: { title: string; items: { to: string; label: string; icon: string }[] }[] = [
  {
    title: 'Workspace',
    items: [
      { to: '/inbox', label: 'Inbox', icon: 'inbox' },
      { to: '/contacts', label: 'Contacts', icon: 'contacts' },
      { to: '/channels', label: 'Channels', icon: 'channels' },
      { to: '/team', label: 'Team', icon: 'team' },
    ],
  },
  {
    title: 'Insights',
    items: [
      { to: '/analytics', label: 'Analytics', icon: 'analytics' },
      { to: '/reports', label: 'Reports', icon: 'reports' },
    ],
  },
  {
    title: 'Account',
    items: [
      { to: '/settings', label: 'Settings', icon: 'settings' },
      { to: '/profile', label: 'Profile', icon: 'profile' },
      { to: '/billing', label: 'Billing', icon: 'billing' },
    ],
  },
];

function initialsFromEmail(email: string): string {
  const name = email.split('@')[0] || '';
  const parts = name.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (name.slice(0, 2) || '??').toUpperCase();
}

function planLabel(tier?: string | null): string {
  if (!tier) return 'Free Plan';
  return `${tier.charAt(0).toUpperCase()}${tier.slice(1)} Plan`;
}

export function AppShell() {
  const { token, logout, account, roleLabel, impersonatedBy } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const navigate = useNavigate();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const online = useOnlineStatus();
  const switcherRef = useRef<HTMLDivElement>(null);

  const handleLogout = useCallback(() => {
    logout();
    navigate('/login');
  }, [logout, navigate]);

  const closeMobileMenu = useCallback(() => setMobileMenuOpen(false), []);

  const { open: openPalette, registerItems } = useCommandPalette();

  const shortcutList = useMemo(() => [
    { key: 'k', metaKey: true, handler: openPalette, description: 'Open command palette' },
    { key: 'Escape', handler: () => { setMobileMenuOpen(false); setSwitcherOpen(false); }, description: 'Close menus' },
  ], [openPalette]);

  useKeyboardShortcuts(shortcutList);

  useEffect(() => {
    return registerItems([
      { id: 'nav-inbox', label: 'Go to Inbox', shortcut: 'g i', group: 'navigation', action: () => { navigate('/inbox'); } },
      { id: 'nav-contacts', label: 'Go to Contacts', shortcut: 'g c', group: 'navigation', action: () => { navigate('/contacts'); } },
      { id: 'nav-channels', label: 'Go to Channels', shortcut: 'g h', group: 'navigation', action: () => { navigate('/channels'); } },
      { id: 'nav-team', label: 'Go to Team', shortcut: 'g t', group: 'navigation', action: () => { navigate('/team'); } },
      { id: 'nav-analytics', label: 'Go to Analytics', shortcut: 'g a', group: 'navigation', action: () => { navigate('/analytics'); } },
      { id: 'nav-reports', label: 'Go to Reports', shortcut: 'g r', group: 'navigation', action: () => { navigate('/reports'); } },
      { id: 'nav-settings', label: 'Go to Settings', shortcut: 'g s', group: 'navigation', action: () => { navigate('/settings'); } },
      { id: 'nav-profile', label: 'Go to Profile', shortcut: 'g p', group: 'navigation', action: () => { navigate('/profile'); } },
      { id: 'nav-billing', label: 'Go to Billing', shortcut: 'g b', group: 'navigation', action: () => { navigate('/billing'); } },
      { id: 'act-logout', label: 'Log out', group: 'actions', action: handleLogout },
    ]);
  }, [registerItems, navigate, handleLogout]);

  // Close workspace switcher on outside click
  useEffect(() => {
    if (!switcherOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [switcherOpen]);

  // Close drawer when switching to desktop
  useEffect(() => {
    if (!isMobile) setMobileMenuOpen(false);
  }, [isMobile]);

  const accountName = account?.accountName ?? 'ConvoCX Workspace';
  const userEmail = account?.userEmail ?? '';

  const sidebar = (
    <nav className={`sidebar${mobileMenuOpen ? ' open' : ''}`} role="navigation" aria-label="Main navigation">
      <div className="switcher" ref={switcherRef}>
        <button
          className="switcher-trigger"
          aria-haspopup="true"
          aria-expanded={switcherOpen}
          onClick={() => setSwitcherOpen((v) => !v)}
        >
          <div className="switcher-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" aria-hidden="true">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
            </svg>
          </div>
          <div className="switcher-info">
            <div className="switcher-name">{accountName}</div>
            <div className="switcher-plan">{planLabel(account?.plan?.tier)}</div>
          </div>
          <svg className={`switcher-chevron${switcherOpen ? ' open' : ''}`} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </button>
        <div className={`workspace-dropdown${switcherOpen ? ' show' : ''}`} role="menu">
          <div className="workspace-item" role="menuitem" tabIndex={0}>
            <span className="ws-icon" style={{ background: 'var(--interactive-primary)' }}>{initialsFromEmail(accountName)}</span>
            {accountName}
            <svg className="ws-check" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
            <span className="ws-active-badge">Active</span>
          </div>
          <div className="ws-divider" />
          <div className="ws-create" role="menuitem" tabIndex={0} onClick={() => { setSwitcherOpen(false); navigate('/settings'); }} onKeyDown={(e) => { if (e.key === 'Enter') { setSwitcherOpen(false); navigate('/settings'); } }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Workspace settings
          </div>
        </div>
      </div>

      {NAV_SECTIONS.map((section) => (
        <div className="nav-section" key={section.title}>
          <div className="nav-section-title">{section.title}</div>
          {section.items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={closeMobileMenu}
              className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
            >
              <NavIcon name={item.icon} />
              {item.label}
            </NavLink>
          ))}
        </div>
      ))}

      <div className="user-tile">
        <div className="user-avatar" aria-hidden="true">{userEmail ? initialsFromEmail(userEmail) : '??'}</div>
        <div className="user-info">
          <div className="user-name">{userEmail || 'Not signed in'}</div>
          <div className="user-role">{token ? (roleLabel ?? planLabel(account?.plan?.tier)) : 'Guest'}</div>
        </div>
        {token && (
          <button className="icon-btn" aria-label="Log out" onClick={handleLogout}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>
            </svg>
          </button>
        )}
      </div>
    </nav>
  );

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-to-content">Skip to content</a>
      <ThemeToggle />
      {sidebar}
      {isMobile && mobileMenuOpen && (
        <button className="sidebar-scrim" aria-label="Close menu" onClick={closeMobileMenu} tabIndex={-1} />
      )}
      <div className="app-main">
        {isMobile && (
          <div className="mobile-topbar">
            <button className="icon-btn" aria-label="Open menu" onClick={() => setMobileMenuOpen(true)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
              </svg>
            </button>
            <span className="brand-wordmark">
              <span style={{ fontWeight: 'var(--font-weight-semibold)' }}>Convo</span>
              <span style={{ fontWeight: 'var(--font-weight-extrabold)', color: 'var(--color-primary-500)' }}>CX</span>
            </span>
          </div>
        )}
        <TrialBanner />
        {impersonatedBy && (
          <div role="status" aria-live="polite" style={{
            padding: 'var(--space-2) var(--space-4)',
            background: 'var(--status-warning-bg)',
            borderBottom: '1px solid var(--border-default)',
            color: 'var(--status-warning-fg)',
            fontSize: 'var(--text-sm)',
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
          }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
            </svg>
            You are viewing this workspace as {userEmail || 'the impersonated user'} (support mode).
          </div>
        )}
        {!online && (
          <div role="status" aria-live="polite" style={{
            padding: 'var(--space-2) var(--space-4)',
            background: 'var(--status-warning-bg)',
            borderBottom: '1px solid var(--border-default)',
            color: 'var(--status-warning-fg)',
            fontSize: 'var(--text-xs)',
            textAlign: 'center',
            flexShrink: 0,
          }}>
            You are offline. Messages and updates will sync when your connection is restored.
          </div>
        )}
        <main id="main-content" className="app-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
