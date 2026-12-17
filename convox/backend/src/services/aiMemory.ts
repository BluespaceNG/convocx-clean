/**
 * AI customer memories — durable, workspace/contact-scoped facts learned from
 * chats, calls, notes and manual entry. Memories are injected into AI reply,
 * summary and auto-response prompts so the assistant gets better over time.
 *
 * Uses the workspace OpenAI key when available (with token/credit ledger
 * entries), and falls back to a deterministic keyword extractor so memory
 * learning still works without an AI provider configured.
 */
import crypto from 'crypto';
import type { Pool } from 'pg';
import { logger } from '../config/logger';
import { resolveOpenAiKey } from './aiProvider';
import { getPlanLimits, hasPlanFeature } from './planLimits';
import { consumeAiCredit } from './aiCredits';
import { recordAiUsage, usageFromOpenAi } from './aiUsageLedger';
import { resolveContactForConversation } from './contacts';

export const MEMORY_KINDS = ['fact', 'preference', 'objection', 'commitment', 'identity'] as const;
export type MemoryKind = typeof MEMORY_KINDS[number];

export interface MemoryRow {
  id: string;
  account_id: string;
  workspace_id: string | null;
  contact_id: string | null;
  company_id: string | null;
  conversation_id: string | null;
  call_id: string | null;
  source: string;
  source_id: string | null;
  kind: string;
  content: string;
  confidence: number;
  active: boolean;
  created_at: string;
  updated_at?: string;
}

export interface SaveMemoryInput {
  accountId: string;
  workspaceId: string | null;
  contactId?: string | null;
  companyId?: string | null;
  conversationId?: string | null;
  callId?: string | null;
  source: string;
  sourceId?: string | null;
  kind?: MemoryKind | string;
  content: string;
  confidence?: number;
  createdBy?: string | null;
}

export interface MemoryExtractContext {
  accountId: string;
  workspaceId: string | null;
  contactId?: string | null;
  companyId?: string | null;
  conversationId?: string | null;
  callId?: string | null;
  source: 'chat' | 'call' | 'note' | 'manual' | 'import';
  sourceId?: string | null;
  userId?: string | null;
}

function hashContent(content: string): string {
  return crypto.createHash('sha256').update(content.trim().toLowerCase()).digest('hex');
}

function normalizeKind(raw: unknown): MemoryKind {
  const v = String(raw ?? '').toLowerCase();
  return (MEMORY_KINDS as readonly string[]).includes(v) ? v as MemoryKind : 'fact';
}

