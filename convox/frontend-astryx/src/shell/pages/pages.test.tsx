/**
 * Channels + Third Party Services page tests.
 * Channels = AllPost "Social Accounts" parity (grid, actions, connect flow).
 * Services = admin OAuth configuration over /api/admin/settings.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { ChannelsPage } from './ChannelsPage';
import { ServicesPage } from './ServicesPage';
import { LabelsPage } from './LabelsPage';
import { TemplatesPage } from './TemplatesPage';
import { CannedPage } from './CannedPage';
import { CampaignsPage } from './CampaignsPage';
import { NotificationsPage } from './NotificationsPage';
import { KnowledgePage } from './KnowledgePage';
import { CsatPage } from './CsatPage';
import { HelpPage } from './HelpPage';
import { ApiPage } from './ApiPage';
import { AdminConsolePage } from './AdminConsolePage';
import { IntegrationsPage } from './IntegrationsPage';
import { ComposeConversationDialog } from './ComposeConversation';
import { ContactsPage } from './ContactsPage';
import { setHostModeForTests } from '../../brand/hostMode';

let fetchMock: ReturnType<typeof vi.fn>;
let patchedSettings: Record<string, unknown> | null = null;
let patchedIntegration: Record<string, unknown> | null = null;

const channels = [
  { id: 'ch-1', name: 'Support WhatsApp', platform: 'whatsapp', isActive: true, connectionStatus: 'connected', portalInboxId: 1, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
  { id: 'ch-2', name: 'Site Web chat', platform: 'website', isActive: true, connectionStatus: 'connected', portalInboxId: 2, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
];

const platforms = [
  { id: 'whatsapp', name: 'WhatsApp', description: 'WhatsApp Business messages', icon: 'chat', fields: [{ key: 'botToken', label: 'Bot Token', type: 'password', required: true }] },
  { id: 'website', name: 'Web chat', description: 'Website live chat widget', icon: 'globe', fields: [{ key: 'domain', label: 'Domain', type: 'text', required: true, default: 'example.com' }] },
  { id: 'facebook', name: 'Messenger', description: 'Messenger DMs + post comments', icon: 'facebook', fields: [] },
  { id: 'instagram', name: 'Instagram', description: 'Instagram Direct Messages', icon: 'instagram', fields: [] },
  { id: 'email', name: 'Email', description: 'Email inbox', icon: 'email', fields: [{ key: 'imapHost', label: 'IMAP host', type: 'text', required: true }] },
];

function mockApi() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.startsWith('/api/channels/allpost-accounts')) {
      return new Response(JSON.stringify({ accounts: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/channels/allpost-link')) {
      return new Response(JSON.stringify({ channel: { id: 'ch-b1', name: 'Borrowed', platform: 'facebook' }, reused: false }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/channels/platforms/list')) {
      return new Response(JSON.stringify({ platforms }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/channels/') && method === 'DELETE') {
      return new Response(JSON.stringify({ deleted: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/channels/oauth/instagram/status')) {
      return new Response(JSON.stringify({ platform: 'instagram', configured: true, active: true, status: 'ready' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/channels') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ channel: { ...body, id: 'ch-new', isActive: true, connectionStatus: 'connected' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/channels')) {
      return new Response(JSON.stringify({ channels }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/admin/settings') && method === 'PATCH') {
      patchedSettings = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ updated: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/admin/settings')) {
      return new Response(JSON.stringify({ 'oauth.whatsapp': { appId: '123', appSecret: 's3cret', active: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/channels/oauth/whatsapp/embedded/config')) {
      return new Response(JSON.stringify({ configured: true, appId: 'app-1', version: 'v27.0' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/templates') && url.includes('/api/channels/oauth/whatsapp/')) {
      return new Response(JSON.stringify({ templates: [{ id: 'wt-1', name: 'order_update', status: 'APPROVED', category: 'UTILITY', language: 'en_US', components: [{ type: 'BODY', text: 'Your order {{1}} is ready' }] }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  });
}

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

describe('ChannelsPage (AllPost Social Accounts parity)', () => {
  beforeEach(() => {
    setHostModeForTests(null);
    fetchMock = mockApi();
    patchedSettings = null;
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setHostModeForTests(null);
  });

  it('renders the account grid with cards, badges and the connect toolbar', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('channels-card').length).toBe(2), { timeout: 3000 });
    expect(screen.getAllByText('Support WhatsApp').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Site Web chat').length).toBeGreaterThan(0);
    expect(screen.getByTestId('channels-connect')).toBeTruthy();
    expect(screen.getByPlaceholderText('Search accounts')).toBeTruthy();
  });

  it('search filters the cards', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.change(screen.getByPlaceholderText('Search accounts'), { target: { value: 'whatsapp' } });
    expect(screen.getAllByTestId('channels-card').length).toBe(1);
  });

  it('card menu exposes Update, Edit suffix and Delete (AllPost parity)', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-card-menu-ch-1').querySelector('button') ?? screen.getByTestId('channels-card-menu-ch-1'));
    expect(await screen.findByRole('menuitem', { name: 'Re-authenticate' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Edit suffix' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Copy ID' })).toBeNull();
  });

  it('cards show Added line and red-dot unauthorized badge (AllPost parity)', async () => {
    const withDown = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/channels' || url.startsWith('/api/channels?')) {
        return new Response(JSON.stringify({ channels: [
          channels[0],
          { ...channels[1], connectionStatus: 'disconnected', connectionError: 'Token expired' },
        ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', withDown);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getAllByText(/Added /).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId('channels-card-unauth')).toBeTruthy();
  });

  it('connect flow splits email Gmail/custom; WhatsApp launches in one step with no voice tile', async () => {
    const calls: string[] = [];
    const withCfg = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/channels/oauth/whatsapp/embedded/config')) {
        calls.push(url);
        return new Response(JSON.stringify({ configured: true, appId: 'app-1', version: 'v27.0' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/channels/oauth/status') || url.endsWith('/api/channels/oauth/gmail/status')) {
        return new Response(JSON.stringify({ platform: 'x', configured: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', withCfg);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-connect'));
    // WhatsApp Voice tile removed — single WhatsApp tile only.
    expect(await screen.findByTestId('channels-platform-whatsapp')).toBeTruthy();
    expect(screen.queryByTestId('channels-platform-whatsapp_voice')).toBeNull();
    // Email is split: Gmail OAuth vs custom IMAP/SMTP.
    expect(screen.getByTestId('channels-platform-gmail')).toBeTruthy();
    expect(screen.getByTestId('channels-platform-email_custom')).toBeTruthy();
    // WhatsApp tile: single step — embedded config checked directly, no
    // credential form and no intermediate dialog on the happy path.
    // (load() probes config on mount + pickTile fetches live: >=1 call.)
    fireEvent.click(screen.getByTestId('channels-platform-whatsapp'));
    await waitFor(() => {
      expect(calls.length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByTestId('channels-field-botToken')).toBeNull();
    expect(screen.queryByTestId('channels-connect-submit')).toBeNull();
  });

  it('always lists WhatsApp and Phone/Voice in Add channel, even when WhatsApp Embedded Signup is unconfigured', async () => {
    const withUnconfigured = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/channels/oauth/whatsapp/embedded/config')) {
        return new Response(JSON.stringify({ configured: false, active: false, note: 'Not configured' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/channels/oauth/status') || url.includes('/api/channels/oauth/gmail/status')) {
        return new Response(JSON.stringify({ configured: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', withUnconfigured);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-connect'));
    // WhatsApp tile stays visible with an honest notice instead of disappearing.
    expect(await screen.findByTestId('channels-platform-whatsapp')).toBeTruthy();
    expect(screen.getByTestId('channels-platform-phone').textContent).toContain('Phone / Voice');
    expect(screen.getByTestId('channels-platform-phone').textContent).toContain('Phone');
    expect(screen.queryByTestId('channels-platform-whatsapp_voice')).toBeNull();
    // Phone / Voice routes to the Phone & QA workspace (business numbers + QA).
    window.location.hash = '#/channels';
    fireEvent.click(screen.getByTestId('channels-platform-phone'));
    expect(window.location.hash).toBe('#/phone');
    // Re-open Add channel and pick WhatsApp: honest setup note, no dead form.
    window.location.hash = '#/channels';
    fireEvent.click(screen.getByTestId('channels-connect'));
    fireEvent.click(await screen.findByTestId('channels-platform-whatsapp'));
    await waitFor(() => expect(screen.getByTestId('channels-wa-embedded').textContent).toContain('isn\'t configured'), { timeout: 3000 });
    expect(screen.queryByTestId('channels-field-botToken')).toBeNull();
  });

  it('Facebook tile launches OAuth directly (no intermediate form when configured)', async () => {
    const calls: Array<[string, RequestInit?]> = [];
    const withStatus = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/channels/oauth/status')) {
        return new Response(JSON.stringify({ platform: 'facebook', configured: true, status: 'pending' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/channels/oauth/authorize')) {
        calls.push([url, init]);
        return new Response(JSON.stringify({ url: 'https://fb.dialog/oauth?ok=1' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', withStatus);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-connect'));
    fireEvent.click(await screen.findByTestId('channels-platform-facebook'));
    // Direct launch: authorize is called without showing a credential form.
    await waitFor(() => {
      expect(calls.length).toBe(1);
    });
    expect(calls[0][0]).toContain('/api/channels/oauth/authorize');
    expect(JSON.parse(String(calls[0][1]?.body ?? '{}')).platform).toBe('facebook');
    expect(screen.queryByTestId('channels-field-botToken')).toBeNull();
  });

  it('offers both Instagram via Facebook and standalone Instagram Login tiles', async () => {
    const calls: Array<[string, RequestInit?]> = [];
    const withIg = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/channels/oauth/instagram/authorize')) {
        calls.push([url, init]);
        return new Response(JSON.stringify({ url: 'https://www.instagram.com/oauth/authorize?client_id=IG' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', withIg);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-connect'));
    expect(await screen.findByTestId('channels-platform-instagram')).toBeTruthy();
    expect(screen.getByTestId('channels-platform-instagram').textContent).toContain('Instagram (via Facebook)');
    const standalone = screen.getByTestId('channels-platform-instagram_standalone');
    expect(standalone.textContent).toContain('Instagram (standalone)');
    fireEvent.click(standalone);
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0][0]).toContain('/api/channels/oauth/instagram/authorize');
    expect(JSON.parse(String(calls[0][1]?.body ?? '{}')).platform).toBe('instagram');
  });

  it('hides Instagram standalone when the platform admin has disabled it', async () => {
    const withDisabled = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/channels/oauth/instagram/status')) {
        return new Response(JSON.stringify({ platform: 'instagram', configured: false, active: false, status: 'pending' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', withDisabled);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-connect'));
    expect(await screen.findByTestId('channels-platform-instagram')).toBeTruthy();
    expect(screen.queryByTestId('channels-platform-instagram_standalone')).toBeNull();
  });

  it('OAuth tile falls back to an honest note when the provider is not configured', async () => {
    const withStatus = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      // Direct launch: no status pre-check — the authorize endpoint itself
      // 503s honestly when the provider app is not configured.
      if (url.endsWith('/api/channels/oauth/authorize')) {
        return new Response(JSON.stringify({ error: 'Meta OAuth is not configured', code: 'META_NOT_CONFIGURED' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', withStatus);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-connect'));
    fireEvent.click(await screen.findByTestId('channels-platform-facebook'));
    const note = await screen.findByTestId('channels-oauth-unavailable-facebook');
    expect(note.textContent).toContain('Meta OAuth is not configured');
  });

  it('website tile opens the widget configuration before saving the channel', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-connect'));
    fireEvent.click(await screen.findByTestId('channels-platform-website'));
    // Configuration-first: widget settings dialog, not an immediate create.
    expect(await screen.findByTestId('widget-create-name')).toBeTruthy();
    expect(screen.getByTestId('widget-create-save')).toBeTruthy();
    fireEvent.change(screen.getByTestId('widget-create-name'), { target: { value: 'Support site' } });
    fireEvent.change(screen.getByTestId('widget-create-icon'), { target: { value: 'inverted' } });
    fireEvent.click(screen.getByTestId('widget-create-ai'));
    expect(screen.getByTestId('widget-create-ai-kb')).toBeTruthy();
    expect(screen.getByTestId('widget-create-ai-records')).toBeTruthy();
    fireEvent.click(screen.getByTestId('widget-create-save'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/channels') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
      const body = JSON.parse(String(posts[0][1]?.body ?? '{}')) as Record<string, unknown>;
      expect(body.platform).toBe('website');
      expect(body.widgetConfig).toMatchObject({
        widgetLogoVariant: 'inverted',
        ai: { enabled: true, knowledgeBase: true, customerRecords: true },
      });
      expect(body.widgetConfig).not.toHaveProperty('launcherIcon');
    });
  });

  it('website widget settings shows the live preview column, position switch and copyable embed script', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(await screen.findByTestId('channels-widget-settings-ch-2'));
    expect(await screen.findByTestId('widget-preview')).toBeTruthy();
    expect(screen.getByTestId('widget-embed-copy')).toBeTruthy();
    expect(screen.getByTestId('widget-position-right').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('widget-position-left'));
    expect(screen.getByTestId('widget-position-left').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('widget-position-right').getAttribute('aria-pressed')).toBe('false');
    fireEvent.change(screen.getByTestId('widget-logo-select'), { target: { value: 'inverted' } });
    expect((screen.getByTestId('widget-logo-select') as HTMLSelectElement).value).toBe('inverted');
    fireEvent.click(screen.getByTestId('widget-embed-copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(String(writeText.mock.calls[0][0])).toContain('/widget/widget.js?v=9');
    delete (navigator as unknown as { clipboard?: unknown }).clipboard;
  });

  it('borrow section surfaces AllPost accounts with one-click link', async () => {
    setHostModeForTests('inbox.allpost.co');
    const withBorrow = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/channels/allpost-accounts')) {
        return new Response(JSON.stringify({ accounts: [
          { uuid: 'a-1', workspaceUuid: 'w-1', name: 'Bluespace', username: 'bluespace', provider: 'facebook_page', providerId: '109', avatarUrl: null, authorized: true, platform: 'facebook', manageable: true, manageUrl: 'https://app.allpost.co/in/accounts', inboxCapable: true, capabilityNote: 'Messenger + post comments', adminEnabled: true, borrowable: true },
          { uuid: 't-9', workspaceUuid: 'w-1', name: 'Clips', username: null, provider: 'tiktok', providerId: 'TT1', avatarUrl: null, authorized: true, platform: 'tiktok', manageable: true, manageUrl: 'https://app.allpost.co/in/accounts', inboxCapable: true, capabilityNote: 'Business Messaging API', adminEnabled: true, borrowable: true },
          { uuid: 'p-9', workspaceUuid: 'w-1', name: 'Board', username: null, provider: 'pinterest', providerId: 'P1', avatarUrl: null, authorized: true, platform: 'pinterest', manageable: true, manageUrl: 'https://app.allpost.co/in/accounts', inboxCapable: false, capabilityNote: 'No comments/DM endpoints in v5', adminEnabled: true, borrowable: false },
        ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', withBorrow);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('borrow-grid')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('borrow-row-a-1').textContent).toContain('Bluespace');
    fireEvent.click(screen.getByTestId('borrow-link-a-1'));
    await waitFor(() => {
      const posts = withBorrow.mock.calls.filter(([u, i]) => String(u).endsWith('/api/channels/allpost-link') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
      expect(String(posts[0][1]?.body)).toContain('a-1');
    });
  });

  it('borrow section explains publishing-only accounts instead of hiding them', async () => {
    setHostModeForTests('inbox.allpost.co');
    const withTik = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/channels/allpost-accounts')) {
        return new Response(JSON.stringify({ accounts: [
          { uuid: 't-9', workspaceUuid: 'w-1', name: 'Clips', username: null, provider: 'tiktok', providerId: 'TT1', avatarUrl: null, authorized: true, platform: 'tiktok', manageable: true, manageUrl: 'https://app.allpost.co/in/accounts', inboxCapable: true, capabilityNote: 'Business Messaging API', adminEnabled: true, borrowable: true },
          { uuid: 'p-9', workspaceUuid: 'w-1', name: 'Board', username: null, provider: 'pinterest', providerId: 'P1', avatarUrl: null, authorized: true, platform: 'pinterest', manageable: true, manageUrl: 'https://app.allpost.co/in/accounts', inboxCapable: false, capabilityNote: 'No comments/DM endpoints in v5', adminEnabled: true, borrowable: false },
        ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', withTik);
    const { unmount } = render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('borrow-grid')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('borrow-row-p-9').textContent).toContain('No comments/DM endpoints');
    expect((screen.getByTestId('borrow-link-p-9') as HTMLButtonElement).disabled).toBe(true);
    unmount();
  });

  it('borrow section explains when SSO was never linked', async () => {
    setHostModeForTests('inbox.allpost.co');
    const denied = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/channels/allpost-accounts')) {
        return new Response(JSON.stringify({ error: 'AllPost SSO not linked', code: 'ALLPOST_NOT_LINKED' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', denied);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('borrow-section')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByText(/Link AllPost SSO first/)).toBeTruthy();
  });

  it('hidden on standalone hosts: no AllPost borrow fetch or section', async () => {
    const bare = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', bare);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByTestId('borrow-section')).toBeNull();
    expect(bare.mock.calls.some(([u]) => String(u).includes('/api/channels/allpost-accounts'))).toBe(false);
  });

  it('update dialog shows Meta granted scopes when the channel has them', async () => {
    const withScopes = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/channels' || url.startsWith('/api/channels?')) {
        return new Response(JSON.stringify({ channels: [
          { ...channels[0], platformMetadata: { oauth: true, grantedScopes: ['pages_messaging', 'instagram_basic'], grantedAt: '2026-12-10T00:00:00Z' } },
          channels[1],
        ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return (fetchMock as ReturnType<typeof vi.fn>)(input, init);
    });
    vi.stubGlobal('fetch', withScopes);
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-card-menu-ch-1').querySelector('button') ?? screen.getByTestId('channels-card-menu-ch-1'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit suffix' }));
    const scopes = await screen.findByTestId('channels-granted-scopes');
    expect(scopes.textContent).toContain('pages_messaging');
    expect(scopes.textContent).toContain('instagram_basic');
  });


  it('delete confirms before calling the API', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-card-menu-ch-1').querySelector('button') ?? screen.getByTestId('channels-card-menu-ch-1'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByTestId('channels-delete-confirm')).toBeTruthy();
    const deletesBefore = fetchMock.mock.calls.filter(([u, i]) => String(u).includes('/api/channels/ch-1') && (i?.method ?? 'GET') === 'DELETE').length;
    expect(deletesBefore).toBe(0);
    fireEvent.click(screen.getByTestId('channels-delete-confirm'));
    await waitFor(() => {
      const deletes = fetchMock.mock.calls.filter(([u, i]) => String(u).includes('/api/channels/ch-1') && (i?.method ?? 'GET') === 'DELETE');
      expect(deletes.length).toBe(1);
    });
  });
});

describe('ServicesPage (admin OAuth services)', () => {
  beforeEach(() => {
    fetchMock = mockApi();
    patchedSettings = null;
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the grouped provider catalogue with the live config loaded', async () => {
    render(<Harness><ServicesPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('services-panel')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('services-item-facebook')).toBeTruthy();
    expect(screen.getByTestId('services-item-facebook').textContent).toContain('Messenger');
    expect(screen.queryByTestId('services-item-facebook_group')).toBeNull();
    // Trimmed to messaging: no AI/media/shortener groups.
    expect(screen.queryByTestId('services-item-openai')).toBeNull();
    expect(screen.queryByTestId('services-item-shlink')).toBeNull();
    expect(screen.getByTestId('services-item-telegram')).toBeTruthy();
    expect(screen.getByTestId('services-item-voice')).toBeTruthy();
    // Publishing-only networks now listed honestly with their note.
    expect(screen.getByTestId('services-item-pinterest')).toBeTruthy();
    fireEvent.click(screen.getByTestId('services-item-pinterest'));
    expect(await screen.findByTestId('services-capability-pinterest')).toBeTruthy();
    expect(screen.getByTestId('services-capability-note-pinterest').textContent).toContain('No comments/DM endpoints');
    fireEvent.click(screen.getByTestId('services-item-whatsapp'));
    // whatsapp selected by default (first messaging provider): saved config loaded
    await waitFor(() => expect((screen.getByTestId('services-whatsapp-appid') as HTMLInputElement).value).toBe('123'));
    expect((screen.getByTestId('services-whatsapp-secret') as HTMLInputElement).type).toBe('password');
    expect((screen.getByTestId('services-whatsapp-active') as HTMLInputElement).checked).toBe(true);
  });

  it('shows per-channel OAuth config for X and TikTok', async () => {
    render(<Harness><ServicesPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('services-panel')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('services-item-twitter'));
    expect(await screen.findByTestId('services-twitter-callback')).toBeTruthy();
    expect(screen.getByTestId('services-twitter-appid')).toBeTruthy();
    fireEvent.click(screen.getByTestId('services-item-tiktok'));
    expect(await screen.findByTestId('services-tiktok-callback')).toBeTruthy();
    expect(screen.getByTestId('services-tiktok-appid')).toBeTruthy();
  });

  it('toggles inbox support per provider (enterprise gate)', async () => {
    render(<Harness><ServicesPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('services-panel')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('services-item-tiktok'));
    expect(await screen.findByTestId('services-capability-tiktok')).toBeTruthy();
    expect(screen.getByTestId('services-capability-note-tiktok').textContent).toContain('Business Messaging API');
    const box = screen.getByTestId('services-tiktok-inbox') as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    fireEvent.click(screen.getByTestId('services-tiktok-inbox-save'));
    await waitFor(() => {
      const patches = fetchMock.mock.calls.filter(([u, i]) => String(u).endsWith('/api/admin/settings') && (i?.method ?? 'GET') === 'PATCH');
      expect(patches.length).toBe(1);
      expect(String(patches[0][1]?.body)).toContain('channel.tiktok.enabled');
    });
  });

  it('shows X and TikTok OAuth entries with capability notes and toggles', async () => {
    render(<Harness><ServicesPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('services-panel')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('services-item-twitter'));
    expect(await screen.findByTestId('services-capability-twitter')).toBeTruthy();
    expect(screen.getByTestId('services-capability-note-twitter').textContent).toContain('Mentions + replies');
    expect(screen.getByTestId('services-twitter-callback')).toBeTruthy();
    expect(screen.getByTestId('services-twitter-appid')).toBeTruthy();
    fireEvent.click(screen.getByTestId('services-item-tiktok'));
    expect(await screen.findByTestId('services-capability-tiktok')).toBeTruthy();
    expect(screen.getByTestId('services-tiktok-callback')).toBeTruthy();
    expect(screen.getByTestId('services-tiktok-appid')).toBeTruthy();
    expect((screen.getByTestId('services-tiktok-inbox') as HTMLInputElement).checked).toBe(true);
  });

  it('saves the provider config through the admin settings API', async () => {
    render(<Harness><ServicesPage /></Harness>);
    await waitFor(() => expect((screen.getByTestId('services-whatsapp-appid') as HTMLInputElement).value).toBe('123'), { timeout: 3000 });
    fireEvent.change(screen.getByTestId('services-whatsapp-appid'), { target: { value: '999' } });
    fireEvent.click(screen.getByTestId('services-whatsapp-save'));
    await waitFor(() => expect(patchedSettings).not.toBeNull());
    expect(patchedSettings?.['oauth.whatsapp']).toMatchObject({ appId: '999' });
  });

  it('shows the OAuth callback URL for providers with backend callbacks', async () => {
    render(<Harness><ServicesPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('services-callbacks')).toBeTruthy(), { timeout: 3000 });
    const cb = screen.getByTestId('services-whatsapp-callback') as HTMLInputElement;
    expect(cb.value).toContain('/api/channels/oauth/whatsapp/embedded/connect');
  });

  it('renders page header as heading + subheading, with bundled official logos', async () => {
    render(<Harness><ServicesPage /></Harness>);
    const header = await screen.findByTestId('ccx-services-page-header', {}, { timeout: 3000 });
    expect(header.querySelector('h1')?.textContent).toBe('Services');
    expect(header.querySelector('.ccx-page__desc')?.textContent).toContain('Provider OAuth configuration for admins');
    // Header is outside the two-pane body so it never becomes a sidebar column.
    expect(header.parentElement?.querySelector('.ccx-services__body')?.contains(header)).toBe(false);
    const item = screen.getByTestId('services-item-whatsapp');
    const img = item.querySelector('img');
    expect(img?.getAttribute('src')).toContain('/logos/whatsapp.svg');
    // Platform apps are standalone nav items, not appended under providers.
    for (const appId of ['shopify', 'slack', 'wordpress', 'zoho-crm', 'stripe', 'google-translate', 'openai', 'realtimekit']) {
      expect(screen.getByTestId(`services-item-platform-${appId}`)).toBeTruthy();
    }
    fireEvent.click(screen.getByTestId('services-item-platform-shopify'));
    await waitFor(() => expect(screen.getByTestId('services-platform-shopify')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('services-platform-shopify').querySelector('img')?.getAttribute('src')).toContain('/logos/shopify.svg');
    expect(screen.queryByTestId('services-capability-whatsapp')).toBeNull();
    fireEvent.click(screen.getByTestId('services-item-platform-stripe'));
    await waitFor(() => expect(screen.getByTestId('services-platform-stripe')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('services-platform-stripe').querySelector('img')?.getAttribute('src')).toContain('/logos/stripe.svg');
  });

  it('saves the per-provider OAuth activation switch', async () => {
    render(<Harness><ServicesPage /></Harness>);
    await waitFor(() => expect((screen.getByTestId('services-whatsapp-appid') as HTMLInputElement).value).toBe('123'), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('services-whatsapp-active'));
    fireEvent.click(screen.getByTestId('services-whatsapp-save'));
    await waitFor(() => expect(patchedSettings).not.toBeNull());
    expect(patchedSettings?.['oauth.whatsapp']).toMatchObject({ appId: '123', active: false });
  });

  it('shows standalone Instagram Login as its own provider with separate credentials', async () => {
    render(<Harness><ServicesPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('services-panel')).toBeTruthy(), { timeout: 3000 });
    const item = screen.getByTestId('services-item-instagram_standalone');
    expect(item.textContent).toContain('Instagram (standalone)');
    expect(item.querySelector('img')?.getAttribute('src')).toContain('/logos/instagram.svg');
    fireEvent.click(item);
    expect(await screen.findByTestId('services-capability-instagram_standalone')).toBeTruthy();
    expect(screen.getByTestId('services-capability-note-instagram_standalone').textContent).toContain('no Facebook Page required');
    fireEvent.change(screen.getByTestId('services-instagram_standalone-appid'), { target: { value: 'IG_APP' } });
    fireEvent.change(screen.getByTestId('services-instagram_standalone-secret'), { target: { value: 'IG_SECRET' } });
    fireEvent.click(screen.getByTestId('services-instagram_standalone-save'));
    await waitFor(() => expect(patchedSettings).not.toBeNull());
    expect(patchedSettings?.['oauth.instagram_standalone']).toMatchObject({ appId: 'IG_APP', appSecret: 'IG_SECRET', active: true });
    const cb = screen.getByTestId('services-instagram_standalone-callback') as HTMLInputElement;
    expect(cb.value).toContain('/api/channels/oauth/instagram/callback');
  });

  it('links every Service OAuth config to a private setup guide and shows Messenger not Facebook Group', async () => {
    render(<Harness><ServicesPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('services-panel')).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByTestId('services-item-facebook_group')).toBeNull();
    fireEvent.click(screen.getByTestId('services-item-facebook'));
    const guide = await screen.findByTestId('services-guide-facebook');
    expect(guide.getAttribute('href')).toBe('https://convocx.com/knowledge-base/services/facebook');
    expect(guide.getAttribute('data-guide-visibility')).toBe('private');
    expect(screen.getByTestId('services-facebook-version').textContent).toContain('v27.0');
    fireEvent.click(screen.getByTestId('services-item-platform-openai'));
    const platformGuide = await screen.findByTestId('services-guide-platform-openai');
    expect(platformGuide.getAttribute('href')).toBe('https://convocx.com/knowledge-base/services/platform-openai');
    expect(platformGuide.getAttribute('data-guide-visibility')).toBe('private');
  });

  it('lets a super admin activate/deactivate each platform OAuth app', async () => {
    render(<Harness><ServicesPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('services-item-platform-shopify')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('services-item-platform-shopify'));
    await waitFor(() => expect(screen.getByTestId('services-platform-shopify')).toBeTruthy(), { timeout: 3000 });
    const toggle = screen.getByTestId('services-platform-shopify-active') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    fireEvent.click(screen.getByTestId('services-platform-shopify-save'));
    await waitFor(() => expect(patchedSettings).not.toBeNull());
    expect(patchedSettings?.['integration.shopify']).toMatchObject({ active: false });
  });
});

describe('LabelsPage (Tags & Labels manager)', () => {
  const labels = [
    { id: 'lb-1', name: 'Priority', color: '#f5be00' },
    { id: 'lb-2', name: 'Billing', color: '#2a79cc' },
    { id: 'lb-3', name: 'VIP', color: '#e1306c' },
  ];

  beforeEach(() => {
    patchedSettings = null;
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.startsWith('/api/labels/') && method === 'DELETE') {
        return new Response(JSON.stringify({ deleted: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.startsWith('/api/labels') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return new Response(JSON.stringify({ label: { id: 'lb-new', ...body } }), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.startsWith('/api/labels') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return new Response(JSON.stringify({ label: { id: url.split('/')[3], ...body } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.startsWith('/api/labels')) {
        return new Response(JSON.stringify({ labels }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.startsWith('/api/conversations')) {
        return new Response(JSON.stringify({ data: [{ id: 'c1', labels: [{ id: 'lb-1', name: 'Priority', color: '#f5be00' }] }], total: 1, limit: 50, offset: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'nf' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  it('renders the label list with usage counts', async () => {
    render(<Harness><LabelsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('labels-row').length).toBe(3), { timeout: 3000 });
    expect(screen.getByText('Priority')).toBeTruthy();
    expect(screen.getByText('1 conversation')).toBeTruthy();
  });

  it('creates a label through the editor with a palette colour', async () => {
    render(<Harness><LabelsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('labels-row').length).toBe(3), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('labels-new'));
    fireEvent.change(screen.getByTestId('labels-name-input'), { target: { value: 'Escalation' } });
    fireEvent.click(screen.getByTestId('labels-color-3'));
    fireEvent.click(screen.getByTestId('labels-save'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/labels') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
      expect(JSON.parse(String(posts[0][1]?.body)).name).toBe('Escalation');
    });
  });

  it('edits an existing label', async () => {
    render(<Harness><LabelsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('labels-row').length).toBe(3), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('labels-edit-lb-2'));
    fireEvent.change(screen.getByTestId('labels-name-input'), { target: { value: 'Billing team' } });
    fireEvent.click(screen.getByTestId('labels-save'));
    await waitFor(() => {
      const patches = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/labels/lb-2') && (i?.method ?? 'GET') === 'PATCH');
      expect(patches.length).toBe(1);
      expect(JSON.parse(String(patches[0][1]?.body)).name).toBe('Billing team');
    });
  });

  it('search filters the list', async () => {
    render(<Harness><LabelsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('labels-row').length).toBe(3), { timeout: 3000 });
    fireEvent.change(screen.getByPlaceholderText('Search labels'), { target: { value: 'vip' } });
    expect(screen.getAllByTestId('labels-row').length).toBe(1);
  });

  it('deletes with confirmation', async () => {
    render(<Harness><LabelsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('labels-row').length).toBe(3), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('labels-delete-lb-3'));
    const deletesBefore = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/labels/lb-3') && (i?.method ?? 'GET') === 'DELETE').length;
    expect(deletesBefore).toBe(0);
    fireEvent.click(screen.getByTestId('labels-delete-confirm'));
    await waitFor(() => {
      const deletes = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/labels/lb-3') && (i?.method ?? 'GET') === 'DELETE');
      expect(deletes.length).toBe(1);
    });
  });
});

// ── Templates / Canned / Campaigns / Notifications / misc pages ─────────

const waTemplates = [
  { id: 'wt-1', name: 'order_update', status: 'APPROVED', category: 'UTILITY', language: 'en_US', components: [{ type: 'BODY', text: 'Your order {{1}} is ready' }] },
  { id: 'wt-2', name: 'promo_march', status: 'PENDING', category: 'MARKETING', language: 'en_US', components: [{ type: 'BODY', text: 'Sale is live!' }] },
];

const templateRows = [
  { id: 't-1', platform: 'email', category: 'Billing', name: 'Invoice ready', subject: 'Your invoice', body: 'Hi {{first_name}}, invoice attached.' },
  { id: 't-2', platform: 'inline', category: 'Billing', name: 'Pay link', body: 'Pay here: {{conversation_subject}}' },
  { id: 't-3', platform: 'inline', category: 'Support', name: 'Greeting', body: 'Hello {{first_name}}!' },
];

/** Mutable campaigns list so a send persists across reloads in tests. */
const campaignRows = [
  { id: 'cmp-1', name: 'March promo', channel_id: 'ch-1', template_id: null, segment_label_id: 'lb-1', body: 'March sale!', status: 'draft', total: 0, sent: 0, failed: 0, channel_name: 'Support WhatsApp', segment_name: 'VIP', template_name: null, created_at: 'now', updated_at: 'now' },
];

