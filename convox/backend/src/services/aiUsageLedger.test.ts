import { describe, it, expect, vi } from 'vitest';
import type { Pool } from 'pg';
import { usageFromOpenAi, recordAiUsage, aiUsageLedger } from './aiUsageLedger';

describe('AI usage ledger', () => {
  it('extracts token usage from an OpenAI response', () => {
    expect(usageFromOpenAi({ usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } }))
      .toEqual({ promptTokens: 12, completionTokens: 8, totalTokens: 20 });
    expect(usageFromOpenAi({})).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0 });
  });

  it('records per-call token usage (model, source, credits, latency)', async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const pg = { query } as unknown as Pool;
    await recordAiUsage(pg, {
      accountId: 'acc-1', workspaceId: 'ws-1', userId: 'u-1', conversationId: 'conv-1',
      feature: 'reply_suggest', mode: 'token', model: 'gpt-4o-mini',
      promptTokens: 100, completionTokens: 20, totalTokens: 120, creditsUsed: 1,
      success: true, latencyMs: 321, metadata: { source: 'agent' },
    });
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('INSERT INTO ai_usage_ledger');
    expect(params.slice(0, 14)).toEqual([
      'acc-1', 'ws-1', 'u-1', 'conv-1', 'reply_suggest', 'token', 'openai', 'gpt-4o-mini',
      100, 20, 120, 1, true, null,
    ]);
    expect(params[14]).toBe(321);
    expect(JSON.parse(String(params[15]))).toEqual({ source: 'agent' });
  });

  it('summarises ledger rows for the workspace', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('COUNT(*)')) {
        return {
          rows: [{
            calls: 3, token_calls: 2, rule_calls: 1,
            prompt_tokens: 300, completion_tokens: 60, total_tokens: 360, credits_used: 2,
          }],
        };
      }
      return { rows: [{ id: 'row-1', feature: 'reply_suggest', mode: 'token', total_tokens: 120 }] };
    });
    const pg = { query } as unknown as Pool;
    const data = await aiUsageLedger(pg, 'acc-1', 'ws-1', 25);
    expect(data.summary).toEqual({
      calls: 3, tokenCalls: 2, ruleCalls: 1,
      promptTokens: 300, completionTokens: 60, totalTokens: 360, creditsUsed: 2,
    });
    expect(data.rows).toHaveLength(1);
    const listCall = query.mock.calls.find((c) => String(c[0]).includes('ORDER BY created_at DESC'));
    expect(listCall![1]).toEqual(['acc-1', 'ws-1', 25]);
  });
});
