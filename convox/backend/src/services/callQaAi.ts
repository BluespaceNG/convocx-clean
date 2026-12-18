/**
 * AI QA review — scores a call against the active QA scorecard, stores a
 * reason for every criterion and flags only the calls that need a human
 * re-review (low confidence, sensitive topics or a low score).
 *
 * Uses OpenAI when the workspace/plan has AI available and falls back to a
 * transparent transcript-rules scorer otherwise, so QA keeps working without
 * a key. Recent human reviews on the same scorecard are included as
 * calibration examples (few-shot), which is how the reviewer follows each
 * team's own standards without a separate training pipeline.
 */
import type { Pool } from 'pg';
import { logger } from '../config/logger';
import { resolveOpenAiKey } from './aiProvider';
import { getPlanLimits, hasPlanFeature } from './planLimits';
import { consumeAiCredit } from './aiCredits';
import { recordAiUsage, usageFromOpenAi } from './aiUsageLedger';
import { humanizeAiCopy } from './growthPlaybook';

export interface QaCriterion {
  key: string;
  label: string;
  max: number;
  /** Optional company guidance: what the reviewer (AI or human) should check. */
  guidance?: string | null;
}

export const DEFAULT_QA_CRITERIA: QaCriterion[] = [
  { key: 'opening', label: 'Professional opening', max: 20, guidance: 'Greets the caller, gives their name or team and asks how they can help.' },
  { key: 'listening', label: 'Listening & empathy', max: 20, guidance: 'Acknowledges the issue, confirms details and shows empathy without interrupting.' },
  { key: 'resolution', label: 'Issue resolution', max: 25, guidance: 'Takes ownership, solves the issue or agrees a clear specific follow-up.' },
  { key: 'accuracy', label: 'Accuracy & compliance', max: 20, guidance: 'Gives accurate information, avoids risky promises and follows company policy.' },
  { key: 'closing', label: 'Clear next steps / closing', max: 15, guidance: 'Summarises the outcome, confirms next steps and closes politely.' },
];

export interface QaCriteriaReason {
  key: string;
  label: string;
  score: number;
  max: number;
  reason: string;
}

export interface QaAiReviewInput {
  accountId: string;
  workspaceId: string | null;
  callId: string;
  userId: string | null;
  scorecardId?: string | null;
}

export interface QaAiReviewResult {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  review?: Record<string, unknown>;
  mode?: 'token' | 'rules';
  flagged?: boolean;
}

const SENSITIVE_RE = /\b(refund|chargeback|legal|lawyer|solicitor|cancel(?:lation)?|complaint|escalat\w*|police|fraud|scam|medical|hospital|injur\w*|guarantee|angry|worst|terrible|unacceptable)\b/i;

function clampScore(raw: unknown, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.round(n * 100) / 100));
}

function firstMatch(text: string, patterns: RegExp[]): string | null {
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) return (m[0] || '').trim().slice(0, 160);
  }
  return null;
}

