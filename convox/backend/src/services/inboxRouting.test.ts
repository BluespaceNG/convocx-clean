import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSendEmailReply = vi.fn();
vi.mock('./emailIngest', () => ({ sendEmailReply: (...args: unknown[]) => mockSendEmailReply(...args) }));
vi.mock('../config/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { handleOutOfOfficeAutoReply, routeInboundEmailConversation } from './inboxRouting';

const AGENT1 = '11111111-1111-4111-8111-111111111111';
const AGENT2 = '22222222-2222-4222-8222-222222222222';

const event = {
  accountId: 'acct-1', workspaceId: 'ws-1', channelId: 'ch-1', conversationId: 'conv-1',
  fromEmail: 'customer@example.com', subject: 'Pricing question', body: 'Hi, can we talk?', messageId: '<m1@x>',
};

describe('shared mailbox inbound routing', () => {
  beforeEach(() => vi.clearAllMocks());

  it('assigns an unassigned conversation to the lead/contact owner', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM conversations c') && sql.includes('owner_id')) return { rows: [{ id: 'conv-1', assigned_to: null, owner_id: 'agent-1' }] };
        if (sql.includes('UPDATE conversations SET assigned_to = $2')) return { rows: [{ id: 'conv-1' }] };
        return { rows: [] };
      }),
    };
    const res = await routeInboundEmailConversation(pg as never, event);
    expect(res).toEqual({ assignedTo: 'agent-1', routed: true });
    expect(calls.some((c) => c.sql.includes('UPDATE conversations SET assigned_to'))).toBe(true);
  });

  it('leaves already-assigned conversations untouched', async () => {
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM conversations c') && sql.includes('owner_id')) return { rows: [{ id: 'conv-1', assigned_to: 'agent-2', owner_id: 'agent-1' }] };
        return { rows: [] };
      }),
    };
    expect(await routeInboundEmailConversation(pg as never, event)).toEqual({ assignedTo: 'agent-2', routed: false });
  });
});

