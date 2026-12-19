import { describe, it, expect } from 'vitest';
import { detectBounceType, extractBounceReason, extractBounceRecipient, parseBounceMessage } from './bounceDetection';

describe('bounce detection', () => {
  it('parses DSN Final-Recipient and hard bounce status', () => {
    const body = [
      'This is the mail system at host mx.example.com.',
      'Your message to maya@harborphysio.com could not be delivered.',
      'Final-Recipient: rfc822; maya@harborphysio.com',
      'Action: failed',
      'Status: 5.1.1',
      'Diagnostic-Code: smtp; 550 5.1.1 The email account that you tried to reach does not exist.',
    ].join('\n');
    const parsed = parseBounceMessage({ fromEmail: 'MAILER-DAEMON@mx.example.com', subject: 'Undelivered Mail Returned to Sender', body });
    expect(parsed).toMatchObject({ recipient: 'maya@harborphysio.com', bounceType: 'hard' });
    expect(parsed?.reason).toContain('550 5.1.1');
    expect(extractBounceRecipient(body, 'MAILER-DAEMON@mx.example.com')).toBe('maya@harborphysio.com');
  });

  it('parses soft bounces and defers them instead of classifying hard', () => {
    const body = 'Delivery to sales@clinic.example failed temporarily.\nStatus: 4.2.2\nDiagnostic-Code: smtp; 452 Mailbox full, try again later.';
    const parsed = parseBounceMessage({ fromEmail: 'postmaster@clinic.example', subject: 'Delivery Status Notification (Delay)', body });
    expect(parsed).toMatchObject({ recipient: 'sales@clinic.example', bounceType: 'soft' });
    expect(extractBounceReason(body)).toContain('452');
    expect(detectBounceType('Final-Recipient: rfc822; a@b.com\nStatus: 5.1.1')).toBe('hard');
  });

  it('ignores normal human replies and quotes, even with delivery wording inside', () => {
    expect(parseBounceMessage({
      fromEmail: 'maya@harborphysio.com', subject: 'Re: Quick idea',
      body: 'Earlier our message delivery failed, but we fixed it. Yes let us talk Tuesday.',
    })).toBeNull();
    expect(parseBounceMessage({
      fromEmail: 'maya@harborphysio.com', subject: 'Re: Delivery status notification',
      body: 'Thanks, I saw the note. Can you call me tomorrow?',
    })).toBeNull();
  });

  it('returns a parsed bounce with no recipient for automated unattended bounces', () => {
    const parsed = parseBounceMessage({
      fromEmail: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Failure)',
      body: 'Your message could not be delivered. No recipient details were included.',
    });
    expect(parsed).toMatchObject({ recipient: null, bounceType: 'hard' });
  });
});
