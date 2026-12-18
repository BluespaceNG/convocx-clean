import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Pool } from 'pg';
import { countUnreadInbound, listConversations } from '../services/conversations';

function mockPool(queryImpl: (...args: any[]) => any): Pool {
  return { query: vi.fn().mockImplementation(queryImpl) } as unknown as Pool;
}

describe('listConversations', () => {
  const accountId = 'acc-1';

  describe('without search', () => {
    it('does not include search_vector in query', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { limit: 10, offset: 0 });
      expect(queries.length).toBe(2);
      expect(queries[0]).not.toContain('search_vector');
      expect(queries[0]).not.toContain('websearch_to_tsquery');
      expect(queries[1]).not.toContain('ts_rank');
      expect(queries[1]).toContain('ORDER BY c.is_pinned DESC, c.last_message_at DESC NULLS LAST, c.created_at DESC');
    });

    it('passes account_id as first parameter', async () => {
      let capt: unknown[] = [];
      const pg = mockPool((_sql: string, params: unknown[]) => {
        capt = params;
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', {});
      expect(capt[0]).toBe(accountId);
    });
  });

  describe('with search', () => {
    it('uses websearch_to_tsquery and search_vector @@ in COUNT query', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [{ total: '0' }], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { search: 'hello world' });
      expect(queries[0]).toContain('search_vector @@ websearch_to_tsquery');
    });

    it('orders by ts_rank DESC then date when searching', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { search: 'test' });
      expect(queries[1]).toContain('ts_rank(c.search_vector, websearch_to_tsquery');
      expect(queries[1]).toContain('DESC, c.last_message_at DESC NULLS LAST');
    });

    it('passes search term in both WHERE and ORDER BY', async () => {
      const allParams: unknown[][] = [];
      const pg = mockPool((_sql: string, params: unknown[]) => {
        allParams.push(params);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { search: 'alice' });

      const selectParams = allParams[1];
      const searchOccurrences = selectParams.filter((p) => p === 'alice');
      expect(searchOccurrences.length).toBe(2);
    });

    it('returns mapped conversations when results found', async () => {
      const now = new Date().toISOString();
      const pg = mockPool((sql: string) => {
        if (sql.includes('COUNT')) {
          return Promise.resolve({ rows: [{ total: '1' }], rowCount: 1 });
        }
        return Promise.resolve({
          rows: [
            {
              id: 'conv-1',
              channel_id: 'ch-1',
              channel_name: 'WhatsApp',
              channel_platform: 'whatsapp',
              external_id: null,
              subject: 'Chat with Alice',
              status: 'open',
              priority: 'normal',
              assigned_to: null,
              assigned_to_name: null,
              participant_data: { name: 'Alice Johnson' },
              last_message_at: now,
              last_message_preview: 'Hello, I need help',
              last_message_direction: 'inbound',
              account_id: accountId,
              created_at: now,
              updated_at: now,
            },
          ],
          rowCount: 1,
        });
      });

      const result = await listConversations(pg, accountId, 'ws-1', { search: 'alice' });
      expect(result.total).toBe(1);
      expect(result.data).toHaveLength(1);
      expect(result.data[0].subject).toBe('Chat with Alice');
      expect(result.data[0].participant_data).toEqual({ name: 'Alice Johnson' });
      expect(result.limit).toBe(50);
      expect(result.offset).toBe(0);
    });

    it('returns empty when no matches', async () => {
      const pg = mockPool((sql: string) => {
        if (sql.includes('COUNT')) {
          return Promise.resolve({ rows: [{ total: '0' }], rowCount: 0 });
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      const result = await listConversations(pg, accountId, 'ws-1', { search: 'nonexistent' });
      expect(result.total).toBe(0);
      expect(result.data).toEqual([]);
    });
  });

  describe('combined filters with search', () => {
    it('includes both status and search conditions', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { search: 'urgent', status: 'open' });
      const whereSQL = queries[0];
      expect(whereSQL).toContain('c.status = ANY');
      expect(whereSQL).toContain('search_vector @@ websearch_to_tsquery');
      expect(whereSQL).toContain('AND');
    });
  });

  describe('multi-select status filters', () => {
    it('ORs multiple statuses with c.status = ANY', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { status: ['open', 'pending'] });
      expect(queries[0]).toContain('c.status = ANY($3)');
    });

    it('folds unassigned into the status OR clause', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { status: ['open', 'unassigned'] });
      expect(queries[0]).toContain('c.status = ANY($3)');
      expect(queries[0]).toContain('c.assigned_to IS NULL');
      expect(queries[0]).toContain(' OR ');
    });

    it('resolves assigned-me to the current user id in the OR clause', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { status: ['assigned-me'], assigned_to: 'user-1' });
      expect(queries[0]).toContain('c.assigned_to::text = $3');
      expect(queries[0]).not.toContain('c.status = ANY');
    });
  });

  describe('multi-select channel filter', () => {
    it('ORs multiple channel ids with c.channel_id::text = ANY (malformed ids match nothing, never 500)', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { channel_id: ['whatsapp', 'email'] });
      expect(queries[0]).toContain('c.channel_id::text = ANY($3)');
    });
  });

  describe('starred filter', () => {
    it('includes is_starred condition when starred is true', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { starred: true });
      expect(queries[0]).toContain('c.is_starred = ');
    });

    it('includes is_starred condition when starred is false', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { starred: false });
      expect(queries[0]).toContain('c.is_starred = ');
    });
  });

  describe('participant avatars', () => {
    it('stamps the linked contact avatar onto participant_data for queue/thread avatars', async () => {
      const now = new Date().toISOString();
      const pg = mockPool((sql: string) => {
        if (sql.includes('COUNT')) return Promise.resolve({ rows: [{ total: '1' }], rowCount: 1 });
        if (sql.includes('FROM contact_identities')) {
          return Promise.resolve({
            rows: [{ channel_id: 'ch-1', source_id: 'psid-42', name: 'Ada Lovelace', avatar_url: 'https://cdn.example/ada.jpg' }],
            rowCount: 1,
          });
        }
        if (sql.includes('FROM conversations c') && sql.includes('ORDER BY')) {
          return Promise.resolve({
            rows: [{
              id: 'conv-1', channel_id: 'ch-1', channel_name: 'Meta', channel_platform: 'facebook',
              external_id: 'meta:page-1:psid-42', subject: 'Hi', status: 'open', priority: 'normal',
              assigned_to: null, assigned_to_name: null,
              participant_data: { name: 'psid-42', providerId: 'psid-42' },
              last_message_at: now, last_message_preview: 'Hello', last_message_direction: 'inbound',
              account_id: accountId, created_at: now, updated_at: now,
            }],
            rowCount: 1,
          });
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      const result = await listConversations(pg, accountId, 'ws-1', { limit: 10, offset: 0 });
      expect(result.data[0].participant_data).toMatchObject({
        contactName: 'Ada Lovelace',
        contactAvatar: 'https://cdn.example/ada.jpg',
      });
    });
  });

  describe('archived filter', () => {
    it('includes is_archived condition when archived is true', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { archived: true });
      expect(queries[0]).toContain('c.is_archived = ');
    });

    it('includes is_archived condition when archived is false', async () => {
      const queries: string[] = [];
      const pg = mockPool((sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [], rowCount: 0 });
      });

      await listConversations(pg, accountId, 'ws-1', { archived: false });
      expect(queries[0]).toContain('c.is_archived = ');
    });
  });
});

