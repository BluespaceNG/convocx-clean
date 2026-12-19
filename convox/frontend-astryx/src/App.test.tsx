/**
 * CON-845 — smoke tests: the convocx theme registers, the app gates on auth
 * (LoginGate without a session, InboxPage with a token), and the theme boots
 * light-first (PRD D8) with a working dark opt-in toggle.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useEffect, useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx, CONVOX_DEFAULT_THEME_MODE, registerConvocxTheme } from './theme/convocx';
import { AuthProvider, useAuth } from './inbox/auth';
import { App, type ThemeMode } from './App';
import { setHostModeForTests } from './brand/hostMode';

// Mock the fetch layer so the inbox renders deterministically in jsdom.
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
    '/api/auth/login': { token: 'test-token', user: { id: 'u1', email: 'a@b.co', displayName: 'Agent' } },
    '/api/conversations': empty([conversation]),
    '/api/labels': { labels: [] },
    '/api/teams/members': { members: [] },
    '/api/conversations/conv-1/messages': empty([]),
    '/api/conversations/conv-1/read': { id: 'conv-1' },
    '/api/contacts/for-conversation/conv-1': {
      contact: { id: 'ct-1', name: 'Jane Doe', email: 'jane@example.com', phone: null, channels: ['email'], identities: 1, conversations: 1, last_activity_at: new Date().toISOString() },
      identities: [{ channel_id: null, source_id: 'jane@example.com', provider: 'email', channel_name: 'Email', channel_platform: 'email' }],
      conversations: [{ id: 'conv-1', subject: 'Hello', channel_name: 'Email', channel_platform: 'email', last_message_at: new Date().toISOString(), status: 'open' }],
      notes: [],
    },
    '/api/macros': { macros: [] },
  };
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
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

function AuthenticatedHarness({ initialMode = CONVOX_DEFAULT_THEME_MODE }: { initialMode?: ThemeMode }) {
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

describe('ConvoCX Astryx app (CON-845)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.documentElement.setAttribute('data-theme', 'light');
    localStorage.clear();
    setHostModeForTests(null);
    fetchMock = mockApi();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setHostModeForTests(null);
  });

  it('defaults to light mode per PRD D8', () => {
    expect(CONVOX_DEFAULT_THEME_MODE).toBe('light');
  });

  it('registers the convocx theme under its stable name', () => {
    registerConvocxTheme();
    registerConvocxTheme();
    expect(convocx.name).toBe('convocx');
    expect(convocx.tokens['--color-accent']).toBeTruthy();
  });

  it('gates on auth: shows the login view when there is no session', () => {
    render(
      <Theme theme={convocx} mode="light">
        <AuthProvider>
          <App mode="light" onToggleMode={() => {}} />
        </AuthProvider>
      </Theme>,
    );
    expect(screen.getByText(/Sign in to your inbox/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('standalone ConvoCX login uses email/password only — no AllPost SSO button', () => {
    render(
      <Theme theme={convocx} mode="light">
        <AuthProvider>
          <App mode="light" onToggleMode={() => {}} />
        </AuthProvider>
      </Theme>,
    );
    expect(screen.queryByRole('button', { name: 'Continue with AllPost' })).toBeNull();
    expect(screen.queryByText(/AllPost/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
    expect(screen.getByLabelText(/Save login/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Forgot password?' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.getByLabelText(/Workspace \/ company name/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeTruthy();
    expect(screen.getByText(/Create your ConvoCX workspace/i)).toBeTruthy();
  });

  it('shows Continue with AllPost on the inbox.allpost.co bundle host', () => {
    setHostModeForTests('inbox.allpost.co');
    render(
      <Theme theme={convocx} mode="light">
        <AuthProvider>
          <App mode="light" onToggleMode={() => {}} />
        </AuthProvider>
      </Theme>,
    );
    expect(screen.getByRole('button', { name: 'Continue with AllPost' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.getByText(/create an AllPost account/i)).toBeTruthy();
  });

  it('silently resumes AllPost SSO only for previously linked browsers on the bundle host', async () => {
    setHostModeForTests('inbox.allpost.co');
    window.localStorage.setItem('convox_sso_allpost_linked', '1');
    render(
      <Theme theme={convocx} mode="light">
        <AuthProvider>
          <App mode="light" onToggleMode={() => {}} />
        </AuthProvider>
      </Theme>,
    );
    // Auto-resume is delayed ~1.2s with a Cancel window so super-admin email
    // login is never hijacked — allow the delay here.
    await waitFor(
      () =>
        expect(fetchMock).toHaveBeenCalledWith(
          expect.stringContaining('/api/auth/sso/allpost/start'),
          expect.anything(),
        ),
      { timeout: 3500 },
    );
    expect(screen.getByText(/signing you in/i)).toBeTruthy();
  });

  it('never auto-starts SSO for fresh browsers (no silent bounce)', async () => {
    render(
      <Theme theme={convocx} mode="light">
        <AuthProvider>
          <App mode="light" onToggleMode={() => {}} />
        </AuthProvider>
      </Theme>,
    );
    // Let any mount effects settle; the gate must stay fully manual.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const ssoCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/api/auth/sso/'),
    );
    expect(ssoCalls).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Continue with AllPost' })).toBeNull();
  });

  it('never auto-starts AllPost SSO on standalone hosts even with a linked browser flag', async () => {
    window.localStorage.setItem('convox_sso_allpost_linked', '1');
    setHostModeForTests('app.convocx.com');
    render(
      <Theme theme={convocx} mode="light">
        <AuthProvider>
          <App mode="light" onToggleMode={() => {}} />
        </AuthProvider>
      </Theme>,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    const ssoCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/api/auth/sso/'),
    );
    expect(ssoCalls).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('shows a session-expired notice on the gate (no silent looping)', async () => {
    render(
      <Theme theme={convocx} mode="light">
        <AuthProvider>
          <App mode="light" onToggleMode={() => {}} />
        </AuthProvider>
      </Theme>,
    );
    // A dead session mid-visit (revoked/expired token): any authed call 401s,
    // the gate explains instead of looping. Dispatch post-mount so the
    // provider is listening.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy(),
    );
    window.dispatchEvent(new Event('convox:session-expired'));
    await waitFor(() =>
      expect(screen.getByTestId('login-session-expired')).toBeTruthy(),
    );
    expect(screen.getByTestId('login-session-expired').textContent).toMatch(/session expired/i);
  });

  it('renders the four-region inbox shell once authenticated, light default', async () => {
    render(<AuthenticatedHarness initialMode="light" />);
    await waitFor(() => expect(screen.getByTestId('inbox-queue')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('inbox-thread')).toBeTruthy();
    expect(screen.getByTestId('inbox-side')).toBeTruthy();
    expect(screen.getByTestId('inbox-details')).toBeTruthy();
    // Select the seeded conversation to expose the composer + contact pane.
    const row = await waitFor(() => screen.getByTestId('inbox-queue-row'), { timeout: 3000 });
    fireEvent.click(row);
    await waitFor(() => expect(screen.getByTestId('inbox-composer')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('inbox-shortcuts')).toBeTruthy();
    expect(screen.getByTestId('inbox-contact')).toBeTruthy();
    expect(await screen.findByTestId('contact-name')).toBeTruthy();
    // Mobile profile sheet has an explicit back control to the conversation.
    expect(screen.getByTestId('inbox-side-back').textContent).toMatch(/Back to conversation/i);
    fireEvent.click(screen.getByTestId('thread-profile-toggle'));
    await waitFor(() => expect(screen.getByTestId('ccx-inbox').className).toContain('details-collapsed'));
    fireEvent.click(screen.getByTestId('inbox-side-back'));
    await waitFor(() => expect(screen.getByTestId('ccx-inbox').className).not.toContain('details-collapsed'));
    // Reply / Private note tabs (LibreDesk parity).
    expect(screen.getByTestId('composer-tab-reply')).toBeTruthy();
    expect(screen.getByTestId('composer-tab-note')).toBeTruthy();
    // Light default: dark toggle is exposed (PRD D8).
    expect(screen.getByRole('button', { name: 'Switch to dark' })).toBeTruthy();
  }, 15000);

  it('encodes light-default / dark-override brand tokens per Allpost brand system', () => {
    // Allpost accent (#84e9f5) + Allpost canvas (#ffffff) — parity with CT112.
    expect(convocx.tokens['--color-accent']).toContain('#1db954');
    expect(convocx.tokens['--color-background-body']).toContain('#ffffff');
    expect(convocx.tokens['--color-background-surface']).toContain('#ffffff');
    expect(convocx.localTokens?.['--color-channel-whatsapp']).toBe('#25d366');
  });
});