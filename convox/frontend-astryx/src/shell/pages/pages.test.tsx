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

let fetchMock: ReturnType<typeof vi.fn>;
let patchedSettings: Record<string, unknown> | null = null;

const channels = [
  { id: 'ch-1', name: 'Support WhatsApp', platform: 'whatsapp', isActive: true, connectionStatus: 'connected', portalInboxId: 1, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
  { id: 'ch-2', name: 'Site Web chat', platform: 'website', isActive: true, connectionStatus: 'connected', portalInboxId: 2, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
];

const platforms = [
  { id: 'whatsapp', name: 'WhatsApp', description: 'WhatsApp Business messages', icon: 'chat', fields: [{ key: 'botToken', label: 'Bot Token', type: 'password', required: true }] },
  { id: 'website', name: 'Web chat', description: 'Website live chat widget', icon: 'globe', fields: [{ key: 'domain', label: 'Domain', type: 'text', required: true, default: 'example.com' }] },
];

function mockApi() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.startsWith('/api/channels/platforms/list')) {
      return new Response(JSON.stringify({ platforms }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith('/api/channels/') && method === 'DELETE') {
      return new Response(JSON.stringify({ deleted: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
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
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  });
}

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

describe('ChannelsPage (AllPost Social Accounts parity)', () => {
  beforeEach(() => {
    fetchMock = mockApi();
    patchedSettings = null;
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the account grid with cards, badges and the connect toolbar', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getAllByTestId('channels-card').length).toBe(2), { timeout: 3000 });
    expect(screen.getByText('Support WhatsApp')).toBeTruthy();
    expect(screen.getByText('Site Web chat')).toBeTruthy();
    expect(screen.getByTestId('channels-connect')).toBeTruthy();
    expect(screen.getByPlaceholderText('Search accounts')).toBeTruthy();
  });

  it('search filters the cards', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.change(screen.getByPlaceholderText('Search accounts'), { target: { value: 'whatsapp' } });
    expect(screen.getAllByTestId('channels-card').length).toBe(1);
  });

  it('card menu exposes Update, Re-authenticate, Copy ID and Delete', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-card-menu-ch-1'));
    expect(await screen.findByRole('menuitem', { name: 'Update' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Re-authenticate' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Copy ID' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeTruthy();
  });

  it('connect flow lists platforms then renders the dynamic credential form', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-connect'));
    expect(await screen.findByTestId('channels-platform-whatsapp')).toBeTruthy();
    fireEvent.click(screen.getByTestId('channels-platform-whatsapp'));
    expect(await screen.findByTestId('channels-field-botToken')).toBeTruthy();
    fireEvent.click(screen.getByTestId('channels-connect-submit'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/channels') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(0); // required botToken missing — no submit
    });
    fireEvent.change(screen.getByTestId('channels-field-botToken'), { target: { value: 'tok' } });
    fireEvent.click(screen.getByTestId('channels-connect-submit'));
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/channels') && (i?.method ?? 'GET') === 'POST');
      expect(posts.length).toBe(1);
    });
  });

  it('delete confirms before calling the API', async () => {
    render(<Harness><ChannelsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('channels-grid')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('channels-card-menu-ch-1'));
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
    // Trimmed to messaging: no AI/media/shortener groups.
    expect(screen.queryByTestId('services-item-openai')).toBeNull();
    expect(screen.queryByTestId('services-item-shlink')).toBeNull();
    expect(screen.getByTestId('services-item-telegram')).toBeTruthy();
    expect(screen.getByTestId('services-item-voice')).toBeTruthy();
    expect(screen.queryByTestId('services-item-pinterest')).toBeNull();
    // whatsapp selected by default (first messaging provider): saved config loaded
    await waitFor(() => expect((screen.getByTestId('services-whatsapp-appid') as HTMLInputElement).value).toBe('123'));
    expect((screen.getByTestId('services-whatsapp-secret') as HTMLInputElement).type).toBe('password');
    expect((screen.getByTestId('services-whatsapp-active') as HTMLInputElement).checked).toBe(true);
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