function pageMockApi() {
  const platformUsers: Array<Record<string, unknown>> = [{ id: 'u1', email: 'ops@allpost.co', displayName: 'Ops Admin', role: 'workspace_admin', accountName: 'AllPost Ops', createdAt: '2026-12-01T00:00:00Z' }];
  const kb: Array<Record<string, unknown>> = [];
  const toks: Array<Record<string, unknown>> = [];
  const platformDiscovery: Array<Record<string, unknown>> = [
    { key: 'google_places', label: 'Google Places', configured: false, platformConfigured: false, envConfigured: false, source: 'none', keyHint: null, note: 'Google Places API' },
    { key: 'foursquare', label: 'Foursquare Places', configured: false, platformConfigured: false, envConfigured: false, source: 'none', keyHint: null, note: 'Foursquare Places API' },
    { key: 'apollo', label: 'Apollo.io', configured: false, platformConfigured: false, envConfigured: false, source: 'none', keyHint: null, note: 'Apollo API' },
    { key: 'brave_search', label: 'Brave Search', configured: false, platformConfigured: false, envConfigured: false, source: 'none', keyHint: null, note: 'Brave API' },
    { key: 'companies_house', label: 'Companies House', configured: false, platformConfigured: false, envConfigured: false, source: 'none', keyHint: null, note: 'Companies House API' },
  ];
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    if (url === '/api/csat') return json({ total: 0, average: null, buckets: [0, 0, 0, 0, 0] });
    if (url === '/api/admin/console/discovery-providers' && method === 'GET') return json({ providers: platformDiscovery });
    if (url === '/api/admin/console/discovery-providers' && method === 'PUT') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { providers?: Record<string, { apiKey?: string; clearKey?: boolean }> };
      const key = Object.keys(body.providers ?? {})[0];
      const patch = body.providers?.[key];
      const row = platformDiscovery.find((p) => p.key === key);
      if (row) {
        if (patch?.clearKey) Object.assign(row, { configured: false, platformConfigured: false, source: 'none', keyHint: null });
        else Object.assign(row, { configured: true, platformConfigured: true, source: 'platform', keyHint: String(patch?.apiKey ?? '').slice(-4) });
      }
      return json({ providers: platformDiscovery });
    }
    if (url === '/api/account/tokens' && method === 'GET') return json({ tokens: toks });
    if (url === '/api/account/tokens' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string; expiresInDays?: number };
      const row = { id: `tok-${Date.now()}`, name: body.name ?? 'Token', prefix: 'cx_testtoken', lastUsedAt: null, expiresAt: body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86400000).toISOString() : null, expired: false, createdAt: '2026-12-14T00:00:00Z' };
      toks.unshift(row);
      return json({ token: 'cx_testtoken1234567890abcdef', apiToken: row }, 201);
    }
    if (url.startsWith('/api/account/tokens/') && url.endsWith('/rotate') && method === 'POST') {
      const id = url.split('/').slice(-2)[0];
      const old = toks.find((x) => x.id === id);
      if (!old) return json({ error: 'Token not found' }, 404);
      old.expiresAt = old.expiresAt ?? '2027-03-14T00:00:00Z';
      const row = { id: `tok-new-${Date.now()}`, name: old.name, prefix: 'cx_rotated', lastUsedAt: null, expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(), expired: false, createdAt: '2026-12-19T00:00:00Z' };
      toks.unshift(row);
      return json({ token: 'cx_rotatedtoken1234567890abcdef', apiToken: row }, 201);
    }
    if (url.startsWith('/api/account/tokens/') && method === 'DELETE') {
      const id = url.split('/').pop();
      const i = toks.findIndex((x) => x.id === id);
      if (i >= 0) toks.splice(i, 1);
      return json({ revoked: true });
    }
    if (url === '/api/knowledge' && method === 'GET') return json({ articles: kb });
    if (url === '/api/knowledge' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const article = { id: `kb-${kb.length + 1}`, updated_at: '2026-12-14T00:00:00Z', ...body };
      kb.unshift(article);
      return json({ article }, 201);
    }
    if (url.startsWith('/api/knowledge/') && method === 'PATCH') {
      const id = url.split('/').pop();
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const found = kb.find((x) => x.id === id);
      if (found) Object.assign(found, body);
      return json({ article: found ?? body });
    }
    if (url.startsWith('/api/knowledge/') && method === 'DELETE') {
      const id = url.split('/').pop();
      const i = kb.findIndex((x) => x.id === id);
      if (i >= 0) kb.splice(i, 1);
      return json({ deleted: true });
    }
    if (url === '/api/settings/workspace') return json({});
    if (url.startsWith('/api/templates/') && method === 'DELETE') return json({ deleted: true });
    if (url.startsWith('/api/templates') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      return json({ template: { id: 't-new', updated_at: 'now', created_at: 'now', subject: null, ...body } }, 201);
    }
    if (url.startsWith('/api/templates') && method === 'PATCH') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      return json({ template: { id: url.split('/')[3], ...body } });
    }
    if (url.startsWith('/api/templates?platform=inline')) return json({ templates: templateRows.filter((t) => t.platform === 'inline') });
    if (url.startsWith('/api/templates')) return json({ templates: templateRows });
    if (url.startsWith('/api/campaigns/') && method === 'POST') {
      const row = campaignRows.find((c) => c.id === url.split('/')[3]);
      if (row) {
        row.status = 'sent';
        row.total = 3;
        row.sent = 3;
        row.failed = 0;
        return json({ campaign: { ...row }, errors: [] });
      }
      return json({ campaign: { id: url.split('/')[3], status: 'sent', total: 3, sent: 3, failed: 0 } });
    }
    if (url.startsWith('/api/campaigns') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      return json({ campaign: { id: 'cmp-new', status: 'draft', total: 0, sent: 0, failed: 0, body: body.body ?? 'from template', ...body } }, 201);
    }
    if (url.startsWith('/api/campaigns')) {
      return json({ campaigns: campaignRows });
    }
    if (url.startsWith('/api/channels/oauth/whatsapp/ch-1/templates') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      return json({ template: { id: 'wt-new', status: 'PENDING', category: 'UTILITY', language: 'en_US', components: [], name: body.name } }, 201);
    }
    if (url.includes('/api/channels/oauth/whatsapp/') && url.includes('/templates/')) return json({ deleted: true });
    if (url.includes('/api/channels/oauth/whatsapp/') && url.includes('/templates')) return json({ templates: waTemplates });
    if (url.startsWith('/api/channels/oauth/whatsapp/embedded/config')) return json({ configured: true, appId: 'app-1', version: 'v27.0' });
    if (url.startsWith('/api/channels/platforms/list')) {
      return json({ platforms: [
        { id: 'whatsapp', name: 'WhatsApp', description: 'WhatsApp Business messages', icon: 'chat', fields: [{ key: 'botToken', label: 'Bot Token', type: 'password', required: true }] },
        { id: 'website', name: 'Web chat', description: 'Website live chat widget', icon: 'globe', fields: [{ key: 'domain', label: 'Domain', type: 'text', required: true, default: 'example.com' }] },
      ] });
    }
    if (/^\/api\/channels\/[a-z0-9-]+$/.test(url) && method === 'PATCH') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      return json({ channel: { id: url.split('/').pop(), name: body.name ?? 'Email', platform: 'email', isActive: true, connectionStatus: 'connected' } });
    }
    if (url.startsWith('/api/conversations') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      return json({ conversation: { id: 'convo-new', channel_id: body.channelId, channel_name: 'Demo Email', channel_platform: 'email', status: 'open' }, messageId: 'm-1' }, 201);
    }
    if (url.startsWith('/api/channels')) return json({ channels });
    if (url.startsWith('/api/labels')) return json({ labels: [{ id: 'lb-1', name: 'VIP', color: '#e1306c' }] });
    if (url.startsWith('/api/rbac/impersonate')) return json({ token: 'imp-token', user: { id: 'u2', email: 'tunde@x.co', role: 'agent' } });
    if (url.startsWith('/api/rbac/users') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { email?: string; displayName?: string; role?: string };
      const created = { id: 'u-new', email: body.email, displayName: body.displayName ?? body.email, role: body.role, accountName: 'Created WS', createdAt: '2026-12-14T00:00:00Z' };
      platformUsers.unshift(created);
      return json({ user: created }, 201);
    }
    if (url.startsWith('/api/rbac/users')) return json({ users: platformUsers });
    if (url.startsWith('/api/rbac/super-admins')) return json({ superAdmins: [{ userId: 'u9', email: 'super@bluespace.ng', displayName: 'Bluespace Super Admin', stage: 1 }] });
    if (url.startsWith('/api/admin/console/overview')) return json({ users: 4, workspaces: 4, conversations: 17, warnings: ['System email (SMTP) is not configured'] });
    if (url.startsWith('/api/admin/console/system-status')) return json({
      health: [{ label: 'Environment', value: 'production' }],
      warnings: [{ key: 'mail', message: 'System email (SMTP) is not configured' }],
      versions: [{ label: 'Node.js', value: 'v20' }],
      server: [{ label: 'Base URL', value: 'https://app.convocx.com' }],
      uploads: [{ label: 'Media disk', value: 'local' }],
      features: [{ key: 'AI_ASSIST', label: 'AI assist', value: 'Disabled' }],
      mail: [{ label: 'Mailer', value: 'not configured' }],
    });
    if (url.startsWith('/api/admin/console/webhooks')) return json({ webhooks: [{ id: 'swh-1', name: 'n8n all events', url: 'https://n8n.bluespace.ng/webhook/app', method: 'POST', maxAttempts: 3, active: true, hasSecret: true, events: ['conversation.created'] }] });
    if (url.startsWith('/api/rbac/super-admins/') && method === 'PUT') return json({ userId: url.split('/')[4], stage: 2 });
    if (url.startsWith('/api/integrations/') && url.endsWith('/connect') && method === 'POST') {
      patchedIntegration = JSON.parse(String(init?.body ?? '{}'));
      const provider = url.split('/')[3];
      return json({ connection: { id: 'conn-1', provider, status: 'connected', config: {}, webhookUrl: `http://local/api/webhooks/integrations/${provider}/tok-1`, createdAt: '2026-12-15T10:00:00Z' }, webhookUrl: `http://local/api/webhooks/integrations/${provider}/tok-1` }, 201);
    }
    if (url.startsWith('/api/integrations/') && url.endsWith('/events')) return json({ events: [{ id: 'ev-1', provider: 'paystack', payload: '{"event":"charge.success"}', event_type: 'charge.success', contact_id: 'ct-1', created_at: '2026-12-08T10:00:00Z' }] });
    if (url === '/api/integrations') return json({ providers: {}, connections: [], platformOauth: { shopify: false }, planHasIntegrations: true });
    if (url.startsWith('/api/webhooks/integrations/')) return json({ events: [{ id: 'ev-1', provider: 'paystack', payload: '{"event":"charge.success"}', created_at: '2026-12-08T10:00:00Z' }] });
    if (url.startsWith('/api/admin/settings') && method === 'PATCH') {
      patchedSettings = JSON.parse(String(init?.body ?? '{}'));
      return json({ updated: true });
    }
    if (url.startsWith('/api/admin/settings')) return json({});
    if (url.startsWith('/api/conversations')) {
      return json({ data: [{ id: 'c1', status: 'open', subject: 'Order help', channel_name: 'Support WhatsApp', participant_data: { name: 'Ada' }, created_at: '2026-12-07T10:00:00Z', updated_at: '2026-12-07T11:00:00Z', unread_count: 0 }], total: 1, limit: 30, offset: 0 });
    }
    return json({ error: 'nf' }, 404);
  });
}

