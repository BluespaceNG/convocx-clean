/**
 * Inbox collaboration router — Chatwoot agent-experience parity:
 *
 * - GET /api/attachments/:key — authed proxy into the object store
 *   (SeaweedFS). Attachment URLs stored on messages point here so the
 *   browser never needs LAN access to the storage node.
 * - POST /api/conversations/:id/typing — typing/collision events broadcast
 *   over the existing WebSocket channels (`conversation:{id}:typing`).
 */
import { Router, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { getAttachment } from '../services/objectStore';
import type { RedisClientType } from 'redis';
import { logger } from '../config/logger';

export const inboxCollabRouter: Router = Router();

// NOTE: auth is per-route, NOT router-level — this router mounts at '/api',
// so a router-level gate would 401 every public endpoint (register, login,
// webhooks) that happens to pass through it.

// ── Attachment proxy (object store) ─────────────────────────────────────
// Auth OPTIONAL here: <img src> cannot send Authorization headers, and the
// key is an unguessable per-message id (uuid + random suffix) — Chatwoot
// serves attachment URLs the same way.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
inboxCollabRouter.get('/attachments/*', authMiddleware(false), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  // Express 4 wildcard: the matched path lands in params[0].
  const key = ((req.params as unknown as Record<string, string>)[0] ?? '').replace(/^\//, '');
  if (!key || key.includes('..')) {
    res.status(400).json({ error: 'Invalid attachment key' });
    return;
  }
  try {
    const obj = await getAttachment(key);
    if (!obj) {
      res.status(404).json({ error: 'Attachment not found' });
      return;
    }
    res.setHeader('Content-Type', obj.contentType);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(obj.body);
  } catch (err) {
    logger.error({ err, key }, 'Attachment proxy failed');
    res.status(502).json({ error: 'Attachment storage unavailable' });
  }
});

// ── Typing / collision broadcast ────────────────────────────────────────
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
inboxCollabRouter.post('/conversations/:id/typing', authMiddleware(true), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const redis = (req.app.locals as { redis?: RedisClientType }).redis;
  const accountId = req.auth!.accountId;
  const displayName = (req.body as { displayName?: string }).displayName ?? req.auth!.userEmail;
  if (!redis) {
    res.status(503).json({ error: 'Realtime unavailable' });
    return;
  }
  // Delivered to everyone subscribed to the conversation (other agents see
  // "<name> is typing…"); the sender's own UI ignores its own userId.
  await redis.publish(`account:${accountId}:typing`, JSON.stringify({
    type: 'typing',
    conversationId: req.params.id,
    userId: req.auth!.userId,
    displayName,
    at: Date.now(),
  }));
  res.status(202).json({ ok: true });
});
