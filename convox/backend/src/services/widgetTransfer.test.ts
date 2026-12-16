import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';

const mockSendEmailReply = vi.fn();
vi.mock('./emailIngest', () => ({
  sendEmailReply: (...args: unknown[]) => mockSendEmailReply(...args),
}));
vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('../utils/crypto', () => ({
  decryptCredentials: (c: Record<string, unknown>) => c,
}));

import { buildWidgetTranscript, transferWidgetToEmailTicket } from './widgetTransfer';

describe('buildWidgetTranscript', () => {
  it('lists public messages in order with labels, timestamps and attachment names', () => {
    const text = buildWidgetTranscript([
      { direction: 'inbound', body: 'Hi, my order is late', created_at: '2026-12-16T10:00:00Z', sender_data: { name: 'Ada' }, metadata: {} },
      { direction: 'outbound', body: 'Checking now', created_at: '2026-12-16T10:01:00Z', sender_data: { name: 'Agent Bola' }, metadata: { attachments: [{ name: 'receipt.pdf', fileType: 'file' }] } },
    ], { workspaceName: 'Acme Support', customerName: 'Ada Lovelace' });
    expect(text).toContain('[2026-12-16 10:00 UTC] Ada Lovelace:\nHi, my order is late');
    expect(text).toContain('[2026-12-16 10:01 UTC] Agent Bola:\nChecking now\n[Attachment: receipt.pdf]');
    expect(text.indexOf('Hi, my order is late')).toBeLessThan(text.indexOf('Checking now'));
  });
});

describe('transferWidgetToEmailTicket', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.SMTP_HOST;
  });

  it('emails the full transcript and opens a linked email ticket on the connected email channel', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('JOIN accounts a')) return { rows: [{ name: 'Acme Support', channel_name: 'Website' }] };
        if (sql.includes('FROM messages')) {
          return {
            rows: [
              { direction: 'inbound', body: 'My order is late', created_at: '2026-12-16T10:00:00Z', sender_data: { name: '' }, metadata: {} },
              { direction: 'outbound', body: 'Sorry — checking it now', created_at: '2026-12-16T10:02:00Z', sender_data: { name: 'Bola' }, metadata: {} },
            ],
          };
        }
        if (sql.includes('FROM channels')) {
          return { rows: [{ id: 'ch-email', name: 'Support mailbox', credentials: { email: 'support@acme.test', refreshToken: 'rt' }, account_id: 'acc-1', workspace_id: 'ws-1' }] };
        }
        if (sql.includes('INSERT INTO conversations')) return { rows: [{ id: 'ticket-1' }] };
        if (sql.includes('INSERT INTO messages')) return { rows: [{ id: 'msg-email-1' }] };
        return { rows: [] };
      }),
      connect: vi.fn(),
    } as unknown as Pool;
    mockSendEmailReply.mockResolvedValue({ gmailMessageId: 'gmail-msg-1', gmailThreadId: 'gmail-thread-1' });
    const redis = { publish: vi.fn().mockResolvedValue(1) };

    const result = await transferWidgetToEmailTicket(pg, redis as never, {
      conversationId: 'conv-widget-1',
      accountId: 'acc-1',
      workspaceId: 'ws-1',
      email: 'ada@example.com',
      name: 'Ada',
      contactId: 'contact-1',
      contactName: 'Ada Lovelace',
    });

    expect(result).toMatchObject({
      emailSent: true,
      emailTicketCreated: true,
      ticketId: 'ticket-1',
      ticketChannelId: 'ch-email',
      ticketSubject: 'Your conversation with Acme Support',
    });
    expect(mockSendEmailReply).toHaveBeenCalledTimes(1);
    const sendArgs = mockSendEmailReply.mock.calls[0];
    expect(sendArgs[1]).toMatchObject({ id: 'ch-email', name: 'Support mailbox' });
    expect(sendArgs[2]).toMatchObject({ id: 'ticket-1', external_id: null });
    expect(sendArgs[3]).toMatchObject({ to: 'ada@example.com', subject: 'Your conversation with Acme Support' });
    expect(sendArgs[3].body).toContain('--- Conversation transcript ---');
    expect(sendArgs[3].body).toContain('My order is late');
    expect(sendArgs[3].body).toContain('Sorry — checking it now');
    expect(sendArgs[3].body).toContain('Reply to this email to continue');
    const updateConv = calls.find((c) => c.sql.includes('SET external_id = $2'))!;
    expect(updateConv.params).toEqual(['ticket-1', 'gmail-thread-1', expect.any(String)]);
    const linkIdentity = calls.find((c) => c.sql.includes('INSERT INTO contact_identities'))!;
    expect(linkIdentity.params).toEqual(['contact-1', 'ch-email', 'ada@example.com']);
    expect(redis.publish).toHaveBeenCalledWith('account:acc-1:updates', expect.stringContaining('ticket-1'));
  });

  it('falls back to no ticket/no email when no email channel or SMTP is configured', async () => {
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('JOIN accounts a')) return { rows: [{ name: 'Acme Support', channel_name: 'Website' }] };
        if (sql.includes('FROM messages')) return { rows: [{ direction: 'inbound', body: 'Hello', created_at: '2026-12-16T10:00:00Z', sender_data: {}, metadata: {} }] };
        return { rows: [] };
      }),
    } as unknown as Pool;
    const result = await transferWidgetToEmailTicket(pg, undefined, {
      conversationId: 'conv-widget-2',
      accountId: 'acc-1',
      workspaceId: 'ws-1',
      email: 'ada@example.com',
    });
    expect(result.emailTicketCreated).toBe(false);
    expect(result.emailSent).toBe(false);
    expect(result.ticketId).toBeNull();
    expect(result.transcriptBody).toContain('Hello');
  });
});
