import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { config } from '../config';
import { logger } from '../config/logger';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';
import type { Db } from '../services/conversations';
import {
  getWhatsAppEmbeddedConfig,
  validateWhatsAppWaba,
  validateWhatsAppPhoneNumber,
  listWhatsAppPhoneNumbers,
  listWhatsAppTemplates,
  createWhatsAppTemplate,
  deleteWhatsAppTemplate,
  isWhatsAppConfigured,
  initiateWhatsAppCall,
  whatsappCallAction,
} from '../services/whatsapp';
import { isChannelOAuthEnabled } from '../services/oauthSettings';
import { encryptCredentials, decryptCredentials } from '../utils/crypto';
import { upsertOAuthChannel } from '../services/channelUpsert';
// LEGAL: native channels only - external inbox provider removed.

// WhatsApp Meta Cloud API connect (PRD v6.1 FR-3.2.3, D4). ConvoCX owns the
// Meta app; customers connect a WhatsApp Business Account through Meta's
// Embedded Signup SDK, which runs client-side and hands back a system-user
// access token + WABA id. The frontend posts that result here and we validate
// against the Graph API, resolve the phone number, and store the channel
// natively (no external inbox).

export const whatsappOAuthRouter: Router = Router();

// GET /whatsapp/embedded/config — returns the SDK config the frontend needs to
// render Meta's Embedded Signup widget (app id + version). Mirrors
// gmailOAuth / metaOAuth status endpoints.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
whatsappOAuthRouter.get('/whatsapp/embedded/config', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
  const active = await isChannelOAuthEnabled(pg, 'whatsapp');
  const cfg = getWhatsAppEmbeddedConfig();
  res.json({
    platform: 'whatsapp',
    ...cfg,
    active,
    configured: Boolean(cfg.configured) && active,
    ...(!active ? { note: 'WhatsApp OAuth has been disabled by the platform admin (Services → OAuth provider active toggle).' } : {}),
  });
});

