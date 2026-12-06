import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { PlanBadge } from './PlanBadge';
import { TrialBanner } from './TrialBanner';
import { useAuth } from '../context/AuthContext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useCommandPalette } from './CommandPalette';
import { useKeyboardShortcuts, formatShortcut } from '../hooks/useKeyboardShortcuts';

function useTheme() {
  const [theme, setThemeState] = useState(() => {
    if (typeof window === 'undefined') return 'light';
    return document.documentElement.getAttribute('data-theme') || 'light';
  });

  const setTheme = useCallback((t: string) => {
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('convocx-theme', t);
    setThemeState(t);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  return { theme, toggleTheme };
}

function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button
      onClick={toggleTheme}
      aria-label="Toggle theme"
      style={{
        background: 'none',
        border: 'none',
        cursor: 'pointer',
        color: 'var(--text-secondary)',
        padding: 'var(--space-2)',
        borderRadius: 'var(--radius-md)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: '36px',
        minHeight: '36px',
      }}
    >
      {theme === 'dark' ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
        </svg>
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/>
        </svg>
      )}
    </button>
  );
}

const navItems = [
  { to: '/dashboard', label: 'Dashboard', icon: 'home' },
  { to: '/inbox', label: 'Inbox', icon: 'message' },
  { to: '/channels', label: 'Channels', icon: 'radio' },
  { to: '/team', label: 'Team', icon: 'users' },
  { to: '/billing', label: 'Billing', icon: 'settings' },
];