describe('unread counts', () => {
  const accountId = 'acc-1';
  it('counts only unread inbound messages newer than the last read marker', async () => {
    const queries: string[] = [];
    const now = new Date().toISOString();
    const pg = mockPool((sql: string) => {
      queries.push(sql);
      if (sql.includes('COUNT(m.id) FILTER')) return Promise.resolve({ rows: [{ conversation_id: 'conv-1', count: '2', last_read_at: now }], rowCount: 1 });
      if (sql.includes('COUNT(*)::int AS total')) return Promise.resolve({ rows: [{ total: '1' }], rowCount: 1 });
      if (sql.includes('FROM conversations c') && sql.includes('ORDER BY')) {
        return Promise.resolve({ rows: [{ id: 'conv-1', status: 'open', participant_data: {}, account_id: accountId, created_at: now, updated_at: now }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const result = await listConversations(pg, accountId, 'ws-1', {});
    expect(result.data[0].unread_count).toBe(2);
    const unreadSql = queries.find((q) => q.includes('COUNT(m.id) FILTER')) ?? '';
    expect(unreadSql).toContain('m.read_at IS NULL');
    expect(unreadSql).toContain('m.created_at > c.last_read_at');
    expect(unreadSql).not.toContain('m.read_at > c.last_read_at');
  });

  it('returns the account-wide unread inbound total', async () => {
    const pg = mockPool((sql: string) => {
      expect(sql).toContain('m.read_at IS NULL');
      return Promise.resolve({ rows: [{ unread: 4 }], rowCount: 1 });
    });
    expect(await countUnreadInbound(pg, accountId, 'ws-1')).toBe(4);
  });
});
