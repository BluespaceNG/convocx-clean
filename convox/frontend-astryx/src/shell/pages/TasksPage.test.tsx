import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { TasksPage } from './TasksPage';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

const task = {
  id: 'task-1', contact_id: 'ct-1', contact_name: 'Ada Lovelace', title: 'Send quote',
  due_at: '2026-12-20T10:00:00Z', status: 'open', priority: 'high', assigned_to: 'u-1',
  assigned_to_name: 'Ada Agent', created_at: '2026-12-17T10:00:00Z',
};

describe('TasksPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/teams/members')) return json({ members: [{ id: 'u-1', email: 'a@x.co', displayName: 'Ada Agent', role: 'agent', avatarUrl: null, createdAt: '' }] });
      if (url.startsWith('/api/crm/tasks') && method === 'GET') return json({ tasks: [task] });
      if (url.startsWith('/api/crm/tasks') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ task: { ...task, id: 'task-new', status: 'open', assigned_to_name: '', ...body } }, 201);
      }
      if (url.startsWith('/api/crm/tasks/task-1') && method === 'PATCH') return json({ task: { ...task, status: 'done', completed_at: '2026-12-17T12:00:00Z' } });
      if (url.startsWith('/api/crm/tasks/task-1') && method === 'DELETE') return json({ deleted: true });
      if (url === '/api/contacts') return json({ contacts: [{ id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', channels: [], identities: 0, conversations: 1 }] });
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists tasks, completes them and filters by status + assigned to me', async () => {
    render(<Harness><TasksPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('task-row-task-1')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('task-row-task-1').textContent).toContain('Send quote');
    expect(screen.getByTestId('task-row-task-1').textContent).toContain('Ada Lovelace');

    fireEvent.click(screen.getByTestId('task-toggle-task-1'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u]) => String(u) === '/api/crm/tasks/task-1');
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call![1]?.body))).toEqual({ status: 'done' });
    }, { timeout: 3000 });

    fireEvent.click(screen.getByTestId('tasks-status-done'));
    fireEvent.click(screen.getByTestId('tasks-mine'));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/crm/tasks?') && String(u).includes('status=done') && String(u).includes('assigned_to=me'))).toBe(true);
    }, { timeout: 3000 });
  });

  it('creates a task from the dialog and deletes a task', async () => {
    render(<Harness><TasksPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('task-row-task-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('tasks-add'));
    await waitFor(() => expect(screen.getByTestId('tasks-new-title')).toBeTruthy(), { timeout: 3000 });
    fireEvent.change(screen.getByTestId('tasks-new-title'), { target: { value: 'Follow up on payment' } });
    fireEvent.change(screen.getByTestId('tasks-new-priority'), { target: { value: 'urgent' } });
    fireEvent.change(screen.getByTestId('tasks-new-contact'), { target: { value: 'ct-1' } });
    fireEvent.click(screen.getByTestId('tasks-new-save'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/crm/tasks' && (i?.method ?? 'GET') === 'POST');
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call![1]?.body))).toMatchObject({
        title: 'Follow up on payment', priority: 'urgent', contactId: 'ct-1',
      });
    }, { timeout: 3000 });

    fireEvent.click(screen.getByTestId('task-delete-task-1'));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u, i]) => String(u).endsWith('/api/crm/tasks/task-1') && (i?.method ?? 'GET') === 'DELETE')).toBe(true);
    }, { timeout: 3000 });
  });
});
