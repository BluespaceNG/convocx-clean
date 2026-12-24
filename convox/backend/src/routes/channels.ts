import { Router, Response } from 'express';
import crypto from 'crypto';
import { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { denyIfMissingPermission } from '../middleware/permissions';
import { AuthenticatedRequest } from '../middleware/types';
import { getPlanLimits } from '../services/planLimits';
import type { Db } from '../services/conversations';
import { logger } from '../config/logger';
// Native channels only - external inbox provider removed for legal clean-room.
import { encryptCredentials, decryptCredentials } from '../utils/crypto';
import { dispatchWebhook } from './outgoingWebhooks';
import { z } from 'zod';
import { validate } from '../validation';
import { createChannelSchema, updateChannelSchema } from '../validation/channels';
import { validatePageAccessToken } from '../services/metaGraph';
import { pollWorkspaceEmailChannels } from '../services/emailIngest';
import { recordOutreachReply } from '../services/outreachReplies';
import {
  createMixpostQueryFn,
  fetchAllpostSocialAccounts,
  mixpostProviderToPlatform,
  providerUserIdForConvoxUser,
  validateTelegramBotToken,
} from '../services/allpost';

export const channelsRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.use(authMiddleware(true));

interface ChannelRow {
  id: string;
  name: string;
  platform: string;
  platform_metadata: Record<string, unknown>;
  credentials: Record<string, unknown>;
  is_active: boolean;
  connection_status: string;
  portal_inbox_id: number | null;
  connection_error: string | null;
  last_connected_at: string | null;
  account_id: string;
  workspace_id: string | null;
  created_at: string;
  updated_at: string;
}

function mapChannel(row: ChannelRow) {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    platformMetadata: row.platform_metadata,
    isActive: row.is_active,
    connectionStatus: row.connection_status,
    portalInboxId: null, // LEGAL: external inbox removed, kept for API compat
    connectionError: row.connection_error,
    lastConnectedAt: row.last_connected_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface TelegramBotOwner {
  id: string;
  name: string;
  account_id: string;
  workspace_id: string | null;
}

/**
 * A Telegram bot token has one getUpdates queue, so only one active channel
 * can own it. Check all active Telegram channels (including other workspaces)
 * before allowing a new connection; tokens are encrypted, so compare after
 * decrypting and also use the validated numeric botId when available.
 */
async function findTelegramBotOwner(
  pg: Db,
  opts: { token: string; botId?: number; excludeId?: string },
): Promise<TelegramBotOwner | null> {
  const result = await pg.query<{
    id: string; name: string; account_id: string; workspace_id: string | null;
    credentials: Record<string, unknown>; platform_metadata: Record<string, unknown> | null;
  }>(
    `SELECT id, name, account_id, workspace_id, credentials, platform_metadata
     FROM channels
     WHERE platform = 'telegram' AND is_active = true
       AND COALESCE(platform_metadata->>'borrowed', 'false') <> 'true'
       AND ($1::uuid IS NULL OR id <> $1::uuid)`,
    [opts.excludeId ?? null],
  );
  for (const row of result.rows) {
    let creds: Record<string, unknown> = {};
    try {
      creds = decryptCredentials(row.credentials ?? {}) as Record<string, unknown>;
    } catch { /* unreadable credentials cannot match a token */ }
    const rowToken = typeof creds.botToken === 'string' ? creds.botToken.trim() : '';
    const rowBotId = Number((row.platform_metadata ?? {}).botId ?? 0);
    if ((opts.token && rowToken === opts.token) || (opts.botId && rowBotId === opts.botId)) {
      return { id: row.id, name: row.name, account_id: row.account_id, workspace_id: row.workspace_id };
    }
  }
  return null;
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);

  try {
    const result = await pg.query<ChannelRow>(
      `SELECT * FROM channels
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2
       ORDER BY created_at DESC`,
      [auth.accountId, auth.workspaceId ?? null],
    );

    const channels = result.rows.map(mapChannel);

    res.json({ channels });
  } catch (err) {
    logger.error({ err }, 'Failed to list channels');
    res.status(500).json({ error: 'Failed to list channels' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.get('/status', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);

  try {
    const result = await pg.query<ChannelRow>(
      `SELECT * FROM channels
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2
       ORDER BY created_at DESC`,
      [auth.accountId, auth.workspaceId ?? null],
    );

    const channels = result.rows;

    // LEGAL: no external inbox health to refresh - connection_status is managed locally.

    res.json({
      channels: channels.map(mapChannel),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to get channel statuses');
    res.status(500).json({ error: 'Failed to get channel statuses' });
  }
});

/* B-2 Connections borrowing (F-17, no double-connect).
 * GET /allpost-accounts — catalog of the SSO user's own AllPost workspaces'
 * connected social accounts (uuid/name/provider/avatar, authorized flag).
 * No tokens leave Mixpost; the vault stays there. 403 when the caller never
 * linked AllPost SSO (link first), 502 when the Mixpost read replica is
 * unreachable — never a silent empty list.
 */
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.get('/allpost-accounts', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const providerUserId = await providerUserIdForConvoxUser(pg, auth.userId);
    if (!providerUserId) {
      res.status(403).json({
        error: 'AllPost SSO not linked — connect with AllPost first, then borrow its connections.',
        code: 'ALLPOST_NOT_LINKED',
      });
      return;
    }
    const accounts = await fetchAllpostSocialAccounts(providerUserId, await createMixpostQueryFn());
    // Enterprise gate (Services → per-platform toggle): admin decides which
    // social types the inbox supports. Defaults ON when never configured.
    const { rows: settingRows } = await pg.query<{ key: string; value: unknown }>(
      "SELECT key, value FROM platform_settings WHERE key LIKE 'channel.%.enabled'",
    );
    const enabledByPlatform: Record<string, boolean> = {};
    for (const row of settingRows) {
      const m = /^channel\.(.+)\.enabled$/.exec(row.key);
      if (!m) continue;
      try {
        enabledByPlatform[m[1]] = JSON.parse(String(row.value)) as boolean;
      } catch {
        enabledByPlatform[m[1]] = row.value === true as boolean;
      }
    }
    const { isBorrowable, inboxCapability } = await import('../services/allpost.js');
    res.json({
      accounts: accounts.map((a) => {
        const platform = mixpostProviderToPlatform(a.provider);
        const cap = platform ? inboxCapability(platform) : { messaging: false, comments: false, note: 'Unknown provider' };
        const adminEnabled = platform ? (enabledByPlatform[platform] ?? true) : true;
        return {
          ...a,
          platform,
          manageable: true,
          manageUrl: 'https://app.allpost.co/in/accounts',
          inboxCapable: platform ? isBorrowable(platform) : false,
          capabilityNote: cap.note,
          adminEnabled,
          // Borrowable only when the provider does inbox AND admin allows it.
          borrowable: (platform ? isBorrowable(platform) : false) && adminEnabled,
        };
      }),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to list AllPost social accounts');
    res.status(502).json({ error: 'Could not reach AllPost — try again shortly.' });
  }
});

// POST /allpost-link — adopt one borrowed AllPost social account as a native
// channel row (credentials stay vaulted in Mixpost; the row records the
// source uuid + provider id so sends/receives route through the bridge).
// Idempotent per (account, workspace): re-linking returns the existing row.
/* eslint-disable @typescript-eslint/no-explicit-any */
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.post('/allpost-link', async (req: AuthenticatedRequest, res: Response) => {
  const parsed = z
    .object({
      mixpostAccountUuid: z.string().min(1, 'mixpostAccountUuid is required'),
      name: z.string().min(1).max(200).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      error: 'Validation failed',
      code: 'VALIDATION_ERROR',
      details: parsed.error.issues.map((e) => ({ field: e.path.join('.'), message: e.message })),
    });
    return;
  }
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const { mixpostAccountUuid, name } = parsed.data;
      const providerUserId = await providerUserIdForConvoxUser(pg, auth.userId);
      if (!providerUserId) {
        res.status(403).json({
          error: 'AllPost SSO not linked — connect with AllPost first, then borrow its connections.',
          code: 'ALLPOST_NOT_LINKED',
        });
        return;
      }
      const accounts = await fetchAllpostSocialAccounts(providerUserId, await createMixpostQueryFn());
      const source = accounts.find((a) => a.uuid === mixpostAccountUuid);
      if (!source) {
        res.status(404).json({ error: 'That AllPost account is not in your workspaces (or was disconnected there).' });
        return;
      }
      if (!source.authorized) {
        res.status(422).json({
          error: 'That AllPost account needs re-authorizing in AllPost first.',
          code: 'SOURCE_UNAUTHORIZED',
          manageUrl: 'https://app.allpost.co/in/accounts',
        });
        return;
      }
      const platform = mixpostProviderToPlatform(source.provider);
      if (!platform) {
        res.status(422).json({
          error: `AllPost provider "${source.provider}" has no inbox equivalent yet — connect it natively instead.`,
          code: 'UNSUPPORTED_PROVIDER',
        });
        return;
      }
      // Capability + enterprise gates: publishing-only providers and
      // admin-disabled platforms cannot be borrowed (explains why, links
      // back to AllPost where the account stays fully usable).
      const { isBorrowable: gateBorrowable, inboxCapability: gateCap } = await import('../services/allpost.js');
      if (!gateBorrowable(platform)) {
        res.status(422).json({
          error: `AllPost ${source.provider} has no messaging in the inbox (${gateCap(platform).note}) — manage it in AllPost.`,
          code: 'NO_INBOX_CAPABILITY',
          manageUrl: 'https://app.allpost.co/in/accounts',
        });
        return;
      }
      const { rows: gateRows } = await pg.query<{ value: unknown }>(
        'SELECT value FROM platform_settings WHERE key = $1',
        [`channel.${platform}.enabled`],
      );
      if (gateRows.length > 0) {
        let allowed = true;
        try {
          allowed = JSON.parse(String(gateRows[0].value)) as boolean;
        } catch {
          allowed = gateRows[0].value === true as boolean;
        }
        if (!allowed) {
          res.status(422).json({
            error: `Your admin has disabled ${platform} channels in Services — ask them to enable it.`,
            code: 'PLATFORM_DISABLED',
          });
          return;
        }
      }
      // Idempotent: same source + workspace returns the existing row.
      const existing = await pg.query<ChannelRow>(
        `SELECT * FROM channels WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2
         AND platform_metadata->>'mixpostAccountUuid' = $3 LIMIT 1`,
        [auth.accountId, auth.workspaceId ?? null, source.uuid],
      );
      if (existing.rows[0]) {
        res.json({ channel: mapChannel(existing.rows[0]), reused: true });
        return;
      }
      const channelName = (name?.trim() || source.name || `${source.provider} account`).slice(0, 200);
      const metadata = {
        borrowed: true,
        borrowedFrom: 'allpost',
        mixpostAccountUuid: source.uuid,
        mixpostWorkspaceUuid: source.workspaceUuid,
        mixpostProvider: source.provider,
        mixpostProviderId: source.providerId,
        avatarUrl: source.avatarUrl ?? null,
        manageUrl: 'https://app.allpost.co/in/accounts',
      };
      // Borrowed rows carry no credentials by design: the vault stays in
      // Mixpost; sends/receives route through the bridge keyed by uuid.
      const created = await pg.query<ChannelRow>(
        `INSERT INTO channels (name, platform, platform_metadata, credentials, is_active,
          connection_status, last_connected_at, account_id, workspace_id)
         VALUES ($1, $2, $3::jsonb, $4::jsonb, true, 'connected', NOW(), $5, $6)
         RETURNING *`,
        [channelName, platform, JSON.stringify(metadata), JSON.stringify({}), auth.accountId, auth.workspaceId ?? null],
      );
      res.status(201).json({ channel: mapChannel(created.rows[0]), reused: false });
    } catch (err) {
      logger.error({ err }, 'Failed to link AllPost social account');
      res.status(502).json({ error: 'Could not reach AllPost — try again shortly.' });
    }
  },
);

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);

  try {
    const result = await pg.query<ChannelRow>(
      'SELECT * FROM channels WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    res.json({ channel: mapChannel(result.rows[0]) });
  } catch (err) {
    logger.error({ err }, 'Failed to get channel');
    res.status(500).json({ error: 'Failed to get channel' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.post('/', validate(createChannelSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  if (denyIfMissingPermission(req, res, 'channels.manage')) return;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);

  try {
    const { name, platform, credentials } = req.body;

    const limits = await getPlanLimits(pg as unknown as Pool, auth.plan.tier, auth.accountId);
    // B-2: borrowed rows (adopted AllPost connections) never consume plan
    // quota — capacity was already paid for in AllPost. Only native,
    // directly-connected channels count against the limit.
    const countResult = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM channels
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2 AND is_active = true
       AND COALESCE(platform_metadata->>'borrowed', 'false') <> 'true'`,
      [auth.accountId, auth.workspaceId ?? null],
    );
    const currentCount = countResult.rows[0]?.count ?? 0;

    if (limits.channels !== Infinity && currentCount >= limits.channels) {
      res.status(402).json({
        error: `Your ${auth.plan.tier} plan allows up to ${limits.channels} channel(s). Upgrade to add more channels.`,
        currentCount,
        limit: limits.channels,
      });
      return;
    }

    // LEGAL: native-only channels. No external inbox is created.
    const portalInboxId: number | null = null;
    const connectionStatus: string = 'connected';
    let platformMetadata: Record<string, unknown> = {};

    // Website channels power the embeddable web chat widget (FR-3.2.1). Each
    // channel gets a unique public site key the widget uses to identify the
    // inbox it writes into. The key is a per-workspace secret: anyone holding
    // it can post into this channel's conversation queue.
    if (platform === 'website') {
      platformMetadata.widgetKey = crypto.randomBytes(24).toString('hex');
      platformMetadata.greeting = 'Hi there! How can we help?';
      platformMetadata.primaryColor = '#1db954'; // Allpost brand
    }
    const widgetConfig = (req.body as { widgetConfig?: Record<string, unknown> }).widgetConfig;
    if (widgetConfig && typeof widgetConfig === 'object') {
      platformMetadata = { ...platformMetadata, ...widgetConfig };
    }

    // For manual Messenger/Instagram connect, verify the page token against the
    // Meta Graph API before we accept the channel, and capture page identity.
    // Only hard-fail when Meta actually rejects the token; if the Graph API is
    // unreachable we proceed with an unverified token and keep the channel
    // status managed locally.
    if (platform === 'facebook' && credentials?.pageAccessToken && credentials?.pageId) {
      const validation = await validatePageAccessToken(credentials.pageAccessToken, credentials.pageId);
      if (validation.valid) {
        platformMetadata = { pageName: validation.pageName, pageId: validation.pageId };
      } else if (validation.reachable) {
        res.status(422).json({
          error: validation.error || 'Page access token is invalid',
          code: 'META_TOKEN_INVALID',
        });
        return;
      } else {
        logger.warn({ platform }, 'Meta Graph unreachable during manual connect, proceeding with unverified token');
      }
    }

    // Telegram: verify the bot token with getMe before accepting, and capture
    // the bot identity. Hard-fail on rejection (wrong/revoked token), proceed
    // unverified only when Telegram itself is unreachable. Without this the
    // UI reports success while nothing can ever send or receive.
    if (platform === 'telegram' && typeof credentials?.botToken === 'string' && credentials.botToken.trim()) {
      const validation = await validateTelegramBotToken(credentials.botToken.trim());
      if (validation.valid) {
        platformMetadata = {
          botId: validation.botId,
          botUsername: validation.botUsername,
          botName: validation.botName,
        };
      } else if (validation.reachable) {
        res.status(422).json({
          error: validation.error || 'Bot token is invalid',
          code: 'TELEGRAM_TOKEN_INVALID',
        });
        return;
      } else {
        logger.warn({ platform }, 'Telegram API unreachable during manual connect, proceeding with unverified token');
      }
    }

    if (platform === 'telegram' && typeof credentials?.botToken === 'string' && credentials.botToken.trim()) {
      const owner = await findTelegramBotOwner(req.app.locals.pg as Db, {
        token: credentials.botToken.trim(),
        botId: typeof platformMetadata.botId === 'number' ? platformMetadata.botId : undefined,
      });
      if (owner) {
        const sameWorkspace = owner.account_id === auth.accountId && (owner.workspace_id ?? null) === (auth.workspaceId ?? null);
        res.status(409).json({
          error: sameWorkspace
            ? `This Telegram bot is already connected as "${owner.name}". Remove that channel before connecting it again.`
            : 'This Telegram bot is already connected to another workspace. Disconnect it there before connecting it here.',
          code: 'TELEGRAM_BOT_ALREADY_CONNECTED',
          ...(sameWorkspace ? { existingChannelId: owner.id } : {}),
        });
        return;
      }
    }

    // LEGAL: no external inbox provisioning. Channel is native-only.

    const encryptedCredentials = credentials
      ? encryptCredentials(credentials)
      : {};

    const result = await pg.query<ChannelRow>(
      `INSERT INTO channels (name, platform, platform_metadata, credentials, is_active, connection_status, portal_inbox_id, account_id, workspace_id)
       VALUES ($1, $2, $3, $4, true, $5, $6, $7, $8)
       RETURNING *`,
      [name, platform, JSON.stringify(platformMetadata), JSON.stringify(encryptedCredentials), connectionStatus, portalInboxId, auth.accountId, auth.workspaceId ?? null],
    );

    logger.info({ channelId: result.rows[0].id, platform }, 'Channel created (native)');

    // Fire-and-forget webhook (channel.connected).
    void dispatchWebhook(
      (req.app.locals.pg as Pool),
      auth.accountId,
      auth.workspaceId ?? null,
      'channel.connected',
      { channelId: result.rows[0].id, name, platform },
    ).catch(() => {});

    res.status(201).json({ channel: mapChannel(result.rows[0]) });
  } catch (err) {
    logger.error({ err }, 'Failed to create channel');
    res.status(500).json({ error: 'Failed to create channel' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.patch('/:id', validate(updateChannelSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);

  try {
    const existing = await pg.query<ChannelRow>(
      'SELECT * FROM channels WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );

    if (existing.rows.length === 0) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    const { name, credentials, group } = req.body;
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [req.params.id, auth.accountId, auth.workspaceId ?? null];
    let paramIndex = 4;

    if (name !== undefined) {
      sets.push(`name = $${paramIndex++}`);
      values.push(name);
    }

    if (group !== undefined) {
      const groupName = group === null || group === '' ? null : String(group).slice(0, 60);
      const meta = { ...(existing.rows[0].platform_metadata ?? {}), group: groupName };
      sets.push(`platform_metadata = $${paramIndex++}`);
      values.push(JSON.stringify(meta));
    }
    const widgetConfig = (req.body as { widgetConfig?: Record<string, unknown> }).widgetConfig;
    if (widgetConfig !== undefined) {
      const meta = { ...(existing.rows[0].platform_metadata ?? {}), ...widgetConfig };
      sets.push(`platform_metadata = $${paramIndex++}`);
      values.push(JSON.stringify(meta));
    }
    const autoReply = (req.body as { autoReply?: { enabled: boolean; message: string } }).autoReply;
    if (autoReply !== undefined) {
      const meta = { ...(existing.rows[0].platform_metadata ?? {}), autoReply };
      sets.push(`platform_metadata = $${paramIndex++}`);
      values.push(JSON.stringify(meta));
    }

    if (credentials !== undefined) {
      // Merge semantics: the client sends only the changed keys (it cannot
      // decrypt the stored blob), so merge into the existing credentials
      // before re-encrypting. An empty-string value deletes the key.
      const existingCreds = decryptCredentials(existing.rows[0].credentials) as Record<string, unknown>;
      const merged: Record<string, unknown> = { ...existingCreds };
      for (const [k, v] of Object.entries(credentials as Record<string, unknown>)) {
        if (v === '' || v == null) delete merged[k];
        else merged[k] = v;
      }
      const encryptedCredentials = encryptCredentials(merged);
      sets.push(`credentials = $${paramIndex++}`);
      values.push(JSON.stringify(encryptedCredentials));

      // A credentials update re-validates the channel's connected flag.
      sets.push(`connection_status = 'connected'`);

      // LEGAL: credentials stored locally only.
    }

    const result = await pg.query<ChannelRow>(
      `UPDATE channels SET ${sets.join(', ')} WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3 RETURNING *`,
      values,
    );

    res.json({ channel: mapChannel(result.rows[0]) });
  } catch (err) {
    logger.error({ err }, 'Failed to update channel');
    res.status(500).json({ error: 'Failed to update channel' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);

  try {
    const existing = await pg.query<ChannelRow>(
      'SELECT * FROM channels WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );

    if (existing.rows.length === 0) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    // Mixpost parity: deleting an account removes the row (AccountDeleted
    // event, conversations stay). We hard-delete so removed tiles never
    // linger; conversations keep their history via channel_id SET NULL.
    // LEGAL: local row only, no external provider call.

    await pg.query(
      'DELETE FROM channels WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );

    // Fire-and-forget webhook (channel.deleted).
    void dispatchWebhook(
      (req.app.locals.pg as Pool),
      auth.accountId,
      auth.workspaceId ?? null,
      'channel.deleted',
      { channelId: existing.rows[0].id, name: existing.rows[0].name, platform: existing.rows[0].platform },
    ).catch(() => {});

    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to disconnect channel');
    res.status(500).json({ error: 'Failed to disconnect channel' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.post('/:id/reconnect', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);

  try {
    const existing = await pg.query<ChannelRow>(
      'SELECT * FROM channels WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );

    if (existing.rows.length === 0) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    // LEGAL: native reconnect - mark connected locally. Provider re-auth happens via credentials update.
    await pg.query(
      `UPDATE channels
       SET connection_status = 'connected', is_active = true, last_connected_at = NOW(), connection_error = NULL, updated_at = NOW()
       WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3`,
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );

    const updated = await pg.query<ChannelRow>(
      'SELECT * FROM channels WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );

    // Re-subscribe the FB Page to the app (idempotent): reconnects after a
    // token refresh / app change silently stop delivering webhooks when the
    // page subscription lapses — re-assert it on every reconnect.
    const row = updated.rows[0];
    if (row && (row.platform === 'facebook' || row.platform === 'instagram')) {
      try {
        const creds = decryptCredentials(row.credentials as Record<string, unknown>) as Record<string, string | undefined>;
        if (creds.pageId && creds.pageAccessToken) {
          if (creds.instagramLogin === 'true' || creds.connectionMethod === 'instagram_login') {
            const { subscribeInstagramAccountToApp } = await import('../services/instagramLogin');
            void subscribeInstagramAccountToApp(creds.pageId, creds.pageAccessToken);
          } else {
            const { subscribePageToApp } = await import('../services/metaWebhook');
            void subscribePageToApp(creds.pageId, creds.pageAccessToken);
          }
        }
      } catch (err) {
        logger.warn({ err }, 'Meta re-subscription on reconnect failed');
      }
    }

    res.json({ channel: mapChannel(row) });
  } catch (err) {
    logger.error({ err }, 'Failed to reconnect channel');
    res.status(500).json({ error: 'Failed to reconnect channel' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.get('/:id/health', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);

  try {
    const result = await pg.query<ChannelRow>(
      'SELECT * FROM channels WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    const channel = result.rows[0];

    // Email channels: run a REAL credential check so a wrong password shows
    // up here instead of a green light (found 2026-12-08: a staging channel
    // reported 'connected' while its IMAP/SMTP auth actually failed).
    if (channel.platform === 'email') {
      const creds = decryptCredentials(channel.credentials) as Record<string, string>;
      try {
        if (creds.refreshToken) {
          const { refreshTokenForChannel } = await import('../services/emailIngest');
          await refreshTokenForChannel(channel as never);
          res.json({ channelId: channel.id, connected: true, status: 'connected' });
        } else if (creds.imapPassword) {
          const { checkImapConnection } = await import('../services/imapIngest');
          const check = await checkImapConnection(channel as never);
          if (check.ok) {
            res.json({ channelId: channel.id, connected: true, status: 'connected' });
          } else {
            res.json({ channelId: channel.id, connected: false, status: 'auth_failed', error: check.error ?? 'IMAP authentication failed' });
          }
        } else {
          res.json({ channelId: channel.id, connected: false, status: 'missing_credentials', error: 'Email channel has no usable credentials' });
        }
      } catch (err: any) {
        res.json({ channelId: channel.id, connected: false, status: 'auth_failed', error: err.message ?? 'Email authentication failed' });
      }
      return;
    }

    // LEGAL: native health - connection_status is the source of truth.
    res.json({
      channelId: channel.id,
      connected: channel.connection_status === 'connected',
      status: channel.connection_status,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to check channel health');
    res.status(500).json({ error: 'Failed to check channel health' });
  }
});

// POST /sync/email — manually pull new Gmail mail into the inbox for this
// workspace's connected email channels (FR-3.2.5). Idempotent; the same
// message/thread never duplicates. The caller's req.db carries the RLS session
// GUCs, so the poll runs scoped to this workspace.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.post('/sync/email', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = req.db ?? (req.app.locals.pg as Pool);
    const since = req.query.since as string | undefined;
    const redis = req.app.locals.redis as { publish: (ch: string, msg: string) => Promise<unknown> } | undefined;
    const pool = req.app.locals.pg as Pool;
    const results = await pollWorkspaceEmailChannels(pg, {
      since,
      publish: redis ? (ch, msg) => redis.publish(ch, msg) : undefined,
      onInbound: (event) => {
        void recordOutreachReply(pool, event).catch((err) => logger.warn({ err }, 'Outreach reply hook failed'));
      },
    });
    const totals = results.reduce(
      (acc, r) => ({ newConversations: acc.newConversations + r.newConversations, newMessages: acc.newMessages + r.newMessages }),
      { newConversations: 0, newMessages: 0 },
    );
    res.json({ channels: results, ...totals });
  } catch (err: any) {
    logger.error({ err }, 'Failed to sync email channels');
    res.status(502).json({ error: err.message || 'Failed to sync email channels' });
  }
});

// ─── Messenger (Meta Graph) connect ─────────────────────────────────────────
// Owned-app OAuth for Messenger AND Instagram is served by the shared flow in
// routes/metaOAuth.ts (POST /api/channels/oauth/authorize, platform=facebook,
// plus the /callback). Manual page-token entry below validates the token against
// the Meta Graph API before accepting the channel.

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
channelsRouter.get('/platforms/list', async (_req: AuthenticatedRequest, res: Response) => {
  res.json({
    platforms: [
      {
        id: 'email',
        name: 'Email',
        description: 'Gmail via ConvoCX-owned OAuth (recommended) or generic IMAP/SMTP',
        icon: 'mail',
        oauth: true,
        oauthPlatform: 'email',
        fields: [
          { key: 'email', label: 'Email Address', type: 'email', required: true },
          { key: 'imapAddress', label: 'IMAP Server', type: 'text', required: true, placeholder: 'imap.gmail.com' },
          { key: 'imapPort', label: 'IMAP Port', type: 'number', required: true, default: '993' },
          { key: 'imapLogin', label: 'IMAP Username', type: 'text', required: true },
          { key: 'imapPassword', label: 'IMAP Password', type: 'password', required: true },
          { key: 'smtpAddress', label: 'SMTP Server', type: 'text', required: true, placeholder: 'smtp.gmail.com' },
          { key: 'smtpPort', label: 'SMTP Port', type: 'number', required: true, default: '587' },
          { key: 'smtpLogin', label: 'SMTP Username', type: 'text', required: true },
          { key: 'smtpPassword', label: 'SMTP Password', type: 'password', required: true },
        ],
      },
      {
        id: 'telegram',
        name: 'Telegram',
        description: 'Telegram Bot messages',
        icon: 'send',
        fields: [
          { key: 'botToken', label: 'Bot Token', type: 'password', required: true, placeholder: '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11' },
        ],
      },
      {
        id: 'facebook',
        name: 'Messenger',
        description: 'Messenger DMs + post comments',
        icon: 'facebook',
        fields: [
          { key: 'pageAccessToken', label: 'Page Access Token', type: 'password', required: true },
          { key: 'pageId', label: 'Page ID', type: 'text', required: true },
        ],
      },
      {
        id: 'instagram',
        name: 'Instagram',
        description: 'Instagram Direct Messages — via a linked Facebook Page or standalone Instagram Login',
        icon: 'instagram',
        fields: [
          { key: 'pageAccessToken', label: 'Facebook Page Access Token', type: 'password', required: true },
          { key: 'pageId', label: 'Facebook Page ID', type: 'text', required: true },
          { key: 'instagramPageId', label: 'Instagram Business Account ID', type: 'text', required: true },
        ],
      },
      {
        id: 'twitter',
        name: 'Twitter / X',
        description: 'Twitter Direct Messages',
        icon: 'twitter',
        fields: [
          { key: 'profileId', label: 'Twitter Profile ID', type: 'text', required: true },
          { key: 'twitterAppId', label: 'Twitter App ID (API Key)', type: 'text', required: true },
          { key: 'twitterAppSecret', label: 'Twitter App Secret (API Key Secret)', type: 'password', required: true },
          { key: 'accessToken', label: 'Access Token', type: 'password', required: true },
          { key: 'accessTokenSecret', label: 'Access Token Secret', type: 'password', required: true },
        ],
      },
      {
        id: 'whatsapp',
        name: 'WhatsApp',
        description: 'WhatsApp Business Cloud API (Meta Embedded Signup)',
        icon: 'whatsapp',
        oauth: true,
        oauthPlatform: 'whatsapp',
        fields: [
          { key: 'phoneNumber', label: 'Phone Number', type: 'text', required: true, placeholder: '+1234567890' },
          { key: 'phoneNumberId', label: 'Phone Number ID', type: 'text', required: true },
          { key: 'businessAccountId', label: 'Business Account ID', type: 'text', required: true },
          { key: 'accessToken', label: 'Access Token', type: 'password', required: true },
        ],
      },
      {
        id: 'tiktok',
        name: 'TikTok',
        description: 'TikTok Direct Messages',
        icon: 'tiktok',
        fields: [
          { key: 'tiktokBusinessAccountId', label: 'TikTok Business Account ID', type: 'text', required: true },
          { key: 'accessToken', label: 'Access Token', type: 'password', required: true },
        ],
      },
      {
        id: 'sms',
        name: 'SMS',
        description: 'SMS via Twilio',
        icon: 'message-square',
        fields: [
          { key: 'phoneNumber', label: 'Phone Number', type: 'text', required: true, placeholder: '+1234567890' },
          { key: 'twilioAccountSid', label: 'Twilio Account SID', type: 'text', required: true },
          { key: 'twilioAuthToken', label: 'Twilio Auth Token', type: 'password', required: true },
          { key: 'twilioPhoneNumber', label: 'Twilio Phone Number', type: 'text', required: true, placeholder: '+1234567890' },
        ],
      },
      {
        id: 'voice',
        name: 'Voice',
        description: 'Voice calls via Twilio',
        icon: 'phone',
        fields: [
          { key: 'phoneNumber', label: 'Phone Number', type: 'text', required: true, placeholder: '+1234567890' },
          { key: 'twilioAccountSid', label: 'Twilio Account SID', type: 'text', required: true },
          { key: 'twilioAuthToken', label: 'Twilio Auth Token', type: 'password', required: true },
          { key: 'twilioPhoneNumber', label: 'Twilio Phone Number', type: 'text', required: true, placeholder: '+1234567890' },
        ],
      },
      {
        id: 'website',
        name: 'Website',
        description: 'Live chat widget for your website',
        icon: 'globe',
        fields: [],
      },
      {
        id: 'linkedin',
        name: 'LinkedIn',
        description: 'LinkedIn profile + pages (matches Mixpost Linkedin + Linkedin Page)',
        icon: 'linkedin',
        fields: [
          { key: 'pageId', label: 'LinkedIn Page ID', type: 'text', required: true },
          { key: 'accessToken', label: 'Access Token', type: 'password', required: true },
        ],
      },
      {
        id: 'linkedin_page',
        name: 'LinkedIn Page',
        description: 'Dedicated LinkedIn Page connection (Mixpost parity)',
        icon: 'linkedin',
        fields: [
          { key: 'pageId', label: 'LinkedIn Page ID', type: 'text', required: true },
          { key: 'accessToken', label: 'Access Token', type: 'password', required: true },
        ],
      },
      {
        id: 'facebook_group',
        name: 'Facebook Group',
        description: 'Facebook Group (Mixpost AddFacebookGroup parity)',
        icon: 'facebook',
        fields: [],
      },
      {
        id: 'threads',
        name: 'Threads',
        description: 'Threads (Mixpost AddThreadsAccount parity)',
        icon: 'threads',
        fields: [],
      },
      {
        id: 'mastodon',
        name: 'Mastodon',
        description: 'Mastodon instance (Mixpost AddMastodonAccount parity)',
        icon: 'mastodon',
        fields: [],
      },
      {
        id: 'bluesky',
        name: 'Bluesky',
        description: 'Bluesky (borrowed from AllPost until native adapter lands)',
        icon: 'chat',
        fields: [],
      },
      {
        id: 'youtube',
        name: 'YouTube',
        description: 'YouTube (Mixpost AddYoutubeAccount parity — Google service)',
        icon: 'youtube',
        fields: [],
      },
      {
        id: 'pinterest',
        name: 'Pinterest',
        description: 'Pinterest (Mixpost AddPinterestAccount parity)',
        icon: 'pinterest',
        fields: [],
      },
    ],
  });
});
