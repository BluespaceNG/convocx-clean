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
import { instagramOAuthRouter } from './routes/instagramOAuth';
import { gmailOAuthRouter } from './routes/gmailOAuth';
import { whatsappOAuthRouter } from './routes/whatsappOAuth';
import { xOAuthRouter } from './routes/xOAuth';
import { tiktokOAuthRouter } from './routes/tiktokOAuth';
import { contactsRouter } from './routes/contacts';
import { crmTasksRouter } from './routes/crmTasks';
import { phoneRouter, phoneWebhooksRouter } from './routes/phone';
import { aiMemoriesRouter } from './routes/aiMemories';
import { companiesRouter } from './routes/companies';
import { macrosRouter } from './routes/macros';
import { automationsRouter } from './routes/automations';
import { pushRouter } from './routes/push';
import { integrationsRouter } from './routes/integrations';
import { labelsRouter } from './routes/labels';
import { webhooksRouter } from './routes/webhooks';
import { widgetRouter } from './routes/widget';
import { errorsRouter } from './routes/errors';
import { adminRouter } from './routes/admin';
import { templatesRouter, campaignsRouter, aiRouter } from './routes/campaigns';
import { outreachRouter } from './routes/outreach';
import { publicBookingRouter } from './routes/publicBooking';
import { deployRouter } from './routes/deploy';
import { internalRouter } from './routes/internal';
import { rbacRouter } from './routes/rbac';
import { inboxCollabRouter } from './routes/inboxCollab';
import { csatRouter } from './routes/csat';
import { apiTokensRouter } from './routes/apiTokens';
import { knowledgeRouter } from './routes/knowledge';
import { reportsRouter } from './routes/reports';
import { createPostgresPool } from './db/postgres';
import { createRedisClient } from './db/redis';
import { pollAllEmailChannels } from './services/emailIngest';
import { recordOutreachReply } from './services/outreachReplies';
import { processDueOutreachSchedules } from './services/outreachScheduler';
import { processAutoAbWinners } from './services/growthAbTests';
import { processPendingListcleanJobs } from './services/contactEnrichment';
import { processMeetingReminders } from './services/meetings';
import { handleOutOfOfficeAutoReply, routeInboundEmailConversation } from './services/inboxRouting';
import { syncBorrowedInbox } from './services/allpostInbox';
import { allpostEnabled, createMixpostQueryFn } from './services/allpost';
import { createWebSocketServer } from './ws/server';
import { requestIdMiddleware } from './middleware/requestId';
import { oauthSettingsMiddleware } from './middleware/oauthSettings';
import { auditMiddleware } from './services/auditLog';
import { auditLogsRouter } from './routes/auditLogs';
import { globalSearchRouter } from './routes/globalSearch';
import { metricsMiddleware } from './middleware/metrics';
import { generalLimiter } from './middleware/rateLimit';
import { metricsRouter } from './routes/metrics';
import { categorizeError, type ErrorResponse } from './utils/errors';

const app = express();

app.use(helmet());
// The embeddable web chat widget (FR-3.2.1) is loaded cross-origin from any
// page that embeds it; the site key is its authz, so the widget surface must
// allow arbitrary origins while everything else stays pinned to the frontend.
// ONE conditional middleware (not two stacked cors mounts): the global mount
// would otherwise terminate widget OPTIONS preflights with the frontend
// origin, and browsers would block the widget's JSON POSTs from host sites.
app.use(((req: express.Request, res: express.Response, next: express.NextFunction) => {
  const handler = req.path.startsWith('/api/widget')
    ? cors({ origin: true })
    : cors({ origin: config.frontendUrl });
  return (handler as unknown as express.RequestHandler)(req, res, next);
}) as unknown as express.RequestHandler);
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
// Successful mutating API calls are recorded in the workspace audit trail.
app.use(auditMiddleware as unknown as RequestHandler);

// Hydrate admin-managed OAuth credentials (platform_settings `oauth.*`) onto
// config before any router can build an authorize URL or exchange a token —
// Mixpost ServiceManager parity (DB-stored service config, env fallback).
app.use(oauthSettingsMiddleware as unknown as RequestHandler);

