import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockConfig = vi.hoisted(() => ({
  gmail: {
    clientId: 'GOOGLE_CLIENT_ID',
    clientSecret: 'GOOGLE_CLIENT_SECRET',
    redirectUri: 'https://staging.convocx.com/api/channels/oauth/gmail/callback',
    scopes: ['https://www.googleapis.com/auth/gmail.modify'],
  },
}));

vi.mock('../config', () => ({ config: mockConfig }));
vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import {
  isGmailConfigured,
  buildGmailAuthorizeUrl,
  exchangeGmailCodeForToken,
  refreshGmailAccessToken,
  getGmailProfile,
  listGmailMessages,
  getGmailMessage,
  parseGmailMessage,
  sendGmailMessage,
  base64urlEncode,
  buildRawMessage,
  getGmailAppVerificationStatus,
} from './gmail';

const okJson = (data: unknown) => ({
  ok: true,
  status: 200,
  json: async () => data,
  text: async () => JSON.stringify(data),
});

describe('gmail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  describe('isGmailConfigured', () => {
    it('is true when client id/secret/redirect are set', () => {
      expect(isGmailConfigured()).toBe(true);
    });

    it('is false when client id is missing', () => {
      mockConfig.gmail.clientId = '';
      expect(isGmailConfigured()).toBe(false);
      mockConfig.gmail.clientId = 'GOOGLE_CLIENT_ID';
    });
  });

  describe('buildGmailAuthorizeUrl', () => {
    it('builds a Google OAuth URL with offline access and consent prompt', () => {
      const url = buildGmailAuthorizeUrl('state-123');
      expect(url).toContain('https://accounts.google.com/o/oauth2/v2/auth');
      expect(url).toContain('client_id=GOOGLE_CLIENT_ID');
      expect(url).toContain('redirect_uri=https%3A%2F%2Fstaging.convocx.com%2Fapi%2Fchannels%2Foauth%2Fgmail%2Fcallback');
      expect(url).toContain('state=state-123');
      expect(url).toContain('access_type=offline');
      expect(url).toContain('prompt=consent');
      expect(url).toContain('gmail.modify');
    });
  });

  describe('exchangeGmailCodeForToken', () => {
    it('returns tokens with a refresh token on success', async () => {
      (global.fetch as any).mockResolvedValueOnce(okJson({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600 }));
      const tokens = await exchangeGmailCodeForToken('the-code');
      expect(tokens.access_token).toBe('AT');
      expect(tokens.refresh_token).toBe('RT');
      const [, init] = (global.fetch as any).mock.calls[0];
      expect(init.body.toString()).toContain('grant_type=authorization_code');
    });

    it('throws when no refresh token is returned', async () => {
      (global.fetch as any).mockResolvedValueOnce(okJson({ access_token: 'AT' }));
      await expect(exchangeGmailCodeForToken('the-code')).rejects.toThrow('no refresh token');
    });

    it('throws on HTTP error', async () => {
      (global.fetch as any).mockResolvedValueOnce({ ok: false, status: 400, text: async () => 'bad' });
      await expect(exchangeGmailCodeForToken('the-code')).rejects.toThrow('400');
    });
  });

  describe('refreshGmailAccessToken', () => {
    it('calls the token endpoint with the refresh token grant', async () => {
      (global.fetch as any).mockResolvedValueOnce(okJson({ access_token: 'NEW_AT', expires_in: 3600 }));
      const tokens = await refreshGmailAccessToken('RT');
      expect(tokens.access_token).toBe('NEW_AT');
      const [, init] = (global.fetch as any).mock.calls[0];
      expect(init.body.toString()).toContain('grant_type=refresh_token');
      expect(init.body.toString()).toContain('refresh_token=RT');
    });
  });

  describe('getGmailProfile', () => {
    it('returns the gmail address', async () => {
      (global.fetch as any).mockResolvedValueOnce(okJson({ emailAddress: 'team@convocx.com' }));
      const profile = await getGmailProfile('AT');
      expect(profile.emailAddress).toBe('team@convocx.com');
      const [url, init] = (global.fetch as any).mock.calls[0];
      expect(url).toContain('/gmail/v1/users/me/profile');
      expect(init.headers.Authorization).toBe('Bearer AT');
    });
  });

  describe('listGmailMessages', () => {
    it('passes query + maxResults to the messages list endpoint', async () => {
      (global.fetch as any).mockResolvedValueOnce(okJson({ messages: [{ id: 'm1' }], resultSizeEstimate: 1 }));
      const list = await listGmailMessages('AT', { query: 'in:inbox after:2026', maxResults: 20 });
      expect(list.messages).toHaveLength(1);
      const [url] = (global.fetch as any).mock.calls[0];
      expect(url).toContain('/gmail/v1/users/me/messages?');
      expect(url).toContain('q=in%3Ainbox');
      expect(url).toContain('after%3A2026');
      expect(url).toContain('maxResults=20');
    });
  });

  describe('parseGmailMessage', () => {
    it('parses headers, body parts and attachments', () => {
      const parsed = parseGmailMessage({
        id: 'm1',
        threadId: 't1',
        payload: {
          headers: [
            { name: 'From', value: 'Ada Lovelace <ada@example.com>' },
            { name: 'To', value: 'team@convocx.com' },
            { name: 'Subject', value: 'Hello' },
            { name: 'Message-ID', value: '<abc@example.com>' },
            { name: 'In-Reply-To', value: '<parent@example.com>' },
            { name: 'Auto-Submitted', value: 'auto-replied' },
            { name: 'Precedence', value: 'bulk' },
            { name: 'List-Id', value: '<news.example.com>' },
          ],
          parts: [
            { mimeType: 'text/plain', body: { data: Buffer.from('Hi there').toString('base64') } },
            {
              filename: 'report.pdf',
              mimeType: 'application/pdf',
              body: { size: 12, data: Buffer.from('pdfdata').toString('base64') },
            },
          ],
        },
      });
      expect(parsed.fromEmail).toBe('ada@example.com');
      expect(parsed.fromName).toBe('Ada Lovelace');
      expect(parsed.toEmail).toBe('team@convocx.com');
      expect(parsed.subject).toBe('Hello');
      expect(parsed.messageId).toBe('<abc@example.com>');
      expect(parsed.inReplyTo).toBe('<parent@example.com>');
      expect(parsed.autoSubmitted).toBe('auto-replied');
      expect(parsed.precedence).toBe('bulk');
      expect(parsed.listId).toBe('<news.example.com>');
      expect(parsed.textBody).toBe('Hi there');
      expect(parsed.attachments).toHaveLength(1);
      expect(parsed.attachments[0].filename).toBe('report.pdf');
    });

    it('decodes base64url body data', () => {
      const data = Buffer.from('base64url / encoded + test').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const parsed = parseGmailMessage({
        id: 'm2',
        threadId: 't2',
        payload: { parts: [{ mimeType: 'text/html', body: { data } }] },
      });
      expect(parsed.htmlBody).toContain('base64url');
    });
  });

  describe('sendGmailMessage', () => {
    it('posts a raw base64url message with thread context', async () => {
      (global.fetch as any).mockResolvedValueOnce(okJson({ id: 'sent1', threadId: 't1' }));
      const result = await sendGmailMessage('AT', {
        to: 'ada@example.com',
        subject: 'Re: Hello',
        textBody: 'Hi',
        threadId: 't1',
        inReplyTo: '<abc@example.com>',
        references: '<parent@example.com>',
        from: 'team@convocx.com',
      });
      expect(result.id).toBe('sent1');
      expect(result.threadId).toBe('t1');
      const [url, init] = (global.fetch as any).mock.calls[0];
      expect(url).toContain('/gmail/v1/users/me/messages/send');
      const body = JSON.parse(init.body);
      expect(body.threadId).toBe('t1');
      expect(body.raw).toBeTruthy();
    });
  });

  describe('buildRawMessage', () => {
    it('includes To/From/Subject and reply headers', () => {
      const raw = buildRawMessage({
        to: 'ada@example.com',
        from: 'team@convocx.com',
        subject: 'Re: Hello',
        textBody: 'Hi',
        inReplyTo: '<abc@example.com>',
        references: '<parent@example.com>',
        listUnsubscribe: '<mailto:team@convocx.com?subject=unsubscribe>',
      });
      expect(raw).toContain('To: ada@example.com');
      expect(raw).toContain('From: team@convocx.com');
      expect(raw).toContain('Subject: Re: Hello');
      expect(raw).toContain('In-Reply-To: <abc@example.com>');
      expect(raw).toContain('References: <parent@example.com>');
      expect(raw).toContain('List-Unsubscribe: <mailto:team@convocx.com?subject=unsubscribe>');
      expect(raw).toContain('Hi');
    });

    it('adds RFC 3834 automated headers when sending an auto-reply', () => {
      const raw = buildRawMessage({
        to: 'ada@example.com',
        from: 'team@convocx.com',
        subject: 'Auto: Out of office',
        textBody: 'We are offline.',
        automated: true,
      });
      expect(raw).toContain('Auto-Submitted: auto-replied');
      expect(raw).toContain('X-Auto-Response-Suppress: All');
    });

    it('encodes .ics attachments as multipart/mixed base64', () => {
      const raw = buildRawMessage({
        to: 'ada@example.com',
        from: '"Ada Agent" <team@convocx.com>',
        subject: 'Meeting confirmed',
        textBody: 'See attached.',
        attachments: [{ filename: 'meeting.ics', mimeType: 'text/calendar; method=REQUEST', data: Buffer.from('BEGIN:VCALENDAR\r\nEND:VCALENDAR') }],
      });
      expect(raw).toContain('Content-Type: multipart/mixed; boundary="convox-');
      expect(raw).toContain('Content-Type: text/calendar; method=REQUEST; name="meeting.ics"');
      expect(raw).toContain('Content-Disposition: attachment; filename="meeting.ics"');
      expect(raw).toContain('Content-Transfer-Encoding: base64');
      expect(raw).toContain(Buffer.from('BEGIN:VCALENDAR\r\nEND:VCALENDAR').toString('base64').slice(0, 12));
      expect(raw).toContain('"Ada Agent" <team@convocx.com>');
    });
  });

  describe('base64urlEncode', () => {
    it('produces URL-safe base64 without padding', () => {
      expect(base64urlEncode('Hello')).toBe(Buffer.from('Hello').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    });
  });

  describe('getGmailAppVerificationStatus', () => {
    it('reports configured status when credentials are present', () => {
      const status = getGmailAppVerificationStatus();
      expect(status.configured).toBe(true);
      expect(status.status).toBe('configured');
    });
  });
});