function rulesReview(
  transcript: string,
  criteria: QaCriterion[],
  agentName: string,
): { scores: Array<{ key: string; score: number }>; reasons: QaCriteriaReason[]; reviewReason: string; confidence: number } {
  const lower = transcript.toLowerCase();
  const words = transcript.split(/\s+/).filter(Boolean);
  const greeting = firstMatch(transcript, [/\b(?:hi|hello|good (?:morning|afternoon|evening)|thank you for calling)\b[^.!?\n]{0,80}/i]);
  const empathy = firstMatch(transcript, [/\b(?:understand|sorry|apolog(?:ize|ise|ies)|appreciate|happy to help|no problem|that sounds)\b[^.!?\n]{0,80}/i]);
  const resolution = firstMatch(transcript, [/\b(?:resolved|fixed|booked|confirmed|sorted|completed|done|your order|tracking|send(?:ing)? (?:you )?(?:the|an? )?(?:email|link|update))\b[^.!?\n]{0,90}/i]);
  const closing = firstMatch(transcript, [/\b(?:anything else|thank you for (?:your )?(?:time|calling|patience)|have a (?:good|great)|talk soon|i(?:'|’)?ll (?:send|follow up|call)|we(?:'|’)?ll (?:send|follow up|call)|bye)\b[^.!?\n]{0,90}/i]);
  const complianceRisk = firstMatch(transcript, [/\b(?:guarantee|promise|100%|definitely|no risk|always works|legal action|medical advice)\b[^.!?\n]{0,80}/i]);
  const lowScoreRisk = SENSITIVE_RE.test(transcript);

  const base = (kind: string, fallback: number): { score: number; reason: string } => {
    if (kind === 'opening') {
      return greeting
        ? { score: 17, reason: `Opened with a clear greeting: “${greeting}”.` }
        : { score: 10, reason: 'No clear opening greeting or introduction was found in the transcript.' };
    }
    if (kind === 'listening') {
      return empathy
        ? { score: 17, reason: `Showed listening or empathy: “${empathy}”.` }
        : { score: 11, reason: 'Little explicit acknowledgement or empathy appeared in the transcript.' };
    }
    if (kind === 'resolution') {
      return resolution
        ? { score: 21, reason: `Moved the issue toward a resolution: “${resolution}”.` }
        : /follow up|call back|check|tomorrow|next week|email you/i.test(lower)
          ? { score: 16, reason: 'Agreed a follow-up action instead of resolving on the call.' }
          : { score: 12, reason: 'No clear resolution or agreed follow-up was found.' };
    }
    if (kind === 'accuracy') {
      return complianceRisk
        ? { score: 10, reason: `Potentially risky wording needs a human check: “${complianceRisk}”.` }
        : { score: 16, reason: 'No risky promises or compliance red flags were detected in the transcript.' };
    }
    if (kind === 'closing') {
      return closing
        ? { score: 13, reason: `Closed with clear next steps: “${closing}”.` }
        : { score: 8, reason: 'The call lacked a clear closing or next-step confirmation.' };
    }
    const ratio = /thank|resolved|booked|confirmed|done|send/i.test(lower) ? 0.78 : 0.62;
    return { score: Math.round(fallback * ratio), reason: 'Scored from transcript language signals.' };
  };

  const reasons: QaCriteriaReason[] = criteria.map((c) => {
    let score = 0;
    let reason = '';
    const key = c.key.toLowerCase();
    if (/open|greet/.test(key)) ({ score, reason } = base('opening', c.max));
    else if (/listen|empath|rapport/.test(key)) ({ score, reason } = base('listening', c.max));
    else if (/resolv|solve|action|next/.test(key)) ({ score, reason } = base('resolution', c.max));
    else if (/accur|complian|knowledge|process/.test(key)) ({ score, reason } = base('accuracy', c.max));
    else if (/clos|step|ending/.test(key)) ({ score, reason } = base('closing', c.max));
    else {
      const ratio = /thank|resolved|booked|confirmed|done|send/i.test(lower) ? 0.78 : 0.62;
      score = Math.round(c.max * ratio);
      reason = 'Scored from transcript language signals.';
    }
    return { key: c.key, label: c.label, score: clampScore(score, c.max), max: c.max, reason };
  });

  const agent = agentName || 'The agent';
  const parts: string[] = [];
  if (greeting) parts.push('clear opening');
  if (empathy) parts.push('good empathy');
  if (resolution) parts.push('clear resolution');
  if (closing) parts.push('confirmed next steps');
  if (complianceRisk) parts.push('risky wording flagged');
  const summary = parts.length
    ? `${agent} handled the call with ${parts.join(', ')}.`
    : `${agent}'s call was scored from limited transcript signals and needs a quick human check.`;
  const weakCriterion = reasons.some((r) => r.max > 0 && r.score / r.max < 0.5);
  const confidence = words.length < 40 ? 0.45 : (complianceRisk || weakCriterion ? 0.58 : 0.78);
  return { scores: reasons.map((r) => ({ key: r.key, score: r.score })), reasons, reviewReason: summary, confidence: lowScoreRisk ? Math.min(confidence, 0.58) : confidence };
}

