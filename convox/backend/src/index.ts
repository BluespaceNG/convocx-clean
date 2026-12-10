import http from 'http';
import express from 'express';
import type { RequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config, validateConfig } from './config';
import { logger } from './config/logger';
import { healthRouter } from './routes/health';
import { authRouter } from './routes/auth';
import { billingRouter } from './routes/billing';
import { accountRouter } from './routes/account';
import { plansRouter } from './routes/plans';
import { teamRouter } from './routes/team';
import { conversationsRouter } from './routes/conversations';
import { conversationsCreateRouter } from './routes/conversationsCreate';
import { workspaceSettingsRouter } from './routes/workspaceSettings';
import { outgoingWebhooksRouter, dispatchWebhook } from './routes/outgoingWebhooks';
import { workspaceManageRouter } from './routes/workspaceManage';
import { adminConsoleRouter } from './routes/adminConsole';
import { enterpriseRouter } from './routes/enterprise';
import { channelsRouter } from './routes/channels';
import { metaOAuthRouter } from './routes/metaOAuth';
import { gmailOAuthRouter } from './routes/gmailOAuth';
import { whatsappOAuthRouter } from './routes/whatsappOAuth';
import { labelsRouter } from './routes/labels';
import { webhooksRouter } from './routes/webhooks';
import { widgetRouter } from './routes/widget';
import { errorsRouter } from './routes/errors';
import { adminRouter } from './routes/admin';
import { templatesRouter, campaignsRouter, aiRouter } from './routes/campaigns';
import { deployRouter } from './routes/deploy';
import { internalRouter } from './routes/internal';
import { rbacRouter } from './routes/rbac';
import { createPostgresPool } from './db/postgres';
import { createRedisClient } from './db/redis';
import { pollAllEmailChannels } from './services/emailIngest';
import { syncBorrowedInbox } from './services/allpostInbox';
import { allpostEnabled, createMixpostQueryFn } from './services/allpost';
import { createWebSocketServer } from './ws/server';
import { requestIdMiddleware } from './middleware/requestId';
import { metricsMiddleware } from './middleware/metrics';
import { generalLimiter } from './middleware/rateLimit';
import { metricsRouter } from './routes/metrics';
import { categorizeError, type ErrorResponse } from './utils/errors';

const app = express();

app.use(helmet());
app.use(cors({ origin: config.frontendUrl }));
// The embeddable web chat widget (FR-3.2.1) is loaded cross-origin from any
// page that embeds it; the site key is its authz, so the widget surface must
// allow arbitrary origins while everything else stays pinned to the frontend.
app.use('/api/widget', cors({ origin: true }));
app.use(requestIdMiddleware as unknown as RequestHandler);
app.use(metricsMiddleware as unknown as RequestHandler);
app.use(
  '/api/webhooks',
  express.json({
    limit: '5mb',
    verify: (req: express.Request, _res: express.Response, buf: Buffer) => {
      (req as unknown as Record<string, unknown>).rawBody = buf;
    },
  }),
);
// Conversation sends may carry base64 media attachments (images, voice notes)
app.use(
  '/api/conversations',
  express.json({
    limit: '20mb',
    verify: (req: express.Request, _res: express.Response, buf: Buffer) => {
      (req as unknown as Record<string, unknown>).rawBody = buf;
    },
  }),
);
app.use(
  express.json({
    limit: config.maxBodySize,
    verify: (req: express.Request, _res: express.Response, buf: Buffer) => {
      (req as unknown as Record<string, unknown>).rawBody = buf;
    },
  }),
);
app.use(express.urlencoded({ limit: config.maxBodySize, extended: true }));

app.use(generalLimiter);

app.use('/api/metrics', metricsRouter);
app.use('/api/health', healthRouter);
app.use('/api/auth', authRouter);
app.use('/api/plans', plansRouter);
app.use('/api/billing', billingRouter);
app.use('/api/account', accountRouter);
app.use('/api/teams', teamRouter);
app.use('/api/conversations', conversationsRouter);
app.use('/api/conversations', conversationsCreateRouter);
app.use('/api/settings/workspace', workspaceSettingsRouter);
app.use('/api/webhooks-out', outgoingWebhooksRouter);
app.use('/api/auth/workspaces-managed', workspaceManageRouter);
app.use('/api/admin/console', adminConsoleRouter);
app.use('/api/enterprise', enterpriseRouter);
// OAuth routers BEFORE channelsRouter: channelsRouter applies authMiddleware
// globally, so a Meta/Gmail redirect (plain browser GET, no Bearer) to
// /api/channels/oauth/callback would otherwise be rejected with 401
// "Authentication required" before reaching the callback handler. The
// authorize/status endpoints keep their own authMiddleware, so they stay
// protected; only the provider callback is public (signed state JWT).
app.use('/api/channels/oauth', metaOAuthRouter);
app.use('/api/channels/oauth', gmailOAuthRouter);
app.use('/api/channels/oauth', whatsappOAuthRouter);
app.use('/api/channels', channelsRouter);
app.use('/api/labels', labelsRouter);
app.use('/api/webhooks', webhooksRouter);
app.use('/api/widget', widgetRouter);
app.use('/api/errors', errorsRouter);
app.use('/api/internal', internalRouter);
app.use('/api/admin', adminRouter);
app.use('/api/templates', templatesRouter);
app.use('/api/campaigns', campaignsRouter);
app.use('/api/ai', aiRouter);
app.use('/api/deploy', deployRouter);
app.use('/api/rbac', rbacRouter);

