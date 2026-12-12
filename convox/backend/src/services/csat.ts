/**
 * CSAT (customer satisfaction) — Chatwoot CSAT parity.
 *
 * On resolving a conversation, a survey message is delivered to the
 * customer through the channel (provider send where possible, local
 * always) with a public rating link: {frontend}/#/csat/{conversationId}.
 * The customer rates 1-5 + optional feedback on a public page (the
 * conversation id is an unguessable uuid, same trust model as the
 * attachment proxy). Responses land in csat_responses and surface in
 * the CSAT dashboard.
 */
import type { Pool } from 'pg';
import type { RedisClientType } from 'redis';
import { logger } from '../config/logger';
import { config } from '../config';
import { decryptCredentials } from '../utils/crypto';
import { sendMessengerMessage, sendInstagramMessage } from './metaGraph';
import { sendWhatsAppMessage } from './whatsapp';
import { sendMessage } from './conversations';

const SURVEY_TEXT = 'How did we do? Rate this conversation from 1 to 5';

export function csatSurveyLink(conversationId: string): string {
  const base = config.frontendUrl || 'https://staging.convocx.com';
  return `${base}/#/csat/${conversationId}`;
}

export interface CsarChannelCtx {
  conversationId: string;
  channelId: string;
  platform: string;
  credentials: Record<string, unknown>;
  platformMetadata: Record<string, unknown>;
  accountId: string;
  workspaceId: string | null;
  participant: Record<string, unknown>;
  externalId: string | null;
  subject: string | null;
}

/** Best-effort provider delivery of the survey link, local row always. */
export async function sendCsatSurvey(pg: Pool, redis: RedisClientType | undefined, ctx: CsarChannelCtx): Promise<void> {
  const link = csatSurveyLink(ctx.conversationId);
  const text = `${SURVEY_TEXT}: ${link}`;

  // Local survey message first — always visible in the thread.
  const message = await sendMessage(pg as never, ctx.conversationId, ctx.accountId, ctx.workspaceId, {
    body: text,
    isPrivate: false,
  }, 'system').catch(() => null);
  if (message) {
    await pg.query('UPDATE messages SET metadata = $2 WHERE id = $1', [
      message.id,
      JSON.stringify({ csat: { survey: true } }),
    ]);
    if (redis) {
      await redis.publish(`conversation:${ctx.conversationId}:messages`, JSON.stringify({
        type: 'new_message', message: { ...message, metadata: { csat: { survey: true } } },
      })).catch(() => undefined);
    }
  }

  // Provider delivery (best-effort).
  let delivered = false;
  try {
    const creds = decryptCredentials(ctx.credentials ?? {}) as Record<string, string>;
    if (ctx.platform === 'facebook' || ctx.platform === 'instagram') {
      const recipientId = String(ctx.externalId ?? '').split(':')[2] ?? '';
      const pageId = ctx.platform === 'instagram'
        ? (ctx.platformMetadata?.instagramAccountId as string ?? ctx.platformMetadata?.pageId as string ?? '')
        : (ctx.platformMetadata?.pageId as string ?? '');
      if (creds.pageAccessToken && recipientId) {
        const r = ctx.platform === 'instagram'
          ? await sendInstagramMessage(pageId, creds.pageAccessToken, recipientId, text)
          : await sendMessengerMessage(creds.pageAccessToken, recipientId, text);
        delivered = !r.error;
      }
    } else if (ctx.platform === 'whatsapp') {
      const to = (ctx.participant.phone as string) || (ctx.participant.external_id as string) || '';
      if (creds.accessToken && creds.phoneNumberId && to) {
        const r = await sendWhatsAppMessage(creds.phoneNumberId, creds.accessToken, to, { text });
        delivered = !r.error;
      }
    }
  } catch (err) {
    logger.warn({ err, conversationId: ctx.conversationId }, 'CSAT provider delivery failed (survey stored locally)');
  }
  if (redis) {
    await redis.publish(`conversation:${ctx.conversationId}:updates`, JSON.stringify({
      type: 'conversation_updated',
      conversation: { id: ctx.conversationId, csatSurveySent: true, csatDelivered: delivered },
    })).catch(() => undefined);
  }
}

/** Record a public rating (1-5 + feedback). Upsert per conversation. */
export async function recordCsatResponse(
  pg: Pool,
  conversationId: string,
  rating: number,
  feedback: string | null,
): Promise<{ ok: boolean; alreadyRated?: boolean }> {
  const convo = await pg.query<{ id: string; account_id: string; workspace_id: string | null }>(
    'SELECT id, account_id, workspace_id FROM conversations WHERE id = $1 LIMIT 1',
    [conversationId],
  );
  if (!convo.rows[0]) return { ok: false };
  const existing = await pg.query<{ id: string }>(
    'SELECT id FROM csat_responses WHERE conversation_id = $1 LIMIT 1',
    [conversationId],
  );
  if (existing.rows[0]) return { ok: true, alreadyRated: true };
  await pg.query(
    `INSERT INTO csat_responses (conversation_id, account_id, workspace_id, rating, feedback)
     VALUES ($1, $2, $3, $4, $5)`,
    [conversationId, convo.rows[0].account_id, convo.rows[0].workspace_id, rating, feedback?.slice(0, 2000) ?? null],
  );
  return { ok: true };
}

export async function getCsatStatus(pg: Pool, conversationId: string): Promise<{ sent: boolean; rating: number | null }> {
  const survey = await pg.query<{ id: string }>(
    "SELECT id FROM messages WHERE conversation_id = $1 AND metadata->'csat'->>'survey' = 'true' LIMIT 1",
    [conversationId],
  );
  const resp = await pg.query<{ rating: number }>(
    'SELECT rating FROM csat_responses WHERE conversation_id = $1 LIMIT 1',
    [conversationId],
  );
  return { sent: Boolean(survey.rows[0]), rating: resp.rows[0]?.rating ?? null };
}

/** Workspace rollup for the CSAT dashboard. */
export async function csatSummary(pg: Pool, accountId: string, workspaceId: string | null): Promise<{
  total: number; average: number | null; buckets: number[];
}> {
  const { rows } = await pg.query<{ rating: number }>(
    `SELECT r.rating FROM csat_responses r
     WHERE r.account_id = $1 AND r.workspace_id IS NOT DISTINCT FROM $2::uuid
     ORDER BY r.created_at DESC LIMIT 500`,
    [accountId, workspaceId],
  );
  const ratings = rows.map((r) => r.rating);
  const buckets = [0, 0, 0, 0, 0];
  for (const r of ratings) buckets[Math.min(5, Math.max(1, r)) - 1] += 1;
  const average = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;
  return { total: ratings.length, average, buckets };
}
