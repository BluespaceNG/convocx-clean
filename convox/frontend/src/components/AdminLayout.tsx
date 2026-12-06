import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useCommandPalette } from './CommandPalette';
import { useKeyboardShortcuts, formatShortcut } from '../hooks/useKeyboardShortcuts';

const adminNavItems = [
  { to: '/admin', label: 'Accounts', icon: 'home' },
  { to: '/admin/users', label: 'Users', icon: 'users' },
  { to: '/admin/teams', label: 'Teams', icon: 'radio' },
  { to: '/admin/settings', label: 'Settings', icon: 'settings' },
];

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

function AdminIcon({ name }: { name: string }) {
  const paths: Record<string, JSX.Element> = {
    home: <><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></>,
    users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
    radio: <><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></>,
    arrowLeft: <><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></>,
  };
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {paths[name] || paths.home}
    </svg>
  );
}

export function AdminLayout() {
  const { account } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const navigate = useNavigate();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const online = useOnlineStatus();

  const handleLogout = () => {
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
      { id: 'admin-dashboard', label: 'Admin Dashboard', shortcut: 'g a', group: 'navigation', action: () => { navigate('/admin'); } },
      { id: 'admin-users', label: 'Manage Users', shortcut: 'g u', group: 'navigation', action: () => { navigate('/admin/users'); } },
      { id: 'admin-teams', label: 'Manage Teams', shortcut: 'g m', group: 'navigation', action: () => { navigate('/admin/teams'); } },
      { id: 'admin-settings', label: 'Platform Settings', shortcut: 'g s', group: 'navigation', action: () => { navigate('/admin/settings'); } },
      { id: 'nav-back', label: 'Back to App', group: 'navigation', action: () => { navigate('/dashboard'); } },
      { id: 'act-logout', label: 'Log out', group: 'actions', action: handleLogout },
    ]);
  }, [registerItems, navigate, handleLogout]);

  const sidebarContent = (
    <>
      <div style={{
        height: '56px',
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-3)',
        padding: '0 var(--space-4)',
        borderBottom: '1px solid var(--border-subtle)',
      }}>
        {!isMobile && (
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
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
            aria-label="Toggle sidebar"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
            </svg>
          </button>
        )}
        {(sidebarOpen || isMobile) && (
          <span style={{
            fontSize: 'var(--text-base)',
            color: 'var(--text-primary)',
            whiteSpace: 'nowrap',
            letterSpacing: '-0.4px',
          }}>
            <span style={{ fontWeight: 'var(--font-weight-semibold)' }}>Convo</span>
            <span style={{ fontWeight: 'var(--font-weight-extrabold)', color: 'var(--color-primary-500)' }}>CX</span>
          </span>
        )}
      </div>

      <nav aria-label="Super admin navigation" style={{ flex: 1, padding: 'var(--space-2)' }}>
        {adminNavItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/admin'}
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
            <AdminIcon name={item.icon} />
            {sidebarOpen || isMobile ? item.label : null}
          </NavLink>
        ))}
      </nav>

      <div style={{
        padding: 'var(--space-2)',
        borderTop: '1px solid var(--border-subtle)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-1)',
      }}>
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 'var(--space-1)',
          padding: 'var(--space-1) var(--space-2)',
          borderRadius: 'var(--radius-md)',
          background: 'var(--interactive-primary-subtle)',
          border: '1px solid var(--interactive-primary)',
          color: 'var(--text-primary)',
          fontSize: 'var(--text-xs)',
          fontWeight: 'var(--font-weight-semibold)',
          whiteSpace: 'nowrap',
        }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
          </svg>
          {(sidebarOpen || isMobile) && <span>Super Admin</span>}
        </div>

        <NavLink
          to="/dashboard"
          onClick={handleNavClick}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            padding: 'var(--space-2) var(--space-3)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--text-secondary)',
            textDecoration: 'none',
            fontSize: 'var(--text-sm)',
            fontWeight: 'var(--font-weight-medium)',
            transition: 'color var(--duration-quick) var(--ease-standard)',
          }}
        >
          <AdminIcon name="arrowLeft" />
          {(sidebarOpen || isMobile) && <span>Back to App</span>}
        </NavLink>

        <button
          onClick={handleLogout}
          aria-label="Logout"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            padding: 'var(--space-2) var(--space-3)',
            borderRadius: 'var(--radius-md)',
            border: 'none',
            background: 'none',
            color: 'var(--status-danger-fg)',
            cursor: 'pointer',
            fontSize: 'var(--text-sm)',
            fontWeight: 'var(--font-weight-medium)',
            fontFamily: 'inherit',
            transition: 'opacity var(--duration-quick) var(--ease-standard)',
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>
          </svg>
          {(sidebarOpen || isMobile) && <span>Logout</span>}
        </button>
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

      <main id="main-content" style={{
        flex: 1,
        overflow: 'auto',
        display: 'flex',
        flexDirection: 'column',
      }}>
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
              aria-label="Open menu"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
              </svg>
            </button>
          )}
          {!isMobile && (
            <h1 style={{
              fontSize: 'var(--text-base)',
              fontWeight: 'var(--font-weight-semibold)',
              color: 'var(--text-primary)',
              margin: 0,
            }}>
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 'var(--space-2)',
                padding: 'var(--space-1) var(--space-2)',
                borderRadius: 'var(--radius-md)',
                background: 'var(--interactive-primary-subtle)',
                color: 'var(--text-primary)',
                fontSize: 'var(--text-xs)',
                fontWeight: 'var(--font-weight-semibold)',
              }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                </svg>
                Super Admin
              </span>
            </h1>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', marginLeft: 'auto' }}>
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
            <ThemeToggle />
            {account && (
              <span style={{
                fontSize: 'var(--text-xs)',
                color: 'var(--text-muted)',
                whiteSpace: 'nowrap',
              }}>
                {account.accountName}
              </span>
            )}
          </div>
        </header>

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
            You are offline. Data will sync when your connection is restored.
          </div>
        )}

        <div style={{
          flex: 1,
          overflow: 'auto',
          padding: isMobile ? 'var(--space-4)' : 'var(--space-8)',
          paddingBottom: isMobile ? 'calc(var(--space-4) + 64px)' : undefined,
        }}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