describe('out-of-office auto-reply', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSendEmailReply.mockResolvedValue({ gmailMessageId: 'msg-ooo', gmailThreadId: 'thread-1' });
  });

  function makePg(overrides: {
    block?: Record<string, unknown> | null;
    convo?: Record<string, unknown>;
    channel?: Record<string, unknown>;
    recipientAutoReplies?: number;
  } = {}) {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const block = overrides.block === undefined ? {
      id: 'blk-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: AGENT1, title: 'Annual leave',
      kind: 'leave', start_at: '2026-12-18T00:00:00Z', end_at: '2026-12-22T17:00:00Z', timezone: 'Africa/Lagos',
      auto_reply_enabled: true, auto_reply_message: null, backup_user_id: AGENT2, backup_user_name: 'Tola Ade',
    } : overrides.block;
    const convo = overrides.convo ?? {
      id: 'conv-1', external_id: 'thread-1', subject: 'Pricing question', status: 'open',
      metadata: {}, participant_data: { email: 'customer@example.com' }, assigned_to: AGENT1,
    };
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM channels')) return { rows: [{ id: 'ch-1', name: 'Shared mailbox', credentials: {}, account_id: 'acct-1', workspace_id: 'ws-1', platform_metadata: {}, ...(overrides.channel ?? {}) }] };
        if (sql.includes('FROM conversations') && sql.includes('SELECT id, external_id')) return { rows: [convo] };
        if (sql.includes('FROM messages m') && sql.includes("metadata->>'ooo'")) return { rows: [{ count: overrides.recipientAutoReplies ?? 0 }] };
        if (sql.includes('FROM outreach_calendar_blocks b')) return { rows: block ? [block] : [] };
        if (sql.includes('SELECT display_name, email FROM users')) {
          if (params[0] === AGENT1) return { rows: [{ display_name: 'Ada Agent', email: 'ada@example.com' }] };
          return { rows: [{ display_name: 'Tola Ade', email: 'tola@example.com' }] };
        }
        return { rows: [] };
      }),
    };
    return { pg, calls };
  }

  it('sends one OOO auto-reply with agent sender name, records message and throttle metadata', async () => {
    const { pg, calls } = makePg();
    const res = await handleOutOfOfficeAutoReply(pg as never, event);
    expect(res).toMatchObject({ sent: true, blockId: 'blk-1' });
    expect(mockSendEmailReply).toHaveBeenCalledTimes(1);
    const opts = mockSendEmailReply.mock.calls[0][3] as { to: string; subject: string; body: string; senderName: string };
    expect(opts.to).toBe('customer@example.com');
    expect(opts.subject).toContain('Auto:');
    expect(opts.body).toContain('currently out of the office');
    expect(opts.body).toContain('Tola Ade');
    expect(opts.body).toContain('Ada Agent');
    expect(opts.senderName).toBe('Ada Agent');
    expect((opts as unknown as { automated?: boolean }).automated).toBe(true);
    expect(calls.some((c) => c.sql.includes('INSERT INTO messages') && String(c.params[2]).includes('"ooo":true'))).toBe(true);
    const metaCall = calls.find((c) => c.sql.includes('UPDATE conversations SET') && c.sql.includes('metadata = COALESCE'));
    expect(metaCall).toBeTruthy();
    expect(String(metaCall?.params[1])).toContain('lastOooReplyAt');
    const activity = calls.find((c) => c.sql.includes('INSERT INTO outreach_activities'));
    expect(activity?.sql).toContain("'ooo.replied'");
    expect(String(activity?.params[2])).toContain('Out-of-office auto-reply');
  });

  it('uses a custom template with placeholders', async () => {
    const { pg } = makePg({ block: {
      id: 'blk-2', account_id: 'acct-1', workspace_id: 'ws-1', user_id: AGENT1, title: 'Leave',
      kind: 'leave', start_at: '2026-12-18T00:00:00Z', end_at: '2026-12-22T17:00:00Z', timezone: 'UTC',
      auto_reply_enabled: true, auto_reply_message: 'Hi from {{agent_name}}. Back {{return_date}}. Urgent? Contact {{backup_name}}.',
      backup_user_id: AGENT2, backup_user_name: 'Tola Ade',
    } });
    const res = await handleOutOfOfficeAutoReply(pg as never, event);
    expect(res.sent).toBe(true);
    const opts = mockSendEmailReply.mock.calls[0][3] as { body: string };
    expect(opts.body).toContain('Hi from Ada Agent.');
    expect(opts.body).toContain('Contact Tola Ade.');
  });

  it('throttles repeat replies, skips automated senders and does nothing without an active block', async () => {
    const recent = new Date().toISOString();
    const throttled = makePg({ convo: { id: 'conv-1', external_id: 'thread-1', subject: 'Q', status: 'open', metadata: { lastOooReplyAt: recent }, participant_data: {}, assigned_to: AGENT1 } });
    expect(await handleOutOfOfficeAutoReply(throttled.pg as never, event)).toMatchObject({ sent: false, reason: 'throttled' });
    expect(mockSendEmailReply).not.toHaveBeenCalled();

    const auto = makePg();
    expect(await handleOutOfOfficeAutoReply(auto.pg as never, { ...event, fromEmail: 'no-reply@example.com' })).toMatchObject({ sent: false, reason: 'automated-sender' });
    const none = makePg({ block: null });
    expect(await handleOutOfOfficeAutoReply(none.pg as never, event)).toMatchObject({ sent: false, reason: 'no-active-block' });
    expect(mockSendEmailReply).not.toHaveBeenCalled();
  });

  it('never replies to its own mailbox, RFC auto-submitted mail or repeated recipients across threads', async () => {
    const own = makePg({ channel: { credentials: { email: 'events@afcokearo.org', imapLogin: 'events@afcokearo.org' } } });
    expect(await handleOutOfOfficeAutoReply(own.pg as never, { ...event, fromEmail: 'events@afcokearo.org' }))
      .toMatchObject({ sent: false, reason: 'self-message' });

    const auto = makePg();
    expect(await handleOutOfOfficeAutoReply(auto.pg as never, { ...event, autoSubmitted: 'auto-replied' }))
      .toMatchObject({ sent: false, reason: 'auto-submitted' });
    expect(await handleOutOfOfficeAutoReply(auto.pg as never, { ...event, subject: 'Automatic reply: Pricing question' }))
      .toMatchObject({ sent: false, reason: 'auto-subject' });

    const throttled = makePg({ recipientAutoReplies: 1 });
    expect(await handleOutOfOfficeAutoReply(throttled.pg as never, event))
      .toMatchObject({ sent: false, reason: 'recipient-throttled' });
    expect(mockSendEmailReply).not.toHaveBeenCalled();
  });
});