describe('TemplatesPage (message templates + WhatsApp approval status)', () => {
  beforeEach(() => {
    fetchMock = pageMockApi();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders templates as cards with a Use action', async () => {
    render(<Harness><TemplatesPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('templates-row').length).toBe(3), { timeout: 3000 });
    expect(screen.getByText('Invoice ready')).toBeTruthy();
    expect(screen.getByTestId('templates-use-t-1')).toBeTruthy();
  });

  it('creates a template through the API with the chosen platform', async () => {
    render(<Harness><TemplatesPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('templates-row').length).toBe(3), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('templates-new'));
    fireEvent.change(screen.getByTestId('templates-name-input'), { target: { value: 'Refund note' } });
    fireEvent.click(screen.getByTestId('templates-token-first_name'));
    fireEvent.click(screen.getByTestId('templates-save'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/templates') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
      const sent = JSON.parse(String(posts[0][1]?.body));
      expect(sent.name).toBe('Refund note');
      expect(sent.body).toContain('{{first_name}}');
    });
  });

  it('shows WhatsApp templates with their Meta approval status', async () => {
    render(<Harness><TemplatesPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('templates-wa-section')).toBeTruthy(), { timeout: 3000 });
    await waitFor(() => expect(screen.getAllByTestId('templates-wa-row').length).toBe(2), { timeout: 3000 });
    expect((screen.getByTestId('templates-wa-status-order_update')).textContent).toBe('APPROVED');
    expect((screen.getByTestId('templates-wa-status-promo_march')).textContent).toBe('PENDING');
  });

  it('submits a new WhatsApp template to Meta', async () => {
    render(<Harness><TemplatesPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('templates-wa-row').length).toBe(2), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('templates-wa-new'));
    fireEvent.change(screen.getByTestId('templates-wa-name-input'), { target: { value: 'Delivery update' } });
    fireEvent.change(screen.getByTestId('templates-wa-body-input'), { target: { value: 'Your parcel {{1}} arrives {{2}}.' } });
    fireEvent.click(screen.getByTestId('templates-wa-save'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u).includes('/api/channels/oauth/whatsapp/ch-1/templates') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
      expect(JSON.parse(String(posts[0][1]?.body)).name).toBe('Delivery update');
    });
  });
});

