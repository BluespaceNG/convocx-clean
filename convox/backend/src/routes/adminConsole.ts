/**
 * Admin console — system status, overview counts, and app-level webhooks
 * (super admin only).
 *
 * System status (AllPost parity): Health / Warnings / Versions / Server &
 * Drivers / Uploads & Media (object storage) / Features / Mail — with real
 * connectivity test buttons for the two things a fresh deployment lacks:
 * system email (SMTP) and object storage (S3).
 */
import { Router, Response } from 'express';
import { z } from 'zod';
import type { Pool } from 'pg';
import nodemailer from 'nodemailer';
import net from 'net';
import type { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { authMiddleware } from '../middleware/auth';
import { superAdminMiddleware } from '../middleware/admin';
import { getPlatformDiscoveryStatuses, savePlatformDiscoverySettings } from '../services/discoveryProviders';
import { writeAuditLog } from '../services/auditLog';

export const adminConsoleRouter: Router = Router();

// Auth first (sets req.auth), then the super-admin gate — without the auth
// step every call 401s and the SPA treats it as session expiry (login loop).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.use(authMiddleware(true));

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.use(superAdminMiddleware());

const smtpConfigured = (): boolean =>
  !!(process.env.SMTP_HOST && process.env.SMTP_PORT);

const s3Configured = (): boolean =>
  !!(process.env.S3_BUCKET || process.env.S3_ENDPOINT || process.env.AWS_S3_BUCKET);

// ── Overview (admin console home) ───────────────────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.get('/overview', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const users = await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM users');
    const workspaces = await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM accounts');
    const conversations = await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM conversations');
    const warnings: string[] = [];
    if (!smtpConfigured()) warnings.push('System email (SMTP) is not configured');
    if (!s3Configured()) warnings.push('Object storage (S3) is not configured');
    res.json({
      users: users.rows[0]?.count ?? 0,
      workspaces: workspaces.rows[0]?.count ?? 0,
      conversations: conversations.rows[0]?.count ?? 0,
      warnings,
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to load admin overview');
    res.status(500).json({ error: 'Failed to load overview' });
  }
});

// ── System status ───────────────────────────────────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.get('/system-status', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    let pgVersion = 'unknown';
    try {
      const v = await pg.query('SHOW server_version');
      pgVersion = String(v.rows[0]?.server_version ?? 'unknown');
    } catch { /* version query unavailable */ }

    let redis = 'unknown';
    try {
      const redisClient = req.app.locals.redis as { ping: () => Promise<unknown> } | undefined;
      if (redisClient) {
        await redisClient.ping();
        redis = 'connected';
      }
    } catch {
      redis = 'unavailable';
    }

    const health = [
      { label: 'Environment', value: process.env.NODE_ENV || 'development' },
      { label: 'Debug mode', value: process.env.NODE_ENV === 'production' ? 'Disabled' : 'Enabled' },
      { label: 'Email poller', value: 'Active (60s interval)' },
      { label: 'Database (Postgres)', value: pgVersion },
      { label: 'Queue (Redis)', value: redis },
    ];

    const warnings: { key: string; message: string }[] = [];
    if (!smtpConfigured()) {
      warnings.push({ key: 'mail', message: 'System email (SMTP) is not configured — password emails and notifications cannot send.' });
    }
    if (!s3Configured()) {
      warnings.push({ key: 's3', message: 'Object storage (S3) is not configured — media uploads are stored locally only.' });
    }

    const versions = [
      { label: 'ConvoCX API', value: process.env.APP_VERSION || '1.0.0' },
      { label: 'Node.js', value: process.version },
      { label: 'Postgres', value: pgVersion },
    ];

    const server = [
      { label: 'Base URL', value: process.env.PUBLIC_BASE_URL || process.env.FRONTEND_URL || '(not set)' },
      { label: 'Uptime', value: `${Math.floor(process.uptime() / 60)} min` },
      { label: 'Log channel', value: process.env.LOG_LEVEL || 'info' },
    ];

    const uploads = [
      { label: 'Media disk', value: s3Configured() ? 's3' : 'local' },
      { label: 'Upload max size', value: process.env.UPLOAD_MAX_MB ? `${process.env.UPLOAD_MAX_MB}M` : '10M' },
      { label: 'S3 bucket', value: process.env.S3_BUCKET || process.env.AWS_S3_BUCKET || '(not set)' },
      { label: 'S3 endpoint', value: process.env.S3_ENDPOINT || '(not set)' },
    ];

    const features = [
      { key: 'EMAIL_OAUTH', label: 'Gmail OAuth connect', value: process.env.GOOGLE_CLIENT_ID ? 'Enabled' : 'Not set' },
      { key: 'WHATSAPP_EMBEDDED', label: 'WhatsApp embedded signup', value: process.env.FACEBOOK_APP_ID ? 'Enabled' : 'Not set' },
      { key: 'AI_ASSIST', label: 'AI assist (suggest/summarise)', value: process.env.OPENAI_API_KEY ? 'Enabled' : 'Disabled' },
      { key: 'SSO', label: 'SSO links', value: 'Enabled' },
      { key: 'PAYSTACK', label: 'Paystack billing', value: process.env.PAYSTACK_SECRET_KEY ? 'Enabled' : 'Not set' },
    ];

    const mail = [
      { label: 'Mailer', value: smtpConfigured() ? 'smtp' : 'not configured' },
      { label: 'Host', value: process.env.SMTP_HOST || '(not set)' },
      { label: 'Port', value: process.env.SMTP_PORT || '(not set)' },
      { label: 'Encryption', value: process.env.SMTP_SECURE === 'true' ? 'tls (implicit)' : 'starttls' },
      { label: 'From', value: process.env.MAIL_FROM || '(not set)' },
      { label: 'Authentication', value: process.env.SMTP_USER ? 'Configured' : 'Not set' },
    ];

    res.json({ health, warnings, versions, server, uploads, features, mail });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to load system status');
    res.status(500).json({ error: 'Failed to load system status' });
  }
});

