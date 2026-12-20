import { describe, it, expect } from 'vitest';
import { autoReplyBlockReason, mailboxAddresses } from './replyGuards';

describe('auto-reply guards', () => {
  it('blocks replies to the connected mailbox and its login aliases', () => {
    const own = mailboxAddresses({
      email: 'Events@Afcokearo.org',
      imapLogin: 'events@afcokearo.org',
      smtpLogin: 'events@afcokearo.org',
    });
    expect(own).toContain('events@afcokearo.org');
    expect(autoReplyBlockReason({
      fromEmail: 'EVENTS@afcokearo.org',
      subject: 'Re: Events today',
      mailboxEmails: own,
    })).toBe('self-message');
  });

  it('blocks automated senders, RFC 3834 responses, bulk mail and auto subjects', () => {
    expect(autoReplyBlockReason({ fromEmail: 'no-reply@example.com', subject: 'Hi' })).toBe('automated-sender');
    expect(autoReplyBlockReason({ fromEmail: 'human@example.com', subject: 'Hi', autoSubmitted: 'auto-replied' })).toBe('auto-submitted');
    expect(autoReplyBlockReason({ fromEmail: 'human@example.com', subject: 'Hi', precedence: 'bulk' })).toBe('bulk-precedence');
    expect(autoReplyBlockReason({ fromEmail: 'human@example.com', subject: 'Hi', autoResponseSuppress: 'All' })).toBe('auto-response-suppress');
    expect(autoReplyBlockReason({ fromEmail: 'human@example.com', subject: 'Hi', listId: '<news.example.com>' })).toBe('mailing-list');
    expect(autoReplyBlockReason({ fromEmail: 'human@example.com', subject: 'Out of Office: Hi' })).toBe('auto-subject');
    expect(autoReplyBlockReason({ fromEmail: 'human@example.com', subject: 'Automatic reply: Hi' })).toBe('auto-subject');
  });

  it('allows normal human messages including Auto-Submitted: no', () => {
    expect(autoReplyBlockReason({
      fromEmail: 'customer@example.com',
      subject: 'Pricing question',
      autoSubmitted: 'no',
    })).toBeNull();
  });

  it('rejects invalid sender addresses', () => {
    expect(autoReplyBlockReason({ fromEmail: '', subject: 'Hi' })).toBe('invalid-sender');
    expect(autoReplyBlockReason({ fromEmail: 'not-an-email', subject: 'Hi' })).toBe('invalid-sender');
  });
});