describe('CannedPage (saved replies)', () => {
  beforeEach(() => {
    fetchMock = pageMockApi();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders inline saved replies grouped by category', async () => {
    render(<Harness><CannedPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('canned-row').length).toBe(2), { timeout: 3000 });
    expect(screen.getByText('Pay link')).toBeTruthy();
    expect(screen.queryByText('Invoice ready')).toBeNull();
  });

  it('creates a canned response pinned to the inline platform', async () => {
    render(<Harness><CannedPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('canned-row').length).toBe(2), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('canned-new'));
    fireEvent.change(screen.getByTestId('canned-name-input'), { target: { value: 'Welcome' } });
    fireEvent.change(screen.getByTestId('canned-body-input'), { target: { value: 'Hi {{first_name}}, welcome!' } });
    fireEvent.click(screen.getByTestId('canned-save'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/templates') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
      const sent = JSON.parse(String(posts[0][1]?.body));
      expect(sent.platform).toBe('inline');
      expect(sent.name).toBe('Welcome');
    });
  });
});

describe('CampaignsPage (segment broadcasts)', () => {
  beforeEach(() => {
    fetchMock = pageMockApi();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders campaigns with channel, segment and status', async () => {
    render(<Harness><CampaignsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('campaigns-row').length).toBe(1), { timeout: 3000 });
    expect(screen.getByText('March promo')).toBeTruthy();
    expect(screen.getByTestId('campaigns-status-cmp-1').textContent).toBe('draft');
  });

  it('creates a campaign against a channel and segment', async () => {
    render(<Harness><CampaignsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('campaigns-row').length).toBe(1), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('campaigns-new'));
    fireEvent.change(screen.getByTestId('campaigns-name-input'), { target: { value: 'April promo' } });
    fireEvent.change(screen.getByTestId('campaigns-body-input'), { target: { value: 'April deals are here' } });
    fireEvent.click(screen.getByTestId('campaigns-save'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/campaigns') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
      const sent = JSON.parse(String(posts[0][1]?.body));
      expect(sent.name).toBe('April promo');
      expect(sent.channelId).toBe('ch-1');
    });
  });

  it('sends a campaign and reports the tally', async () => {
    render(<Harness><CampaignsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('campaigns-row').length).toBe(1), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('campaigns-send-cmp-1'));
    await waitFor(() => {
      const sends = fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/campaigns/cmp-1/send'));
      expect(sends.length).toBe(1);
    });
    await waitFor(() => expect(screen.getByTestId('campaigns-status-cmp-1').textContent).toBe('sent'));
  });
});

