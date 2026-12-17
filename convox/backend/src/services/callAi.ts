/**
 * Call transcript, AI summary and memory learning.
 *
 * Transcripts can arrive from provider transcription webhooks, manual
 * paste/edit, or the optional Whisper transcription of stored recordings.
 * Summaries try OpenAI when configured and fall back to deterministic rules
 * so call logging and CRM follow-ups work without an AI key.
 */
import type { Pool } from 'pg';
import { logger } from '../config/logger';
import { resolveOpenAiKey } from './aiProvider';
import { getPlanLimits, hasPlanFeature } from './planLimits';
import { consumeAiCredit } from './aiCredits';
import { recordAiUsage, usageFromOpenAi } from './aiUsageLedger';
import { extractMemoriesFromText, type MemoryRow } from './aiMemory';
import { getAttachment } from './objectStore';
import { fetchTwilioRecording } from './telephony';

export interface CallRow {
  id: string;
  account_id: string;
  workspace_id: string | null;
  contact_id: string | null;
  agent_id: string | null;
  direction: string;
  status: string;
  from_number: string | null;
  to_number: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number;
  talk_seconds: number;
  voicemail: boolean;
  recording_available: boolean;
  disposition: string | null;
  notes: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface TranscriptRow {
  id: string;
  call_id: string;
  account_id: string;
  workspace_id: string | null;
  status: string;
  language: string;
  transcript: string | null;
  segments: unknown;
  provider: string;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export async function saveCallTranscript(
  pg: Pool,
  call: CallRow,
  input: { transcript: string; segments?: unknown; language?: string; provider?: string; status?: string },
): Promise<TranscriptRow> {
  const { rows } = await pg.query<TranscriptRow>(
    `INSERT INTO call_transcripts (call_id, account_id, workspace_id, status, language, transcript, segments, provider)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8)
     ON CONFLICT (call_id) DO UPDATE SET
       status = EXCLUDED.status,
       language = EXCLUDED.language,
       transcript = EXCLUDED.transcript,
       segments = EXCLUDED.segments,
       provider = EXCLUDED.provider,
       error = NULL,
       updated_at = NOW()
     RETURNING *`,
    [
      call.id, call.account_id, call.workspace_id, input.status ?? 'ready',
      input.language ?? 'en', input.transcript.trim(), JSON.stringify(input.segments ?? []),
      input.provider ?? 'manual',
    ],
  );
  return rows[0];
}

function rulesSummary(transcript: string, call: CallRow): {
  summary: string; outcome: string; sentiment: string; next_steps: string[];
} {
  const clean = transcript.replace(/\s+/g, ' ').trim();
  const lower = clean.toLowerCase();
  let sentiment = 'neutral';
  if (/thank|great|happy|resolved|works|perfect|awesome/.test(lower)) sentiment = 'positive';
  if (/angry|unhappy|terrible|broken|failed|refund|complain|worst/.test(lower)) sentiment = 'negative';
  let outcome = call.status === 'completed' ? 'completed' : String(call.status || 'logged');
  if (/refund/.test(lower)) outcome = 'refund_requested';
  else if (/resolved|fixed|works now|sorted/.test(lower)) outcome = 'resolved';
  else if (/call back|follow up|tomorrow|next week|will send|will check/.test(lower)) outcome = 'follow_up';
  const steps: string[] = [];
  const sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  for (const sentence of sentences) {
    if (/follow up|call back|will send|i will|we will|next week|tomorrow|send .* email|share .* details/i.test(sentence)) {
      const step = sentence.replace(/^(?:customer|agent|visitor|assistant|user)\s*:\s*/i, '').trim().slice(0, 240);
      if (step && !steps.some((s) => s.toLowerCase() === step.toLowerCase())) steps.push(step);
    }
    if (steps.length >= 3) break;
  }
  if (steps.length === 0 && call.contact_id) steps.push('Review the call recording and confirm any final details with the customer.');
  const summary = clean.length > 360
    ? `${clean.slice(0, 357).trim()}…`
    : clean || `Call ${call.direction} between ${call.from_number ?? 'customer'} and ${call.to_number ?? 'business'}.`;
  return { summary, outcome, sentiment, next_steps: steps };
}

function parseSummaryJson(text: string): { summary?: string; outcome?: string; sentiment?: string; next_steps?: string[] } {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return {};
  try {
    const o = JSON.parse(match[0]) as Record<string, unknown>;
    const next = Array.isArray(o.next_steps) ? o.next_steps.map((s) => String(s).trim()).filter(Boolean).slice(0, 5) : [];
    return {
      summary: typeof o.summary === 'string' ? o.summary.trim() : undefined,
      outcome: typeof o.outcome === 'string' ? o.outcome.trim() : undefined,
      sentiment: typeof o.sentiment === 'string' ? o.sentiment.trim() : undefined,
      next_steps: next,
    };
  } catch {
    return {};
  }
}

export async function summarizeCall(
  pg: Pool,
  input: { accountId: string; workspaceId: string | null; callId: string; userId?: string | null },
): Promise<{ summary: Record<string, unknown>; memories: MemoryRow[]; mode: 'token' | 'rules'; followUpTaskId?: string | null } | null> {
  const callRes = await pg.query<CallRow>(
    `SELECT id, account_id, workspace_id, contact_id, agent_id, direction, status, from_number, to_number,
            started_at, ended_at, duration_seconds, talk_seconds, voicemail, recording_available,
            disposition, notes, metadata
     FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [input.callId, input.accountId, input.workspaceId ?? null],
  );
  const call = callRes.rows[0];
  if (!call) return null;
  const trRes = await pg.query<TranscriptRow>(
    'SELECT * FROM call_transcripts WHERE call_id = $1::uuid LIMIT 1', [call.id],
  );
  const transcript = trRes.rows[0]?.transcript?.trim() ?? '';
  if (!transcript) return null;

  let parsed: { summary?: string; outcome?: string; sentiment?: string; next_steps?: string[] } = {};
  let mode: 'token' | 'rules' = 'rules';
  let model: string | null = null;
  try {
    const acc = await pg.query<{ plan: string }>('SELECT plan FROM accounts WHERE id = $1 LIMIT 1', [call.account_id]);
    const limits = await getPlanLimits(pg, acc.rows[0]?.plan ?? 'starter', call.account_id);
    if (hasPlanFeature(limits, 'ai_assist')) {
      const apiKey = await resolveOpenAiKey(pg, call.account_id);
      if (apiKey) {
        let creditOk = true;
        if (limits.aiCredits !== Infinity) creditOk = (await consumeAiCredit(pg, call.workspace_id, limits.aiCredits)) === 'ok';
        if (creditOk) {
          const startedAt = Date.now();
          model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
          const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model,
              messages: [
                {
                  role: 'system',
                  content: 'Summarise this customer support call transcript. Return ONLY JSON: {"summary":"2-4 concise sentences","outcome":"resolved|follow_up|unresolved|refund_requested|escalated|other","sentiment":"positive|neutral|negative","next_steps":["short action item"]}. Be factual; do not invent details.',
                },
                { role: 'user', content: transcript.slice(0, 8000) },
              ],
              max_tokens: 350,
              temperature: 0.1,
            }),
            signal: AbortSignal.timeout(25_000),
          });
          const json = (await aiRes.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }>; usage?: Record<string, unknown> };
          parsed = parseSummaryJson(json.choices?.[0]?.message?.content ?? '');
          await recordAiUsage(pg, {
            accountId: call.account_id, workspaceId: call.workspace_id, userId: input.userId ?? null,
            conversationId: null, feature: 'call_summary', mode: 'token', provider: 'openai', model,
            ...usageFromOpenAi(json), creditsUsed: limits.aiCredits === Infinity ? 0 : 1,
            success: Boolean(aiRes.ok && parsed.summary), error: aiRes.ok ? null : `HTTP ${aiRes.status}`,
            latencyMs: Date.now() - startedAt, metadata: { callId: call.id },
          });
          if (parsed.summary) mode = 'token';
        }
      }
    }
  } catch (err) {
    logger.warn({ err, callId: call.id }, 'AI call summary failed; using rules fallback');
  }
  if (!parsed.summary) {
    parsed = rulesSummary(transcript, call);
    await recordAiUsage(pg, {
      accountId: call.account_id, workspaceId: call.workspace_id, userId: input.userId ?? null,
      feature: 'call_summary', mode: 'rules', provider: 'rules', creditsUsed: 0, success: true,
      latencyMs: null, metadata: { callId: call.id },
    }).catch(() => undefined);
  }
  const summaryText = parsed.summary || rulesSummary(transcript, call).summary;
  const outcome = parsed.outcome || rulesSummary(transcript, call).outcome;
  const sentiment = parsed.sentiment || rulesSummary(transcript, call).sentiment;
  const nextSteps = parsed.next_steps && parsed.next_steps.length > 0 ? parsed.next_steps : rulesSummary(transcript, call).next_steps;

  let followUpTaskId: string | null = null;
  const existingSummary = await pg.query<{ id: string; follow_up_task_id: string | null }>(
    'SELECT id, follow_up_task_id FROM call_summaries WHERE call_id = $1::uuid LIMIT 1', [call.id],
  ).catch(() => ({ rows: [] as Array<{ id: string; follow_up_task_id: string | null }> }));
  if (call.contact_id && nextSteps.length > 0 && !existingSummary.rows[0]?.follow_up_task_id) {
    try {
      const due = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const task = await pg.query<{ id: string }>(
        `INSERT INTO crm_tasks (account_id, workspace_id, contact_id, title, notes, due_at, priority, assigned_to, created_by)
         VALUES ($1, $2, $3::uuid, $4, $5, $6, 'normal', $7::uuid, $7::uuid)
         RETURNING id`,
        [
          call.account_id, call.workspace_id, call.contact_id,
          `Follow up: ${nextSteps[0].slice(0, 180)}`,
          `Auto-created from call summary (${new Date(call.started_at ?? Date.now()).toLocaleString()}).`, due,
          call.agent_id ?? input.userId ?? null,
        ],
      );
      followUpTaskId = task.rows[0]?.id ?? null;
    } catch (err) {
      logger.warn({ err, callId: call.id }, 'Failed to create follow-up task from call summary');
    }
  } else {
    followUpTaskId = existingSummary.rows[0]?.follow_up_task_id ?? null;
  }

  const { rows } = await pg.query(
    `INSERT INTO call_summaries (call_id, account_id, workspace_id, summary, outcome, sentiment, next_steps, follow_up_task_id, model, mode)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8::uuid, $9, $10)
     ON CONFLICT (call_id) DO UPDATE SET
       summary = EXCLUDED.summary, outcome = EXCLUDED.outcome, sentiment = EXCLUDED.sentiment,
       next_steps = EXCLUDED.next_steps, follow_up_task_id = COALESCE(EXCLUDED.follow_up_task_id, call_summaries.follow_up_task_id),
       model = EXCLUDED.model, mode = EXCLUDED.mode, updated_at = NOW()
     RETURNING *`,
    [
      call.id, call.account_id, call.workspace_id, summaryText, outcome, sentiment,
      JSON.stringify(nextSteps), followUpTaskId, model, mode,
    ],
  );

  const memoryRes = await extractMemoriesFromText(pg, {
    accountId: call.account_id, workspaceId: call.workspace_id, contactId: call.contact_id,
    conversationId: null, callId: call.id, source: 'call', sourceId: call.id,
    userId: input.userId ?? null,
  }, `${transcript}\nCall summary: ${summaryText}\nNext steps: ${nextSteps.join('; ')}`);

  return { summary: rows[0], memories: memoryRes.memories, mode, followUpTaskId };
}

/** Transcribe the stored recording with OpenAI Whisper (optional, requires key). */
export async function transcribeCallFromRecording(
  pg: Pool,
  input: { accountId: string; workspaceId: string | null; callId: string; userId?: string | null },
): Promise<{ ok: boolean; reason?: string; transcript?: TranscriptRow; summary?: Record<string, unknown> | null; memories?: MemoryRow[] }> {
  const callRes = await pg.query<CallRow>(
    `SELECT id, account_id, workspace_id, contact_id, agent_id, direction, status, from_number, to_number,
            started_at, ended_at, duration_seconds, talk_seconds, voicemail, recording_available,
            disposition, notes, metadata
     FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [input.callId, input.accountId, input.workspaceId ?? null],
  );
  const call = callRes.rows[0];
  if (!call) return { ok: false, reason: 'not-found' };
  const recRes = await pg.query<{ storage_key: string | null; url: string | null; mime_type: string | null }>(
    `SELECT storage_key, url, mime_type FROM call_recordings
     WHERE call_id = $1::uuid AND status = 'ready' ORDER BY created_at DESC LIMIT 1`,
    [call.id],
  );
  const rec = recRes.rows[0];
  if (!rec) return { ok: false, reason: 'no-recording' };
  const apiKey = await resolveOpenAiKey(pg, call.account_id);
  if (!apiKey) return { ok: false, reason: 'no-ai-key' };
  let audio: Buffer | null = null;
  let contentType = rec.mime_type || 'audio/mpeg';
  if (rec.storage_key) {
    const got = await getAttachment(rec.storage_key);
    if (got) { audio = got.body; contentType = got.contentType || contentType; }
  } else if (rec.url) {
    const got = await fetchTwilioRecording(rec.url);
    if (got.ok && got.body) { audio = got.body; contentType = got.contentType || contentType; }
  }
  if (!audio) return { ok: false, reason: 'recording-unavailable' };
  try {
    const startedAt = Date.now();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audio)], { type: contentType }), 'call-recording');
    form.append('model', process.env.OPENAI_TRANSCRIBE_MODEL || 'whisper-1');
    form.append('response_format', 'json');
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
    const json = (await res.json().catch(() => ({}))) as { text?: string; usage?: Record<string, unknown> };
    const text = typeof json.text === 'string' ? json.text.trim() : '';
    await recordAiUsage(pg, {
      accountId: call.account_id, workspaceId: call.workspace_id, userId: input.userId ?? null,
      feature: 'call_transcription', mode: 'token', provider: 'openai', model: process.env.OPENAI_TRANSCRIBE_MODEL || 'whisper-1',
      promptTokens: 0, completionTokens: 0, totalTokens: 0, creditsUsed: 1,
      success: Boolean(res.ok && text), error: res.ok && text ? null : `HTTP ${res.status}`,
      latencyMs: Date.now() - startedAt, metadata: { callId: call.id },
    });
    if (!res.ok || !text) return { ok: false, reason: 'transcription-failed' };
    const transcript = await saveCallTranscript(pg, call, { transcript: text, provider: 'openai' });
    const summary = await summarizeCall(pg, {
      accountId: call.account_id, workspaceId: call.workspace_id, callId: call.id, userId: input.userId ?? null,
    });
    return { ok: true, transcript, summary: summary?.summary ?? null, memories: summary?.memories ?? [] };
  } catch (err) {
    logger.warn({ err, callId: call.id }, 'Call transcription failed');
    return { ok: false, reason: 'transcription-failed' };
  }
}