export function classifyMemory(text: string): MemoryKind {
  const t = text.toLowerCase();
  if (/prefer|favourite|favorite|best time|call me|email me|whatsapp|do not call|no calls/.test(t)) return 'preference';
  if (/issue|problem|bug|complain|angry|unhappy|refund|late|broken|failed/.test(t)) return 'objection';
  if (/will |promise|agreed|agrees|commit|tomorrow|next week|schedule|send .* by|follow up/.test(t)) return 'commitment';
  if (/my name|i am |i'm |works at|work at|company is|my email|my phone|based in|live in/.test(t)) return 'identity';
  return 'fact';
}

/** Deterministic extractor used when no AI key / plan is unavailable. */
export function heuristicMemories(text: string, max = 4): Array<{ kind: MemoryKind; content: string; confidence: number }> {
  const cleaned = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(customer|agent|visitor|assistant|user)\s*:\s*/i, '').trim())
    .filter((line) => line.length >= 14 && line.length <= 500);
  const BOILERPLATE = /^(?:here's what i found in our help centre|if this doesn'?t fully answer|teammate will follow up|next steps\s*:|call summary\s*:)/i;
  const sentences = cleaned
    .flatMap((line) => line.split(/(?<=[.!?])\s+/).map((s) => s.trim()))
    .filter((s) => Boolean(s) && !BOILERPLATE.test(s));
  const seen = new Set<string>();
  const out: Array<{ kind: MemoryKind; content: string; confidence: number }> = [];
  const scored = sentences.map((s) => {
    let score = 0;
    if (/prefer|favourite|favorite|best time|call me|email me|whatsapp|do not call/i.test(s)) score += 3;
    if (/interested|budget|renew|invoice|order|refund|issue|problem|deadline|follow up|call back|tomorrow|next week/i.test(s)) score += 2;
    if (/my name|works at|my email|my phone|company|i am |i'm /i.test(s)) score += 1;
    return { s, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  for (const { s } of scored) {
    const content = s.replace(/\s+/g, ' ').trim().slice(0, 400);
    const key = content.toLowerCase();
    if (!content || seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: classifyMemory(content), content, confidence: 0.65 });
    if (out.length >= max) break;
  }
  // Keep at least a useful summary memory for transcript/call learning even
  // when no keyword matched.
  if (out.length === 0) {
    const first = sentences.find((s) => s.length >= 18) ?? cleaned[0];
    if (first) out.push({ kind: 'fact', content: first.replace(/\s+/g, ' ').trim().slice(0, 400), confidence: 0.5 });
  }
  return out;
}

export async function saveMemory(pg: Pool, input: SaveMemoryInput): Promise<MemoryRow | null> {
  const content = String(input.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (!content) return null;
  const hash = hashContent(content);
  try {
    const existing = await pg.query<MemoryRow>(
      `SELECT * FROM ai_memories
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND contact_id IS NOT DISTINCT FROM $3::uuid AND content_hash = $4
       ORDER BY created_at ASC LIMIT 1`,
      [input.accountId, input.workspaceId ?? null, input.contactId ?? null, hash],
    );
    if (existing.rows[0]) {
      const updated = await pg.query<MemoryRow>(
        `UPDATE ai_memories
         SET kind = $2, content = $3, confidence = GREATEST(confidence, $4),
             company_id = COALESCE(company_id, $5::uuid),
             conversation_id = COALESCE($6::uuid, conversation_id),
             call_id = COALESCE($7::uuid, call_id),
             source = $8, source_id = COALESCE($9, source_id), active = TRUE, updated_at = NOW()
         WHERE id = $1::uuid RETURNING *`,
        [
          existing.rows[0].id, normalizeKind(input.kind), content, input.confidence ?? 0.8,
          input.companyId ?? null, input.conversationId ?? null, input.callId ?? null,
          input.source, input.sourceId ?? null,
        ],
      );
      return updated.rows[0] ?? existing.rows[0];
    }
    const inserted = await pg.query<MemoryRow>(
      `INSERT INTO ai_memories (
         account_id, workspace_id, contact_id, company_id, conversation_id, call_id,
         source, source_id, kind, content, confidence, content_hash, created_by
       ) VALUES ($1, $2, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, $8, $9, $10, $11, $12, $13::uuid)
       RETURNING *`,
      [
        input.accountId, input.workspaceId ?? null, input.contactId ?? null, input.companyId ?? null,
        input.conversationId ?? null, input.callId ?? null, input.source, input.sourceId ?? null,
        normalizeKind(input.kind), content, input.confidence ?? 0.8, hash, input.createdBy ?? null,
      ],
    );
    return inserted.rows[0] ?? null;
  } catch (err) {
    logger.warn({ err, contactId: input.contactId }, 'Failed to save AI memory');
    return null;
  }
}

function parseMemoriesJson(text: string): Array<{ kind: MemoryKind; content: string; confidence: number }> {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const match = cleaned.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => {
        const o = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const content = String(o.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
        if (!content) return null;
        const confidenceRaw = Number(o.confidence);
        return {
          kind: normalizeKind(o.kind),
          content,
          confidence: Number.isFinite(confidenceRaw) ? Math.min(1, Math.max(0.2, confidenceRaw)) : 0.8,
        };
      })
      .filter((x): x is { kind: MemoryKind; content: string; confidence: number } => Boolean(x))
      .slice(0, 6);
  } catch {
    return [];
  }
}

export async function extractMemoriesFromText(
  pg: Pool,
  ctx: MemoryExtractContext,
  text: string,
): Promise<{ memories: MemoryRow[]; mode: 'token' | 'rules' }> {
  const cleanText = String(text ?? '').trim();
  if (cleanText.length < 10) return { memories: [], mode: 'rules' };
  let candidates: Array<{ kind: MemoryKind; content: string; confidence: number }> = [];
  let mode: 'token' | 'rules' = 'rules';
  let apiKey = '';
  try {
    const acc = await pg.query<{ plan: string }>('SELECT plan FROM accounts WHERE id = $1 LIMIT 1', [ctx.accountId]);
    const limits = await getPlanLimits(pg, acc.rows[0]?.plan ?? 'starter', ctx.accountId);
    if (hasPlanFeature(limits, 'ai_assist')) {
      apiKey = await resolveOpenAiKey(pg, ctx.accountId);
      if (apiKey) {
        let creditOk = true;
        if (limits.aiCredits !== Infinity) {
          creditOk = (await consumeAiCredit(pg, ctx.workspaceId, limits.aiCredits)) === 'ok';
        }
        if (creditOk) {
          const startedAt = Date.now();
          const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
          const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model,
              messages: [
                {
                  role: 'system',
                  content: 'Extract durable customer memories from the text. Return ONLY a JSON array of up to 5 objects: [{"kind":"fact|preference|objection|commitment|identity","content":"concise third-person statement","confidence":0.8}]. Capture preferences, identity details, issues/objections, commitments and next steps. Do not invent facts. Do not include generic small talk.',
                },
                { role: 'user', content: cleanText.slice(0, 6000) },
              ],
              max_tokens: 400,
              temperature: 0.1,
            }),
            signal: AbortSignal.timeout(25_000),
          });
          const json = (await aiRes.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }>; usage?: Record<string, unknown> };
          const content = json.choices?.[0]?.message?.content?.trim() ?? '';
          candidates = aiRes.ok ? parseMemoriesJson(content) : [];
          await recordAiUsage(pg, {
            accountId: ctx.accountId, workspaceId: ctx.workspaceId, userId: ctx.userId ?? null,
            conversationId: ctx.conversationId ?? null, feature: 'memory_extraction', mode: 'token',
            provider: 'openai', model, ...usageFromOpenAi(json), creditsUsed: limits.aiCredits === Infinity ? 0 : 1,
            success: Boolean(aiRes.ok && candidates.length > 0),
            error: aiRes.ok ? null : `HTTP ${aiRes.status}`, latencyMs: Date.now() - startedAt,
            metadata: { source: ctx.source, sourceId: ctx.sourceId ?? null },
          });
          if (candidates.length > 0) mode = 'token';
        }
      }
    }
  } catch (err) {
    logger.warn({ err }, 'AI memory extraction call failed; using rules fallback');
  }
  if (candidates.length === 0) {
    candidates = heuristicMemories(cleanText);
    await recordAiUsage(pg, {
      accountId: ctx.accountId, workspaceId: ctx.workspaceId, userId: ctx.userId ?? null,
      conversationId: ctx.conversationId ?? null, feature: 'memory_extraction', mode: 'rules',
      provider: 'rules', creditsUsed: 0, success: true,
      metadata: { source: ctx.source, sourceId: ctx.sourceId ?? null, candidates: candidates.length },
    }).catch(() => undefined);
  }
  const saved: MemoryRow[] = [];
  for (const item of candidates) {
    const row = await saveMemory(pg, {
      accountId: ctx.accountId, workspaceId: ctx.workspaceId,
      contactId: ctx.contactId ?? null, companyId: ctx.companyId ?? null,
      conversationId: ctx.conversationId ?? null, callId: ctx.callId ?? null,
      source: ctx.source, sourceId: ctx.sourceId ?? null,
      kind: item.kind, content: item.content, confidence: item.confidence,
      createdBy: ctx.userId ?? null,
    });
    if (row) saved.push(row);
  }
  return { memories: saved, mode };
}