describe('Notifications / Knowledge / CSAT / Help / API pages', () => {
  beforeEach(() => {
    fetchMock = pageMockApi();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('NotificationsPage shows the activity feed and toggles preferences', async () => {
    render(<Harness><NotificationsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('notifications-row').length).toBe(1), { timeout: 3000 });
    expect(screen.getByText(/Order help updated/)).toBeTruthy();
    const toggle = screen.getByTestId('notifications-pref-newConversation').querySelector('input') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);
    // Per-event notification tones: selectable from a list + persisted with prefs.
    const tone = screen.getByTestId('notifications-tone-select-newMessageTone') as HTMLSelectElement;
    expect(tone.value).toBe('chime');
    expect(Array.from(tone.options).map((o) => o.value)).toContain('bell');
    fireEvent.change(tone, { target: { value: 'bell' } });
    expect((screen.getByTestId('notifications-tone-select-newMessageTone') as HTMLSelectElement).value).toBe('bell');
    expect(screen.getByTestId('notifications-tone-select-mentionTone')).toBeTruthy();
    expect(screen.getByTestId('notifications-tone-preview-newMessageTone')).toBeTruthy();
    // Gentle spaced unread reminder sound (defaults on, soft tone).
    const reminderTone = screen.getByTestId('notifications-tone-select-unreadReminderTone') as HTMLSelectElement;
    expect(reminderTone.value).toBe('soft');
    const reminderPref = screen.getByTestId('notifications-pref-unreadReminders').querySelector('input') as HTMLInputElement;
    expect(reminderPref.checked).toBe(true);
  });

  it('KnowledgePage lists seeded articles and creates a new one', async () => {
    render(<Harness><KnowledgePage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('knowledge-row').length).toBeGreaterThanOrEqual(2), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('knowledge-new'));
    fireEvent.change(screen.getByTestId('knowledge-title-input'), { target: { value: 'SLA policy' } });
    const kbBody = screen.getByTestId('knowledge-body-input') as HTMLElement;
    kbBody.innerHTML = 'We reply within 4 hours.';
    fireEvent.input(kbBody);
    fireEvent.click(screen.getByTestId('knowledge-save'));
    await waitFor(() => expect(screen.getByText('SLA policy')).toBeTruthy());
  });

  it('CsatPage shows the snapshot cards and saves settings', async () => {
    render(<Harness><CsatPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('csat-stats')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('csat-avg').textContent).toBe('—');
    const messageInput = screen.getByTestId('csat-message-input') as HTMLTextAreaElement;
    fireEvent.change(messageInput, { target: { value: 'Rate us!' } });
    expect((screen.getByTestId('csat-message-input') as HTMLTextAreaElement).value).toBe('Rate us!');
  });

  it('HelpPage renders guides with links', () => {
    render(<Harness><HelpPage /></Harness>);
    expect(screen.getAllByTestId('help-card').length).toBe(6);
    expect(screen.getByTestId('help-contact')).toBeTruthy();
  });

  it('ApiPage generates, rotates and revokes tokens with expiry', async () => {
    render(<Harness><ApiPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('api-token-name')).toBeTruthy());
    fireEvent.change(screen.getByTestId('api-token-name'), { target: { value: 'Reporting' } });
    fireEvent.change(screen.getByTestId('api-token-password'), { target: { value: 'my-password' } });
    fireEvent.change(screen.getByTestId('api-token-expiry'), { target: { value: '30' } });
    fireEvent.click(screen.getByTestId('api-token-generate'));
    expect(await screen.findByTestId('api-token-reveal')).toBeTruthy();
    expect(screen.getAllByTestId('api-token-row').length).toBe(1);
    const firstRow = screen.getAllByTestId('api-token-row')[0];
    expect(firstRow.textContent).toContain('Expires');
    const createCall = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/account/tokens' && i?.method === 'POST');
    expect(JSON.parse(String(createCall?.[1]?.body))).toMatchObject({ name: 'Reporting', expiresInDays: 30, password: 'my-password' });
    fireEvent.click(screen.getByTestId(/api-token-rotate-tok-/));
    await waitFor(() => expect(screen.getAllByTestId('api-token-row').length).toBe(2));
    expect(screen.getByTestId('api-token-reveal').textContent).toContain('cx_rotatedtoken');
    fireEvent.click(screen.getAllByTestId(/api-token-revoke-tok-/)[0]);
    await waitFor(() => expect(screen.getAllByTestId('api-token-row').length).toBe(1));
  });
});