app.use('/api/metrics', metricsRouter);
app.use('/api', inboxCollabRouter);
app.use('/api/csat', csatRouter);
app.use('/api/booking', publicBookingRouter);
app.use('/api/knowledge', knowledgeRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/health', healthRouter);
app.use('/api/auth', authRouter);
app.use('/api/plans', plansRouter);
app.use('/api/billing', billingRouter);
app.use('/api/account/tokens', apiTokensRouter);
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
app.use('/api/channels/oauth', instagramOAuthRouter);
app.use('/api/channels/oauth', gmailOAuthRouter);
app.use('/api/channels/oauth', whatsappOAuthRouter);
app.use('/api/channels/oauth', xOAuthRouter);
app.use('/api/channels/oauth', tiktokOAuthRouter);
app.use('/api/contacts', contactsRouter);
app.use('/api/crm/tasks', crmTasksRouter);
app.use('/api/phone/webhooks', phoneWebhooksRouter);
app.use('/api/phone', phoneRouter);
app.use('/api/companies', companiesRouter);
app.use('/api/macros', macrosRouter);
app.use('/api/automations', automationsRouter);
app.use('/api/push', pushRouter);
app.use('/api/integrations', integrationsRouter);
app.use('/api/channels', channelsRouter);
app.use('/api/audit-logs', auditLogsRouter);
app.use('/api/search', globalSearchRouter);
app.use('/api/labels', labelsRouter);
app.use('/api/webhooks', webhooksRouter);
app.use('/api/widget', widgetRouter);
app.use('/api/errors', errorsRouter);
app.use('/api/internal', internalRouter);
app.use('/api/admin', adminRouter);
app.use('/api/templates', templatesRouter);
app.use('/api/campaigns', campaignsRouter);
app.use('/api/outreach', outreachRouter);
app.use('/api/ai/memories', aiMemoriesRouter);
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
    // Poll on a fast configurable cadence (default 15s) and publish Redis
    // events so inbound email replies surface live in the inbox. Skips
    // overlapping ticks.
    let emailPollBusy = false;
    const pollEmailAndPublish = () => {
      if (emailPollBusy) return;
      emailPollBusy = true;
      void pollAllEmailChannels(pgPool, {
        publish: (ch: string, msg: string) => redis.publish(ch, msg),
        onInbound: (event) => {
          // Shared mailbox: route to the customer's owner first, then evaluate
          // Growth reply matching + agent/global out-of-office auto-reply.
          void (async () => {
            try {
              await routeInboundEmailConversation(pgPool, event);
            } catch (err) {
              logger.warn({ err }, 'Inbound email routing hook failed');
            }
            await Promise.all([
              recordOutreachReply(pgPool, event).catch((err) => logger.warn({ err }, 'Outreach reply hook failed')),
              handleOutOfOfficeAutoReply(pgPool, event).catch((err) => logger.warn({ err }, 'Out-of-office reply hook failed')),
            ]);
          })();
        },
      })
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
    };
    const emailPollTimer = setInterval(pollEmailAndPublish, config.emailPollIntervalMs);
    emailPollTimer.unref?.();

    // ── Growth scheduled-send worker (Phase 3A) ──────────────────────────
    // Due approved drafts with scheduled_at <= now are claimed under a DB
    // lease and sent through the same guardrails/mailbox as manual sends.
    // Overlap-guarded in-process; safe against multiple workers via lease.
    let outreachScheduleBusy = false;
    const runOutreachScheduler = () => {
      if (outreachScheduleBusy) return;
      outreachScheduleBusy = true;
      void processDueOutreachSchedules(pgPool, { limit: 25 })
        .then((summary) => {
          if (summary.due > 0) {
            logger.info({ due: summary.due, sent: summary.sent, retried: summary.retried, failed: summary.failed, skipped: summary.skipped }, 'Growth scheduled send tick');
          }
        })
        .catch((err: unknown) => logger.error({ err }, 'Growth scheduled send tick failed'))
        .finally(() => { outreachScheduleBusy = false; });
    };
    const outreachScheduleTimer = setInterval(runOutreachScheduler, 60_000);
    outreachScheduleTimer.unref?.();

    // ── Growth A/B auto-winner worker ────────────────────────────────────
    // Campaigns opted into automatic winner selection get the leading variant
    // applied for future leads once each variant meets the minimum sample.
    let abWinnerBusy = false;
    const runAbWinnerWorker = () => {
      if (abWinnerBusy) return;
      abWinnerBusy = true;
      void processAutoAbWinners(pgPool, { limit: 25 })
        .then((summary) => {
          if (summary.applied > 0) logger.info(summary, 'Growth A/B auto-winner applied');
        })
        .catch((err: unknown) => logger.error({ err }, 'Growth A/B auto-winner tick failed'))
        .finally(() => { abWinnerBusy = false; });
    };
    const abWinnerTimer = setInterval(runAbWinnerWorker, 5 * 60_000);
    abWinnerTimer.unref?.();

    // ── Provider batch-clean job worker (Listclean async batches) ────────
    let providerJobBusy = false;
    const runProviderJobs = () => {
      if (providerJobBusy) return;
      providerJobBusy = true;
      void processPendingListcleanJobs(pgPool, { limit: 5 })
        .then((summary) => {
          if (summary.completed > 0) logger.info(summary, 'Provider batch-clean jobs completed');
        })
        .catch((err: unknown) => logger.error({ err }, 'Provider batch-clean poll failed'))
        .finally(() => { providerJobBusy = false; });
    };
    const providerJobTimer = setInterval(runProviderJobs, 30_000);
    providerJobTimer.unref?.();

    // ── Growth meeting reminder worker (Phase 3B) ───────────────────────
    // Notifies assigned agents ~10 min before a booked meeting and logs a
    // meeting.reminder activity that opens the customer prep view in-app.
    let meetingReminderBusy = false;
    const runMeetingReminders = () => {
      if (meetingReminderBusy) return;
      meetingReminderBusy = true;
      void processMeetingReminders(pgPool)
        .then((summary) => {
          if (summary.due > 0) {
            logger.info({ due: summary.due, reminded: summary.reminded, pushSent: summary.pushSent }, 'Meeting reminder tick');
          }
        })
        .catch((err: unknown) => logger.error({ err }, 'Meeting reminder tick failed'))
        .finally(() => { meetingReminderBusy = false; });
    };
    const meetingReminderTimer = setInterval(runMeetingReminders, 60_000);
    meetingReminderTimer.unref?.();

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

    // ── X DM + Bluesky pollers (native adapters) ────────────────────────
    // X needs no webhook (activity subscriptions are partner-gated); poll
    // per channel every 120s. Bluesky has no webhooks at all — poll every
    // ~5min per their guidance. Both best-effort, overlap-guarded.
    let xPollBusy = false;
    const xPollTimer = setInterval(() => {
      if (xPollBusy) return;
      xPollBusy = true;
      void (async () => {
        try {
          const { rows } = await pgPool.query<{ id: string; name: string; account_id: string; workspace_id: string | null; credentials: Record<string, unknown> }>(
            "SELECT id, name, account_id, workspace_id, credentials FROM channels WHERE is_active = true AND platform = 'twitter' AND credentials::text LIKE '%accessToken%'"
          );
          const { pollXChannel } = await import('./routes/xOAuth.js');
          for (const ch of rows) {
            try {
              const r = await pollXChannel(pgPool, redis, ch);
              if (r.newMessages > 0) logger.info({ channelId: ch.id, ...r }, 'X DM poll delivered');
            } catch (err) {
              logger.warn({ err, channelId: ch.id }, 'X DM channel poll failed');
            }
          }
        } catch (err) {
          logger.error({ err }, 'X DM poll failed');
        } finally {
          xPollBusy = false;
        }
      })();
    }, 120_000);
    xPollTimer.unref?.();

    // ── Telegram long-poll loop (near-real-time inbox delivery) ──────────
    // Telegram holds getUpdates open for up to 25s and returns the instant a
    // customer message arrives; we immediately start the next poll. No 30s
    // timer wait between polls. If there are no active bots (or every poll
    // errors) we back off briefly instead of spinning.
    let tgPollStopped = false;
    void (async () => {
      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      try {
        const { pollAllTelegramChannels } = await import('./services/telegramIngest.js');
        while (!tgPollStopped) {
          try {
            const r = await pollAllTelegramChannels(pgPool, redis, { longPollSeconds: 25, webhookBaseUrl: config.frontendUrl });
            if (r.newMessages > 0) logger.info(r, 'Telegram poll delivered new messages');
            if (r.channels === 0 || r.errors >= r.channels) await sleep(5_000);
          } catch (err) {
            logger.error({ err }, 'Telegram poll failed');
            await sleep(5_000);
          }
        }
      } catch (err) {
        logger.error({ err }, 'Telegram poll loop failed');
      }
    })();

    let bskyPollBusy = false;
    const bskyPollTimer = setInterval(() => {
      if (bskyPollBusy) return;
      bskyPollBusy = true;
      void (async () => {
        try {
          const { pollBlueskyInbox } = await import('./services/blueskydm.js');
          const { rows } = await pgPool.query<{ id: string; account_id: string; workspace_id: string | null }>(
            "SELECT id, account_id, workspace_id FROM channels WHERE is_active = true AND platform = 'bluesky' LIMIT 5"
          );
          if (rows.length === 0) return;
          const inbox = await pollBlueskyInbox(30);
          for (const { convo, messages } of inbox) {
            const target = rows[0];
            const convoExt = `bsky:${convo.convoId}`;
            const existing = await pgPool.query<{ id: string }>(
              'SELECT id FROM conversations WHERE channel_id = $1 AND external_id = $2 LIMIT 1',
              [target.id, convoExt],
            );
            let convoId = existing.rows[0]?.id;
            if (!convoId) {
              const created = await pgPool.query<{ id: string }>(
                `INSERT INTO conversations (channel_id, external_id, subject, status, priority, participant_data, last_message_at, account_id, workspace_id)
                 VALUES ($1, $2, $3, 'open', 'normal', $4, NOW(), $5, $6) RETURNING id`,
                [target.id, convoExt, `Bluesky — ${convo.members.slice(0, 2).join(', ')}`.slice(0, 200), JSON.stringify({ members: convo.members }), target.account_id, target.workspace_id],
              );
              convoId = created.rows[0].id;
            }
            for (const m of messages) {
              const seen = await pgPool.query('SELECT id FROM messages WHERE conversation_id = $1 AND external_id = $2 LIMIT 1', [convoId, m.id]);
              if (seen.rows[0]) continue;
              const ins = await pgPool.query<{ id: string }>(
                `INSERT INTO messages (conversation_id, external_id, direction, body, metadata, sender_data, workspace_id, created_at, delivered_at)
                 VALUES ($1, $2, 'inbound', $3, $4, $5, $6, $7, $7) RETURNING id`,
                [convoId, m.id, m.text, JSON.stringify({ bluesky: { convoId: convo.convoId, senderDid: m.senderDid } }), JSON.stringify({ name: m.senderDid, type: 'contact' }), target.workspace_id, m.sentAt],
              );
              const msgEvent = JSON.stringify({ type: 'new_message', message: { id: ins.rows[0].id, conversation_id: convoId, direction: 'inbound', body: m.text, created_at: m.sentAt } });
              const convoEvent = JSON.stringify({ type: 'conversation_updated', conversation: { id: convoId, last_message_preview: m.text.slice(0, 120), last_message_at: m.sentAt } });
              await Promise.all([
                redis.publish(`conversation:${convoId}:messages`, msgEvent),
                redis.publish(`conversation:${convoId}:updates`, convoEvent),
                redis.publish(`account:${target.account_id}:updates`, convoEvent),
              ].map((q) => Promise.resolve(q).catch((e) => logger.error({ err: e }, 'Bluesky Redis publish failed'))));
            }
          }
        } catch (err) {
          logger.error({ err }, 'Bluesky poll failed');
        } finally {
          bskyPollBusy = false;
        }
      })();
    }, 300_000);
    bskyPollTimer.unref?.();

    const shutdown = async () => {
      logger.info('Shutting down...');
      clearInterval(emailPollTimer);
      clearInterval(borrowedPollTimer);
      clearInterval(xPollTimer);
      clearInterval(bskyPollTimer);
      tgPollStopped = true;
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
