/**
 * Growth Agent Phase 2 — workspace Playbook ("agent skills").
 *
 * Stored in workspace_settings key `growth_playbook` so every Growth route,
 * Ai draft prompt and deterministic template fallback shares one source of
 * truth. Playbooks are plain text authored by the workspace team: ideal
 * customer, offer, proof points, tone, CTA, claims to avoid, language, AI
 * mode and the daily send cap. No fine-tuning is needed and the structured
 * text stays small enough to keep prompts bounded.
 */
import type { Db } from './conversations';

export interface GrowthPlaybook {
  idealCustomer: string;
  offer: string;
  proofPoints: string;
  tone: string;
  cta: string;
  bannedClaims: string;
  language: string;
  aiMode: 'ai' | 'templates';
  dailySendLimit: number;
  qualifyThreshold: number;
  firstEmailSubject: string;
  firstEmailBody: string;
}

export const GROWTH_PLAYBOOK_SETTING_KEY = 'growth_playbook';

export const DEFAULT_GROWTH_PLAYBOOK: GrowthPlaybook = {
  idealCustomer: '',
  offer: '',
  proofPoints: '',
  tone: '',
  cta: '',
  bannedClaims: '',
  language: 'English',
  aiMode: 'ai',
  dailySendLimit: 30,
  qualifyThreshold: 35,
  firstEmailSubject: '',
  firstEmailBody: '',
};

function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').trim().slice(0, max);
}

/** Normalize any stored/request value into a safe, bounded playbook. */
export function normalizeGrowthPlaybook(input: unknown): GrowthPlaybook {
  const raw = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const requestedDaily = Number(raw.dailySendLimit);
  const dailySendLimit = Number.isFinite(requestedDaily)
    ? Math.max(1, Math.min(200, Math.round(requestedDaily)))
    : DEFAULT_GROWTH_PLAYBOOK.dailySendLimit;
  const aiMode = raw.aiMode === 'templates' ? 'templates' : 'ai';
  const language = cleanText(raw.language, 80) || DEFAULT_GROWTH_PLAYBOOK.language;
  const requestedThreshold = Number(raw.qualifyThreshold);
  const qualifyThreshold = Number.isFinite(requestedThreshold)
    ? Math.max(0, Math.min(100, Math.round(requestedThreshold)))
    : DEFAULT_GROWTH_PLAYBOOK.qualifyThreshold;
  return {
    idealCustomer: cleanText(raw.idealCustomer, 1000),
    offer: cleanText(raw.offer, 1000),
    proofPoints: cleanText(raw.proofPoints, 2000),
    tone: cleanText(raw.tone, 500),
    cta: cleanText(raw.cta, 500),
    bannedClaims: cleanText(raw.bannedClaims, 1000),
    language,
    aiMode,
    dailySendLimit,
    qualifyThreshold,
    firstEmailSubject: cleanText(raw.firstEmailSubject, 250),
    firstEmailBody: cleanText(raw.firstEmailBody, 4000),
  };
}

/** Split a playbook list field (newline/comma separated) into unique items. */
export function splitPlaybookList(value: string | null | undefined, maxItems = 8): string[] {
  if (!value) return [];
  const out: string[] = [];
  for (const part of String(value).split(/[\n,;]+/)) {
    const item = part.replace(/^[-*•]\s*/, '').trim();
    if (!item) continue;
    if (!out.some((existing) => existing.toLowerCase() === item.toLowerCase())) out.push(item);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** Load a workspace playbook (falls back to defaults on any error). */
export async function loadGrowthPlaybook(pg: Db, workspaceId: string | null): Promise<GrowthPlaybook> {
  if (!workspaceId) return { ...DEFAULT_GROWTH_PLAYBOOK };
  try {
    const { rows } = await pg.query<{ value: unknown }>(
      'SELECT value FROM workspace_settings WHERE workspace_id = $1 AND key = $2 LIMIT 1',
      [workspaceId, GROWTH_PLAYBOOK_SETTING_KEY],
    );
    if (!rows[0]) return { ...DEFAULT_GROWTH_PLAYBOOK };
    const raw = typeof rows[0].value === 'string' ? JSON.parse(rows[0].value) : rows[0].value;
    return normalizeGrowthPlaybook(raw);
  } catch {
    return { ...DEFAULT_GROWTH_PLAYBOOK };
  }
}

/** Writing style guidance applied to every Growth draft (inspired by the
 *  MIT-licensed avoid-ai-writing pattern list; wording is our own). */
export const GROWTH_WRITING_STYLE = `Writing style (follow strictly):
- Sound like a busy person writing a short, specific note: plain words, contractions, varied sentence lengths.
- Never use em dashes (—) or en dashes (–). Use commas, periods or separate sentences instead.
- Avoid AI clichés and filler: leverage, utilize, delve, seamless, robust, vibrant, elevate, unlock, landscape, game-changer, "I hope this email finds you well", "in today's fast-paced world", "not just X but Y", "it's worth noting", moreover, furthermore, additionally.
- No bullet lists or markdown in cold emails. No emoji.
- One clear idea per email and one easy question as the call to action.`;

/** Normalize long dashes / common AI punctuation from model drafts so emails
 *  read like plain human notes (avoid-ai-writing style). */
export function humanizeAiCopy(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/\s+[—–]\s+(?=[A-Z])/g, '. ')
    .replace(/\s+[—–]\s+/g, ', ')
    .replace(/\s+--\s+/g, ', ')
    .replace(/[—–]/g, ', ')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/** Serialize the playbook into a compact instruction block for the AI prompt. */
export function buildGrowthPlaybookPrompt(playbook: GrowthPlaybook | null | undefined): string {
  const lines: string[] = [];
  if (playbook?.idealCustomer) lines.push(`Ideal customer: ${playbook.idealCustomer}`);
  if (playbook?.offer) lines.push(`What we offer: ${playbook.offer}`);
  const proof = splitPlaybookList(playbook?.proofPoints, 5);
  if (proof.length) lines.push(`Proof points (use only if provided; never invent other proof): ${proof.map((p) => `- ${p}`).join(' ')}`);
  if (playbook?.tone) lines.push(`Tone / style: ${playbook.tone}`);
  if (playbook?.cta) lines.push(`Preferred call to action: ${playbook.cta}`);
  const banned = splitPlaybookList(playbook?.bannedClaims, 10);
  if (banned.length) lines.push(`Banned claims / phrases (never use): ${banned.join('; ')}`);
  if (playbook?.language) lines.push(`Write the emails in: ${playbook.language}`);
  if (Number.isFinite(Number(playbook?.qualifyThreshold))) {
    lines.push(`Lead qualification threshold: a fit score of ${Number(playbook?.qualifyThreshold)} or higher qualifies; below is rejected.`);
  }
  if (playbook?.firstEmailSubject?.trim()) {
    lines.push(`Preferred first-email subject template (keep concrete research; render placeholders): ${playbook.firstEmailSubject.trim()}`);
  }
  if (playbook?.firstEmailBody?.trim()) {
    lines.push(`Preferred first-email body template (follow its structure and placeholders; stay truthful and specific):\n${playbook.firstEmailBody.trim()}`);
  }
  const playbookBlock = lines.length ? `Workspace Growth playbook (human-authored skills — follow it):\n${lines.join('\n')}` : '';
  return [playbookBlock, GROWTH_WRITING_STYLE].filter(Boolean).join('\n\n');
}