describe('AdminConsolePage (impersonation console)', () => {
  beforeEach(() => {
    patchedSettings = null;
    fetchMock = pageMockApi();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the two-column console shell (nav + content)', async () => {
    render(<Harness><AdminConsolePage /></Harness>);
    expect(await screen.findByTestId('admin-body')).toBeTruthy();
    expect(screen.getByTestId('admin-nav-home')).toBeTruthy();
  });

  it('configures platform discovery provider fallback keys', async () => {
    render(<Harness><AdminConsolePage /></Harness>);
    fireEvent.click(await screen.findByTestId('admin-nav-discovery', {}, { timeout: 3000 }));
    await waitFor(() => expect(screen.getByTestId('admin-discovery-row-foursquare')).toBeTruthy());
    expect(screen.getByTestId('admin-discovery-status-foursquare').textContent).toContain('Not configured');
    fireEvent.change(screen.getByTestId('admin-discovery-key-foursquare'), { target: { value: 'platform-fsq-key-9876' } });
    fireEvent.click(screen.getByTestId('admin-discovery-save-foursquare'));
    await waitFor(() => expect(screen.getByTestId('admin-discovery-status-foursquare').textContent).toContain('Platform key ending 9876'));
    const put = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/admin/console/discovery-providers' && (i?.method ?? 'GET') === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ providers: { foursquare: { apiKey: 'platform-fsq-key-9876', enabled: true } } });
  });

  it('lists platform users with accounts and super admin stages', async () => {
    render(<Harness><AdminConsolePage /></Harness>);
    fireEvent.click(await screen.findByTestId('admin-nav-users', {}, { timeout: 3000 }));
    await waitFor(() => expect(screen.getAllByTestId('admin-user-row').length).toBe(1), { timeout: 3000 });
    expect(screen.getByText('ops@allpost.co')).toBeTruthy();
  });

  it('creates a new user ( incl. super admin role) from the dialog', async () => {
    render(<Harness><AdminConsolePage /></Harness>);
    fireEvent.click(await screen.findByTestId('admin-nav-users', {}, { timeout: 3000 }));
    await waitFor(() => expect(screen.getAllByTestId('admin-user-row').length).toBe(1), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('admin-create-user'));
    fireEvent.change(screen.getByTestId('admin-create-email'), { target: { value: 'newadmin@acme.test' } });
    fireEvent.change(screen.getByTestId('admin-create-name'), { target: { value: 'New Admin' } });
    fireEvent.change(screen.getByTestId('admin-create-password'), { target: { value: 'Password123!' } });
    fireEvent.click(screen.getByTestId('admin-create-submit'));
    await waitFor(() => expect(screen.getAllByTestId('admin-user-row').length).toBe(2), { timeout: 3000 });
    expect(screen.getByText('newadmin@acme.test')).toBeTruthy();
    const posts = fetchMock.mock.calls.filter(([u, i]) => String(u) === '/api/rbac/users' && (i?.method ?? 'GET') === 'POST');
    expect(posts.length).toBe(1);
  });

  it('starts an impersonation session through the API', async () => {
    render(<Harness><AdminConsolePage /></Harness>);
    fireEvent.click(await screen.findByTestId('admin-nav-users', {}, { timeout: 3000 }));
    await waitFor(() => expect(screen.getAllByTestId('admin-user-row').length).toBe(1), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('admin-impersonate-u1'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/rbac/impersonate') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
      expect(JSON.parse(String(posts[0][1]?.body)).userId).toBe('u1');
    });
  });

  it('shows system status with SMTP + S3 test buttons', async () => {
    render(<Harness><AdminConsolePage /></Harness>);
    fireEvent.click(await screen.findByTestId('admin-nav-status', {}, { timeout: 3000 }));
    expect(await screen.findByTestId('admin-status-mail')).toBeTruthy();
    expect(screen.getByTestId('admin-test-mail')).toBeTruthy();
    expect(screen.getByTestId('admin-test-storage')).toBeTruthy();
  });

  it('lists app-level webhooks', async () => {
    render(<Harness><AdminConsolePage /></Harness>);
    fireEvent.click(await screen.findByTestId('admin-nav-webhooks', {}, { timeout: 3000 }));
    expect(await screen.findByTestId('admin-webhooks-table')).toBeTruthy();
    expect(screen.getAllByTestId('admin-webhooks-row').length).toBe(1);
  });
});