/** TCP connectivity check used by the S3 test button (no SDK dependency). */
function checkTcp(host: string, port: number, timeoutMs = 5000): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (ok: boolean, error?: string) => {
      socket.destroy();
      resolve({ ok, error });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false, 'Connection timed out'));
    socket.once('error', (err: Error) => done(false, err.message));
  });
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.post('/system-status/test-storage', async (req: AuthenticatedRequest, res: Response) => {
  if (!s3Configured()) {
    res.status(501).json({
      error: 'Object storage (S3) is not configured — set S3_BUCKET (or AWS_S3_BUCKET), S3_ENDPOINT and credentials on the server first.',
      code: 'NOT_CONFIGURED',
    });
    return;
  }
  try {
    const endpoint = process.env.S3_ENDPOINT || process.env.AWS_S3_ENDPOINT;
    let target = 's3.amazonaws.com';
    let port = 443;
    if (endpoint) {
      const url = new URL(endpoint.startsWith('http') ? endpoint : `https://${endpoint}`);
      target = url.hostname;
      port = Number(url.port) || (url.protocol === 'http:' ? 80 : 443);
    }
    const result = await checkTcp(target, port);
    if (result.ok) {
      logger.info({ target, port }, 'S3 connectivity test passed');
      res.json({ ok: true, message: `Object storage reachable at ${target}:${port}` });
    } else {
      logger.warn({ target, port, error: result.error }, 'S3 connectivity test failed');
      res.status(502).json({ ok: false, error: `Could not reach ${target}:${port} — ${result.error ?? 'connection failed'}` });
    }
  } catch (err: unknown) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Storage test failed' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.post('/system-status/test-mail', async (req: AuthenticatedRequest, res: Response) => {
  if (!smtpConfigured()) {
    res.status(501).json({
      error: 'System email (SMTP) is not configured — set SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASSWORD on the server first.',
      code: 'NOT_CONFIGURED',
    });
    return;
  }
  const { to } = req.body as { to?: string };
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    res.status(422).json({ error: 'A valid recipient email is required' });
    return;
  }
  try {
    const port = Number(process.env.SMTP_PORT ?? 587);
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD ?? '' }
        : undefined,
      connectionTimeout: 10_000,
    });
    await transporter.verify();
    const info = await transporter.sendMail({
      from: process.env.MAIL_FROM || 'ConvoCX <no-reply@convocx.com>',
      to,
      subject: 'ConvoCX system email test',
      text: 'This is a test message from the ConvoCX Admin Console. Your system email (SMTP) configuration works.',
    });
    logger.info({ to, messageId: info.messageId }, 'Test email sent');
    res.json({ ok: true, message: `Test email sent to ${to}` });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'SMTP test failed';
    logger.warn({ err, to }, 'Test email failed');
    res.status(502).json({ ok: false, error: `SMTP test failed — ${message}` });
  }
});

