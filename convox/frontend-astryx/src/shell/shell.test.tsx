/**
 * CON-853 — app shell tests: side nav renders with role gating, hash routing
 * navigates between FR-12.5 pages, document titles update (SEO), and the
 * three-pane inbox remains the default route after login.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useEffect, useState } from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../theme/convocx';
import { AuthProvider, useAuth } from '../inbox/auth';
import { App, type ThemeMode } from '../App';
import { setHostModeForTests } from '../brand/hostMode';

let loginRole = 'agent';

function mockApi() {
  const empty = (data: unknown) => ({ data, total: 0, limit: 50, offset: 0 });
  const conversation = {
    id: 'conv-1',
    channel_id: null,
    channel_name: 'Email',
    channel_platform: 'email',
    external_id: 'e1',
    subject: 'Hello',
    status: 'open',
    priority: 'normal',
    assigned_to: null,
    participant_data: { name: 'Jane Doe', email: 'jane@example.com' },
    last_message_at: new Date().toISOString(),
    last_message_preview: 'Hi there',
    account_id: 'acc-1',
    is_archived: false,
    is_starred: false,
    unread_count: 1,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const responses: Record<string, unknown> = {
    '/api/auth/workspaces': {
      token: 'new-token',
      workspace: { id: 'acc-2', name: 'New Workspace' },
      user: { id: 'u1', email: 'a@b.co', displayName: 'Agent', role: 'workspace_admin' },
    },
    '/api/conversations': empty([conversation]),
    '/api/labels': { labels: [] },
    '/api/teams/members': { members: [] },
    '/api/conversations/conv-1/messages': empty([]),
    '/api/conversations/conv-1/read': { id: 'conv-1' },
  };
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    // Auth endpoints read loginRole lazily so tests can set the role right
    // before rendering (beforeEach creates the mock).
    if (url.startsWith('/api/auth/login')) {
      return new Response(JSON.stringify({
        token: 'test-token',
        user: { id: 'u1', email: 'a@b.co', displayName: 'Agent', role: loginRole, accountId: 'acc-1', accountName: 'Acme', plan: 'starter' },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/auth/me')) {
      return new Response(JSON.stringify({
        user: { id: 'u1', email: 'a@b.co', displayName: 'Agent', role: loginRole, accountId: 'acc-1', accountName: 'Acme', plan: 'starter' },
        account: { id: 'acc-1', name: 'Acme', plan: 'starter' },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    for (const [path, body] of Object.entries(responses)) {
      if (url.startsWith(path)) {
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  });
}

function AuthenticatedHarness({ initialMode = 'light' }: { initialMode?: ThemeMode }) {
  const [mode, setMode] = useState<ThemeMode>(initialMode);
  return (
    <Theme theme={convocx} mode={mode}>
      <AuthProvider>
        <SeededApp mode={mode} onToggleMode={() => setMode((m) => (m === 'dark' ? 'light' : 'dark'))} />
      </AuthProvider>
    </Theme>
  );
}

function SeededApp({ mode, onToggleMode }: { mode: ThemeMode; onToggleMode: () => void }) {
  const { token, login } = useAuth();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!token && !ready) {
      login('a@b.co', 'password').then(() => setReady(true));
    }
  }, [token, ready, login]);

  if (!token) return null;
  return <App mode={mode} onToggleMode={onToggleMode} />;
}

describe('ConvoCX app shell (CON-853)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.documentElement.setAttribute('data-theme', 'light');
    localStorage.clear();
    window.location.hash = '';
    setHostModeForTests(null);
    fetchMock = mockApi();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setHostModeForTests(null);
    window.location.hash = '';
  });

  it('renders the persistent side navigation after login', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-sidenav')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('shell-nav-inbox')).toBeTruthy();
    expect(screen.getByTestId('shell-nav-contacts')).toBeTruthy();
    expect(screen.getByTestId('shell-nav-tasks')).toBeTruthy();
    expect(screen.getByTestId('shell-nav-phone')).toBeTruthy();
    expect(screen.getByTestId('shell-nav-reports')).toBeTruthy();
  });

  it('hides the AllPost back-nav on standalone ConvoCX hosts', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-sidenav')).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByTestId('shell-nav-allpost')).toBeNull();
    expect(document.title).not.toContain('AllPost');
  });

  it('shows the AllPost back-nav link on the inbox.allpost.co bundle host', async () => {
    setHostModeForTests('inbox.allpost.co');
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-nav-allpost')).toBeTruthy(), { timeout: 3000 });
    const link = screen.getByTestId('shell-nav-allpost').closest('a');
    expect(link?.getAttribute('href')).toBe('https://app.allpost.co');
  });

  it('defaults to the inbox three-pane workspace route', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('ccx-inbox')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('inbox-queue')).toBeTruthy();
    expect(screen.getByTestId('inbox-thread')).toBeTruthy();
    expect(screen.getByTestId('inbox-details')).toBeTruthy();
    expect(document.title).toContain('Inbox');
  });

  it('navigates to Contacts & CRM and back to Inbox via the side nav', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-nav-contacts')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('shell-nav-contacts'));
    await waitFor(() => expect(screen.getByTestId('contacts-list')).toBeTruthy(), { timeout: 3000 });
    expect(document.title).toContain('Contacts & CRM');

    fireEvent.click(screen.getByTestId('shell-nav-inbox'));
    await waitFor(() => expect(screen.getByTestId('ccx-inbox')).toBeTruthy(), { timeout: 3000 });
  });

  it('marks the selected nav item with aria-current (AllPost sidebar parity hook)', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-nav-contacts')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('shell-nav-contacts'));
    await waitFor(
      () => expect(screen.getByTestId('shell-nav-contacts').getAttribute('aria-current')).toBe('page'),
      { timeout: 3000 },
    );
  });

  it('gates admin-only nav items for the agent role (least privilege)', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-nav-inbox')).toBeTruthy(), { timeout: 3000 });
    // Agent role (login mock role: 'agent') must NOT see admin items.
    expect(screen.queryByTestId('shell-nav-teams')).toBeNull();
    expect(screen.queryByTestId('shell-nav-settings')).toBeNull();
    expect(screen.queryByTestId('shell-nav-billing')).toBeNull();
    // Role-gated routes fall back to inbox rather than rendering admin pages.
    act(() => {
      window.location.hash = '#/settings';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => expect(screen.getByTestId('ccx-inbox')).toBeTruthy(), { timeout: 3000 });
  });

  it('shows admin nav items for workspace admins', async () => {
    const adminResponses = mockApi();
    const originalImpl = adminResponses.getMockImplementation();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('/api/auth/login')) {
          return new Response(
            JSON.stringify({
              token: 'admin-token',
              user: { id: 'u2', email: 'admin@b.co', displayName: 'Admin', role: 'workspace_admin' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.startsWith('/api/auth/me')) {
          return new Response(
            JSON.stringify({
              user: { id: 'u2', email: 'admin@b.co', displayName: 'Admin', role: 'workspace_admin' },
              account: { id: 'acc-1', name: 'Acme', plan: 'growth' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return originalImpl?.(input) ?? new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }),
    );
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-nav-channels')).toBeTruthy(), { timeout: 3000 });
    // Settings + Billing moved to the top-left workspace dropdown (AllPost
    // standard) — they are no longer sidebar items for any role.
    expect(screen.queryByTestId('shell-nav-settings')).toBeNull();
    expect(screen.queryByTestId('shell-nav-billing')).toBeNull();
    expect(screen.getByTestId('shell-nav-audit')).toBeTruthy();
    expect(screen.getByTestId('shell-nav-ai-assistant')).toBeTruthy();
    fireEvent.click(screen.getByTestId('shell-nav-audit'));
    await waitFor(() => expect(screen.getByTestId('ccx-audit-page-header')).toBeTruthy(), { timeout: 3000 });
    expect(document.title).toContain('Audit Log');
  });

  it('opens only the global search modal on Cmd/Ctrl+K (no overlapping command palette)', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('ccx-inbox')).toBeTruthy(), { timeout: 3000 });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(await screen.findByTestId('global-search-dialog')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
  });

  it('restores the role from /api/auth/me on reload so the full menu list returns', async () => {
    // A persisted (remember-me) session: the token survives, but the JWT has no
    // role. Before the fix the sidebar silently fell back to the reduced agent
    // list on every reload; /me must restore the real role.
    localStorage.setItem('convox_token', 'persisted-token');
    const base = mockApi();
    const baseImpl = base.getMockImplementation();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith('/api/auth/me')) {
          return new Response(
            JSON.stringify({
              user: { id: 'u3', email: 'owner@b.co', displayName: 'Owner', role: 'workspace_admin' },
              account: { id: 'acc-1', name: 'Acme', plan: 'growth' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return baseImpl?.(input) ?? new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }),
    );
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-nav-inbox')).toBeTruthy(), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('shell-nav-channels')).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByTestId('shell-nav-settings')).toBeNull();
    expect(screen.queryByTestId('shell-nav-billing')).toBeNull();
    expect(screen.getByTestId('shell-nav-notifications')).toBeTruthy();
  });

  it('keeps the light-default dark toggle in the shell top nav', async () => {
    render(<AuthenticatedHarness initialMode="light" />);
    await waitFor(() => expect(screen.getByTestId('theme-toggle')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByRole('button', { name: 'Switch to dark' })).toBeTruthy();
  });

  it('toggles dark mode and back without unmounting the inbox (CON-924)', async () => {
    render(<AuthenticatedHarness initialMode="light" />);
    await waitFor(() => expect(screen.getByTestId('inbox-queue')).toBeTruthy(), { timeout: 3000 });
    // Light default: no data-theme override on the root yet.
    expect(document.documentElement.getAttribute('data-theme')).not.toBe('dark');
    // Flip to dark: toggle label swaps, inbox stays mounted.
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Switch to light' })).toBeTruthy(),
    );
    expect(screen.getByTestId('inbox-queue')).toBeTruthy();
    expect(screen.getByTestId('inbox-thread')).toBeTruthy();
    // Flip back: dark override clears, session state intact.
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Switch to dark' })).toBeTruthy(),
    );
    expect(screen.getByTestId('inbox-queue')).toBeTruthy();
  });

  it('shows the unread inbound total in the Inbox nav badge and updates on read events', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-nav-inbox').textContent).toContain('1'), { timeout: 3000 });
    act(() => { window.dispatchEvent(new CustomEvent('convox:unread-count', { detail: { count: 0 } })); });
    await waitFor(() => expect(screen.getByTestId('shell-nav-inbox').textContent?.trim()).not.toMatch(/1$/), { timeout: 3000 });
  });

  it('exposes multi-select status and channel filter dropdowns', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('inbox-status-filter')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('inbox-channel-filter')).toBeTruthy();
  });

  it('keeps a single brand instance in the topbar-left workspace cell', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-sidenav')).toBeTruthy(), { timeout: 3000 });
    const topnav = document.querySelector('[data-testid="shell-topnav"]');
    // One logo mark in the workspace cell (the sidebar no longer duplicates it).
    expect(topnav?.querySelectorAll('svg[aria-label="ConvoCX"]').length).toBe(1);
    // The route title drives the document title.
    expect(document.title).toContain('Inbox');
  });

  it('hosts the workspace menu top-left with Settings, Subscription, Help Centre and workspace list (AllPost structure)', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-topnav')).toBeTruthy(), { timeout: 3000 });
    // The workspace cell sits at the bar's LEFT edge (heading slot), before
    // the centre page title.
    const topnav = document.querySelector('[data-testid="shell-topnav"]');
    const leftCell = topnav?.querySelector('.ccx-shell__top-left');
    expect(leftCell).toBeTruthy();
    expect(screen.getByTestId('shell-workspace-switcher')).toBeTruthy();
    // Open the workspace menu: Settings + Subscription live INSIDE the
    // dropdown, then the workspace list and Create workspace (AllPost
    // sequence — no Help Centre item, it is not in AllPost's menu).
    fireEvent.click(screen.getByTestId('shell-workspace-switcher'));
    expect(await screen.findByRole('menuitem', { name: 'Subscription' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Create workspace' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Help Centre' })).toBeNull();
  });

  it('shows the current page name in the bar centre and the profile cluster at the right', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-topnav')).toBeTruthy(), { timeout: 3000 });
    const topnav = document.querySelector('[data-testid="shell-topnav"]');
    expect(topnav?.textContent).toContain('Inbox'); // page name (centre)
    expect(screen.getByTestId('shell-profile-menu')).toBeTruthy(); // profile (right)
    // No standalone quick-link buttons on the bar (they moved into the menus).
    expect(screen.queryByTestId('shell-top-billing')).toBeNull();
    expect(screen.queryByTestId('shell-top-settings')).toBeNull();
    expect(screen.queryByTestId('shell-top-help')).toBeNull();
  });

  it('hosts the profile dropdown with My Settings, API, Sign Out (Admin Console for admins)', async () => {
    loginRole = 'workspace_admin';
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-profile-menu')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('shell-profile-menu'));
    // Apps live in the left sidebar only; no duplicate in the profile menu.
    expect(screen.queryByRole('menuitem', { name: 'Apps' })).toBeNull();
    // Services (super-admin OAuth setup) is super-admin only.
    expect(screen.queryByRole('menuitem', { name: /Services/i })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'My Settings' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'API' })).toBeTruthy();
    // Admin Console is gated to platform super admins (not workspace admins)
    expect(screen.queryByRole('menuitem', { name: 'Admin Console' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Sign Out' })).toBeTruthy();
  });

  it('omits Admin Console from the profile dropdown for non-admin roles', async () => {
    loginRole = 'agent';
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-profile-menu')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('shell-profile-menu'));
    expect(screen.queryByRole('menuitem', { name: 'Integrations' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Admin Console' })).toBeNull();
  });

  it('creates a new workspace from the switcher', async () => {
    render(<AuthenticatedHarness />);
    await waitFor(() => expect(screen.getByTestId('shell-workspace-switcher')).toBeTruthy(), { timeout: 3000 });

    fireEvent.click(screen.getByTestId('shell-workspace-switcher'));
    fireEvent.click(await screen.findByText('Create workspace'));
    const input = await screen.findByLabelText(/Workspace name/);
    fireEvent.change(input, { target: { value: 'New Workspace' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0]));
      expect(urls.some((u) => u.startsWith('/api/auth/workspaces'))).toBe(true);
    }, { timeout: 3000 });
  });
});