export async function extractMemoriesFromConversation(
  pg: Pool,
  input: { accountId: string; workspaceId: string | null; conversationId: string; userId?: string | null },
): Promise<{ memories: MemoryRow[]; mode: 'token' | 'rules' }> {
  const convo = await pg.query<{ participant_data: Record<string, unknown> | null }>(
    'SELECT participant_data FROM conversations WHERE id = $1 LIMIT 1', [input.conversationId],
  );
  if (!convo.rows[0]) return { memories: [], mode: 'rules' };
  let contactId: string | null = null;
  try {
    const contact = await resolveContactForConversation(pg, input.accountId, input.workspaceId, input.conversationId);
    contactId = contact?.id ?? null;
  } catch { /* best-effort contact link */ }
  const msgs = await pg.query<{ direction: string; body: string | null }>(
    `SELECT direction, body FROM messages
     WHERE conversation_id = $1 AND COALESCE(is_private, false) = false AND COALESCE(body, '') <> ''
     ORDER BY created_at DESC LIMIT 30`,
    [input.conversationId],
  ).catch(() => ({ rows: [] as Array<{ direction: string; body: string | null }> }));
  const text = [...msgs.rows].reverse()
    .map((m) => `${m.direction === 'inbound' ? 'Customer' : 'Agent'}: ${String(m.body ?? '')}`)
    .join('\n');
  if (!text.trim()) return { memories: [], mode: 'rules' };
  return extractMemoriesFromText(pg, {
    accountId: input.accountId, workspaceId: input.workspaceId, contactId,
    conversationId: input.conversationId, source: 'chat', sourceId: input.conversationId,
    userId: input.userId ?? null,
  }, text);
}