function NavIcon({ name }: { name: string }) {
  const paths: Record<string, JSX.Element> = {
    home: <><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></>,
    message: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>,
    dollar: <><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></>,
    users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
    radio: <><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/></>,
  };
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

export function Layout() {
  const { token, logout, account } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const online = useOnlineStatus();

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  const handleNavClick = useCallback(() => {
    setMobileMenuOpen(false);
  }, []);

  const { open: openPalette, registerItems } = useCommandPalette();

  const shortcutList = useMemo(() => [
    { key: 'k', metaKey: true, handler: openPalette, description: 'Open command palette' },
    { key: 'b', metaKey: true, handler: () => setSidebarOpen((p) => !p), description: 'Toggle sidebar' },
    { key: 'Escape', handler: () => setMobileMenuOpen(false), description: 'Close menus' },
  ], [openPalette]);

  useKeyboardShortcuts(shortcutList);

  useEffect(() => {
    return registerItems([
      { id: 'nav-dashboard', label: 'Go to Dashboard', shortcut: 'g d', group: 'navigation', action: () => { navigate('/dashboard'); } },
      { id: 'nav-inbox', label: 'Go to Inbox', shortcut: 'g i', group: 'navigation', action: () => { navigate('/inbox'); } },
      { id: 'nav-channels', label: 'Go to Channels', shortcut: 'g c', group: 'navigation', action: () => { navigate('/channels'); } },
      { id: 'nav-team', label: 'Go to Team', shortcut: 'g t', group: 'navigation', action: () => { navigate('/team'); } },
      { id: 'nav-billing', label: 'Go to Billing', shortcut: 'g b', group: 'navigation', action: () => { navigate('/billing'); } },
      { id: 'nav-pricing', label: 'View Pricing', group: 'navigation', action: () => { navigate('/pricing'); } },
      { id: 'act-logout', label: 'Log out', group: 'actions', action: handleLogout },
      { id: 'act-theme', label: 'Toggle theme', group: 'actions', action: () => { const t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'; document.documentElement.setAttribute('data-theme', t); localStorage.setItem('convocx-theme', t); } },
    ]);
  }, [registerItems, navigate, handleLogout]);

  const sidebarContent = (
    <>
      {/* Logo */}
      <div style={{
        height: '56px',
        display: 'flex',
        alignItems: 'center',
        padding: '0 var(--space-4)',
        borderBottom: '1px solid var(--border-subtle)',
        gap: 'var(--space-3)',
      }}>
        {!isMobile && (
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            aria-label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              padding: 'var(--space-3)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
            </svg>
          </button>
        )}
        {(sidebarOpen || isMobile) && (
          <span style={{
            fontSize: 'var(--text-lg)',
            color: 'var(--text-primary)',
            whiteSpace: 'nowrap',
            letterSpacing: '-0.4px',
          }}>
            <span style={{ fontWeight: 'var(--font-weight-semibold)' }}>Convo</span>
            <span style={{ fontWeight: 'var(--font-weight-extrabold)', color: 'var(--color-primary-500)' }}>CX</span>
          </span>
        )}
      </div>

      {/* Nav */}
      <nav style={{ flex: 1, padding: 'var(--space-2)' }}>
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={handleNavClick}
            style={({ isActive }) => ({
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-3)',
              padding: 'var(--space-2) var(--space-3)',
              borderRadius: 'var(--radius-md)',
              color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
              background: isActive ? 'var(--interactive-primary-subtle)' : 'transparent',
              textDecoration: 'none',
              fontSize: 'var(--text-sm)',
              fontWeight: isActive ? 'var(--font-weight-semibold)' : 'var(--font-weight-regular)',
              transition: 'background var(--duration-quick) var(--ease-standard)',
              whiteSpace: 'nowrap',
            })}
          >
            <NavIcon name={item.icon} />
            {sidebarOpen || isMobile ? item.label : null}
          </NavLink>
        ))}
      </nav>

      {/* User area */}
      <div style={{
        padding: 'var(--space-3)',
        borderTop: '1px solid var(--border-subtle)',
      }}>
        {token && account ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
            {(sidebarOpen || isMobile) && (
              <>
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', fontWeight: 'var(--font-weight-medium)' }}>
                  {account.accountName}
                </span>
                <PlanBadge />
              </>
            )}
            <button
              onClick={handleLogout}
              aria-label="Logout"
              style={{
                background: 'none',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-md)',
                padding: 'var(--space-1) var(--space-3)',
                cursor: 'pointer',
                fontSize: 'var(--text-xs)',
              }}
            >
              Logout
            </button>
          </div>
        ) : (
          (sidebarOpen || isMobile) && (
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-2)',
            }}>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                Not signed in
              </span>
              <NavLink
                to="/register"
                onClick={handleNavClick}
                style={{
                  display: 'block',
                  textAlign: 'center',
                  padding: 'var(--space-2) var(--space-3)',
                  background: 'var(--interactive-primary)',
                  color: 'var(--text-on-primary)',
                  borderRadius: 'var(--radius-md)',
                  textDecoration: 'none',
                  fontSize: 'var(--text-sm)',
                  fontWeight: 'var(--font-weight-semibold)',
                }}
              >
                Get Started
              </NavLink>
            </div>
          )
        )}
      </div>
    </>
  );

  return (
    <div style={{
      display: 'flex',
      height: '100vh',
      background: 'var(--bg-canvas)',
      color: 'var(--text-primary)',
      fontFamily: 'var(--font-sans)',
    }}>
      <a href="#main-content" className="skip-to-content" style={{ zIndex: 'var(--z-tooltip)' as any }}>Skip to content</a>

      {/* Desktop Sidebar */}
      {!isMobile && (
        <aside style={{
          width: sidebarOpen ? 'var(--sidebar-width)' : '56px',
          background: 'var(--bg-surface)',
          borderRight: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          transition: 'width var(--duration-quick) var(--ease-standard)',
          overflow: 'hidden',
          flexShrink: 0,
        }}>
          {sidebarContent}
        </aside>
      )}

      {/* Mobile overlay */}
      {isMobile && mobileMenuOpen && (
        <>
          <div
            onClick={() => setMobileMenuOpen(false)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'var(--bg-overlay)',
              zIndex: 'var(--z-overlay)',
            }}
          />
          <aside style={{
            position: 'fixed',
            top: 0,
            left: 0,
            bottom: 0,
            width: 'var(--sidebar-width)',
            background: 'var(--bg-surface)',
            borderRight: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            zIndex: 'var(--z-modal)',
          }}>
            {sidebarContent}
          </aside>
        </>
      )}

      {/* Main */}
      <main id="main-content" style={{
        flex: 1,
        overflow: 'auto',
        display: 'flex',
        flexDirection: 'column',
      }}>
        {/* Header */}
        <header style={{
          height: '56px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: isMobile ? 'space-between' : 'flex-end',
          padding: isMobile ? '0 var(--space-4)' : '0 var(--space-6)',
          borderBottom: '1px solid var(--border-default)',
          gap: 'var(--space-4)',
          flexShrink: 0,
        }}>
          {isMobile && (
            <button
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                padding: 'var(--space-3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
              </svg>
            </button>
          )}
          <ThemeToggle />
          <button
            onClick={openPalette}
            aria-label="Search (⌘K)"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              background: 'var(--bg-surface-sunken)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
              padding: 'var(--space-1) var(--space-3)',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              fontSize: 'var(--text-sm)',
              fontFamily: 'inherit',
              minHeight: '32px',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            <span style={{ whiteSpace: 'nowrap' }}>Search...</span>
            <kbd style={{
              fontSize: 'var(--text-xs)',
              background: 'var(--bg-surface)',
              borderRadius: 'var(--radius-sm)',
              padding: '1px var(--space-2)',
              border: '1px solid var(--border-default)',
              fontFamily: 'var(--font-mono)',
              lineHeight: 1,
            }}>
              {formatShortcut('K', true)}
            </kbd>
          </button>
          {token && <PlanBadge />}
        </header>

        {/* Trial Banner */}
        <TrialBanner />

        {/* Offline Banner */}
        {!online && (
          <div role="status" aria-live="polite" style={{
            padding: 'var(--space-2) var(--space-4)',
            background: 'var(--status-warning-bg)',
            borderBottom: '1px solid var(--color-warning-100)',
            color: 'var(--status-warning-fg)',
            fontSize: 'var(--text-xs)',
            textAlign: 'center',
            flexShrink: 0,
          }}>
            You are offline. Messages and updates will sync when your connection is restored.
          </div>
        )}

        {/* Content */}
        <div style={{
          flex: 1,
          overflow: 'auto',
          padding: isMobile ? 'var(--space-4)' : 'var(--space-8)',
          paddingBottom: isMobile ? 'calc(var(--space-4) + 64px)' : undefined,
        }}>
          <Outlet />
        </div>

        {/* Mobile bottom tab bar */}
        {isMobile && (
          <nav style={{
            position: 'fixed',
            bottom: 0,
            left: 0,
            right: 0,
            height: '64px',
            background: 'var(--bg-surface)',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-around',
            zIndex: 'var(--z-sticky)',
            paddingBottom: 'env(safe-area-inset-bottom)',
          }}>
            {navItems.map((item) => {
              const isActive = location.pathname === item.to || location.pathname.startsWith(item.to + '/');
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '2px',
                    padding: 'var(--space-1) var(--space-2)',
                    color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                    textDecoration: 'none',
                    fontSize: '10px',
                    fontWeight: isActive ? 'var(--font-weight-semibold)' : 'var(--font-weight-regular)',
                    minWidth: '48px',
                  }}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    {item.icon === 'home' ? <><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></> :
                     item.icon === 'message' ? <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/> :
                     item.icon === 'radio' ? <><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/></> :
                     item.icon === 'users' ? <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></> :
                     <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></>}
                  </svg>
                  {item.label}
                </NavLink>
              );
            })}
          </nav>
        )}
      </main>
    </div>
  );
}
