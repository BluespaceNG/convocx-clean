import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockConfig = {
  gmail: {
    clientId: 'GOOGLE_CLIENT_ID',
    clientSecret: 'GOOGLE_CLIENT_SECRET',
    redirectUri: 'https://staging.convocx.com/api/channels/oauth/gmail/callback',
    scopes: ['https://www.googleapis.com/auth/gmail.modify'],
  },
  jwt: { secret: 'test-secret-at-least-32-chars-long!!' },
};

vi.mock('../config', () => ({ config: mockConfig }));
vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('./gmail', () => ({
  refreshGmailAccessToken: vi.fn(),
  listGmailMessages: vi.fn(),
  getGmailMessage: vi.fn(),
  parseGmailMessage: vi.fn(),
  sendGmailMessage: vi.fn(),
}));

vi.mock('../utils/crypto', () => ({
  decryptCredentials: (c: Record<string, unknown>) => c,
}));

import * as gmail from './gmail';
import {
  listEmailChannels,
  getGmailCredentials,
  findOrCreateConversationForEmail,
  upsertEmailMessage,
  pollEmailChannel,
  sendEmailReply,
} from './emailIngest';

const channel = {
  id: 'chan-1',
  name: 'Email — Team',
  credentials: { refreshToken: 'RT', email: 'team@convocx.com' },
  account_id: 'acct-1',
  workspace_id: 'ws-1',
  created_by: 'user-1',
};

function makeDb() {
  return { query: vi.fn() };
}

describe('emailIngest', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('listEmailChannels', () => {
    it('lists active email channels', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rows: [channel] });
      const rows = await listEmailChannels(pg as any);
      expect(rows).toHaveLength(1);
      expect(pg.query.mock.calls[0][0]).toContain("platform = 'email' AND is_active = true");
    });
  });

  describe('getGmailCredentials', () => {
    it('refreshes the access token and returns the mailbox email', async () => {
      (gmail.refreshGmailAccessToken as any).mockResolvedValueOnce({ access_token: 'AT' });
      const creds = await getGmailCredentials(channel);
      expect(creds.accessToken).toBe('AT');
      expect(creds.email).toBe('team@convocx.com');
    });

    it('throws when no refresh token is stored', async () => {
      await expect(getGmailCredentials({ ...channel, credentials: {} })).rejects.toThrow('no Gmail refresh token');
    });
  });

  describe('findOrCreateConversationForEmail', () => {
    it('returns an existing conversation keyed by threadId', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rows: [{ id: 'conv-1' }] });
      const parsed = { id: 'm1', threadId: 't1', fromEmail: 'ada@example.com', fromName: 'Ada', subject: 'Hello' } as any;
      const convo = await findOrCreateConversationForEmail(pg as any, channel, parsed);
      expect(convo.id).toBe('conv-1');
      expect(pg.query.mock.calls[0][1]).toEqual(['chan-1', 't1']);
    });

    it('creates a new conversation for an unknown thread', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rows: [] });
      pg.query.mockResolvedValueOnce({ rows: [{ id: 'conv-new' }] });
      const parsed = { id: 'm1', threadId: 't1', fromEmail: 'ada@example.com', fromName: 'Ada', subject: 'Hello' } as any;
      const convo = await findOrCreateConversationForEmail(pg as any, channel, parsed);
      expect(convo.id).toBe('conv-new');
      const insertCall = pg.query.mock.calls[1];
      expect(insertCall[0]).toContain('INSERT INTO conversations');
      expect(insertCall[1][1]).toBe('t1');
      expect(insertCall[1][4]).toBe('acct-1');
      expect(insertCall[1][5]).toBe('ws-1');
    });
  });

  describe('upsertEmailMessage', () => {
    it('skips an already-ingested message', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rows: [{ id: 'msg-1' }] });
      const parsed = { id: 'm1', threadId: 't1', textBody: 'Hi', fromEmail: 'ada@example.com' } as any;
      const msg = await upsertEmailMessage(pg as any, 'conv-1', channel, parsed);
      expect(msg.id).toBe('msg-1');
      expect(pg.query).toHaveBeenCalledTimes(1);
    });

    it('inserts a new message and bumps last_message_at', async () => {
      const pg = makeDb();
      pg.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 'msg-new' }] })
        .mockResolvedValueOnce({ rows: [] });
      const parsed = { id: 'm1', threadId: 't1', textBody: 'Hi', htmlBody: '<p>Hi</p>', fromEmail: 'ada@example.com', fromName: 'Ada' } as any;
      const msg = await upsertEmailMessage(pg as any, 'conv-1', channel, parsed);
      expect(msg.id).toBe('msg-new');
      const insert = pg.query.mock.calls[1];
      expect(insert[0]).toContain('INSERT INTO messages');
      expect(insert[0]).toContain("'inbound'");
      expect(insert[1][0]).toBe('conv-1');
      expect(insert[1][1]).toBe('m1');
      expect(insert[1][2]).toBe('Hi');
    });
  });

  describe('pollEmailChannel', () => {
    it('streams new messages into conversations and counts deltas', async () => {
      const pg = makeDb();
      (gmail.getGmailCredentials as any) = vi.fn().mockResolvedValue({ accessToken: 'AT', email: 'team@convocx.com' });
      (gmail.refreshGmailAccessToken as any).mockResolvedValue({ access_token: 'AT' });
      (gmail.listGmailMessages as any).mockResolvedValueOnce({ messages: [{ id: 'm1' }] });
      (gmail.getGmailMessage as any).mockResolvedValueOnce({ id: 'm1', threadId: 't1' });
      (gmail.parseGmailMessage as any).mockReturnValueOnce({ id: 'm1', threadId: 't1', fromEmail: 'ada@example.com', subject: 'Hello', textBody: 'Hi' });

      pg.query
        .mockResolvedValueOnce({ rows: [{ id: 'conv-new' }] }) // findOrCreate: no existing
        .mockResolvedValueOnce({ rows: [{ count: '0' }] }) // prior count
        .mockResolvedValueOnce({ rows: [{ id: 'msg-new' }] }) // upsert insert
        .mockResolvedValueOnce({ rows: [{ count: '1' }] }) // new count
        .mockResolvedValueOnce({ rows: [] }); // update conversations

      const result = await pollEmailChannel(pg as any, channel, {});
      expect(result.newMessages).toBe(1);
      expect(result.newConversations).toBe(1);
    });
  });

  describe('sendEmailReply', () => {
    it('sends a reply through Gmail and returns thread context', async () => {
      const pg = makeDb();
      (gmail.refreshGmailAccessToken as any).mockResolvedValue({ access_token: 'AT' });
      (gmail.sendGmailMessage as any).mockResolvedValue({ id: 'sent1', threadId: 't1' });
      pg.query.mockResolvedValueOnce({ rows: [{ metadata: { messageId: '<abc@example.com>', references: '<parent@example.com>' } }] });

      const result = await sendEmailReply(pg as any, channel, { id: 'conv-1', external_id: 't1', subject: 'Hello' }, { to: 'ada@example.com', body: 'Hi' });
      expect(result.gmailMessageId).toBe('sent1');
      expect(result.gmailThreadId).toBe('t1');
      const opts = (gmail.sendGmailMessage as any).mock.calls[0][1];
      expect(opts.threadId).toBe('t1');
      expect(opts.inReplyTo).toBe('<abc@example.com>');
      expect(opts.references).toBe('<parent@example.com>');
    });
  });
});