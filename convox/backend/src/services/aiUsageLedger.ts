/** AI usage ledger: records token-mode calls + rule fallbacks per workspace. */
import type { Pool } from 'pg';
import { logger } from '../config/logger';

export interface AiUsageInput {
  accountId: string;
  workspaceId: string | null;
  userId?: string | null;
  conversationId?: string | null;
  feature: string;
  mode: 'token' | 'rules' | 'fallback' | 'error';
  provider?: string;
  model?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  creditsUsed?: number;
  success?: boolean;
  error?: string | null;
  latencyMs?: number | null;
  metadata?: Record<string, unknown>;
}

export function usageFromOpenAi(json: unknown): { promptTokens: number; completionTokens: number; totalTokens: number } {
  const u = (json as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown } } | null)?.usage;
  const p = Number(u?.prompt_tokens ?? 0) || 0;
  const c = Number(u?.completion_tokens ?? 0) || 0;
  const t = Number(u?.total_tokens ?? p + c) || p + c;
  return { promptTokens: p, completionTokens: c, totalTokens: t };
}

export async function recordAiUsage(pg: Pool, input: AiUsageInput): Promise<void> {
  try {
    await pg.query(
      `INSERT INTO ai_usage_ledger (
         account_id, workspace_id, user_id, conversation_id, feature, mode, provider, model,
         prompt_tokens, completion_tokens, total_tokens, credits_used, success, error, latency_ms, metadata
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb)`,
      [
        input.accountId,
        input.workspaceId ?? null,
        input.userId ?? null,
        input.conversationId ?? null,
        input.feature.slice(0, 80),
        input.mode,
        input.provider ?? (input.mode === 'token' ? 'openai' : input.mode === 'rules' ? 'rules' : 'system'),
        input.model?.slice(0, 120) ?? null,
        Math.max(0, Math.round(input.promptTokens ?? 0)),
        Math.max(0, Math.round(input.completionTokens ?? 0)),
        Math.max(0, Math.round(input.totalTokens ?? 0)),
        Math.max(0, Math.round(input.creditsUsed ?? 0)),
        input.success !== false,
        input.error?.slice(0, 500) ?? null,
        input.latencyMs != null ? Math.max(0, Math.round(input.latencyMs)) : null,
        JSON.stringify(input.metadata ?? {}),
      ],
    );
  } catch (err) {
    logger.warn({ err, feature: input.feature }, 'AI usage ledger write failed');
  }
}

export async function aiUsageLedger(pg: Pool, accountId: string, workspaceId: string | null, limit = 100): Promise<{
  summary: { calls: number; tokenCalls: number; ruleCalls: number; promptTokens: number; completionTokens: number; totalTokens: number; creditsUsed: number };
  rows: Array<Record<string, unknown>>;
}> {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
  const summaryRes = await pg.query<{
    calls: number; token_calls: number; rule_calls: number; prompt_tokens: number; completion_tokens: number; total_tokens: number; credits_used: number;
  }>(
    `SELECT COUNT(*)::int AS calls,
            COUNT(*) FILTER (WHERE mode = 'token')::int AS token_calls,
            COUNT(*) FILTER (WHERE mode = 'rules')::int AS rule_calls,
            COALESCE(SUM(prompt_tokens), 0)::int AS prompt_tokens,
            COALESCE(SUM(completion_tokens), 0)::int AS completion_tokens,
            COALESCE(SUM(total_tokens), 0)::int AS total_tokens,
            COALESCE(SUM(credits_used), 0)::int AS credits_used
     FROM ai_usage_ledger
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid`,
    [accountId, workspaceId],
  );
  const rowsRes = await pg.query(
    `SELECT id, feature, mode, provider, model, prompt_tokens, completion_tokens, total_tokens,
            credits_used, success, error, latency_ms, conversation_id, metadata, created_at
     FROM ai_usage_ledger
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
     ORDER BY created_at DESC LIMIT $3`,
    [accountId, workspaceId, safeLimit],
  );
  const s = summaryRes.rows[0];
  return {
    summary: {
      calls: s?.calls ?? 0,
      tokenCalls: s?.token_calls ?? 0,
      ruleCalls: s?.rule_calls ?? 0,
      promptTokens: s?.prompt_tokens ?? 0,
      completionTokens: s?.completion_tokens ?? 0,
      totalTokens: s?.total_tokens ?? 0,
      creditsUsed: s?.credits_used ?? 0,
    },
    rows: rowsRes.rows,
  };
}