// ── App-level (system) webhooks — distinct from workspace webhooks ─────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.get('/webhooks', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query(
      `SELECT id, name, url, method, content_type, max_attempts, active, secret IS NOT NULL AS has_secret, events, created_at
       FROM outgoing_webhooks WHERE account_id IS NULL ORDER BY created_at ASC`,
    );
    res.json({
      webhooks: rows.map((w) => ({
        id: w.id, name: w.name, url: w.url, method: w.method, contentType: w.content_type,
        maxAttempts: w.max_attempts, active: w.active, hasSecret: w.has_secret,
        events: w.events ?? [], createdAt: w.created_at,
      })),
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to list system webhooks');
    res.status(500).json({ error: 'Failed to list webhooks' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.post('/webhooks', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { name, url, events = [], active = true, secret } = req.body as Record<string, unknown>;
  if (!name || !url || !/^https?:\/\//i.test(String(url))) {
    res.status(422).json({ error: 'Name and a valid Callback URL are required' });
    return;
  }
  try {
    const { rows } = await pg.query(
      `INSERT INTO outgoing_webhooks (account_id, workspace_id, name, url, method, content_type, max_attempts, active, secret, events, created_by)
       VALUES (NULL, NULL, $1, $2, 'POST', 'application/json', 3, $3, $4, $5, $6) RETURNING id, name`,
      [String(name).slice(0, 160), String(url), !!active, secret ? String(secret) : null, events as string[], req.auth!.userId],
    );
    logger.info({ webhookId: rows[0].id }, 'System webhook created');
    res.status(201).json({ webhook: rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to create system webhook');
    res.status(500).json({ error: 'Failed to create webhook' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.patch('/webhooks/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { name, url, active, events, secret } = req.body as Record<string, unknown>;
  try {
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    let i = 1;
    if (name !== undefined) { sets.push(`name = $${i++}`); values.push(String(name).slice(0, 160)); }
    if (url !== undefined) { sets.push(`url = $${i++}`); values.push(String(url)); }
    if (active !== undefined) { sets.push(`active = $${i++}`); values.push(!!active); }
    if (secret !== undefined) { sets.push(`secret = $${i++}`); values.push(secret ? String(secret) : null); }
    if (events !== undefined) { sets.push(`events = $${i++}`); values.push(events as string[]); }
    values.push(req.params.id);
    const { rows } = await pg.query(
      `UPDATE outgoing_webhooks SET ${sets.join(', ')} WHERE id = $${i++} AND account_id IS NULL RETURNING id, name`,
      values,
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Webhook not found' });
      return;
    }
    res.json({ webhook: rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to update system webhook');
    res.status(500).json({ error: 'Failed to update webhook' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.delete('/webhooks/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rowCount } = await pg.query(
      'DELETE FROM outgoing_webhooks WHERE id = $1 AND account_id IS NULL',
      [req.params.id],
    );
    if (!rowCount) {
      res.status(404).json({ error: 'Webhook not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to delete system webhook');
    res.status(500).json({ error: 'Failed to delete webhook' });
  }
});

// ── Platform discovery provider keys (super admin) ──────────────────────
// Encrypted in platform_settings and used as the managed fallback after
// workspace keys. Metered per workspace under the managed_discovery flag.

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.get('/discovery-providers', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const providers = await getPlatformDiscoveryStatuses(pg);
    res.json({ providers });
  } catch (err) {
    logger.error({ err }, 'Failed to load platform discovery providers');
    res.status(500).json({ error: 'Failed to load platform discovery providers' });
  }
});

const platformDiscoveryPatchSchema = z.object({
  apiKey: z.string().max(400).optional(),
  enabled: z.boolean().optional(),
  clearKey: z.boolean().optional(),
});
const platformDiscoverySaveSchema = z.object({
  providers: z.object({
    google_places: platformDiscoveryPatchSchema.optional(),
    foursquare: platformDiscoveryPatchSchema.optional(),
    apollo: platformDiscoveryPatchSchema.optional(),
    brave_search: platformDiscoveryPatchSchema.optional(),
    companies_house: platformDiscoveryPatchSchema.optional(),
  }).refine((v) => Object.values(v).some((p) => p && (p.apiKey !== undefined || p.enabled !== undefined || p.clearKey !== undefined)), { message: 'No platform discovery provider settings to update' }),
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminConsoleRouter.put('/discovery-providers', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const body = req.body as z.infer<typeof platformDiscoverySaveSchema>;
    const providers = await savePlatformDiscoverySettings(pg, body);
    await writeAuditLog(pg, req.auth, req, {
      action: 'platform.discovery_providers.update',
      entityType: 'platform',
      entityId: 'discovery_providers',
      summary: 'Updated platform discovery provider keys',
      metadata: { providers: providers.map((p) => ({ key: p.key, configured: p.configured, source: p.source })) },
    });
    res.json({ providers });
  } catch (err) {
    const status = Number((err as { status?: number }).status) || 500;
    if (status === 422) { res.status(422).json({ error: (err as Error).message, code: (err as { code?: string }).code || 'DISCOVERY_KEY_INVALID' }); return; }
    logger.error({ err }, 'Failed to save platform discovery providers');
    res.status(500).json({ error: 'Failed to save platform discovery providers' });
  }
});
