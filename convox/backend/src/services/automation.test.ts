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