function parseAiQa(raw: string, criteria: QaCriterion[]): {
  scores: Array<{ key: string; score: number }>;
  reasons: QaCriteriaReason[];
  reviewReason: string;
  confidence: number;
  requiresHumanReview: boolean;
  humanReviewReason: string | null;
} | null {
  let text = String(raw ?? '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced) text = fenced[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const byKey = new Map<string, Record<string, unknown>>();
    for (const item of Array.isArray(obj.scores) ? obj.scores : []) {
      if (item && typeof item === 'object') byKey.set(String((item as Record<string, unknown>).key ?? ''), item as Record<string, unknown>);
    }
    const reasonByKey = new Map<string, Record<string, unknown>>();
    for (const item of Array.isArray(obj.criteria_reasons) ? obj.criteria_reasons : []) {
      if (item && typeof item === 'object') reasonByKey.set(String((item as Record<string, unknown>).key ?? ''), item as Record<string, unknown>);
    }
    const reasons: QaCriteriaReason[] = criteria.map((c) => {
      const scoreItem = byKey.get(c.key) ?? byKey.get(c.label.toLowerCase());
      const reasonItem = reasonByKey.get(c.key);
      const score = clampScore(scoreItem?.score, c.max);
      const reason = String(reasonItem?.reason ?? scoreItem?.reason ?? '').trim().slice(0, 400) || 'No specific note returned for this criterion.';
      return { key: c.key, label: c.label, score, max: c.max, reason };
    });
    const confidenceRaw = Number(obj.confidence);
    const confidence = Number.isFinite(confidenceRaw) ? Math.max(0, Math.min(1, confidenceRaw)) : 0.65;
    const reviewReason = humanizeAiCopy(String(obj.review_reason ?? '')).slice(0, 1200) || 'Reviewed from the call transcript.';
    return {
      scores: reasons.map((r) => ({ key: r.key, score: r.score })),
      reasons,
      reviewReason,
      confidence,
      requiresHumanReview: obj.requires_human_review === true,
      humanReviewReason: typeof obj.human_review_reason === 'string' ? humanizeAiCopy(obj.human_review_reason).slice(0, 400) : null,
    };
  } catch {
    return null;
  }
}

