/**
 * Inbound automation rules (Mixpost/LibreDesk-style routing, inbox-native).
 *
 * Evaluated fire-and-forget after an inbound message is ingested (Meta,
 * WhatsApp, email, widget, Telegram hooks). A rule matches when ALL of its
 * conditions hold:
 *  - channel: rule.channel_id NULL (any) or equals the message channel
 *  - keywords: any keyword appears in the body (case-insensitive substring)
 *  - tone: 'negative' | 'positive' | 'neutral' — from message metadata
 *    sentiment when present (AI labelling), else a small transparent
 *    lexicon classifier over the body (services/automation keeps it
 *    deterministic and testable; no external AI call on the ingest path).
 * Actions: assign_team, assign_user, add_label, set_priority, resolve —
 * applied directly; failures in one action never block the others.
 */
import type { Pool } from 'pg';
import { logger } from '../config/logger';

export type Tone = 'negative' | 'positive' | 'neutral';

const NEGATIVE_WORDS = [
  'refund', 'broken', 'angry', 'terrible', 'horrible', 'cancel', 'cancelled', 'canceled',
  'scam', 'fraud', 'useless', 'worst', 'hate', 'disappointed', 'unacceptable', 'lawsuit',
  'complaint', 'not working', "doesn't work", "doesnt work", 'failed', 'failure', 'error',
  'help me', 'urgent', 'emergency', 'delayed', 'late delivery', 'missing', 'stolen', 'chargeback',
];
const POSITIVE_WORDS = [
  'thank', 'thanks', 'great', 'excellent', 'amazing', 'love', 'perfect', 'awesome',
  'wonderful', 'happy', 'pleased', 'appreciate', 'good job', 'well done', 'fantastic',
];

/** Deterministic lexicon tone classifier (fallback when no AI sentiment). */
export function classifyTone(body: string): Tone {
  const lower = ` ${body.toLowerCase()} `;
  let neg = 0;
  let pos = 0;
  for (const w of NEGATIVE_WORDS) if (lower.includes(w)) neg += 1;
  for (const w of POSITIVE_WORDS) if (lower.includes(w)) pos += 1;
  if (neg > pos) return 'negative';
  if (pos > neg) return 'positive';
  return 'neutral';
}

export interface AutomationRule {
  id: string;
  name: string;
  channel_id: string | null;
  conditions: { keywords?: string[]; tone?: string | null };
  actions: Array<Record<string, unknown>>;
}

export interface AutomationContext {
  conversationId: string;
  accountId: string;
  workspaceId: string | null;
  channelId: string | null;
  body: string;
  /** AI sentiment from message metadata when available. */
  sentiment?: string | null;
}

export async function evaluateAutomation(pg: Pool, ctx: AutomationContext): Promise<{ matched: string[] }> {
  const matched: string[] = [];
  try {
    const { rows } = await pg.query<AutomationRule>(
      `SELECT id, name, channel_id, conditions, actions FROM automation_rules
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND enabled = true
       ORDER BY created_at ASC`,
      [ctx.accountId, ctx.workspaceId],
    );
    const tone: Tone = (ctx.sentiment && ['negative', 'positive', 'neutral'].includes(ctx.sentiment)
      ? ctx.sentiment
      : classifyTone(ctx.body)) as Tone;
    const lowerBody = ctx.body.toLowerCase();

    for (const rule of rows) {
      if (rule.channel_id && ctx.channelId && rule.channel_id !== ctx.channelId) continue;
      const keywords = (rule.conditions?.keywords ?? []).filter((k) => typeof k === 'string' && k.trim());
      if (keywords.length > 0 && !keywords.some((k) => lowerBody.includes(k.toLowerCase()))) continue;
      const wantedTone = rule.conditions?.tone;
      if (wantedTone && ['negative', 'positive', 'neutral'].includes(wantedTone) && wantedTone !== tone) continue;

      matched.push(rule.id);
      for (const action of rule.actions ?? []) {
        try {
          await applyAction(pg, ctx, action);
        } catch (err) {
          logger.warn({ err, ruleId: rule.id, action }, 'Automation action failed');
        }
      }
      await pg.query('UPDATE automation_rules SET hits = hits + 1, last_matched_at = NOW() WHERE id = $1', [rule.id]).catch(() => undefined);
            logger.info({ ruleId: rule.id, ruleName: rule.name, conversationId: ctx.conversationId, tone }, 'Automation rule applied');
    }
  } catch (err) {
    logger.warn({ err, conversationId: ctx.conversationId }, 'Automation evaluation failed');
  }
  return { matched };
}

async function applyAction(pg: Pool, ctx: AutomationContext, action: Record<string, unknown>): Promise<void> {
  const type = String(action.type ?? '');
  if (type === 'assign_team' && typeof action.teamId === 'string') {
    await pg.query('UPDATE conversations SET team_id = $1, updated_at = NOW() WHERE id = $2', [action.teamId, ctx.conversationId]);
  } else if (type === 'assign_user' && typeof action.userId === 'string') {
    await pg.query('UPDATE conversations SET assigned_to = $1, updated_at = NOW() WHERE id = $2', [action.userId, ctx.conversationId]);
  } else if (type === 'add_label' && typeof action.labelId === 'string') {
    await pg.query(
      'INSERT INTO conversation_labels (conversation_id, label_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [ctx.conversationId, action.labelId],
    );
  } else if (type === 'set_priority' && typeof action.priority === 'string') {
    await pg.query('UPDATE conversations SET priority = $1, updated_at = NOW() WHERE id = $2', [action.priority, ctx.conversationId]);
  } else if (type === 'resolve') {
    await pg.query("UPDATE conversations SET status = 'resolved', updated_at = NOW() WHERE id = $1 AND status <> 'resolved'", [ctx.conversationId]);
  }
}
