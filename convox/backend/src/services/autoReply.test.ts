import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';

const mockSendEmailReply = vi.fn();

vi.mock('../config/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('./officeHours', () => ({
  getOfficeHours: vi.fn(async () => ({ timezone: 'UTC', days: {} })),
  officeHoursState: vi.fn(() => ({ configured: true, within: false, dayKey: '0', localTime: '03:00', timezone: 'UTC' })),
}));
vi.mock('./emailIngest', () => ({ sendEmailReply: (...args: unknown[]) => mockSendEmailReply(...args) }));
vi.mock('./aiProvider', () => ({ resolveOpenAiKey: vi.fn(async () => '') }));
vi.mock('./planLimits', () => ({
  getPlanLimits: vi.fn(async () => ({ features: [], aiCredits: 0 })),
  hasPlanFeature: vi.fn(() => false),
}));
vi.mock('./aiCredits', () => ({ consumeAiCredit: vi.fn(async () => 'ok') }));
vi.mock('./aiUsageLedger', () => ({
  recordAiUsage: vi.fn(async () => undefined),
  usageFromOpenAi: vi.fn(() => ({})),
}));
vi.mock('./aiMemory', () => ({ buildMemoryContext: vi.fn(async () => []) }));
vi.mock('./contacts', () => ({ resolveContactForConversation: vi.fn(async () => null) }));
vi.mock('./brandVoice', () => ({ buildBrandVoicePrompt: vi.fn(() => '') }));

import { maybeAutoReply } from './autoReply';

interface MockOptions {
  fromEmail?: string;
  subject?: string;
  inboundMetadata?: Record<string, unknown>;
  recentConversationReplies?: number;
  recentRecipientReplies?: number;
}

function makePg(opts: MockOptions = {}) {
  const fromEmail = opts.fromEmail ?? 'customer@example.com';
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const pg = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('FROM channels WHERE id =')) {
        return { rows: [{
          id: 'ch-email', name: 'Events mailbox', platform: 'email',
          credentials: { email: 'events@afcokearo.org', imapLogin: 'events@afcokearo.org' },
          platform_metadata: {}, account_id: 'acct-1', workspace_id: 'ws-1',
        }] };
      }
      if (sql.includes("key = 'aiAssistant'")) return { rows: [] };
      if (sql.includes("key = 'outOfHoursReply'")) {
        return { rows: [{ value: { enabled: true, message: 'Thanks for messaging us - we are offline now.' } }] };
      }
      if (sql.includes('FROM conversations WHERE id =')) {
        return { rows: [{
          id: 'conv-1', external_id: 'thread-1', subject: opts.subject ?? 'Pricing question',
          participant_data: { email: fromEmail }, status: 'open',
        }] };
      }
      if (sql.includes('SELECT metadata, sender_data FROM messages')) {
        return { rows: [{ metadata: opts.inboundMetadata ?? {}, sender_data: { email: fromEmail } }] };
      }
      if (sql.includes('JOIN conversations c') && sql.includes("metadata->>'autoReply'")) {
        return { rows: [{ count: opts.recentRecipientReplies ?? 0 }] };
      }
      if (sql.includes("metadata->>'autoReply' = 'true'") && sql.includes('INTERVAL \'4 hours\'')) {
        return { rows: [{ count: opts.recentConversationReplies ?? 0 }] };
      }
      if (sql.includes('INSERT INTO messages')) return { rows: [{ id: 'auto-msg-1' }] };
      return { rows: [] };
    }),
  };
  return { pg: pg as unknown as Pool, calls };
}

const ctx = { conversationId: 'conv-1', accountId: 'acct-1', workspaceId: 'ws-1', channelId: 'ch-email' };

describe('out-of-hours workspace auto-reply', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSendEmailReply.mockResolvedValue({ gmailMessageId: 'sent-1', gmailThreadId: 'thread-1' });
  });

  it('sends one email auto-reply with RFC automated headers flag', async () => {
    const { pg, calls } = makePg();
    const res = await maybeAutoReply(pg, undefined, ctx);
    expect(res).toEqual({ sent: true });
    expect(mockSendEmailReply).toHaveBeenCalledTimes(1);
    const opts = mockSendEmailReply.mock.calls[0][3] as { to: string; body: string; automated?: boolean };
    expect(opts.to).toBe('customer@example.com');
    expect(opts.automated).toBe(true);
    expect(calls.some((c) => c.sql.includes('INSERT INTO messages') && String(c.params[2]).includes('"autoReply":true'))).toBe(true);
  });

  it('does not reply to an email from its own mailbox (previously looped forever)', async () => {
    const { pg } = makePg({ fromEmail: 'events@afcokearo.org', subject: 'Re: Events today' });
    const res = await maybeAutoReply(pg, undefined, ctx);
    expect(res).toEqual({ sent: false, reason: 'self-message' });
    expect(mockSendEmailReply).not.toHaveBeenCalled();
  });

  it('does not reply to auto-submitted, auto-subject or bulk messages', async () => {
    const autoSubmitted = makePg({ inboundMetadata: { autoSubmitted: 'auto-replied' } });
    expect(await maybeAutoReply(autoSubmitted.pg, undefined, ctx)).toEqual({ sent: false, reason: 'auto-submitted' });

    const autoSubject = makePg({ subject: 'Automatic reply: Pricing question' });
    expect(await maybeAutoReply(autoSubject.pg, undefined, ctx)).toEqual({ sent: false, reason: 'auto-subject' });

    const bulk = makePg({ inboundMetadata: { precedence: 'bulk' } });
    expect(await maybeAutoReply(bulk.pg, undefined, ctx)).toEqual({ sent: false, reason: 'bulk-precedence' });
    expect(mockSendEmailReply).not.toHaveBeenCalled();
  });

  it('throttles repeated auto-replies per conversation and per recipient across new threads', async () => {
    const sameThread = makePg({ recentConversationReplies: 1 });
    expect(await maybeAutoReply(sameThread.pg, undefined, ctx)).toEqual({ sent: false, reason: 'throttled' });

    const newThread = makePg({ recentRecipientReplies: 1 });
    expect(await maybeAutoReply(newThread.pg, undefined, ctx)).toEqual({ sent: false, reason: 'recipient-throttled' });
    expect(mockSendEmailReply).not.toHaveBeenCalled();
  });
});
