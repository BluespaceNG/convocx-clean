import { describe, it, expect, vi } from 'vitest';
import { Pool } from 'pg';
import {
  listConversations,
  getConversation,
  getMessages,
  sendMessage,
  updateConversation,
  seedConversationIfEmpty,
} from '../services/conversations';

function mockPool(queryImpl: (...args: any[]) => any): Pool {
  return { query: vi.fn().mockImplementation(queryImpl) } as unknown as Pool;
}

const now = new Date().toISOString();

describe('listConversations (NULL-workspace visibility)', () => {
  it('matches account-level conversations when auth workspace is NULL', async () => {
    // Regression: `workspace_id = NULL` matched nothing, so users created
    // through OAuth without a workspace never saw their inbound DMs.
    const rows = [{
      id: 'conv-1', channel_id: 'ch-1', channel_name: 'Messenger — GBA',
      channel_platform: 'facebook', external_id: 'meta:p:t', subject: '',
      status: 'open', priority: 'normal', assigned_to: null, assigned_to_name: null,
      participant_data: {}, last_message_at: now, last_message_preview: 'Hello here',
      last_message_direction: 'inbound', account_id: 'acc-1',
      is_archived: false, is_starred: false, created_at: now, updated_at: now,
    }];
    const pg = mockPool(() => Promise.resolve({ rows, rowCount: 1, total: '1' }));

    await listConversations(pg, 'acc-1', null, {});

    const sql = (pg.query as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(sql).toContain('c.workspace_id IS NOT DISTINCT FROM $2::uuid');
    expect(sql).not.toMatch(/c\.workspace_id = \$2/);
  });
});

describe('getConversation', () => {
  it('returns mapped conversation when found', async () => {
    const pg = mockPool(() =>
      Promise.resolve({
        rows: [
          {
            id: 'conv-1',
            channel_id: 'ch-1',
            channel_name: 'WhatsApp',
            channel_platform: 'whatsapp',
            external_id: 'ext-1',
            subject: 'Chat with Alice',
            status: 'open',
            priority: 'normal',
            assigned_to: 'user-1',
            assigned_to_name: 'Agent',
            participant_data: { name: 'Alice' },
            last_message_at: now,
            last_message_preview: 'Hello',
            last_message_direction: 'inbound',
            account_id: 'acc-1',
            is_archived: false,
            is_starred: true,
            created_at: now,
            updated_at: now,
          },
        ],
        rowCount: 1,
      }),
    );

    const result = await getConversation(pg, 'conv-1', 'acc-1', 'ws-1');
    expect(result).not.toBeNull();
    expect(result!.id).toBe('conv-1');
    expect(result!.subject).toBe('Chat with Alice');
    expect(result!.status).toBe('open');
    expect(result!.is_starred).toBe(true);
    expect(result!.participant_data).toEqual({ name: 'Alice' });
    expect(result!.channel_name).toBe('WhatsApp');
  });

  it('returns null when conversation not found', async () => {
    const pg = mockPool(() => Promise.resolve({ rows: [], rowCount: 0 }));

    const result = await getConversation(pg, 'nonexistent', 'acc-1', 'ws-1');
    expect(result).toBeNull();
  });

  it('verifies both id and accountId in query', async () => {
    let capturedParams: unknown[] = [];
    const pg = mockPool((_sql: string, params: unknown[]) => {
      capturedParams = params;
      return Promise.resolve({ rows: [], rowCount: 0 });
    });

    await getConversation(pg, 'conv-42', 'acc-99', 'ws-99');
    expect(capturedParams).toEqual(['conv-42', 'acc-99', 'ws-99']);
  });
});

describe('getMessages', () => {
  it('returns messages for a conversation', async () => {
    const pg = mockPool((sql: string) => {
      if (sql.includes('COUNT')) {
        return Promise.resolve({ rows: [{ total: '2' }], rowCount: 1 });
      }
      return Promise.resolve({
        rows: [
          {
            id: 'msg-1',
            conversation_id: 'conv-1',
            external_id: null,
            direction: 'inbound',
            body: 'Hi there',
            html_body: null,
            metadata: {},
            sender_data: { name: 'Alice' },
            delivered_at: null,
            created_at: now,
          },
          {
            id: 'msg-2',
            conversation_id: 'conv-1',
            external_id: null,
            direction: 'outbound',
            body: 'Hello!',
            html_body: '<p>Hello!</p>',
            metadata: {},
            sender_data: { name: 'Agent' },
            delivered_at: now,
            created_at: now,
          },
        ],
        rowCount: 2,
      });
    });

    const result = await getMessages(pg, 'conv-1', 'acc-1', 'ws-1');
    expect(result.total).toBe(2);
    expect(result.data).toHaveLength(2);
    expect(result.limit).toBe(50);
    expect(result.offset).toBe(0);
  });

  it('filters by before cursor', async () => {
    let capturedParams: unknown[] = [];
    const pg = mockPool((_sql: string, params: unknown[]) => {
      capturedParams = params;
      if ((_sql as string).includes('COUNT')) {
        return Promise.resolve({ rows: [{ total: '0' }], rowCount: 0 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });

    const cursor = '2024-01-01T00:00:00.000Z';
    await getMessages(pg, 'conv-1', 'acc-1', 'ws-1', { before: cursor });
    expect(capturedParams).toContain(cursor);
  });

  it('reverses message results for chronological order', async () => {
    const messages = [
      { id: 'msg-2', created_at: '2024-01-03', direction: 'outbound', body: 'Newest', conversation_id: 'conv-1', external_id: null, html_body: null, metadata: {}, sender_data: {}, delivered_at: null },
      { id: 'msg-1', created_at: '2024-01-01', direction: 'inbound', body: 'Oldest', conversation_id: 'conv-1', external_id: null, html_body: null, metadata: {}, sender_data: {}, delivered_at: null },
    ];
    const pg = mockPool((sql: string) => {
      if (sql.includes('COUNT')) {
        return Promise.resolve({ rows: [{ total: '2' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: messages, rowCount: 2 });
    });

    const result = await getMessages(pg, 'conv-1', 'acc-1', 'ws-1');
    expect(result.data[0].body).toBe('Oldest');
    expect(result.data[1].body).toBe('Newest');
  });
});

describe('sendMessage', () => {
  it('throws when conversation not found', async () => {
    const pg = mockPool(() => Promise.resolve({ rows: [], rowCount: 0 }));

    await expect(
      sendMessage(pg, 'nonexistent', 'acc-1', 'ws-1', { body: 'Hello' }, 'user-1'),
    ).rejects.toThrow('Conversation not found');
  });

  it('inserts message and returns mapped result', async () => {
    let queryCount = 0;
    const pg = mockPool((sql: string) => {
      queryCount++;
      if (queryCount === 1) {
        return Promise.resolve({ rows: [{ id: 'conv-1' }], rowCount: 1 });
      }
      if (queryCount === 2) {
        return Promise.resolve({ rows: [{ display_name: 'Agent', email: 'agent@test.com' }], rowCount: 1 });
      }
      if (queryCount === 3) {
        return Promise.resolve({
          rows: [
            {
              id: 'msg-new',
              conversation_id: 'conv-1',
              external_id: null,
              direction: 'outbound',
              body: 'Hello customer',
              html_body: null,
              metadata: {},
              sender_data: { name: 'Agent', email: 'agent@test.com' },
              delivered_at: null,
              created_at: now,
            },
          ],
          rowCount: 1,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });

    const result = await sendMessage(pg, 'conv-1', 'acc-1', 'ws-1', { body: 'Hello customer' }, 'user-1');
    expect(result.id).toBe('msg-new');
    expect(result.direction).toBe('outbound');
    expect(result.body).toBe('Hello customer');
  });

  it('uses provided direction', async () => {
    let queryCount = 0;
    let insertParams: unknown[] = [];
    const pg = mockPool((sql: string, params: unknown[]) => {
      queryCount++;
      if (queryCount === 1) {
        return Promise.resolve({ rows: [{ id: 'conv-1' }], rowCount: 1 });
      }
      if (queryCount === 2) {
        return Promise.resolve({ rows: [{ display_name: 'Agent', email: '' }], rowCount: 1 });
      }
      if (queryCount === 3) {
        insertParams = params;
        return Promise.resolve({
          rows: [{
            id: 'msg-1', conversation_id: 'conv-1', external_id: null,
            direction: 'inbound', body: 'Note', html_body: null,
            metadata: {}, sender_data: {}, delivered_at: null, created_at: now,
          }],
          rowCount: 1,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });

    await sendMessage(pg, 'conv-1', 'acc-1', 'ws-1', { body: 'Note', direction: 'inbound' }, 'user-1');
    expect(insertParams[1]).toBe('inbound');
  });
});

describe('updateConversation', () => {
  it('returns null when conversation not found', async () => {
    const pg = mockPool(() => Promise.resolve({ rows: [], rowCount: 0 }));

    const result = await updateConversation(pg, 'nonexistent', 'acc-1', 'ws-1', { status: 'closed' });
    expect(result).toBeNull();
  });

  it('returns existing conversation unchanged when payload is empty', async () => {
    const existing = {
      id: 'conv-1',
      channel_id: null,
      channel_name: null as string | null,
      channel_platform: null as string | null,
      external_id: null,
      subject: 'Hello',
      status: 'open',
      priority: 'normal',
      assigned_to: null,
      assigned_to_name: null as string | null,
      participant_data: {},
      last_message_at: now,
      last_message_preview: 'preview',
      last_message_direction: 'inbound',
      account_id: 'acc-1',
      is_archived: false,
      is_starred: false,
      created_at: now,
      updated_at: now,
    };
    const pg = mockPool(() => Promise.resolve({ rows: [existing], rowCount: 1 }));

    const result = await updateConversation(pg, 'conv-1', 'acc-1', 'ws-1', {});
    expect(result).not.toBeNull();
    expect(result!.status).toBe('open');
  });

  it('updates status field', async () => {
    let updateParams: unknown[] = [];
    const pg = mockPool((sql: string, params: unknown[]) => {
      if (sql.includes('UPDATE')) {
        updateParams = params;
      }
      return Promise.resolve({
        rows: [{
          id: 'conv-1',
          channel_id: null,
          channel_name: null,
          channel_platform: null,
          external_id: null,
          subject: null,
          status: 'closed',
          priority: 'normal',
          assigned_to: null,
          assigned_to_name: null,
          participant_data: {},
          last_message_at: now,
          last_message_preview: null,
          last_message_direction: null,
          account_id: 'acc-1',
          is_archived: false,
          is_starred: false,
          created_at: now,
          updated_at: now,
        }],
        rowCount: 1,
      });
    });

    const result = await updateConversation(pg, 'conv-1', 'acc-1', 'ws-1', { status: 'closed' });
    expect(result).not.toBeNull();
    expect(result!.status).toBe('closed');
    expect(updateParams).toContain('closed');
  });

  it('updates assigned_to to null', async () => {
    let setsSQL = '';
    const pg = mockPool((sql: string) => {
      if (sql.includes('UPDATE conversations')) { setsSQL = sql; }
      return Promise.resolve({
        rows: [{
          id: 'conv-1', channel_id: null, channel_name: null, channel_platform: null,
          external_id: null, subject: null, status: 'open', priority: 'normal',
          assigned_to: null, assigned_to_name: null, participant_data: {},
          last_message_at: now, last_message_preview: null, last_message_direction: null,
          account_id: 'acc-1', is_archived: false, is_starred: false,
          created_at: now, updated_at: now,
        }],
        rowCount: 1,
      });
    });

    await updateConversation(pg, 'conv-1', 'acc-1', 'ws-1', { assigned_to: null });
    expect(setsSQL).toContain('assigned_to');
  });
});

describe('seedConversationIfEmpty', () => {
  it('skips seeding when conversations exist', async () => {
    let queryCount = 0;
    const pg = mockPool(() => {
      queryCount++;
      if (queryCount === 1) {
        return Promise.resolve({ rows: [{ count: '3' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });

    await seedConversationIfEmpty(pg, 'acc-1', 'ws-1', 'user-1');
    expect(queryCount).toBe(1);
  });

  it('creates channel and seeds 3 conversations when empty', async () => {
    let queryCount = 0;
    const queries: string[] = [];
    const pg = mockPool((sql: string) => {
      queryCount++;
      queries.push(sql);
      if (queryCount === 1) {
        return Promise.resolve({ rows: [{ count: '0' }], rowCount: 1 });
      }
      if (queryCount === 2) {
        return Promise.resolve({ rows: [{ id: 'ch-seed' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [{ id: `conv-${queryCount}` }], rowCount: 1 });
    });

    await seedConversationIfEmpty(pg, 'acc-1', 'ws-1', 'user-1');
    expect(queryCount).toBeGreaterThan(1);
    const insertStatements = queries.filter((q) => q.includes('INSERT INTO conversations'));
    expect(insertStatements).toHaveLength(3);
  });
});
