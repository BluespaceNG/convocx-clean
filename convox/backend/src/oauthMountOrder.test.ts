import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * Regression guard for the FB/IG "Authentication required" outage.
 *
 * Root cause: channelsRouter applies authMiddleware(true) globally, so when it
 * was mounted BEFORE the OAuth routers, a plain browser GET from Meta to
 * /api/channels/oauth/callback (no Bearer — redirects never carry one) was
 * rejected with 401 before reaching the callback handler. The fix is mount
 * order in index.ts: OAuth routers first, channelsRouter after.
 */
describe('OAuth mount order (FB/IG callback must not hit the channels auth wall)', () => {
  it('mounts OAuth routers before channelsRouter in index.ts', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(path.join(here, 'index.ts'), 'utf8');
    const oauthIdx = src.indexOf("app.use('/api/channels/oauth'");
    const channelsIdx = src.indexOf("app.use('/api/channels', channelsRouter)");
    expect(oauthIdx).toBeGreaterThanOrEqual(0);
    expect(channelsIdx).toBeGreaterThanOrEqual(0);
    expect(oauthIdx).toBeLessThan(channelsIdx);
  });

  it('a global-auth router mounted AFTER the callback does not block it', async () => {
    const { metaOAuthRouter } = await import('./routes/metaOAuth');
    // Mimics channelsRouter's shape: global 401 when no Bearer.
    const authWall = express.Router();
    authWall.use((_req, res, next) => {
      if (!_req.headers.authorization) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      next();
    });

    const app = express();
    // Fixed order (mirrors index.ts): OAuth first, auth-walled router after.
    app.use('/api/channels/oauth', metaOAuthRouter);
    app.use('/api/channels', authWall);

    const res = await request(app).get('/api/channels/oauth/callback');
    // Reaches the callback handler (400 missing code/state), NOT the 401 wall.
    expect(res.status).toBe(400);
    expect(res.body.error).not.toBe('Authentication required');
  });
});