app.use(
  ((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const categorized = categorizeError(err);
    req.log?.error({ err }, categorized.error);

    const body: ErrorResponse = config.isProduction
      ? categorized
      : { code: categorized.code, error: err instanceof Error ? err.message : String(err) };

    res.status(500).json(body);
  }) as unknown as RequestHandler,
);

async function start(): Promise<void> {
  try {
    validateConfig();

    const pgPool = createPostgresPool();
    await pgPool.query('SELECT 1');
    logger.info('PostgreSQL connected');

    const redis = createRedisClient();
    await redis.connect();
    await redis.ping();
    logger.info('Redis connected');

    (globalThis as { __convoxPgPool?: typeof pgPool }).__convoxPgPool = pgPool;
    app.locals.pg = pgPool;
    app.locals.dispatchWebhook = dispatchWebhook;
    app.locals.redis = redis;

    const httpServer = http.createServer(app);
    createWebSocketServer(httpServer, redis);

    // ── Email ingestion poller (Gmail OAuth + custom IMAP channels) ──────
    // Nothing polled inbound mail before (frontend PRD FR-2.4 gap): the
    // poller functions existed but no scheduler called them, so connected
    // email channels never received mail. Poll every 60s, skipping overlaps.
    let emailPollBusy = false;
    const emailPollTimer = setInterval(() => {
      if (emailPollBusy) return;
      emailPollBusy = true;
      void pollAllEmailChannels(pgPool)
        .then((results) => {
          const withMail = results.filter((r) => r.newMessages > 0);
          if (withMail.length > 0) {
            logger.info({ channels: withMail }, 'Email poll delivered new mail');
          }
        })
        .catch((err: unknown) => logger.error({ err }, 'Email poll failed'))
        .finally(() => {
          emailPollBusy = false;
        });
    }, 60_000);
    emailPollTimer.unref?.();

    // ── Borrowed AllPost inbox bridge (M2 inbound, CON-921) ──────────────
    // Borrowed channels link by Mixpost uuid; without this nothing pulled
    // Mixpost DMs/comments into native conversations, so the inbox stayed
    // empty after "connected successfully". Polls every 60s (staggered from
    // the email poller), per-channel cursors in platform_metadata, overlap
    // guard, never throws the batch.
    let borrowedPollBusy = false;
    let mixpostQuery: Awaited<ReturnType<typeof createMixpostQueryFn>> | null = null;
    const borrowedPollTimer = setInterval(() => {
      if (borrowedPollBusy || !allpostEnabled()) return;
      borrowedPollBusy = true;
      void (async () => {
        try {
          mixpostQuery ??= await createMixpostQueryFn();
          const results = await syncBorrowedInbox(pgPool, mixpostQuery, { redis });
          const withMail = results.filter((r) => r.newMessages > 0);
          if (withMail.length > 0) {
            logger.info({ channels: withMail }, 'Borrowed inbox delivered new messages');
          }
          const failed = results.filter((r) => r.error);
          for (const f of failed) {
            logger.warn({ channelId: f.channelId, error: f.error }, 'Borrowed inbox channel sync failed');
          }
        } catch (err: unknown) {
          logger.error({ err }, 'Borrowed inbox poll failed');
        } finally {
          borrowedPollBusy = false;
        }
      })();
    }, 60_000);
    borrowedPollTimer.unref?.();

    const server = httpServer.listen(config.port, config.host, () => {
      logger.info({ port: config.port }, `ConvoCX API server running`);
    });

    const shutdown = async () => {
      logger.info('Shutting down...');
      clearInterval(emailPollTimer);
      clearInterval(borrowedPollTimer);
      server.close();
      await redis.quit();
      await pgPool.end();
      process.exit(0);
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);

    process.on('unhandledRejection', (reason: unknown) => {
      logger.error({ err: reason }, `Unhandled Rejection: ${(reason as Error)?.message || reason}`);
    });

    process.on('uncaughtException', (err: Error) => {
      logger.error({ err }, `Uncaught Exception: ${err.message}`);
      process.exit(1);
    });
  } catch (err) {
    logger.error({ err }, 'Failed to start server');
    process.exit(1);
  }
}

start();