// POST /whatsapp/embedded/connect — accepts the Embedded Signup result and
// provisions the WhatsApp channel. The SDK returns wabaId + systemUserAccessToken
// (and optionally phoneNumberId/phoneNumber already resolved client-side). If the
// phone number isn't provided, we resolve it from the WABA's phone_numbers edge.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
whatsappOAuthRouter.post('/whatsapp/embedded/connect', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
    if (!(await isChannelOAuthEnabled(pg, 'whatsapp'))) {
      res.status(403).json({
        error: 'WhatsApp OAuth has been disabled by the platform admin (Services → OAuth provider active toggle).',
        code: 'OAUTH_DISABLED',
      });
      return;
    }
    if (!isWhatsAppConfigured()) {
      res.status(503).json({
        error: 'WhatsApp Embedded Signup is not configured. FACEBOOK_APP_ID / FACEBOOK_APP_SECRET must be set.',
        code: 'WHATSAPP_NOT_CONFIGURED',
      });
      return;
    }

    const auth = req.auth!;
    const {
      wabaId,
      systemUserAccessToken,
      phoneNumberId,
      phoneNumber,
      businessName,
      channelName,
    } = req.body as {
      wabaId?: string;
      systemUserAccessToken?: string;
      phoneNumberId?: string;
      phoneNumber?: string;
      businessName?: string;
      channelName?: string;
    };

    // WABA id: the popup session provides it. When only the phone number id
    // is known (manual finish), there is NO Graph edge from a phone number
    // back to its WABA (the whatsapp_business_account field does not exist),
    // so connect PNID-only: validate the number itself and store wabaId as
    // '' — sends/webhooks key off phoneNumberId; template listing (which
    // needs the WABA) degrades gracefully until the WABA id is supplied.
    const wabaIdResolved = wabaId ?? '';
    let pnVerifiedName: string | undefined;
    if (!wabaIdResolved && phoneNumberId) {
      try {
        const token = systemUserAccessToken || process.env.WHATSAPP_SYSTEM_USER_TOKEN || '';
        const pnRes = await fetch(`https://graph.facebook.com/${config.meta.apiVersion}/${phoneNumberId}?fields=display_phone_number,verified_name,status,platform_type&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(15_000) });
        const json = (await pnRes.json().catch(() => ({}))) as { display_phone_number?: string; verified_name?: string; status?: string; error?: { message?: string } };
        if (json.error?.message) {
          res.status(422).json({ error: `Phone number lookup failed: ${json.error.message}`, code: 'WHATSAPP_PHONE_INVALID' });
          return;
        }
        pnVerifiedName = json.verified_name;
        if (!phoneNumber && json.display_phone_number) {
          (req.body as { phoneNumber?: string }).phoneNumber = json.display_phone_number;
        }
      } catch {
        // network hiccup — fall through; phone validation below also probes
      }
    }
    if (!wabaIdResolved && !phoneNumberId) {
      res.status(422).json({ error: 'wabaId or phoneNumberId is required' });
      return;
    }
    // Token: the popup session flow omits it — the backend holds a system
    // user token (WHATSAPP_SYSTEM_USER_TOKEN) so the browser never pastes one.
    const systemToken = systemUserAccessToken || process.env.WHATSAPP_SYSTEM_USER_TOKEN || '';
    if (!systemToken) {
      res.status(422).json({ error: 'No WhatsApp system user token configured (WHATSAPP_SYSTEM_USER_TOKEN) and none supplied', code: 'WHATSAPP_TOKEN_MISSING' });
      return;
    }

    // Validate the WABA token against the Graph API (hard-fail on definitive
    // rejection; proceed on network failure and store the channel as
    // unverified for the user to retry via reconnect). PNID-only connects
    // skip this — the phone-number probe above is the validation.
    const waba = wabaIdResolved
      ? await validateWhatsAppWaba(wabaIdResolved, systemToken)
      : { valid: true, reachable: true, name: pnVerifiedName ?? '', id: '' };
    if (!waba.valid && waba.reachable) {
      res.status(422).json({ error: waba.error || 'WABA token is invalid', code: 'WHATSAPP_WABA_INVALID' });
      return;
    }

    // Resolve the phone number (id) from the WABA when not provided.
    let resolvedPhoneNumberId = phoneNumberId;
    let resolvedPhoneNumber = phoneNumber;
    if (!resolvedPhoneNumberId) {
      const numbers = await listWhatsAppPhoneNumbers(wabaIdResolved, systemToken);
      if (numbers.length === 0) {
        res.status(422).json({ error: 'No WhatsApp phone number is attached to this WABA. Add one in Meta Business Manager first.' });
        return;
      }
      resolvedPhoneNumberId = numbers[0].id;
      resolvedPhoneNumber = resolvedPhoneNumber || numbers[0].displayPhoneNumber;
    }

    // Validate the phone number id pair when provided explicitly.
    if (phoneNumberId && phoneNumberId === resolvedPhoneNumberId) {
      const validation = await validateWhatsAppPhoneNumber(resolvedPhoneNumberId, systemToken);
      if (!validation.valid && validation.reachable) {
        res.status(422).json({ error: validation.error || 'Phone number is invalid', code: 'WHATSAPP_PHONE_INVALID' });
        return;
      }
      resolvedPhoneNumber = resolvedPhoneNumber || validation.phoneNumber;
    }

    const credentials: Record<string, string> = {
      accessToken: systemToken,
      phoneNumberId: resolvedPhoneNumberId ?? '',
      phoneNumber: resolvedPhoneNumber || '',
      businessAccountId: wabaIdResolved,
      displayPhoneNumber: resolvedPhoneNumber || '',
      wabaId: wabaIdResolved,
      businessName: businessName || waba.name || '',
    };

    const name = channelName || `WhatsApp — ${businessName || waba.name || resolvedPhoneNumber || wabaIdResolved}`;

    const encryptedCredentials = encryptCredentials(credentials);

    // authMiddleware has already attached a dedicated RLS-scoped client (req.db)
    // with app.workspace_id / app.user_id GUCs set for this request; reuse it
    // directly so channel writes are visible to the tenant and never leak.
    const client = req.db ?? (req.app.locals.pg as Pool);
    await upsertOAuthChannel({
      client,
      accountId: auth.accountId,
      workspaceId: auth.workspaceId,
      platform: 'whatsapp',
      name,
      metadata: {
        oauth: true,
        embedded: true,
        platform: 'whatsapp',
        wabaId,
        businessName: businessName || waba.name,
        phoneNumber: resolvedPhoneNumber,
        phoneNumberId: resolvedPhoneNumberId,
      },
      encryptedCredentials,
      identityKey: 'phoneNumberId',
    });

    // LEGAL: native-only channels. No external inbox provisioning.

    logger.info({ accountId: auth.accountId, platform: 'whatsapp' }, 'WhatsApp Embedded Signup connect completed');
    res.status(201).json({ connected: true, platform: 'whatsapp', name });
  } catch (err: any) {
    logger.error({ err }, 'WhatsApp Embedded Signup connect failed');
    res.status(500).json({ error: err.message || 'Failed to connect WhatsApp channel' });
  }
});

async function whatsappChannelCreds(req: AuthenticatedRequest, res: Response, channelId: string) {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const auth = req.auth!;
  const channelResult = await pg.query<{ credentials: Record<string, unknown>; platform_metadata: Record<string, unknown> }>(
    'SELECT credentials, platform_metadata FROM channels WHERE id = $1 AND account_id = $2 AND workspace_id = $3',
    [channelId, auth.accountId, auth.workspaceId ?? null],
  );
  if (channelResult.rows.length === 0) {
    res.status(404).json({ error: 'Channel not found' });
    return null;
  }
  const creds = decryptCredentials(channelResult.rows[0].credentials) as Record<string, string>;
  if (!creds.phoneNumberId || !creds.accessToken) {
    res.status(400).json({ error: 'Channel is missing WhatsApp credentials (phone number id / access token)' });
    return null;
  }
  return { pg, creds, auth };
}

// POST /whatsapp/:channelId/calls — initiate an outbound voice call.
// Requires Meta's WhatsApp Calling permission on the app/WABA; Graph errors
// surface honestly. When conversationId is given, an outbound call message
// is recorded in the thread.
async function voiceFeatureGate(req: AuthenticatedRequest, res: Response): Promise<boolean> {
  const limits = await getPlanLimits(req.app.locals.pg as Pool, req.auth!.plan.tier, req.auth!.accountId);
  // WhatsApp calling is billed as its own plan feature/add-on (separate from
  // inbox video calls gated by `voice_calls`). Super admins enable
  // `whatsapp_calls` per plan or via a workspace feature override.
  if (hasPlanFeature(limits, 'whatsapp_calls')) return true;
  res.status(402).json({
    error: "WhatsApp calling is a separate plan add-on and isn't included in this workspace's current plan. Ask your admin to enable it (Enterprise → Plans / workspace override) or upgrade.",
    code: 'FEATURE_NOT_INCLUDED', feature: 'whatsapp_calls',
  });
  return false;
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
whatsappOAuthRouter.post('/whatsapp/:channelId/calls', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  if (!(await voiceFeatureGate(req, res))) return;
  try {
    const found = await whatsappChannelCreds(req, res, req.params.channelId);
    if (!found) return;
    const { pg, creds, auth } = found;
    const { to, conversationId } = req.body as { to?: string; conversationId?: string };
    if (!to?.trim()) {
      res.status(422).json({ error: 'A recipient WhatsApp number (wa_id) is required to place a call' });
      return;
    }
    const result = await initiateWhatsAppCall(creds.phoneNumberId, creds.accessToken, to.trim());
    if (result.error) {
      res.status(502).json({ error: result.error, code: 'WHATSAPP_CALL_FAILED' });
      return;
    }
    let messageId: string | null = null;
    if (conversationId) {
      const inserted = await pg.query<{ id: string }>(
        `INSERT INTO messages (conversation_id, external_id, direction, body, metadata, sender_data, workspace_id, delivered_at)
         VALUES ($1, $2, 'outbound', '📞 Outgoing voice call', $3, $4, $5, NOW()) RETURNING id`,
        [
          conversationId,
          result.callId ? `call:${result.callId}` : null,
          JSON.stringify({ call: { callId: result.callId ?? null, status: 'initiating', direction: 'business_initiated', from: to.trim() } }),
          JSON.stringify({ name: 'Agent', type: 'agent' }),
          auth.workspaceId ?? null,
        ],
      );
      messageId = inserted.rows[0]?.id ?? null;
      await pg.query('UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1', [conversationId]);
    }
    res.status(201).json({ callId: result.callId ?? null, messageId });
  } catch (err: any) {
    logger.error({ err }, 'WhatsApp call initiation failed');
    res.status(502).json({ error: err instanceof Error ? err.message : 'WhatsApp call initiation failed', code: 'WHATSAPP_CALL_FAILED' });
  }
});

// POST /whatsapp/:channelId/calls/action — answer/reject/mute/unmute/terminate.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
whatsappOAuthRouter.post('/whatsapp/:channelId/calls/action', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  if (!(await voiceFeatureGate(req, res))) return;
  try {
    const found = await whatsappChannelCreds(req, res, req.params.channelId);
    if (!found) return;
    const { pg, creds } = found;
    const { callId, action } = req.body as { callId?: string; action?: string };
    const VALID = ['answer', 'reject', 'mute', 'unmute', 'terminate'];
    if (!callId || !action || !VALID.includes(action)) {
      res.status(422).json({ error: `callId and action (${VALID.join(' | ')}) are required` });
      return;
    }
    const result = await whatsappCallAction(creds.phoneNumberId, creds.accessToken, callId, action as 'answer' | 'reject' | 'mute' | 'unmute' | 'terminate');
    if (!result.ok) {
      res.status(502).json({ error: result.error, code: 'WHATSAPP_CALL_ACTION_FAILED' });
      return;
    }
    // Reflect the new state on the local call message (best-effort).
    const statusMap: Record<string, string> = { answer: 'ongoing', reject: 'rejected', terminate: 'ended' };
    const newStatus = statusMap[action];
    if (newStatus) {
      await pg.query(
        `UPDATE messages
         SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{call,status}', to_jsonb($2::text)),
             body = $3
         WHERE external_id = $4 AND metadata->'call'->>'callId' = $5`,
        [
          null as unknown as string,
          newStatus,
          action === 'answer' ? '📞 Voice call in progress' : action === 'reject' ? '📞 Voice call rejected' : '📞 Voice call ended',
          `call:${callId}`,
          callId,
        ],
      ).catch(() => undefined);
    }
    res.json({ ok: true, callId, action });
  } catch (err: any) {
    logger.error({ err }, 'WhatsApp call action failed');
    res.status(502).json({ error: err instanceof Error ? err.message : 'WhatsApp call action failed', code: 'WHATSAPP_CALL_ACTION_FAILED' });
  }
});

// GET /whatsapp/:channelId/templates — list message templates for a connected
// WhatsApp channel (FR-3.2.3 templates). Templates are the only message type
// permitted outside the 24h window.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
whatsappOAuthRouter.get('/whatsapp/:channelId/templates', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const auth = req.auth!;
    const pg: Db = req.db ?? (req.app.locals.pg as Pool);
    const channelResult = await pg.query<{ credentials: Record<string, unknown>; platform_metadata: Record<string, unknown> }>(
      'SELECT credentials, platform_metadata FROM channels WHERE id = $1 AND account_id = $2 AND workspace_id = $3',
      [req.params.channelId, auth.accountId, auth.workspaceId ?? null],
    );
    if (channelResult.rows.length === 0) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    const creds = decryptCredentials(channelResult.rows[0].credentials) as Record<string, string>;
    const wabaId = creds.wabaId || creds.businessAccountId || (channelResult.rows[0].platform_metadata?.wabaId as string | undefined);
    if (!wabaId || !creds.accessToken) {
      res.status(400).json({ error: 'Channel is missing WABA credentials' });
      return;
    }

    const templates = await listWhatsAppTemplates(wabaId, creds.accessToken, { status: req.query.status as string | undefined });
    res.json({ templates });
  } catch (err: any) {
    logger.error({ err }, 'Failed to list WhatsApp templates');
    res.status(502).json({ error: err.message || 'Failed to list WhatsApp templates' });
  }
});

// POST /whatsapp/:channelId/templates — create a template on the connected
// WABA. Meta reviews it; approval status shows up in GET templates (PENDING →
// APPROVED/REJECTED), so the UI can show it without visiting Meta developers.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
whatsappOAuthRouter.post('/whatsapp/:channelId/templates', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const auth = req.auth!;
    const pg: Db = req.db ?? (req.app.locals.pg as Pool);
    const channelResult = await pg.query<{ credentials: Record<string, unknown>; platform_metadata: Record<string, unknown> }>(
      'SELECT credentials, platform_metadata FROM channels WHERE id = $1 AND account_id = $2 AND workspace_id = $3',
      [req.params.channelId, auth.accountId, auth.workspaceId ?? null],
    );
    if (channelResult.rows.length === 0) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    const creds = decryptCredentials(channelResult.rows[0].credentials) as Record<string, string>;
    const wabaId = creds.wabaId || creds.businessAccountId || (channelResult.rows[0].platform_metadata?.wabaId as string | undefined);
    if (!wabaId || !creds.accessToken) {
      res.status(400).json({ error: 'Channel is missing WABA credentials' });
      return;
    }
    const { name, category = 'UTILITY', language = 'en_US', body, header, footer, example } = req.body as {
      name?: string; category?: string; language?: string; body?: string; header?: string; footer?: string; example?: string;
    };
    if (!name || !body) {
      res.status(422).json({ error: 'Template name and body are required' });
      return;
    }
    const template = await createWhatsAppTemplate(wabaId, creds.accessToken, {
      name: name.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
      category,
      language,
      bodyText: body,
      headerText: header,
      footerText: footer,
      exampleText: example,
    });
    res.status(201).json({ template });
  } catch (err: any) {
    logger.error({ err }, 'Failed to create WhatsApp template');
    res.status(502).json({ error: err.message || 'Failed to create WhatsApp template' });
  }
});

// DELETE /whatsapp/:channelId/templates/:name — delete a template on the WABA.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
whatsappOAuthRouter.delete('/whatsapp/:channelId/templates/:name', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const auth = req.auth!;
    const pg: Db = req.db ?? (req.app.locals.pg as Pool);
    const channelResult = await pg.query<{ credentials: Record<string, unknown>; platform_metadata: Record<string, unknown> }>(
      'SELECT credentials, platform_metadata FROM channels WHERE id = $1 AND account_id = $2 AND workspace_id = $3',
      [req.params.channelId, auth.accountId, auth.workspaceId ?? null],
    );
    if (channelResult.rows.length === 0) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    const creds = decryptCredentials(channelResult.rows[0].credentials) as Record<string, string>;
    const wabaId = creds.wabaId || creds.businessAccountId || (channelResult.rows[0].platform_metadata?.wabaId as string | undefined);
    if (!wabaId || !creds.accessToken) {
      res.status(400).json({ error: 'Channel is missing WABA credentials' });
      return;
    }
    const result = await deleteWhatsAppTemplate(wabaId, creds.accessToken, req.params.name);
    res.json(result);
  } catch (err: any) {
    logger.error({ err }, 'Failed to delete WhatsApp template');
    res.status(502).json({ error: err.message || 'Failed to delete WhatsApp template' });
  }
});