export async function extractMemoriesFromContactChats(
  pg: Pool,
  input: { accountId: string; workspaceId: string | null; contactId: string; userId?: string | null },
): Promise<{ memories: MemoryRow[]; mode: 'token' | 'rules' }> {
  const own = await pg.query<{ id: string; company_id: string | null }>(
    'SELECT id, company_id FROM contacts WHERE id = $1::uuid AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2) LIMIT 1',
    [input.contactId, input.accountId, input.workspaceId ?? null],
  ).catch(() => ({ rows: [] as Array<{ id: string; company_id: string | null }> }));
  if (!own.rows[0]) return { memories: [], mode: 'rules' };
  const msgs = await pg.query<{ direction: string; body: string | null }>(
    `SELECT m.direction, m.body FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
       AND COALESCE(m.is_private, false) = false AND COALESCE(m.body, '') <> ''
       AND EXISTS (SELECT 1 FROM contact_identities ci WHERE ci.contact_id = $3::uuid AND ci.channel_id = c.channel_id)
     ORDER BY m.created_at DESC LIMIT 60`,
    [input.accountId, input.workspaceId ?? null, input.contactId],
  ).catch(() => ({ rows: [] as Array<{ direction: string; body: string | null }> }));
  if (msgs.rows.length === 0) return { memories: [], mode: 'rules' };
  const text = [...msgs.rows].reverse()
    .map((m) => `${m.direction === 'inbound' ? 'Customer' : 'Agent'}: ${String(m.body ?? '')}`)
    .join('\n');
  return extractMemoriesFromText(pg, {
    accountId: input.accountId, workspaceId: input.workspaceId,
    contactId: input.contactId, companyId: own.rows[0].company_id ?? null,
    source: 'chat', sourceId: `contact:${input.contactId}`,
    userId: input.userId ?? null,
  }, text);
}

export async function buildMemoryContext(
  pg: Pool,
  input: { accountId: string; workspaceId: string | null; contactId?: string | null; companyId?: string | null; limit?: number },
): Promise<string[]> {
  try {
    const { rows } = await pg.query<MemoryRow>(
      `SELECT id, kind, content, source, confidence, created_at FROM ai_memories
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND active = TRUE
         AND (
           ($3::uuid IS NOT NULL AND contact_id = $3::uuid)
           OR ($4::uuid IS NOT NULL AND company_id = $4::uuid)
           OR (contact_id IS NULL AND company_id IS NULL)
         )
       ORDER BY (contact_id IS NOT NULL) DESC, (company_id IS NOT NULL) DESC, created_at DESC
       LIMIT $5`,
      [input.accountId, input.workspaceId ?? null, input.contactId ?? null, input.companyId ?? null, Math.max(1, Math.min(30, input.limit ?? 15))],
    );
    return rows.map((m) => `- [${m.kind}] ${m.content} (learned from ${m.source})`);
  } catch (err) {
    logger.warn({ err }, 'Failed to load AI memory context');
    return [];
  }
}
