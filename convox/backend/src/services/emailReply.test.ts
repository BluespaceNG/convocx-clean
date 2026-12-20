/**
 * sendEmailReply transport branching — IMAP/SMTP channels must reply via
 * SMTP (sendImapEmail), not die in getGmailCredentials ("no Gmail refresh
 * token"). Regression: thread replies on custom IMAP channels 500'd while
 * first messages (conversationsCreate) worked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const mockSendImapEmail = vi.fn();
vi.mock('./imapIngest', () => ({
  sendImapEmail: (...args: unknown[]) => mockSendImapEmail(...args),
  pollImapChannel: vi.fn(),
  checkImapConnection: vi.fn(),
}));

import { sendEmailReply } from './emailIngest';

const channel = {
  id: 'ch-imap',
  name: 'Other email (IMAP/SMTP)',
  credentials: {
    email: 'events@afcokearo.org',
    imapAddress: 'mail.bluespace.com.ng',
    imapPort: '993',
    imapLogin: 'events@afcokearo.org',
    imapPassword: 'secret',
    smtpAddress: 'mail.bluespace.com.ng',
    smtpPort: '587',
    smtpLogin: 'events@afcokearo.org',
    smtpPassword: 'secret',
  },
  account_id: 'a1',
  workspace_id: 'w1',
  platform_metadata: {},
};

describe('sendEmailReply — IMAP channel', () => {
  beforeEach(() => { vi.clearAllMocks(); mockSendImapEmail.mockResolvedValue({ messageId: '<m1@afcokearo.org>' }); });

  it('sends via SMTP with subject override, cc, and thread headers', async () => {
    const pg = {
      query: vi.fn().mockResolvedValue({ rows: [{ metadata: { messageId: '<orig@test>', references: '<orig@test>' } }] }),
    } as never;
    const res = await sendEmailReply(pg, channel as never,
      { id: 'c1', external_id: '<orig@test>', subject: 'Testing ConvoCX' },
      { to: 'cust@example.com', body: 'Reply body', subject: 'Custom subject', cc: ['cc@example.com'], listUnsubscribe: '<mailto:events@afcokearo.org?subject=unsubscribe>', senderName: 'Ada Agent' });
    expect(mockSendImapEmail).toHaveBeenCalledTimes(1);
    const opts = mockSendImapEmail.mock.calls[0][1];
    expect(opts.to).toBe('cust@example.com');
    expect(opts.subject).toBe('Custom subject');
    expect(opts.cc).toEqual(['cc@example.com']);
    expect(opts.inReplyTo).toBe('<orig@test>');
    expect(opts.listUnsubscribe).toBe('<mailto:events@afcokearo.org?subject=unsubscribe>');
    expect(opts.fromName).toBe('Ada Agent');
    expect(opts.automated).toBeUndefined();
    expect(res.gmailMessageId).toBe('<m1@afcokearo.org>');
  });

  it('defaults to Re: subject when no override is given', async () => {
    const pg = { query: vi.fn().mockResolvedValue({ rows: [{ metadata: {} }] }) } as never;
    await sendEmailReply(pg, channel as never,
      { id: 'c1', external_id: null, subject: 'Testing ConvoCX' },
      { to: 'cust@example.com', body: 'hi' });
    expect(mockSendImapEmail.mock.calls[0][1].subject).toBe('Re: Testing ConvoCX');
  });

  it('marks automatic replies with the automated flag', async () => {
    const pg = { query: vi.fn().mockResolvedValue({ rows: [{ metadata: {} }] }) } as never;
    await sendEmailReply(pg, channel as never,
      { id: 'c1', external_id: null, subject: 'Pricing question' },
      { to: 'cust@example.com', body: 'Out of office', automated: true });
    expect(mockSendImapEmail.mock.calls[0][1].automated).toBe(true);
  });

  it('resolves the assigned agent display name for shared-mailbox replies', async () => {
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM conversations c')) return { rows: [{ sender_name: 'Tola Ade' }] };
        return { rows: [{ metadata: {} }] };
      }),
    } as never;
    await sendEmailReply(pg, channel as never,
      { id: '11111111-1111-4111-8111-111111111111', external_id: null, subject: 'Testing ConvoCX' },
      { to: 'cust@example.com', body: 'hi' });
    const opts = mockSendImapEmail.mock.calls[0][1];
    expect(opts.fromName).toBe('Tola Ade');
  });
});
