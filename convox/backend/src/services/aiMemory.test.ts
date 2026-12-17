import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';

vi.mock('../config/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('./aiProvider', () => ({ resolveOpenAiKey: vi.fn(async () => '') }));
vi.mock('./planLimits', () => ({ getPlanLimits: vi.fn(async () => ({ features: [] })), hasPlanFeature: vi.fn(() => false) }));
vi.mock('./aiCredits', () => ({ consumeAiCredit: vi.fn(async () => 'ok') }));
vi.mock('./aiUsageLedger', () => ({
  recordAiUsage: vi.fn(async () => undefined),
  usageFromOpenAi: vi.fn(() => ({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })),
}));
vi.mock('./contacts', () => ({ resolveContactForConversation: vi.fn(async () => ({ id: 'ct-1', account_id: 'acct-1', workspace_id: 'ws-1', name: 'Ada', email: null, phone: null, avatar_url: null, custom_attributes: {} })) }));

import { classifyMemory, heuristicMemories, saveMemory, buildMemoryContext, extractMemoriesFromText } from './aiMemory';

describe('AI memory service', () => {
  beforeEach(() => vi.clearAllMocks());

  it('classifies and heuristically extracts durable memories', () => {
    expect(classifyMemory('Customer prefers WhatsApp over email')).toBe('preference');
    expect(classifyMemory('There is a problem with the refund status')).toBe('objection');
    expect(classifyMemory('I will send the invoice tomorrow')).toBe('commitment');
    expect(classifyMemory('My name is Ada and I work at Analytical Engines')).toBe('identity');
    const mem = heuristicMemories('Customer: I prefer email updates.\nAgent: Sure.\nCustomer: I will send payment by next week.');
    expect(mem.length).toBeGreaterThanOrEqual(2);
    expect(mem.some((m) => m.kind === 'preference')).toBe(true);
    expect(mem.some((m) => m.content.toLowerCase().includes('prefer email'))).toBe(true);
    const noisy = heuristicMemories("Here's what I found in our help centre — Policy: details.\nIf this doesn't fully answer your question, a teammate will follow up.\nNext steps: send invoice.\nCustomer: I prefer WhatsApp updates.", 5);
    expect(noisy.map((m) => m.content).join(' ')).not.toContain('help centre');
    expect(noisy.map((m) => m.content).join(' ')).not.toContain('Next steps');
    expect(noisy.some((m) => m.content.includes('prefer WhatsApp'))).toBe(true);
  });

  it('dedupes + updates existing memory and inserts new ones', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT * FROM ai_memories')) return { rows: [] };
      if (sql.includes('INSERT INTO ai_memories')) return { rows: [{ id: 'mem-1', content: 'Prefers email', kind: 'preference' }] };
      if (sql.includes('UPDATE ai_memories')) return { rows: [{ id: 'mem-old', content: 'Prefers email', kind: 'preference' }] };
      return { rows: [] };
    });
    const pg = { query } as unknown as Pool;
    const inserted = await saveMemory(pg, {
      accountId: 'acct-1', workspaceId: 'ws-1', contactId: 'ct-1', source: 'chat', kind: 'preference', content: '  Prefers   email  ',
    });
    expect(inserted?.id).toBe('mem-1');
    expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO ai_memories'))).toBe(true);
    const insert = query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO ai_memories')) as unknown as [string, unknown[]];
    expect(insert[1][9]).toBe('Prefers email');
    expect(insert[1][11]).toHaveLength(64); // sha256 content hash

    const query2 = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT * FROM ai_memories')) return { rows: [{ id: 'mem-old', content: 'Prefers email', kind: 'preference' }] };
      if (sql.includes('UPDATE ai_memories')) return { rows: [{ id: 'mem-old', content: 'Prefers email', kind: 'preference' }] };
      return { rows: [] };
    });
    const updated = await saveMemory({ query: query2 } as unknown as Pool, {
      accountId: 'acct-1', workspaceId: 'ws-1', contactId: 'ct-1', source: 'call', kind: 'preference', content: 'Prefers email',
    });
    expect(updated?.id).toBe('mem-old');
    expect(query2.mock.calls.some(([sql]) => String(sql).includes('UPDATE ai_memories'))).toBe(true);
  });

  it('builds memory context lines scoped to contact/company/workspace', async () => {
    const query = vi.fn(async () => ({ rows: [
      { id: 'm1', kind: 'preference', content: 'Prefers WhatsApp', source: 'chat', confidence: 0.9, created_at: '2026-12-17T00:00:00Z' },
      { id: 'm2', kind: 'fact', content: 'Works at Acme', source: 'call', confidence: 0.8, created_at: '2026-12-16T00:00:00Z' },
    ] }));
    const lines = await buildMemoryContext({ query } as unknown as Pool, { accountId: 'acct-1', workspaceId: 'ws-1', contactId: 'ct-1' });
    expect(lines).toEqual(['- [preference] Prefers WhatsApp (learned from chat)', '- [fact] Works at Acme (learned from call)']);
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('FROM ai_memories');
    expect(params).toEqual(['acct-1', 'ws-1', 'ct-1', null, 15]);
  });

  it('extracts memories from text with rules fallback when no AI key', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT plan FROM accounts')) return { rows: [{ plan: 'business' }] };
      if (sql.includes('SELECT * FROM ai_memories')) return { rows: [] };
      if (sql.includes('INSERT INTO ai_memories')) return { rows: [{ id: 'mem-new', kind: 'preference', content: 'I prefer email updates' }] };
      return { rows: [] };
    });
    const res = await extractMemoriesFromText({ query } as unknown as Pool, {
      accountId: 'acct-1', workspaceId: 'ws-1', contactId: 'ct-1', source: 'chat', sourceId: 'conv-1',
    }, 'Customer: I prefer email updates and I need help with my invoice.');
    expect(res.mode).toBe('rules');
    expect(res.memories.length).toBeGreaterThan(0);
  });
});
