import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { ContactsPage } from './ContactsPage';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

const memory = {
  id: 'mem-1', contact_id: 'ct-1', source: 'chat', kind: 'preference',
  content: 'Prefers WhatsApp follow-ups', confidence: 0.9, active: true, created_at: '2026-12-17T10:00:00Z',
};
const contact = { id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', phone: null, channels: ['email'], identities: 1, conversations: 1 };

describe('Contact preview AI memories', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let memories: typeof memory[];

  beforeEach(() => {
    memories = [memory];
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/teams/members')) return json({ members: [] });
      if (url.startsWith('/api/contacts/duplicates')) return json({ duplicates: [] });
      if (url.startsWith('/api/contacts/ct-1/integration-events')) return json({ events: [] });
      if (url.startsWith('/api/contacts/ct-1/timeline')) return json({ events: [], total: 0 });
      if (url.startsWith('/api/contacts/ct-1') && method === 'PATCH') return json({ contact: { id: 'ct-1' } });
      if (url.startsWith('/api/contacts/ct-1') && method === 'GET') return json({ contact: { id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', additional_attributes: {} }, identities: [], conversations: [], notes: [] });
      if (url === '/api/contacts' || url.startsWith('/api/contacts?')) return json({ contacts: [contact] });
      if (url.startsWith('/api/companies')) return json({ companies: [] });
      if (url.startsWith('/api/crm/tasks')) return json({ tasks: [] });
      if (url.startsWith('/api/ai/memories/learn') && method === 'POST') {
        memories = [{ ...memory, id: 'mem-2', content: 'Will renew next quarter', kind: 'commitment', source: 'chat' }, ...memories];
        return json({ memories: [memories[0]], mode: 'rules', saved: 1 });
      }
      if (url.startsWith('/api/ai/memories') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        const created = { ...memory, id: 'mem-new', content: body.content, kind: body.kind, source: 'manual' };
        memories = [created, ...memories];
        return json({ memory: created }, 201);
      }
      if (url.startsWith('/api/ai/memories/mem-1') && method === 'DELETE') {
        memories = memories.filter((m) => m.id !== 'mem-1');
        return json({ deleted: true });
      }
      if (url.startsWith('/api/ai/memories')) return json({ memories, summary: { total: memories.length, byKind: {}, bySource: {} } });
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows contact memories, adds/deletes a memory and learns from chats', async () => {
    render(<Harness><ContactsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('contacts-row-ct-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-row-ct-1'));
    await waitFor(() => expect(screen.getByTestId('contact-ai-memories-card')).toBeTruthy(), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('contact-memory-mem-1').textContent).toContain('Prefers WhatsApp follow-ups'), { timeout: 3000 });

    fireEvent.change(screen.getByTestId('contact-memory-kind'), { target: { value: 'commitment' } });
    fireEvent.change(screen.getByTestId('contact-memory-input'), { target: { value: 'Will send documents tomorrow' } });
    fireEvent.click(screen.getByTestId('contact-memory-add'));
    await waitFor(() => expect(screen.getByTestId('contact-ai-memories-card').textContent).toContain('Will send documents tomorrow'), { timeout: 3000 });
    const createCall = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/ai/memories' && (i?.method ?? 'GET') === 'POST');
    expect(JSON.parse(String(createCall![1]?.body))).toEqual({ content: 'Will send documents tomorrow', kind: 'commitment', contactId: 'ct-1' });

    fireEvent.click(screen.getByTestId('contact-ai-learn'));
    await waitFor(() => {
      const c = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/ai/memories/learn' && (i?.method ?? 'GET') === 'POST');
      expect(c).toBeTruthy();
      expect(JSON.parse(String(c![1]?.body))).toEqual({ contactId: 'ct-1' });
    }, { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('contact-ai-memories-card').textContent).toContain('Will renew next quarter'), { timeout: 3000 });

    fireEvent.click(screen.getByTestId('contact-memory-delete-mem-1'));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => String(u) === '/api/ai/memories/mem-1' && (i?.method ?? 'GET') === 'DELETE')).toBe(true), { timeout: 3000 });
  }, 15000);
});
