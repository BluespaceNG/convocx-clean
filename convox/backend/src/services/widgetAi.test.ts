import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';

const mockResolveOpenAiKey = vi.hoisted(() => vi.fn(async () => 'sk-test'));
const mockConsumeAiCredit = vi.hoisted(() => vi.fn(async () => 'ok'));
const mockGetPlanLimits = vi.hoisted(() => vi.fn(async () => ({ features: ['ai_assist'], aiCredits: 100 })));
const mockResolveContact = vi.hoisted(() => vi.fn(async () => ({
  id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', phone: null,
  additional_attributes: { company: 'Analytical Engines' },
})));

vi.mock('./aiProvider', () => ({ resolveOpenAiKey: mockResolveOpenAiKey }));
vi.mock('./aiCredits', () => ({ consumeAiCredit: mockConsumeAiCredit }));
vi.mock('./planLimits', () => ({
  getPlanLimits: mockGetPlanLimits,
  hasPlanFeature: (limits: { features?: string[] }, f: string) => Boolean(limits.features?.includes(f)),
}));
vi.mock('./contacts', () => ({ resolveContactForConversation: mockResolveContact }));
vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { maybeWidgetAiReply } from './widgetAi';

function makePg(overrides: { ai?: Record<string, unknown>; events?: unknown[]; articles?: unknown[] } = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql: String(sql), params });
    const s = String(sql);
    if (s.includes('FROM channels')) {
      return {
        rows: [{
          id: 'ch-1', name: 'Acme Support', account_id: 'acct-1', workspace_id: 'ws-1',
          platform_metadata: { widgetKey: 'sitekey-1234', ai: overrides.ai ?? { enabled: true, knowledgeBase: true, customerRecords: true } },
        }],
      };
    }
    if (s.includes('FROM accounts')) return { rows: [{ plan: 'growth' }] };
    if (s.includes('FROM workspace_settings')) {
      return { rows: [{ value: JSON.stringify({ businessName: 'Acme', exampleResponses: ['We are happy to help!'] }) }] };
    }
    if (s.includes('FROM knowledge_articles')) {
      return { rows: overrides.articles ?? [{ title: 'Returns policy', category: 'Help', body: 'Returns are accepted within 30 days of purchase.' }] };
    }
    if (s.includes('FROM integration_events')) {
      return {
        rows: overrides.events ?? [{
          provider: 'paystack',
          event_type: 'charge.success',
          created_at: '2026-12-01T10:00:00Z',
          payload: JSON.stringify({ event: 'charge.success', data: { reference: 'ref_123', status: 'success', amount: 500000, currency: 'NGN', customer: { email: 'ada@example.com' } } }),
        }],
      };
    }
    if (s.includes('FROM messages')) {
      return { rows: [{ direction: 'inbound', body: 'Did my payment go through?' }] };
    }
    if (s.includes('INSERT INTO messages')) return { rows: [{ id: 'msg-ai-1' }] };
    return { rows: [] };
  });
  return { pg: { query } as unknown as Pool, queries };
}

describe('maybeWidgetAiReply', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveOpenAiKey.mockResolvedValue('sk-test');
    mockConsumeAiCredit.mockResolvedValue('ok');
    mockGetPlanLimits.mockResolvedValue({ features: ['ai_assist'], aiCredits: 100 });
    vi.stubGlobal('fetch', vi.fn());
  });

  it('uses brand voice + knowledge base + customer PII records and posts the AI reply', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ choices: [{ message: { content: 'Yes — your ₦5,000 payment succeeded.' } }] }),
    } as never);
    const { pg, queries } = makePg();
    const redis = { publish: vi.fn().mockResolvedValue(1) };
    const res = await maybeWidgetAiReply(pg as never, redis as never, {
      siteKey: 'sitekey-1234', conversationId: 'conv-1', accountId: 'acct-1', workspaceId: 'ws-1',
      visitor: { name: 'Ada Lovelace', email: 'ada@example.com' },
      message: 'Did my payment go through?',
    });
    expect(res.replied).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = vi.mocked(global.fetch).mock.calls[0];
    expect(String(url)).toContain('api.openai.com/v1/chat/completions');
    const body = JSON.parse(String(init?.body));
    const system = String(body.messages[0].content);
    expect(system).toContain('Business: Acme');
    expect(system).toContain('We are happy to help!');
    expect(system).toContain('Returns are accepted within 30 days');
    expect(system).toContain('Paystack payment — success');
    expect(system).toContain('NGN 5000');
    expect(queries.some((q) => q.sql.includes('INSERT INTO messages') && String(q.params[1]).includes('₦5,000'))).toBe(true);
    expect(redis.publish).toHaveBeenCalled();
  });

  it('does nothing when the channel has not enabled AI responses', async () => {
    const { pg } = makePg({ ai: { enabled: false } });
    const res = await maybeWidgetAiReply(pg as never, undefined, {
      siteKey: 'sitekey-1234', conversationId: 'conv-1', accountId: 'acct-1', workspaceId: 'ws-1',
      visitor: { email: 'ada@example.com' }, message: 'Hello',
    });
    expect(res).toEqual({ replied: false, reason: 'disabled' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('uses a knowledge-base grounded rules reply when no AI key is configured', async () => {
    mockResolveOpenAiKey.mockResolvedValue('');
    const { pg, queries } = makePg();
    const res = await maybeWidgetAiReply(pg as never, undefined, {
      siteKey: 'sitekey-1234', conversationId: 'conv-1', accountId: 'acct-1', workspaceId: 'ws-1',
      visitor: {}, message: 'What is your returns policy for orders?',
    });
    expect(res).toEqual({ replied: true });
    expect(global.fetch).not.toHaveBeenCalled();
    const insert = queries.find((q) => q.sql.includes('INSERT INTO messages'));
    expect(String(insert?.params[1])).toContain('Returns policy');
    expect(String(insert?.params[3])).toContain('"mode":"rules"');
  });

  it('skips when ai_assist is not in the plan or key is missing', async () => {
    mockGetPlanLimits.mockResolvedValue({ features: [], aiCredits: 0 });
    const { pg } = makePg();
    const res = await maybeWidgetAiReply(pg as never, undefined, {
      siteKey: 'sitekey-1234', conversationId: 'conv-1', accountId: 'acct-1', workspaceId: 'ws-1',
      visitor: {}, message: 'Hello',
    });
    expect(res.reason).toBe('feature-not-included');
    mockGetPlanLimits.mockResolvedValue({ features: ['ai_assist'], aiCredits: 100 });
    mockResolveOpenAiKey.mockResolvedValue('');
    const res2 = await maybeWidgetAiReply(pg as never, undefined, {
      siteKey: 'sitekey-1234', conversationId: 'conv-1', accountId: 'acct-1', workspaceId: 'ws-1',
      visitor: {}, message: 'Hello',
    });
    expect(res2.reason).toBe('no-ai-key');
  });
});