describe('IntegrationsPage (per-workspace e-commerce / payments / custom webhooks)', () => {
  beforeEach(() => {
    patchedSettings = null;
    patchedIntegration = null;
    fetchMock = pageMockApi();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the grouped catalogue distinct from Channels', async () => {
    render(<Harness><IntegrationsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('integrations-card-woocommerce')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('integrations-card-paystack')).toBeTruthy();
    expect(screen.getByTestId('integrations-card-flutterwave')).toBeTruthy();
    expect(screen.getByTestId('integrations-card-monnify')).toBeTruthy();
    expect(screen.getByTestId('integrations-card-shopify')).toBeTruthy();
    expect(screen.getByTestId('integrations-card-custom')).toBeTruthy();
    expect((screen.getByTestId('integrations-status-paystack')).textContent).toBe('Not connected');
    // Super-admin platform services (Google Translate, RealtimeKit) are not workspace apps.
    expect(screen.queryByTestId('integrations-card-google-translate')).toBeNull();
    expect(screen.queryByTestId('integrations-card-realtimekit')).toBeNull();
  });

  it('connects an integration for THIS workspace with its own webhook URL', async () => {
    render(<Harness><IntegrationsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('integrations-card-paystack')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('integrations-card-paystack'));
    expect(await screen.findByTestId('integrations-webhook')).toBeTruthy();
    expect(screen.getByTestId('integrations-webhook').textContent).toContain('/api/webhooks/integrations/paystack');
    const paystackGuide = await screen.findByTestId('integrations-guide-paystack');
    expect(paystackGuide.getAttribute('href')).toBe('https://convocx.com/knowledge-base/apps/paystack');
    expect(paystackGuide.getAttribute('data-guide-visibility')).toBe('public');
    fireEvent.change(screen.getByTestId('integrations-field-secretKey'), { target: { value: 'sk_test_x' } });
    fireEvent.click(screen.getByTestId('integrations-save'));
    await waitFor(() => expect(patchedIntegration).not.toBeNull());
    expect(patchedIntegration?.credentials).toMatchObject({ secretKey: 'sk_test_x' });
    // No longer written into global platform settings.
    expect(patchedSettings).toBeNull();
  });

  it('does not show a manual setup guide for one-click apps', async () => {
    render(<Harness><IntegrationsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('integrations-card-shopify')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('integrations-card-shopify'));
    expect(await screen.findByTestId('integrations-needs-admin-shopify')).toBeTruthy();
    expect(screen.queryByTestId('integrations-guide-shopify')).toBeNull();
  });

  it('OAuth providers ask the admin to configure instead of showing key fields', async () => {
    render(<Harness><IntegrationsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('integrations-card-shopify')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('integrations-card-shopify'));
    // platformOauth.shopify is false in the mock → honest admin notice, no token field.
    expect(await screen.findByTestId('integrations-needs-admin-shopify')).toBeTruthy();
    expect(screen.queryByTestId('integrations-field-accessToken')).toBeNull();
    expect(screen.queryByTestId('integrations-save')).toBeNull();
  });

  it('renders Bachs + Paddle payment apps with official logos', async () => {
    render(<Harness><IntegrationsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('integrations-card-bachs')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('integrations-card-paddle')).toBeTruthy();
    expect(screen.getByTestId('integrations-card-bachs').querySelector('img')?.getAttribute('src')).toContain('/logos/bachs.png');
    expect(screen.getByTestId('integrations-card-paddle').querySelector('img')?.getAttribute('src')).toContain('/logos/paddle.svg');
    expect(screen.getByTestId('integrations-card-paystack').querySelector('img')?.getAttribute('src')).toContain('/logos/paystack.png');
  });

  it('lists lead-generation platforms and sends a test lead', async () => {
    const leadFetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/integrations') {
        return new Response(JSON.stringify({
          providers: {},
          connections: [{ id: 'conn-fb', provider: 'facebook-leads', status: 'connected', config: {}, webhookUrl: 'https://app.convocx.com/api/webhooks/integrations/facebook-leads/tok-fb', createdAt: '2026-12-17T10:00:00Z' }],
          platformOauth: {}, planHasIntegrations: true,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === '/api/integrations/facebook-leads/events') {
        return new Response(JSON.stringify({ events: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === '/api/integrations/facebook-leads/test-lead') {
        return new Response(JSON.stringify({ ok: true, provider: 'facebook-leads', contactId: 'ct-lead', taskId: 'task-lead', eventId: 'ev-lead', lead: { name: 'Ada Lead', email: 'lead@example.com' } }), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'nf' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', leadFetch);
    render(<Harness><IntegrationsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('integrations-group-Lead Generation')).toBeTruthy(), { timeout: 3000 });
    for (const id of ['facebook-leads', 'instagram-leads', 'linkedin-leads', 'google-ads', 'tiktok-leads', 'webhook-leads']) {
      expect(screen.getByTestId(`integrations-card-${id}`)).toBeTruthy();
    }
    fireEvent.click(screen.getByTestId('integrations-card-facebook-leads'));
    expect(await screen.findByTestId('integrations-webhook')).toBeTruthy();
    expect(screen.getByTestId('integrations-webhook').textContent).toContain('/api/webhooks/integrations/facebook-leads/tok-fb');
    fireEvent.click(await screen.findByTestId('integrations-test-lead'));
    await waitFor(() => expect(leadFetch.mock.calls.some(([u]) => String(u) === '/api/integrations/facebook-leads/test-lead')).toBe(true), { timeout: 3000 });
  });

  it('shows plan gating and admin-disabled state from the integration API', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/integrations') {
        return new Response(JSON.stringify({
          providers: {},
          connections: [],
          platformOauth: { shopify: false },
          platformDisabled: { shopify: true },
          planHasIntegrations: false,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'nf' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    }));
    render(<Harness><IntegrationsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('integrations-plan-gate')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('integrations-plan-gate').textContent).toContain('integrations');
    expect(screen.getByTestId('integrations-locked-bachs')).toBeTruthy();
    fireEvent.click(screen.getByTestId('integrations-card-shopify'));
    expect(await screen.findByTestId('integrations-admin-disabled-shopify')).toBeTruthy();
    expect(screen.queryByTestId('integrations-save')).toBeNull();
  });
});

describe('ContactsPage app records linking (CRM ↔ apps)', () => {
  beforeEach(() => {
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/contacts/duplicates')) return json({ duplicates: [] });
      if (url.startsWith('/api/contacts/ct-1/integration-events')) {
        return json({
          contact: { id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', phone: null },
          events: [
            {
              id: 'ev-1', provider: 'woocommerce', event_type: 'order.created', created_at: '2026-12-08T10:00:00Z',
              payload: JSON.stringify({ id: 1042, number: '1042', status: 'processing', total: '125.50', currency: 'USD', billing: { email: 'ada@example.com', first_name: 'Ada', last_name: 'Lovelace' }, line_items: [{ name: 'ConvoCX Pro Plan', quantity: 2, price: '50.00' }] }),
            },
            {
              id: 'ev-2', provider: 'paystack', event_type: 'charge.success', created_at: '2026-12-08T09:00:00Z',
              payload: JSON.stringify({ event: 'charge.success', data: { reference: 'ref_abc', status: 'success', amount: 150000, currency: 'NGN', customer: { email: 'ada@example.com' } } }),
            },
          ],
        });
      }
      if (url.startsWith('/api/contacts/ct-1')) {
        return json({
          contact: { id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', phone: null, additional_attributes: {} },
          identities: [], conversations: [], notes: [],
        });
      }
      if (url.startsWith('/api/contacts')) {
        return json({ contacts: [{ id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', phone: null, channels: ['email'], identities: 1, conversations: 1 }] });
      }
      return json({ error: 'nf' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows WooCommerce line-item products and Paystack payments on the contact CRM card', async () => {
    render(<Harness><ContactsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('contacts-row-ct-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-row-ct-1'));
    await waitFor(() => expect(screen.getAllByTestId('contacts-app-record').length).toBe(2), { timeout: 3000 });
    const text = screen.getByTestId('contacts-app-records').textContent ?? '';
    expect(text).toContain('WooCommerce order #1042');
    expect(text).toContain('ConvoCX Pro Plan');
    expect(text).toContain('Paystack payment — success');
    expect(text).toContain('#ref_abc');
  });
});

describe('ContactsPage companies CRM', () => {
  const acme = {
    id: 'co-1', name: 'Acme Ltd', domain: 'acme.test', website: 'https://acme.test', email: 'hello@acme.test',
    phone: null, industry: 'Retail', address: null, notes: 'Key account', contacts: 2, staff_count: 1, customer_count: 1,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  };
  beforeEach(() => {
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/contacts/duplicates')) return json({ duplicates: [] });
      if (url.startsWith('/api/contacts')) return json({ contacts: [] });
      if (url === '/api/companies' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ company: { ...acme, ...body, id: 'co-new', contacts: 0, staff_count: 0, customer_count: 0 } }, 201);
      }
      if (url.startsWith('/api/companies/co-new')) return json({ company: { ...acme, name: 'NewCo', id: 'co-new', contacts: 0, staff_count: 0, customer_count: 0 }, contacts: [] });
      if (url.startsWith('/api/companies/co-1')) {
        return json({
          company: acme,
          contacts: [
            { id: 'ct-1', name: 'Ada Lovelace', email: 'ada@acme.test', phone: null, company_role: 'staff', title: 'CTO', conversations: 2 },
            { id: 'ct-2', name: 'Grace Hopper', email: 'grace@acme.test', phone: null, company_role: 'customer', title: null, conversations: 1 },
          ],
        });
      }
      if (url.startsWith('/api/companies')) return json({ companies: [acme] });
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists companies and shows linked staff/customer records with roles', async () => {
    render(<Harness><ContactsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('contacts-tab-companies')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-tab-companies'));
    expect(await screen.findByTestId('companies-row-co-1')).toBeTruthy();
    fireEvent.click(screen.getByTestId('companies-row-co-1'));
    await waitFor(() => expect(screen.getByTestId('company-contact-ct-1')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('company-contact-ct-1').textContent).toContain('Staff');
    expect(screen.getByTestId('company-contact-ct-2').textContent).toContain('Customer');
    expect(screen.getByTestId('company-role-counts').textContent).toContain('1 staff');
    expect(screen.getByTestId('company-contact-ct-1').textContent).toContain('Ada Lovelace');
  });

  it('creates a company from the Companies tab dialog', async () => {
    render(<Harness><ContactsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('contacts-tab-companies')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-tab-companies'));
    fireEvent.click(screen.getByTestId('companies-add'));
    fireEvent.change(screen.getByTestId('company-form-name'), { target: { value: 'NewCo' } });
    fireEvent.click(screen.getByTestId('company-form-save'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u) === '/api/companies' && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
      expect(JSON.parse(String(posts[0][1]?.body)).name).toBe('NewCo');
    });
  });
});

describe('+ New conversation compose', () => {
  beforeEach(() => {
    patchedSettings = null;
    fetchMock = pageMockApi();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('prefills the body from the share-target initialBody prop', async () => {
    render(<Harness><ComposeConversationDialog open initialChannelId="ch-1" initialBody="Shared from another app" onOpenChange={() => {}} /></Harness>);
    await screen.findByTestId('compose-channel', {}, { timeout: 3000 });
    await waitFor(() => {
      const body = screen.getByTestId('compose-body').querySelector('textarea') as HTMLTextAreaElement | null;
      expect(body?.value ?? (screen.getByTestId('compose-body') as HTMLTextAreaElement).value).toContain('Shared from another app');
    });
  });

  it('lists connected channels and creates a conversation through the API', async () => {
    render(<Harness><ComposeConversationDialog open initialChannelId="ch-1" onOpenChange={() => {}} /></Harness>);
    await screen.findByTestId('compose-channel', {}, { timeout: 3000 });
    await waitFor(() => {
      const sel = screen.getByTestId('compose-channel') as HTMLSelectElement;
      expect(sel.options.length).toBeGreaterThan(1);
    }, { timeout: 3000 });
    fireEvent.change(screen.getByTestId('compose-channel'), { target: { value: 'ch-1' } });
    fireEvent.change(screen.getByTestId('compose-recipient-phone'), { target: { value: '+2348031112233' } });
    fireEvent.change(screen.getByTestId('compose-body'), { target: { value: 'Hello, about your order…' } });
    fireEvent.click(screen.getByTestId('compose-submit'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/conversations') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
      const sent = JSON.parse(String(posts[0][1]?.body));
      expect(sent.channelId).toBe('ch-1');
      expect(sent.recipient.phone).toBe('+2348031112233');
      expect(sent.body).toContain('Hello, about your order');
    });
  });
});

describe('ChannelsPage Update dialog (credential fix flow)', () => {
  beforeEach(() => {
    patchedSettings = null;
    fetchMock = pageMockApi();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('patches credentials with merge semantics for manual platforms', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-card-menu-ch-1').querySelector('button') ?? screen.getByTestId('channels-card-menu-ch-1'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit suffix' }));
    // The Update dialog shows the platform's credential fields (empty = unchanged).
    expect(await screen.findByTestId('channels-update-botToken')).toBeTruthy();
    fireEvent.change(screen.getByTestId('channels-update-botToken'), { target: { value: 'new-bot-token' } });
    fireEvent.click(screen.getByTestId('channels-update-save'));
    await waitFor(() => {
      const patches = fetchMock.mock.calls.filter(([u, i]) => /\/api\/channels\/ch-1$/.test(String(u)) && (i?.method ?? 'GET') === 'PATCH');
      expect(patches.length).toBe(1);
      const sent = JSON.parse(String(patches[0][1]?.body));
      expect(sent.credentials).toMatchObject({ botToken: 'new-bot-token' });
    });
  });
});
