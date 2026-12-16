/**
 * Web Push notifications (VAPID) for new inbound messages.
 *
 * Keys come from env (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY /
 * VAPID_SUBJECT mailto). When unconfigured, senders simply no-op and the
 * subscribe endpoint returns 503 — push is opt-in per user/device and
 * respects the per-user `newConversation` notification preference.
 */
import type { Pool } from 'pg';
import webPush from 'web-push';
import { logger } from '../config/logger';

export function pushConfigured(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

let configured = false;
function ensureVapid(): boolean {
  if (!pushConfigured()) return false;
  if (!configured) {
    webPush.setVapidDetails(
      process.env.VAPID_SUBJECT || 'mailto:devops@bluespace.ng',
      process.env.VAPID_PUBLIC_KEY!,
      process.env.VAPID_PRIVATE_KEY!,
    );
    configured = true;
  }
  return true;
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

/** Send to every subscription of the given users; prunes dead endpoints. */
export async function sendPushToUsers(pg: Pool, userIds: string[], payload: PushPayload): Promise<number> {
  if (!ensureVapid() || userIds.length === 0) return 0;
  const { rows } = await pg.query<{ id: string; endpoint: string; p256dh: string; auth: string }>(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ANY($1::uuid[])',
    [userIds],
  );
  let sent = 0;
  for (const sub of rows) {
    try {
      await webPush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 4 },
      );
      sent += 1;
      await pg.query('UPDATE push_subscriptions SET last_used_at = NOW() WHERE id = $1', [sub.id]).catch(() => undefined);
    } catch (err: unknown) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await pg.query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]).catch(() => undefined);
      } else {
        logger.warn({ err, subscriptionId: sub.id }, 'Push send failed');
      }
    }
  }
  return sent;
}

/** Notify workspace members about a new inbound message (respecting prefs). */
export async function notifyNewInboundMessage(
  pg: Pool,
  ctx: { conversationId: string; accountId: string; workspaceId: string | null; senderName: string; snippet: string },
): Promise<number> {
  try {
    const { rows } = await pg.query<{ id: string }>(
      `SELECT DISTINCT u.id FROM users u
       LEFT JOIN workspace_members wm
         ON wm.user_id = u.id AND wm.status = 'active' AND wm.workspace_id = $2::uuid
       WHERE (u.account_id = $1 OR wm.user_id IS NOT NULL)
         AND COALESCE(u.status, 'active') = 'active'
         AND COALESCE((SELECT p.prefs->>'newConversation' FROM user_prefs p WHERE p.user_id = u.id), 'true') <> 'false'`,
      [ctx.accountId, ctx.workspaceId],
    );
    const userIds = rows.map((r) => r.id);
    if (userIds.length === 0) return 0;
    return await sendPushToUsers(pg, userIds, {
      title: ctx.senderName || 'New message',
      body: ctx.snippet.slice(0, 160),
      url: '/#/inbox',
      tag: `convo-${ctx.conversationId}`,
    });
  } catch (err) {
    logger.warn({ err }, 'Push notify failed');
    return 0;
  }
}
