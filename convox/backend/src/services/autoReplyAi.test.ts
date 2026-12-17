import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';

vi.mock('../config/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('./aiProvider', () => ({ resolveOpenAiKey: vi.fn(async () => '') }));
vi.mock('./planLimits', () => ({ getPlanLimits: vi.fn(async () => ({ features: ['ai_assist'], aiCredits: Infinity })), hasPlanFeature: vi.fn(() => true) }));
vi.mock('./aiCredits', () => ({ consumeAiCredit: vi.fn(async () => 'ok') }));
vi.mock('./aiUsageLedger', () => ({
  recordAiUsage: vi.fn(async () => undefined),
  usageFromOpenAi: vi.fn(() => ({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })),
}));
vi.mock('./aiMemory', () => ({ buildMemoryContext: vi.fn(async () => ['- [preference] Prefers email']) }));
vi.mock('./contacts', () => ({ resolveContactForConversation: vi.fn(async () => ({ id: 'ct-1', name: 'Ada', email: 'ada@example.com', phone: null, company_id: null })) }));
vi.mock('./officeHours', () => ({ getOfficeHours: vi.fn(async () => ({})), officeHoursState: vi.fn(() => ({ configured: false })) }));

import { maybeAiAutoReply } from './autoReply';

describe('AI auto responder', () => {
  beforeEach(() => vi.clearAllMocks());

  it('auto-replies with a knowledge-base grounded rules reply when no OpenAI key is configured', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM channels WHERE id =')) return { rows: [{ id: 'ch-1', name: 'Support SMS', platform: 'sms', credentials: {}, platform_metadata: { ai: {} }, account_id: 'acct-1', workspace_id: 'ws-1' }] };
      if (sql.includes("key = 'aiAssistant'")) return { rows: [{ value: { autoReplyEnabled: true, autoReplyChannels: ['sms'], useMemories: true, useKnowledgeBase: true } }] };
      if (sql.includes('FROM conversations WHERE id =')) return { rows: [{ id: 'conv-1', external_id: 'sms:1', subject: null, participant_data: { phone: '+234801' }, status: 'open' }] };
      if (sql.includes("metadata->>'aiAutoReply'")) return { rows: [{ count: 0 }] };
      if (sql.includes("direction = 'inbound'") && sql.includes('SELECT body')) return { rows: [{ body: 'How do I reset my password?' }] };
      if (sql.includes('SELECT plan FROM accounts')) return { rows: [{ plan: 'business' }] };
      if (sql.includes('FROM knowledge_articles')) return { rows: [{ title: 'Password reset', category: 'Account', body: 'Open settings and click Forgot password to reset your password.' }] };
      if (sql.includes('INSERT INTO messages')) return { rows: [{ id: 'msg-ai-1' }] };
      return { rows: [] };
    });
    const res = await maybeAiAutoReply({ query } as unknown as Pool, undefined, {
      conversationId: 'conv-1', accountId: 'acct-1', workspaceId: 'ws-1', channelId: 'ch-1',
    });
    expect(res).toEqual({ sent: true });
    const insert = query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO messages')) as unknown as [string, unknown[]];
    expect(insert[1][1]).toContain('Password reset');
    expect(insert[1][2]).toContain('"aiAutoReply":true');
    expect(insert[1][3]).toContain('AI Assistant');
  });

  it('does not respond when auto-reply is disabled', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM channels WHERE id =')) return { rows: [{ id: 'ch-1', name: 'Support SMS', platform: 'sms', credentials: {}, platform_metadata: { ai: {} }, account_id: 'acct-1', workspace_id: 'ws-1' }] };
      if (sql.includes("key = 'aiAssistant'")) return { rows: [{ value: { autoReplyEnabled: false } }] };
      return { rows: [] };
    });
    const res = await maybeAiAutoReply({ query } as unknown as Pool, undefined, {
      conversationId: 'conv-1', accountId: 'acct-1', workspaceId: 'ws-1', channelId: 'ch-1',
    });
    expect(res).toEqual({ sent: false, reason: 'disabled' });
  });
});