export async function aiReviewCall(pg: Pool, input: QaAiReviewInput): Promise<QaAiReviewResult> {
  const callRes = await pg.query<{
    id: string; account_id: string; workspace_id: string | null; agent_id: string | null;
    from_number: string | null; to_number: string | null; direction: string; status: string;
    started_at: string | null; duration_seconds: number; agent_name: string | null;
  }>(
    `SELECT c.id, c.account_id, c.workspace_id, c.agent_id, c.from_number, c.to_number, c.direction, c.status,
            c.started_at, c.duration_seconds, u.display_name AS agent_name
     FROM calls c LEFT JOIN users u ON u.id = c.agent_id
     WHERE c.id = $1::uuid AND c.account_id = $2 AND c.workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [input.callId, input.accountId, input.workspaceId],
  );
  const call = callRes.rows[0];
  if (!call) return { ok: false, status: 404, code: 'CALL_NOT_FOUND', error: 'Call not found' };

  const trRes = await pg.query<{ transcript: string | null }>(
    'SELECT transcript FROM call_transcripts WHERE call_id = $1::uuid LIMIT 1',
    [call.id],
  );
  const transcript = (trRes.rows[0]?.transcript ?? '').trim();
  if (!transcript) {
    return { ok: false, status: 422, code: 'TRANSCRIPT_REQUIRED', error: 'Add or transcribe the call before running an AI QA review.' };
  }

  let scorecard: { id: string | null; name: string; criteria: QaCriterion[] };
  if (input.scorecardId) {
    const sc = await pg.query<{ id: string; name: string; criteria: QaCriterion[] }>(
      'SELECT id, name, criteria FROM qa_scorecards WHERE id = $1::uuid AND account_id = $2 LIMIT 1',
      [input.scorecardId, input.accountId],
    );
    if (!sc.rows[0]) return { ok: false, status: 404, code: 'SCORECARD_NOT_FOUND', error: 'Scorecard not found' };
    scorecard = sc.rows[0];
  } else {
    const sc = await pg.query<{ id: string; name: string; criteria: QaCriterion[] }>(
      `SELECT id, name, criteria FROM qa_scorecards
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND active = TRUE
       ORDER BY created_at ASC LIMIT 1`,
      [input.accountId, input.workspaceId],
    );
    scorecard = sc.rows[0] ?? { id: null, name: 'Default scorecard', criteria: DEFAULT_QA_CRITERIA };
    if (!scorecard.criteria?.length) scorecard.criteria = DEFAULT_QA_CRITERIA;
  }

  let result = rulesReview(transcript, scorecard.criteria, call.agent_name || 'Agent');
  let mode: 'token' | 'rules' = 'rules';
  let model: string | null = null;
  let aiFlagged = false;
  let aiReviewReason: string | null = null;
  let aiConfidence: number | null = null;

  try {
    const acc = await pg.query<{ plan: string }>('SELECT plan FROM accounts WHERE id = $1 LIMIT 1', [call.account_id]);
    const limits = await getPlanLimits(pg, acc.rows[0]?.plan ?? 'starter', call.account_id);
    if (hasPlanFeature(limits, 'ai_assist')) {
      const apiKey = await resolveOpenAiKey(pg, call.account_id);
      if (apiKey) {
        let creditOk = true;
        if (limits.aiCredits !== Infinity) creditOk = (await consumeAiCredit(pg, call.workspace_id, limits.aiCredits)) === 'ok';
        if (creditOk) {
          const examples = await pg.query<{ total_score: number | null; notes: string | null; scores: unknown }>(
            `SELECT total_score, notes, scores FROM qa_reviews
             WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
               AND status = 'completed' AND review_source = 'human'
               AND ($3::uuid IS NULL OR scorecard_id = $3::uuid)
             ORDER BY created_at DESC LIMIT 8`,
            [call.account_id, call.workspace_id, scorecard.id],
          ).catch(() => ({ rows: [] }));
          const calibration = examples.rows.map((r) => ({ scores: r.scores, total: r.total_score, notes: r.notes }));
          const startedAt = Date.now();
          model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
          const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model,
              temperature: 0.15,
              max_tokens: 1100,
              response_format: { type: 'json_object' },
              messages: [
                {
                  role: 'system',
                  content: 'You are a call quality reviewer. Score calls only from the transcript using the scorecard criteria. Be fair, specific and truthful. Return valid JSON only. Never use em dashes.',
                },
                {
                  role: 'user',
                  content: `QA scorecard: ${scorecard.name}
Criteria (score each 0 to max; follow any company guidance exactly):
${scorecard.criteria.map((c) => `- key=${c.key}; label=${c.label}; max=${c.max}${c.guidance ? `; what to check: ${c.guidance}` : ''}`).join('\n')}

Recent human reviews on this scorecard for calibration (follow their standards; do not copy their wording):
${JSON.stringify(calibration)}

Call: ${call.direction} · ${call.duration_seconds}s · agent ${call.agent_name || 'unknown'} · status ${call.status}
Transcript:
${transcript.slice(0, 9000)}

Return JSON:
{
  "scores": [{ "key": "criterion key", "score": number }],
  "criteria_reasons": [{ "key": "criterion key", "reason": "specific evidence from the transcript" }],
  "confidence": 0.0-1.0,
  "review_reason": "2-3 sentence overall reason for the score",
  "requires_human_review": boolean,
  "human_review_reason": "why a human should look (or null)"
}
Set requires_human_review true only for low confidence, sensitive or high-risk conversations (refunds, cancellations, legal, compliance, angry customers, very short transcripts), or borderline scores.`,
                },
              ],
            }),
            signal: AbortSignal.timeout(35_000),
          });
          const json = (await aiRes.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }>; usage?: Record<string, unknown> };
          const parsed = aiRes.ok ? parseAiQa(json.choices?.[0]?.message?.content ?? '', scorecard.criteria) : null;
          await recordAiUsage(pg, {
            accountId: call.account_id, workspaceId: call.workspace_id, userId: input.userId,
            feature: 'call_qa_review', mode: aiRes.ok && parsed ? 'token' : 'error', provider: 'openai', model,
            ...usageFromOpenAi(json), creditsUsed: aiRes.ok && parsed && limits.aiCredits !== Infinity ? 1 : 0,
            success: Boolean(aiRes.ok && parsed), error: aiRes.ok && parsed ? null : `HTTP ${aiRes.status} or invalid JSON`,
            latencyMs: Date.now() - startedAt, metadata: { callId: call.id, scorecard: scorecard.name },
          }).catch(() => undefined);
          if (parsed) {
            result = { scores: parsed.scores, reasons: parsed.reasons, reviewReason: parsed.reviewReason, confidence: parsed.confidence };
            mode = 'token';
            aiFlagged = parsed.requiresHumanReview;
            aiReviewReason = parsed.humanReviewReason;
            aiConfidence = parsed.confidence;
          }
        }
      }
    }
  } catch (err) {
    logger.warn({ err, callId: call.id }, 'AI QA review fell back to transcript rules');
  }

  if (mode === 'rules') {
    await recordAiUsage(pg, {
      accountId: call.account_id, workspaceId: call.workspace_id, userId: input.userId,
      feature: 'call_qa_review', mode: 'rules', provider: 'rules', creditsUsed: 0, success: true,
      latencyMs: null, metadata: { callId: call.id, scorecard: scorecard.name },
    }).catch(() => undefined);
  }

  const maxTotal = scorecard.criteria.reduce((sum, c) => sum + Number(c.max || 0), 0);
  const rawTotal = result.reasons.reduce((sum, r) => sum + Number(r.score || 0), 0);
  const totalScore = maxTotal > 0 ? Math.round((rawTotal / maxTotal) * 10000) / 100 : 0;
  const wordCount = transcript.split(/\s+/).filter(Boolean).length;
  const flags: string[] = [];
  const confidence = aiConfidence ?? result.confidence;
  if (aiFlagged) flags.push(aiReviewReason || 'AI reviewer asked for a human check');
  if (confidence < 0.7) flags.push(confidence < 0.55 ? 'Very low confidence' : 'Low confidence');
  if (wordCount < 40) flags.push('Transcript is very short');
  if (SENSITIVE_RE.test(transcript)) flags.push('Sensitive topic or complaint mentioned');
  if (totalScore < 55) flags.push('Low QA score');
  const requiresHumanReview = flags.length > 0;
  const reviewReason = requiresHumanReview
    ? `${result.reviewReason}${result.reviewReason.endsWith('.') ? '' : '.'} Human review needed: ${flags.join('; ')}.`
    : result.reviewReason;

  const inserted = await pg.query<Record<string, unknown>>(
    `INSERT INTO qa_reviews (
       call_id, account_id, workspace_id, scorecard_id, reviewer_id, scores, total_score, status, notes,
       review_source, ai_confidence, requires_human_review, review_reason, criteria_reasons
     ) VALUES ($1::uuid, $2, $3, $4::uuid, NULL, $5::jsonb, $6, 'completed', $7,
               'ai', $8, $9, $10, $11::jsonb)
     RETURNING *`,
    [
      call.id, call.account_id, call.workspace_id, scorecard.id, JSON.stringify(result.reasons),
      totalScore, reviewReason.slice(0, 5000), confidence, requiresHumanReview, reviewReason,
      JSON.stringify(result.reasons),
    ],
  );

  return {
    ok: true,
    status: 201,
    mode,
    flagged: requiresHumanReview,
    review: {
      ...inserted.rows[0],
      scorecard_name: scorecard.name,
      review_source: 'ai',
      ai_confidence: confidence,
      requires_human_review: requiresHumanReview,
      review_reason: reviewReason,
      criteria_reasons: result.reasons,
    },
  };
}
