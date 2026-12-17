import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { AiAssistantPage } from './AiAssistantPage';
import { AiHubPage } from './AiHubPage';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

const memory = {
  id: 'mem-1', contact_id: 'ct-1', contact_name: 'Ada Lovelace', source: 'chat', kind: 'preference',
  content: 'Prefers email follow-ups', confidence: 0.9, active: true, created_at: '2026-12-17T10:00:00Z',
};
const contact = { id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', channels: ['email'], identities: 1, conversations: 2 };

describe('AiAssistantPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let patchedSettings: Record<string, unknown> | null;

  beforeEach(() => {
    patchedSettings = null;
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/settings/workspace') && method === 'PATCH') {
        patchedSettings = JSON.parse(String(init?.body ?? '{}'));
        return json({ updated: true });
      }
      if (url.startsWith('/api/settings/workspace')) {
        return json({ aiAssistant: { autoReplyEnabled: false, autoReplyChannels: ['website'], useMemories: true, useKnowledgeBase: true } });
      }
      if (url.startsWith('/api/ai/usage')) {
        return json({
          summary: { calls: 4, tokenCalls: 3, ruleCalls: 1, promptTokens: 1200, completionTokens: 300, totalTokens: 1500, creditsUsed: 3 },
          rows: [{ id: 'u1', created_at: '2026-12-17T10:00:00Z', feature: 'reply_suggest', mode: 'token', provider: 'openai', model: 'gpt-4o-mini', prompt_tokens: 900, completion_tokens: 200, total_tokens: 1100, credits_used: 1, latency_ms: 420, success: true }],
        });
      }
      if (url.startsWith('/api/ai/memories/learn') && method === 'POST') return json({ memories: [], mode: 'rules', saved: 2 });
      if (url.startsWith('/api/ai/memories') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ memory: { id: 'mem-new', contact_name: 'Ada Lovelace', source: 'manual', active: true, created_at: '2026-12-17T11:00:00Z', ...body } }, 201);
      }
      if (url.startsWith('/api/ai/memories/mem-1') && method === 'DELETE') return json({ deleted: true });
      if (url.startsWith('/api/ai/memories')) return json({ memories: [memory], summary: { total: 1, byKind: { preference: 1 }, bySource: { chat: 1 } } });
      if (url.startsWith('/api/contacts')) return json({ contacts: [contact] });
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('saves auto-reply/memory settings and manages/learns memories', async () => {
    render(<Harness><AiAssistantPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('ai-settings-card')).toBeTruthy(), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('ai-memory-mem-1')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('ai-memory-mem-1').textContent).toContain('Prefers email follow-ups');
    expect(screen.getByTestId('ai-memory-stats').textContent).toContain('1 from chats');

    fireEvent.click(screen.getByTestId('ai-assistant-enabled'));
    fireEvent.click(screen.getByTestId('ai-assistant-channel-email'));
    fireEvent.click(screen.getByTestId('ai-assistant-save'));
    await waitFor(() => expect(patchedSettings).toBeTruthy(), { timeout: 3000 });
    expect(patchedSettings).toEqual({ aiAssistant: {
      autoReplyEnabled: true, autoReplyChannels: ['website', 'email'], useMemories: true, useKnowledgeBase: true,
    } });

    fireEvent.change(screen.getByTestId('ai-memory-contact'), { target: { value: 'ct-1' } });
    fireEvent.change(screen.getByTestId('ai-memory-kind'), { target: { value: 'commitment' } });
    fireEvent.change(screen.getByTestId('ai-memory-content'), { target: { value: 'Will renew next month' } });
    fireEvent.click(screen.getByTestId('ai-memory-add'));
    await waitFor(() => {
      const c = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/ai/memories' && (i?.method ?? 'GET') === 'POST');
      expect(c).toBeTruthy();
      expect(JSON.parse(String(c![1]?.body))).toEqual({ content: 'Will renew next month', kind: 'commitment', contactId: 'ct-1' });
    }, { timeout: 3000 });

    fireEvent.click(screen.getByTestId('ai-learn-contact'));
    await waitFor(() => {
      const c = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/ai/memories/learn' && (i?.method ?? 'GET') === 'POST');
      expect(c).toBeTruthy();
      expect(JSON.parse(String(c![1]?.body))).toEqual({ contactId: 'ct-1' });
    }, { timeout: 3000 });

    fireEvent.click(screen.getByTestId('ai-memory-delete-mem-1'));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => String(u) === '/api/ai/memories/mem-1' && (i?.method ?? 'GET') === 'DELETE')).toBe(true), { timeout: 3000 });
  });

  it('consolidates Assistant, Brand Voice, Memories and Usage under one AI hub', async () => {
    render(<Harness><AiHubPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('ccx-ai-hub-header')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('ai-hub-tab-assistant').getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(screen.getByTestId('ai-settings-card')).toBeTruthy(), { timeout: 3000 });

    fireEvent.click(screen.getByTestId('ai-hub-tab-brandvoice'));
    await waitFor(() => expect(screen.getByTestId('brandvoice-identity')).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByTestId('ai-settings-card')).toBeNull();

    fireEvent.click(screen.getByTestId('ai-hub-tab-memories'));
    await waitFor(() => expect(screen.getByTestId('ai-memory-mem-1')).toBeTruthy(), { timeout: 3000 });

    fireEvent.click(screen.getByTestId('ai-hub-tab-usage'));
    await waitFor(() => expect(screen.getByTestId('ai-hub-usage-summary').textContent).toContain('1,500'), { timeout: 3000 });
    expect(screen.getByTestId('ai-hub-usage-summary').textContent).toContain('4');
    expect(screen.getByTestId('ai-hub-usage-row').textContent).toContain('reply_suggest');
    expect(screen.getByTestId('ai-hub-usage-row').textContent).toContain('gpt-4o-mini');
  });
});
