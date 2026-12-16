import { describe, it, expect, vi } from 'vitest';
import type { Pool } from 'pg';
import { classifyTone, evaluateAutomation } from './automation';

describe('classifyTone', () => {
  it('detects negative and positive', () => {
    expect(classifyTone('I want a refund, this is unacceptable!')).toBe('negative');
    expect(classifyTone('Thanks so much, excellent service')).toBe('positive');
    expect(classifyTone('What are your opening hours?')).toBe('neutral');
  });
});

function pgMock(rule: Record<string, unknown>) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql: String(sql), params });
    if (String(sql).includes('FROM automation_rules')) return { rows: [rule] };
    if (String(sql).includes('UPDATE automation_rules SET hits')) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
  return { pg: { query } as unknown as Pool, queries };
}

describe('evaluateAutomation', () => {
  it('routes keyword+tone matches to a team and increments hits', async () => {
    const { pg, queries } = pgMock({
      id: 'rule-1', name: 'Angry billing', channel_id: null,
      conditions: { keywords: ['refund'], tone: 'negative' },
      actions: [{ type: 'assign_team', teamId: 'team-1' }, { type: 'set_priority', priority: 'urgent' }],
    });
    const res = await evaluateAutomation(pg, {
      conversationId: 'c1', accountId: 'a1', workspaceId: 'w1', channelId: 'ch1',
      body: 'I demand a refund right now, unacceptable!',
    });
    expect(res.matched).toEqual(['rule-1']);
    expect(queries.some((q) => q.sql.includes('team_id = $1') && q.params[0] === 'team-1')).toBe(true);
    expect(queries.some((q) => q.sql.includes("priority = $1") && q.params[0] === 'urgent')).toBe(true);
    expect(queries.some((q) => q.sql.includes('hits = hits + 1'))).toBe(true);
  });

  it('does not match when tone differs', async () => {
    const { pg, queries } = pgMock({
      id: 'rule-2', name: 'Angry only', channel_id: null,
      conditions: { keywords: [], tone: 'negative' },
      actions: [{ type: 'resolve' }],
    });
    const res = await evaluateAutomation(pg, {
      conversationId: 'c1', accountId: 'a1', workspaceId: 'w1', channelId: 'ch1',
      body: 'Thanks, great service!',
    });
    expect(res.matched).toEqual([]);
    expect(queries.some((q) => q.sql.includes("status = 'resolved'"))).toBe(false);
  });
});

describe('multi-condition AND/OR + multi-step actions', () => {
  it('matches ANY clause (OR) and applies every action step in order', async () => {
    const { pg, queries } = pgMock({
      id: 'rule-or', name: 'OR routing', channel_id: null,
      conditions: {
        match: 'any',
        clauses: [
          { type: 'keyword', operator: 'contains', value: 'refund' },
          { type: 'tone', operator: 'is', value: 'negative' },
        ],
      },
      actions: [
        { type: 'assign_team', teamId: 'team-2' },
        { type: 'set_priority', priority: 'high' },
        { type: 'add_label', labelId: 'label-9' },
      ],
    });
    const res = await evaluateAutomation(pg, {
      conversationId: 'c9', accountId: 'a1', workspaceId: 'w1', channelId: 'ch1',
      body: 'Please cancel my plan', // no keyword refund, but negative lexicon
    });
    expect(res.matched).toEqual(['rule-or']);
    expect(queries.some((q) => q.sql.includes('team_id = $1') && q.params[0] === 'team-2')).toBe(true);
    expect(queries.some((q) => q.sql.includes('priority = $1') && q.params[0] === 'high')).toBe(true);
    expect(queries.some((q) => q.sql.includes('conversation_labels') && q.params[1] === 'label-9')).toBe(true);
  });

  it('does not match ALL clause rule when one clause fails', async () => {
    const { pg } = pgMock({
      id: 'rule-and', name: 'AND routing', channel_id: null,
      conditions: {
        match: 'all',
        clauses: [
          { type: 'keyword', operator: 'contains', value: 'refund' },
          { type: 'tone', operator: 'is', value: 'negative' },
        ],
      },
      actions: [{ type: 'resolve' }],
    });
    const res = await evaluateAutomation(pg, {
      conversationId: 'c9', accountId: 'a1', workspaceId: 'w1', channelId: 'ch1',
      body: 'Thanks, the refund arrived — excellent!',
    });
    expect(res.matched).toEqual([]);
  });

  it('supports not_contains and channel clauses', async () => {
    const { pg } = pgMock({
      id: 'rule-ch', name: 'Channel gate', channel_id: null,
      conditions: {
        match: 'all',
        clauses: [
          { type: 'keyword', operator: 'not_contains', value: 'spam' },
          { type: 'channel', operator: 'is', value: 'ch-email' },
        ],
      },
      actions: [{ type: 'add_label', labelId: 'lbl-1' }],
    });
    const res = await evaluateAutomation(pg, {
      conversationId: 'c9', accountId: 'a1', workspaceId: 'w1', channelId: 'ch-email', body: 'Order question',
    });
    expect(res.matched).toEqual(['rule-ch']);
    const other = await evaluateAutomation(pg, {
      conversationId: 'c9', accountId: 'a1', workspaceId: 'w1', channelId: 'ch-wa', body: 'Order question',
    });
    expect(other.matched).toEqual([]);
  });
});
