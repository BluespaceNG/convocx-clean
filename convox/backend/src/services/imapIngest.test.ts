import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchOne = vi.fn();
const search = vi.fn();
const connect = vi.fn(async () => undefined);
const getMailboxLock = vi.fn(async () => ({ release: vi.fn() }));
const close = vi.fn();

vi.mock('imapflow', () => ({
  ImapFlow: class {
    connect = connect;
    getMailboxLock = getMailboxLock;
    search = search;
    fetchOne = fetchOne;
    close = close;
  },
}));
vi.mock('mailparser', () => ({
  simpleParser: vi.fn(async () => ({
    from: { value: [{ address: 'hello@allpost.co', name: 'hello@allpost.co' }] },
    to: { value: [{ address: 'events@afcokearo.org', name: '' }] },
    subject: 'Re: Quick idea for AllPost Dental Studio',
    date: new Date('2026-12-18T19:52:37Z'),
    messageId: '<mxteni7p@allpost.co>',
    inReplyTo: '<344b1691@afcokearo.org>',
    headers: new Map([['references', '<344b1691@afcokearo.org>']]),
    text: 'That is cool.\n\nSend me your calendar, let us talk.',
    html: false,
    attachments: [],
  })),
}));
vi.mock('../utils/crypto', () => ({
  decryptCredentials: (v: unknown) => v,
  encryptCredentials: (v: unknown) => v,
}));
vi.mock('../config/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('./emailIngest', () => ({
  findOrCreateConversationForEmail: vi.fn(async () => ({ id: 'conv-1' })),
  upsertEmailMessage: vi.fn(async () => ({ id: 'msg-1' })),
}));

import { pollImapChannel } from './imapIngest';
import { upsertEmailMessage } from './emailIngest';

const channel = {
  id: 'ch-1', name: 'Other email', account_id: 'acct-1', workspace_id: 'ws-1', created_by: null,
  credentials: { email: 'events@afcokearo.org', imapAddress: 'mail.example', imapPort: '993', imapPassword: 'secret' },
  platform_metadata: { imapLastUid: 85 },
};

describe('IMAP poller', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    search.mockResolvedValue([90]);
    fetchOne.mockResolvedValue({ source: Buffer.from('raw email') });
  });

  it('fetches messages by UID (third options arg), re-scans behind the cursor and ingests missed replies', async () => {
    let count = 0;
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT COUNT(*)::int AS count FROM messages')) {
          count += 1;
          return { rows: [{ count: count % 2 === 0 ? 1 : 0 }] };
        }
        return { rows: [] };
      }),
    };
    const res = await pollImapChannel(pg as never, channel as never);
    expect(search).toHaveBeenCalledWith({ uid: '75:*' }, { uid: true });
    expect(fetchOne).toHaveBeenCalledWith('90', expect.objectContaining({ source: true }), { uid: true });
    expect(upsertEmailMessage).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ newMessages: 1, newConversations: 1 });
    const update = pg.query.mock.calls.find(([sql]) => String(sql).includes('UPDATE channels SET platform_metadata'));
    expect(update?.[1]?.[1]).toContain('"imapLastUid":90');
  });

  it('does not advance the cursor when a message fails to ingest', async () => {
    vi.mocked(upsertEmailMessage).mockRejectedValueOnce(new Error('db failed'));
    const pg = { query: vi.fn(async () => ({ rows: [] })) };
    await pollImapChannel(pg as never, channel as never);
    expect(pg.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE channels SET platform_metadata'))).toBe(false);
  });
});
