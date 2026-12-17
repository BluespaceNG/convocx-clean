import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { ContactsPage } from './ContactsPage';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

const team = [
  { id: 'u-1', email: 'ada@agent.test', displayName: 'Ada Agent', role: 'workspace_admin', avatarUrl: null, createdAt: '2026-01-01T00:00:00Z' },
];
const contacts = [
  { id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', phone: null, channels: ['email', 'facebook', 'instagram'], identities: 3, conversations: 2, lifecycle_stage: 'qualified', owner_id: 'u-1', owner_name: 'Ada Agent', lead_source: 'Referral' },
  { id: 'ct-2', name: 'Grace Hopper', email: 'grace@example.com', phone: null, channels: ['email'], identities: 1, conversations: 0, lifecycle_stage: 'lead', owner_id: null, owner_name: null },
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const detail = {
  contact: {
    id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', phone: '+234 801 234 5678',
    lifecycle_stage: 'qualified', owner_id: 'u-1', lead_source: 'Referral', company_role: 'customer',
    created_at: '2026-12-01T00:00:00Z', avatar_url: null,
    additional_attributes: { title: 'Head of Engineering', company: 'Analytical Engines', location: 'Lagos, Nigeria' },
  },
  identities: [{ channel_id: 'ch-1', source_id: 'ada@example.com', provider: 'email', channel_platform: 'email', channel_name: 'Email', handle: null }],
  conversations: [{ id: 'conv-1', subject: 'Order #1042', channel_name: 'Email', channel_platform: 'email', last_message_at: '2026-12-17T10:00:00Z', status: 'open' }],
  notes: [{ id: 'note-1', body: 'Prefers email follow-ups.', created_at: '2026-12-16T09:00:00Z' }],
};

const timelineEvents = [
  { id: 'conversation:conv-1', type: 'conversation', title: 'Order #1042', description: 'Email · open', at: '2026-12-17T10:00:00Z', meta: { conversationId: 'conv-1' } },
  { id: 'task:task-1', type: 'task', title: 'Send quote', description: 'Open · high', at: '2026-12-16T12:00:00Z', meta: { taskId: 'task-1' } },
  { id: 'note:note-1', type: 'note', title: 'Internal note', description: 'Prefers email follow-ups.', at: '2026-12-16T09:00:00Z', meta: {} },
  { id: 'app:ev-1', type: 'app', title: 'Paystack payment — success', description: 'paystack · success', at: '2026-12-15T09:00:00Z', meta: {} },
];

const tasks = [
  { id: 'task-1', contact_id: 'ct-1', title: 'Send quote', notes: null, due_at: '2099-12-20T10:00:00Z', status: 'open', priority: 'high', assigned_to: 'u-1', assigned_to_name: 'Ada Agent', created_at: '2026-12-16T12:00:00Z' },
];

describe('CRM list & preview features', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.startsWith('/api/teams/members')) return json({ members: team });
      if (url.startsWith('/api/contacts/duplicates')) return json({ duplicates: [] });
      if (url.startsWith('/api/contacts/ct-1/integration-events')) return json({ events: [] });
      if (url.startsWith('/api/contacts/ct-1/timeline')) return json({ events: timelineEvents, total: timelineEvents.length });
      if (url.startsWith('/api/crm/tasks') && method === 'GET') return json({ tasks });
      if (url.startsWith('/api/crm/tasks') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ task: { id: 'task-new', contact_id: 'ct-1', assigned_to_name: 'Ada Agent', status: 'open', created_at: '2026-12-17T11:00:00Z', ...body } }, 201);
      }
      if (url.startsWith('/api/crm/tasks/task-1') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ task: { ...tasks[0], ...body, completed_at: body.status === 'done' ? '2026-12-17T11:30:00Z' : null } });
      }
      if (url.startsWith('/api/contacts/bulk') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (body.action === 'delete') return json({ deleted: body.contactIds.length });
        return json({ updated: body.contactIds.length, contacts: [] });
      }
      if (url.startsWith('/api/contacts/ct-1') && method === 'PATCH') return json({ contact: detail.contact });
      if (url.startsWith('/api/contacts/ct-1')) return json(detail);
      if (url.startsWith('/api/contacts?')) return json({ contacts });
      if (url === '/api/contacts') return json({ contacts });
      if (url.startsWith('/api/companies')) return json({ companies: [] });
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('removes channel icon stacks from list rows and filters by lifecycle + owner', async () => {
    render(<Harness><ContactsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('contacts-row-ct-1')).toBeTruthy(), { timeout: 3000 });
    expect(document.querySelectorAll('.ccx-contacts__row-channels')).toHaveLength(0);
    expect(screen.getByTestId('contacts-row-ct-1').textContent).toContain('Qualified');
    expect(screen.getByTestId('contacts-select-ct-1')).toBeTruthy();

    fireEvent.change(screen.getByTestId('contacts-filter-stage'), { target: { value: 'qualified' } });
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/contacts?') && String(u).includes('lifecycle_stage=qualified'))).toBe(true);
    }, { timeout: 3000 });
    fireEvent.change(screen.getByTestId('contacts-filter-owner'), { target: { value: 'unassigned' } });
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('lifecycle_stage=qualified') && String(u).includes('owner_id=unassigned'))).toBe(true);
    }, { timeout: 3000 });
  });

  it('supports selecting contacts, bulk assigning lifecycle/owner and bulk delete', async () => {
    render(<Harness><ContactsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('contacts-row-ct-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-select-ct-1'));
    fireEvent.click(screen.getByTestId('contacts-select-ct-2'));
    expect(screen.getByTestId('contacts-bulk-bar').textContent).toContain('2 selected');

    fireEvent.change(screen.getByTestId('contacts-bulk-stage'), { target: { value: 'customer' } });
    fireEvent.change(screen.getByTestId('contacts-bulk-owner'), { target: { value: 'u-1' } });
    fireEvent.click(screen.getByTestId('contacts-bulk-apply'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/contacts/bulk' && (i?.method ?? 'GET') === 'POST');
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call![1]?.body))).toMatchObject({
        contactIds: ['ct-1', 'ct-2'], lifecycleStage: 'customer', ownerId: 'u-1',
      });
    }, { timeout: 3000 });

    fireEvent.click(screen.getByTestId('contacts-select-all'));
    fireEvent.click(screen.getByTestId('contacts-bulk-delete'));
    await waitFor(() => expect(screen.getByTestId('contacts-bulk-delete-confirm')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-bulk-delete-confirm'));
    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(([u, i]) => String(u) === '/api/contacts/bulk' && (i?.method ?? 'GET') === 'POST');
      expect(calls.some(([, i]) => JSON.parse(String(i?.body)).action === 'delete')).toBe(true);
    }, { timeout: 3000 });
  });

  it('shows lifecycle/owner, adds/completes tasks and filters the unified timeline', async () => {
    render(<Harness><ContactsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('contacts-row-ct-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-row-ct-1'));
    await waitFor(() => expect(screen.getByTestId('contact-tasks-card')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('contact-lifecycle-badge').textContent).toBe('Qualified');
    expect(screen.getByTestId('contact-owner-fact').textContent).toBe('Ada Agent');
    await waitFor(() => expect(screen.getByTestId('contact-task-task-1').textContent).toContain('Send quote'), { timeout: 3000 });
    expect(screen.getByTestId('contact-timeline-card').textContent).toContain('Order #1042');
    expect(screen.getByTestId('contact-timeline-card').textContent).toContain('Paystack payment');

    fireEvent.click(screen.getByTestId('contact-timeline-filter-note'));
    expect(screen.getByTestId('contact-timeline-card').textContent).toContain('Prefers email follow-ups.');
    expect(screen.getByTestId('contact-timeline-card').textContent).not.toContain('Order #1042');

    fireEvent.click(screen.getByTestId('contact-task-toggle-task-1'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u]) => String(u) === '/api/crm/tasks/task-1');
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call![1]?.body))).toEqual({ status: 'done' });
    }, { timeout: 3000 });

    fireEvent.change(screen.getByTestId('contact-task-title'), { target: { value: 'Send proposal' } });
    fireEvent.change(screen.getByTestId('contact-task-due'), { target: { value: '2026-12-20T10:00' } });
    fireEvent.change(screen.getByTestId('contact-task-priority'), { target: { value: 'high' } });
    fireEvent.click(screen.getByTestId('contact-task-add'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/crm/tasks' && (i?.method ?? 'GET') === 'POST');
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call![1]?.body))).toMatchObject({
        title: 'Send proposal', contactId: 'ct-1', priority: 'high', assignedTo: 'u-1',
      });
    }, { timeout: 3000 });
  });

  it('saves lifecycle stage, owner and lead source from the edit dialog', async () => {
    render(<Harness><ContactsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('contacts-row-ct-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-row-ct-1'));
    await waitFor(() => expect(screen.getByTestId('contacts-edit')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-edit'));
    await waitFor(() => expect(screen.getByTestId('contacts-edit-lifecycle')).toBeTruthy(), { timeout: 3000 });
    fireEvent.change(screen.getByTestId('contacts-edit-lifecycle'), { target: { value: 'customer' } });
    fireEvent.change(screen.getByTestId('contacts-edit-owner'), { target: { value: 'u-1' } });
    fireEvent.change(screen.getByTestId('contacts-edit-source'), { target: { value: 'Partner' } });
    fireEvent.click(screen.getByTestId('contacts-edit-save'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/contacts/ct-1' && (i?.method ?? 'GET') === 'PATCH');
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call![1]?.body))).toMatchObject({
        lifecycleStage: 'customer', ownerId: 'u-1', leadSource: 'Partner',
      });
    }, { timeout: 3000 });
  });
});
