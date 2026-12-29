/**
 * Business phone / call QA routes.
 *
 * Management API (`/api/phone`): numbers, dashboard, call log/detail,
 * outbound calls, cold transfer, recording upload/playback, transcripts,
 * AI summaries, QA scorecards and reviews.
 *
 * Public provider webhooks (`/api/phone/webhooks`): Twilio-compatible voice,
 * status, recording and transcription callbacks. Twilio signature validation
 * is enforced when TWILIO_AUTH_TOKEN is configured.
 */
import { Router, Request, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { moduleGate } from '../services/workspaceModules';
import { AuthenticatedRequest } from '../middleware/types';
import { validate } from '../validation';
import { logger } from '../config/logger';
import { putAttachment, getAttachment, objectStoreConfigured } from '../services/objectStore';
import {
  getTwilioConfig,
  telephonyProviderStatus,
  normalizePhoneNumber,
  twilioVoiceTwiml,
  twilioOutboundBridgeTwiml,
  createTwilioOutboundCall,
  redirectTwilioCall,
  fetchTwilioRecording,
  escapeXml,
  validateTwilioSignature,
} from '../services/telephony';
import { saveCallTranscript, summarizeCall, transcribeCallFromRecording } from '../services/callAi';
import { aiReviewCall } from '../services/callQaAi';
import { canManagePhone, canReviewQa } from '../services/rbac';
import { writeAuditLog } from '../services/auditLog';
import { purgeExpiredPhoneData, getPhoneRetentionDays } from '../services/phoneRetention';
import { describeIntegrationEvent } from '../services/integrationRecords';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';
import {
  loadRealtimeKitConfig,
  realtimeKitConfigured,
  createRealtimeKitMeeting,
  addRealtimeKitParticipant,
} from '../services/realtimeKit';

export const phoneWebhooksRouter: Router = Router();
export const phoneRouter: Router = Router();

function safeRows<T = Record<string, unknown>>(result: unknown): T[] {
  const rows = (result as { rows?: unknown } | null | undefined)?.rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

const DEFAULT_SCORECARD_CRITERIA = [
  { key: 'opening', label: 'Professional opening', max: 20, guidance: 'Greets the caller, gives their name or team and asks how they can help.' },
  { key: 'listening', label: 'Listening & empathy', max: 20, guidance: 'Acknowledges the issue, confirms details and shows empathy without interrupting.' },
  { key: 'resolution', label: 'Issue resolution', max: 25, guidance: 'Takes ownership, solves the issue or agrees a clear specific follow-up.' },
  { key: 'accuracy', label: 'Accuracy & compliance', max: 20, guidance: 'Gives accurate information, avoids risky promises and follows company policy.' },
  { key: 'closing', label: 'Clear next steps / closing', max: 15, guidance: 'Summarises the outcome, confirms next steps and closes politely.' },
];

function requestOrigin(req: Request): string {
  let proto = String(req.headers['x-forwarded-proto'] ?? req.protocol ?? 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] ?? req.get('host') ?? 'localhost').split(',')[0].trim();
  // Behind Traefik/Cloudflare the hop to Express can be plain HTTP; public
  // provider webhooks must always be HTTPS outside local development.
  if (proto !== 'https' && !/^(localhost|127\.0\.0\.1)(:|$)/.test(host)) proto = 'https';
  return `${proto}://${host}`;
}

function baseWebhookUrl(req: Request): string {
  return `${requestOrigin(req)}/api/phone/webhooks/twilio`;
}

function webhookUrls(req: Request): Record<string, string> {
  const base = baseWebhookUrl(req);
  return {
    voice: `${base}/voice`,
    status: `${base}/status`,
    recording: `${base}/recording`,
    transcription: `${base}/transcription`,
  };
}

function mapTwilioStatus(statusRaw: unknown): string {
  const s = String(statusRaw ?? '').toLowerCase();
  if (s === 'completed') return 'completed';
  if (s === 'in-progress' || s === 'answered') return 'in_progress';
  if (s === 'ringing' || s === 'initiated') return 'ringing';
  if (s === 'busy' || s === 'no-answer' || s === 'canceled') return 'missed';
  if (s === 'failed') return 'failed';
  return s || 'ringing';
}

async function resolveContactForPhone(
  pg: Pool,
  accountId: string,
  workspaceId: string | null,
  rawPhone: string,
): Promise<string | null> {
  const phone = normalizePhoneNumber(rawPhone);
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  try {
    const existing = await pg.query<{ id: string }>(
      `SELECT id FROM contacts
       WHERE (account_id = $1 OR (account_id IS NULL AND workspace_id IS NOT DISTINCT FROM $3::uuid))
         AND regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $2
       LIMIT 1`,
      [accountId, digits, workspaceId],
    );
    if (existing.rows[0]) return existing.rows[0].id;
    const inserted = await pg.query<{ id: string }>(
      `INSERT INTO contacts (account_id, workspace_id, name, phone, lifecycle_stage, lead_source)
       VALUES ($1, $2, $3, $4, 'lead', 'Phone call') RETURNING id`,
      [accountId, workspaceId, phone, phone],
    );
    return inserted.rows[0]?.id ?? null;
  } catch (err) {
    logger.warn({ err }, 'Could not resolve contact for phone call');
    return null;
  }
}

async function ensureDefaultScorecard(pg: Pool, accountId: string, workspaceId: string | null): Promise<void> {
  try {
    const existing = await pg.query<{ id: string }>(
      `SELECT id FROM qa_scorecards
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND active = TRUE LIMIT 1`,
      [accountId, workspaceId],
    );
    if (existing.rows[0]) return;
    await pg.query(
      `INSERT INTO qa_scorecards (account_id, workspace_id, name, description, criteria)
       VALUES ($1, $2, 'Support Call Quality', 'Default call QA scorecard — opening, empathy, resolution, accuracy and closing.', $3::jsonb)`,
      [accountId, workspaceId, JSON.stringify(DEFAULT_SCORECARD_CRITERIA)],
    );
  } catch (err) {
    logger.warn({ err }, 'Failed to ensure default QA scorecard');
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Public provider webhooks
// ─────────────────────────────────────────────────────────────────────────

function webhookSignatureOk(req: Request): boolean {
  const signature = typeof req.headers['x-twilio-signature'] === 'string'
    ? req.headers['x-twilio-signature'] : undefined;
  const url = `${requestOrigin(req)}${req.originalUrl}`;
  const params = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  return validateTwilioSignature(url, params, signature);
}

// POST /api/phone/webhooks/twilio/voice — inbound call TwiML + call log.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneWebhooksRouter.post('/twilio/voice', async (req: Request, res: Response) => {
  if (!webhookSignatureOk(req)) {
    res.status(403).type('text/xml').send('<Response><Reject/></Response>');
    return;
  }
  const pg = req.app.locals.pg as Pool;
  const body = (req.body ?? {}) as Record<string, string>;
  const from = normalizePhoneNumber(body.From || '');
  const to = normalizePhoneNumber(body.To || '');
  const callSid = String(body.CallSid ?? '').trim();
  try {
    const numberRes = await pg.query<{
      id: string; account_id: string; workspace_id: string | null; phone_number: string;
      forwarding_to: string | null; config: Record<string, unknown> | null;
    }>(
      `SELECT id, account_id, workspace_id, phone_number, forwarding_to, config
       FROM phone_numbers
       WHERE status = 'active' AND regexp_replace(phone_number, '\\D', '', 'g') = regexp_replace($1, '\\D', '', 'g')
       LIMIT 1`,
      [to],
    );
    const number = numberRes.rows[0];
    if (!number) {
      res.status(404).type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response><Reject/></Response>');
      return;
    }
    const existing = callSid
      ? await pg.query<{ id: string }>(
          `SELECT id FROM calls WHERE provider = 'twilio' AND provider_call_id = $1 LIMIT 1`,
          [callSid],
        )
      : { rows: [] as Array<{ id: string }> };
    let callId = existing.rows[0]?.id ?? '';
    if (!callId) {
      const contactId = await resolveContactForPhone(pg, number.account_id, number.workspace_id, from);
      const status = mapTwilioStatus(body.CallStatus || 'ringing');
      const inserted = await pg.query<{ id: string }>(
        `INSERT INTO calls (
           account_id, workspace_id, phone_number_id, provider, provider_call_id, direction,
           from_number, to_number, contact_id, status, voicemail, metadata
         ) VALUES ($1, $2, $3, 'twilio', $4, 'inbound', $5, $6, $7::uuid, $8, $9, $10::jsonb)
         RETURNING id`,
        [
          number.account_id, number.workspace_id, number.id, callSid || null,
          from || null, to || null, contactId, status, !number.forwarding_to,
          JSON.stringify({ provider: 'twilio', queueName: number.config && typeof number.config.queueName === 'string' ? number.config.queueName : 'Main line' }),
        ],
      );
      callId = inserted.rows[0]?.id ?? '';
    } else if (body.CallStatus) {
      await pg.query(
        'UPDATE calls SET status = $2, updated_at = NOW() WHERE id = $1::uuid',
        [callId, mapTwilioStatus(body.CallStatus)],
      );
    }
    const config = (number.config ?? {}) as Record<string, unknown>;
    const twiml = twilioVoiceTwiml({
      baseUrl: baseWebhookUrl(req),
      callId,
      forwardingTo: number.forwarding_to,
      voicemailGreeting: typeof config.voicemailGreeting === 'string' ? config.voicemailGreeting : undefined,
    });
    res.status(200).type('text/xml').send(twiml);
  } catch (err) {
    logger.error({ err }, 'Twilio inbound voice webhook failed');
    res.status(500).type('text/xml').send('<Response><Say>We could not connect your call. Please try again.</Say></Response>');
  }
});

// POST /api/phone/webhooks/twilio/outbound-bridge — TwiML for outbound bridge.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneWebhooksRouter.post('/twilio/outbound-bridge', async (req: Request, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const params = { ...(req.query as Record<string, unknown>), ...((req.body ?? {}) as Record<string, unknown>) };
  const callId = typeof params.callId === 'string' ? params.callId : '';
  try {
    const callRes = await pg.query<{ id: string; phone_number_id: string | null; to_number: string | null; workspace_id: string | null }>(
      'SELECT id, phone_number_id, to_number, workspace_id FROM calls WHERE id = $1::uuid LIMIT 1',
      [callId],
    );
    const call = callRes.rows[0];
    if (!call || !call.phone_number_id) {
      res.status(404).type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response><Say>Call not found.</Say><Hangup/></Response>');
      return;
    }
    const numRes = await pg.query<{ phone_number: string; forwarding_to: string | null }>(
      'SELECT phone_number, forwarding_to FROM phone_numbers WHERE id = $1::uuid LIMIT 1',
      [call.phone_number_id],
    );
    const number = numRes.rows[0];
    if (!number?.forwarding_to) {
      res.status(200).type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response><Say>No forwarding phone is configured for this number.</Say><Hangup/></Response>');
      return;
    }
    const twiml = twilioOutboundBridgeTwiml({
      baseUrl: baseWebhookUrl(req),
      callId: call.id,
      callerId: number.phone_number,
      bridgeTo: number.forwarding_to,
    });
    res.status(200).type('text/xml').send(twiml);
  } catch (err) {
    logger.error({ err }, 'Twilio outbound bridge webhook failed');
    res.status(500).type('text/xml').send('<Response><Say>Call failed.</Say></Response>');
  }
});

// POST /api/phone/webhooks/twilio/status — call lifecycle callback.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneWebhooksRouter.post('/twilio/status', async (req: Request, res: Response) => {
  if (!webhookSignatureOk(req)) {
    res.status(403).json({ error: 'Invalid Twilio signature' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  const body = (req.body ?? {}) as Record<string, string>;
  const callSid = String(body.CallSid ?? '').trim();
  if (!callSid) { res.json({ ok: true }); return; }
  try {
    const status = mapTwilioStatus(body.CallStatus);
    const duration = Math.max(0, parseInt(String(body.CallDuration ?? '0'), 10) || 0);
    const ended = ['completed', 'missed', 'failed'].includes(status);
    await pg.query(
      `UPDATE calls SET
         status = $2::varchar,
         answered_at = CASE WHEN $2::varchar = 'in_progress' THEN COALESCE(answered_at, NOW()) ELSE answered_at END,
         ended_at = CASE WHEN $3::boolean THEN COALESCE(ended_at, NOW()) ELSE ended_at END,
         duration_seconds = GREATEST(duration_seconds, $4::int),
         talk_seconds = GREATEST(talk_seconds, $4::int),
         updated_at = NOW()
       WHERE provider = 'twilio' AND provider_call_id = $1`,
      [callSid, status, ended, duration],
    );
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, 'Twilio status callback failed');
    res.status(500).json({ error: 'Failed to update call' });
  }
});

// POST /api/phone/webhooks/twilio/recording — recording completed callback.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneWebhooksRouter.post('/twilio/recording', async (req: Request, res: Response) => {
  if (!webhookSignatureOk(req)) {
    res.status(403).json({ error: 'Invalid Twilio signature' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  const body = (req.body ?? {}) as Record<string, string>;
  const callSid = String(body.CallSid ?? '').trim();
  const recSid = String(body.RecordingSid ?? '').trim();
  const recUrl = String(body.RecordingUrl ?? '').trim();
  const callIdQuery = typeof req.query.callId === 'string' ? req.query.callId : '';
  if (!recSid && !recUrl) { res.json({ ok: true }); return; }
  try {
    let callRes: { rows: Array<{ id: string; account_id: string; workspace_id: string | null }> };
    if (callIdQuery) {
      callRes = await pg.query('SELECT id, account_id, workspace_id FROM calls WHERE id = $1::uuid LIMIT 1', [callIdQuery]);
    } else {
      callRes = await pg.query(
        `SELECT id, account_id, workspace_id FROM calls WHERE provider = 'twilio' AND provider_call_id = $1 LIMIT 1`,
        [callSid],
      );
    }
    const call = callRes.rows[0];
    if (!call) { res.json({ ok: true }); return; }
    const duration = Math.max(0, parseInt(String(body.RecordingDuration ?? '0'), 10) || 0);
    await pg.query(
      `INSERT INTO call_recordings (
         call_id, account_id, workspace_id, provider, provider_recording_id, url, mime_type, duration_seconds, status
       ) VALUES ($1::uuid, $2, $3, 'twilio', $4, $5, 'audio/mpeg', $6, $7)
       ON CONFLICT (provider, provider_recording_id) WHERE provider_recording_id IS NOT NULL
       DO UPDATE SET url = EXCLUDED.url, duration_seconds = EXCLUDED.duration_seconds, status = EXCLUDED.status`,
      [call.id, call.account_id, call.workspace_id, recSid || null, recUrl || null, duration || null, String(body.RecordingStatus ?? 'completed') === 'completed' ? 'ready' : 'processing'],
    );
    await pg.query(
      `UPDATE calls SET recording_available = TRUE, voicemail = voicemail OR $2::boolean, updated_at = NOW() WHERE id = $1::uuid`,
      [call.id, Boolean(body.voicemail)],
    );
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, 'Twilio recording callback failed');
    res.status(500).json({ error: 'Failed to store recording' });
  }
});

// POST /api/phone/webhooks/twilio/transcription — provider transcript callback.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneWebhooksRouter.post('/twilio/transcription', async (req: Request, res: Response) => {
  if (!webhookSignatureOk(req)) {
    res.status(403).json({ error: 'Invalid Twilio signature' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  const body = (req.body ?? {}) as Record<string, string>;
  const callSid = String(body.CallSid ?? '').trim();
  const text = String(body.TranscriptionText ?? '').trim();
  if (!callSid || !text) { res.json({ ok: true }); return; }
  try {
    const callRes = await pg.query<{
      id: string; account_id: string; workspace_id: string | null; contact_id: string | null;
      agent_id: string | null; direction: string; status: string; from_number: string | null; to_number: string | null;
      started_at: string | null; ended_at: string | null; duration_seconds: number; talk_seconds: number;
      voicemail: boolean; recording_available: boolean; disposition: string | null; notes: string | null;
    }>(
      `SELECT id, account_id, workspace_id, contact_id, agent_id, direction, status, from_number, to_number,
              started_at, ended_at, duration_seconds, talk_seconds, voicemail, recording_available, disposition, notes
       FROM calls WHERE provider = 'twilio' AND provider_call_id = $1 LIMIT 1`,
      [callSid],
    );
    const call = callRes.rows[0];
    if (!call) { res.json({ ok: true }); return; }
    await saveCallTranscript(pg, call, { transcript: text, provider: 'twilio' });
    await summarizeCall(pg, { accountId: call.account_id, workspaceId: call.workspace_id, callId: call.id });
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, 'Twilio transcription callback failed');
    res.status(500).json({ error: 'Failed to store transcript' });
  }
});

// ─────────────────────────────────────────────────────────────────────────
// Authed management API
// ─────────────────────────────────────────────────────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.use(authMiddleware(true));
phoneRouter.use(moduleGate('phone'));

const numberCreateSchema = z.object({
  provider: z.enum(['twilio', 'telnyx', 'plivo', 'vonage', 'manual']).optional(),
  phoneNumber: z.string().min(3).max(50),
  friendlyName: z.string().max(160).nullable().optional(),
  forwardingTo: z.string().max(50).nullable().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

const numberPatchSchema = z.object({
  friendlyName: z.string().max(160).nullable().optional(),
  forwardingTo: z.string().max(50).nullable().optional(),
  status: z.enum(['active', 'disabled']).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

// GET /api/phone/numbers
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/numbers', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query(
      `SELECT * FROM phone_numbers
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       ORDER BY created_at ASC`,
      [req.auth!.accountId, req.auth!.workspaceId ?? null],
    );
    res.json({ numbers: rows.map((row) => ({ ...row, webhookUrls: webhookUrls(req) })), provider: telephonyProviderStatus() });
  } catch (err) {
    logger.error({ err }, 'Failed to list phone numbers');
    res.status(500).json({ error: 'Failed to list phone numbers' });
  }
});

// POST /api/phone/numbers
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/numbers', validate(numberCreateSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canManagePhone(auth)) { res.status(403).json({ error: 'Admin access required to add business numbers' }); return; }
  const body = req.body as { provider?: string; phoneNumber: string; friendlyName?: string | null; forwardingTo?: string | null; config?: Record<string, unknown> };
  const phone = normalizePhoneNumber(body.phoneNumber);
  if (!phone) { res.status(422).json({ error: 'Enter a valid phone number' }); return; }
  try {
    const dup = await pg.query(
      `SELECT id FROM phone_numbers
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND regexp_replace(phone_number, '\\D', '', 'g') = regexp_replace($3, '\\D', '', 'g') LIMIT 1`,
      [auth.accountId, auth.workspaceId ?? null, phone],
    );
    if (dup.rows[0]) { res.status(409).json({ error: 'This phone number is already configured' }); return; }
    const forwarding = body.forwardingTo?.trim() ? normalizePhoneNumber(body.forwardingTo) : null;
    const { rows } = await pg.query(
      `INSERT INTO phone_numbers (account_id, workspace_id, provider, phone_number, friendly_name, forwarding_to, config, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::uuid) RETURNING *`,
      [
        auth.accountId, auth.workspaceId ?? null, body.provider ?? 'twilio', phone,
        body.friendlyName?.trim() || null, forwarding, JSON.stringify(body.config ?? {}), auth.userId,
      ],
    );
    res.status(201).json({ number: rows[0], webhookUrls: webhookUrls(req) });
  } catch (err) {
    logger.error({ err }, 'Failed to create phone number');
    res.status(500).json({ error: 'Failed to create phone number' });
  }
});

// PATCH /api/phone/numbers/:id
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.patch('/numbers/:id', validate(numberPatchSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canManagePhone(auth)) { res.status(403).json({ error: 'Admin access required to update business numbers' }); return; }
  const body = req.body as { friendlyName?: string | null; forwardingTo?: string | null; status?: string; config?: Record<string, unknown> };
  const sets: string[] = ['updated_at = NOW()'];
  const values: unknown[] = [req.params.id, auth.accountId, auth.workspaceId ?? null];
  let i = 4;
  if (body.friendlyName !== undefined) { sets.push(`friendly_name = $${i++}`); values.push(body.friendlyName?.trim() || null); }
  if (body.forwardingTo !== undefined) {
    sets.push(`forwarding_to = $${i++}`);
    values.push(body.forwardingTo?.trim() ? normalizePhoneNumber(body.forwardingTo) : null);
  }
  if (body.status !== undefined) { sets.push(`status = $${i++}`); values.push(body.status); }
  if (body.config !== undefined) { sets.push(`config = COALESCE(config, '{}'::jsonb) || $${i++}::jsonb`); values.push(JSON.stringify(body.config)); }
  try {
    // skylos: ignore-start SKY-D211 SET clause is static column fragments; all values are bound parameters
    const { rows } = await pg.query(
      `UPDATE phone_numbers SET ${sets.join(', ')}
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid RETURNING *`,
      values,
    );
    // skylos: ignore-end
    if (!rows[0]) { res.status(404).json({ error: 'Phone number not found' }); return; }
    res.json({ number: rows[0], webhookUrls: webhookUrls(req) });
  } catch (err) {
    logger.error({ err }, 'Failed to update phone number');
    res.status(500).json({ error: 'Failed to update phone number' });
  }
});

// DELETE /api/phone/numbers/:id
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.delete('/numbers/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  if (!canManagePhone(req.auth)) { res.status(403).json({ error: 'Admin access required to remove business numbers' }); return; }
  try {
    const { rowCount } = await pg.query(
      'DELETE FROM phone_numbers WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid',
      [req.params.id, req.auth!.accountId, req.auth!.workspaceId ?? null],
    );
    if (!rowCount) { res.status(404).json({ error: 'Phone number not found' }); return; }
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete phone number');
    res.status(500).json({ error: 'Failed to delete phone number' });
  }
});

// GET /api/phone/dashboard
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/dashboard', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const accountId = auth.accountId;
  const workspaceId = auth.workspaceId ?? null;
  try {
    const [today, active, qa, recent] = await Promise.all([
      pg.query<{ calls_today: number; missed_today: number; voicemails_today: number; minutes_today: number }>(
        `SELECT COUNT(*)::int AS calls_today,
                COUNT(*) FILTER (WHERE status IN ('missed','failed','busy','no-answer','canceled'))::int AS missed_today,
                COUNT(*) FILTER (WHERE voicemail)::int AS voicemails_today,
                COALESCE(SUM(duration_seconds), 0)::int AS minutes_today
         FROM calls
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
           AND started_at >= date_trunc('day', NOW())`,
        [accountId, workspaceId],
      ),
      pg.query<{ active_calls: number; total_calls: number; recordings: number }>(
        `SELECT COUNT(*) FILTER (WHERE status IN ('ringing','in_progress'))::int AS active_calls,
                COUNT(*)::int AS total_calls,
                COUNT(*) FILTER (WHERE recording_available)::int AS recordings
         FROM calls WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid`,
        [accountId, workspaceId],
      ),
      pg.query<{ qa_pending: number; avg_qa_score: number | null; completed_reviews: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM calls c
            WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
              AND c.recording_available = TRUE
              AND NOT EXISTS (SELECT 1 FROM qa_reviews r WHERE r.call_id = c.id AND r.status = 'completed'
                AND (r.review_source <> 'ai' OR r.requires_human_review = FALSE))) AS qa_pending,
           (SELECT ROUND(AVG(total_score)::numeric, 1)::float FROM qa_reviews
            WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND status = 'completed') AS avg_qa_score,
           (SELECT COUNT(*)::int FROM qa_reviews
            WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND status = 'completed') AS completed_reviews`,
        [accountId, workspaceId],
      ),
      pg.query(
        `SELECT c.id, c.direction, c.status, c.from_number, c.to_number, c.started_at, c.duration_seconds, c.recording_available,
                ct.name AS contact_name, u.display_name AS agent_name,
                (SELECT total_score FROM qa_reviews r WHERE r.call_id = c.id AND r.status = 'completed' ORDER BY created_at DESC LIMIT 1) AS qa_score
         FROM calls c
         LEFT JOIN contacts ct ON ct.id = c.contact_id
         LEFT JOIN users u ON u.id = c.agent_id
         WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
         ORDER BY c.started_at DESC LIMIT 8`,
        [accountId, workspaceId],
      ),
    ]);
    res.json({
      provider: telephonyProviderStatus(),
      stats: {
        callsToday: today.rows[0]?.calls_today ?? 0,
        missedToday: today.rows[0]?.missed_today ?? 0,
        voicemailsToday: today.rows[0]?.voicemails_today ?? 0,
        minutesToday: today.rows[0]?.minutes_today ?? 0,
        activeCalls: active.rows[0]?.active_calls ?? 0,
        totalCalls: active.rows[0]?.total_calls ?? 0,
        recordings: active.rows[0]?.recordings ?? 0,
        qaPending: qa.rows[0]?.qa_pending ?? 0,
        avgQaScore: qa.rows[0]?.avg_qa_score ?? null,
        completedReviews: qa.rows[0]?.completed_reviews ?? 0,
      },
      recentCalls: recent.rows,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to load phone dashboard');
    res.status(500).json({ error: 'Failed to load phone dashboard' });
  }
});

// GET /api/phone/active-calls — live inbound/outbound calls enriched with
// the caller's CRM + historical business context (company, past calls,
// conversations, open tasks, AI memories and connected-app records) so the
// dashboard automatically surfaces who is calling and their history.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/active-calls', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  try {
    const values: unknown[] = [auth.accountId, auth.workspaceId ?? null];
    const scoped = canReviewQa(auth);
    let where = 'c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid AND c.status IN (\'ringing\',\'in_progress\')';
    if (!scoped) { values.push(auth.userId); where += ` AND c.agent_id = $${values.length}::uuid`; }
    // skylos: ignore-start SKY-D211 WHERE clause is static fragments; all values are bound parameters
    const result = await pg.query(
      `SELECT c.id, c.account_id, c.workspace_id, c.phone_number_id, c.provider, c.provider_call_id,
              c.direction, c.from_number, c.to_number, c.contact_id, c.agent_id, c.queue_name,
              c.status, c.started_at, c.answered_at, c.duration_seconds, c.talk_seconds, c.metadata,
              ct.name AS contact_name, ct.email AS contact_email, ct.phone AS contact_phone,
              ct.company_id AS contact_company_id, ct.company_role, ct.lifecycle_stage, ct.lead_source,
              ct.created_at AS contact_created_at,
              co.id AS company_record_id, co.name AS company_name, co.industry AS company_industry,
              co.website AS company_website, co.domain AS company_domain,
              co.phone AS company_phone, co.email AS company_email,
              u.display_name AS agent_name, own.display_name AS owner_name
       FROM calls c
       LEFT JOIN contacts ct ON ct.id = c.contact_id
       LEFT JOIN companies co ON co.id = ct.company_id
       LEFT JOIN users u ON u.id = c.agent_id
       LEFT JOIN users own ON own.id = ct.owner_id
       WHERE ${where}
       ORDER BY c.started_at DESC LIMIT 20`,
      values,
    );
    // skylos: ignore-end
    const rows = safeRows<Record<string, unknown>>(result);
    const activeCalls = await Promise.all(rows.map(async (row) => {
      const contactId = typeof row.contact_id === 'string' ? row.contact_id : null;
      const callId = String(row.id ?? '');
      const workspaceId = auth.workspaceId ?? null;
      const base = {
        id: row.id,
        account_id: row.account_id,
        workspace_id: row.workspace_id,
        phone_number_id: row.phone_number_id,
        provider: row.provider,
        provider_call_id: row.provider_call_id,
        direction: row.direction,
        from_number: row.from_number,
        to_number: row.to_number,
        contact_id: row.contact_id,
        agent_id: row.agent_id,
        queue_name: row.queue_name,
        status: row.status,
        started_at: row.started_at,
        answered_at: row.answered_at,
        duration_seconds: row.duration_seconds,
        talk_seconds: row.talk_seconds,
        metadata: row.metadata,
        contact_name: row.contact_name ?? null,
        contact_email: row.contact_email ?? null,
        contact_phone: row.contact_phone ?? null,
        agent_name: row.agent_name ?? null,
      };
      if (!contactId) return { ...base, context: null };
      const companyId = typeof row.company_record_id === 'string' ? row.company_record_id : null;
      const contactEmail = typeof row.contact_email === 'string' ? row.contact_email : null;
      const contactPhone = typeof row.contact_phone === 'string' ? row.contact_phone : null;
      const [statsRes, recentCallsRes, recentConvosRes, tasksRes, memoriesRes, recordsRes] = await Promise.all([
        pg.query(
          `SELECT
             (SELECT COUNT(*)::int FROM calls c2 WHERE c2.contact_id = $1::uuid AND c2.account_id = $2 AND c2.id <> $4::uuid) AS total_calls,
             (SELECT COUNT(*)::int FROM calls c2 WHERE c2.contact_id = $1::uuid AND c2.account_id = $2 AND c2.id <> $4::uuid AND c2.status IN ('missed','failed','no-answer')) AS missed_calls,
             (SELECT COUNT(*)::int FROM conversations cv
              WHERE cv.account_id = $2 AND cv.workspace_id IS NOT DISTINCT FROM $3::uuid AND (
                EXISTS (
                  SELECT 1 FROM contact_identities ci
                  WHERE ci.contact_id = $1::uuid AND ci.channel_id = cv.channel_id
                    AND (
                      ci.source_id = cv.external_id
                      OR cv.external_id LIKE '%' || ci.source_id
                      OR COALESCE(cv.participant_data->>'phone', '') = ci.source_id
                      OR lower(COALESCE(cv.participant_data->>'email', '')) = lower(ci.source_id)
                    )
                )
                OR ($5::text IS NOT NULL AND lower(COALESCE(cv.participant_data->>'email', '')) = lower($5::text))
                OR (
                  length(regexp_replace(COALESCE($6::text, ''), '\\D', '', 'g')) > 5
                  AND regexp_replace(COALESCE(cv.participant_data->>'phone', ''), '\\D', '', 'g') = regexp_replace(COALESCE($6::text, ''), '\\D', '', 'g')
                )
              )) AS total_conversations,
             (SELECT COUNT(*)::int FROM crm_tasks t WHERE t.contact_id = $1::uuid AND t.account_id = $2 AND t.status <> 'done') AS open_tasks,
             (SELECT ROUND(AVG(r.total_score)::numeric, 1)::float FROM qa_reviews r
              JOIN calls c3 ON c3.id = r.call_id
              WHERE c3.contact_id = $1::uuid AND r.account_id = $2 AND r.status = 'completed') AS avg_qa_score,
             (SELECT MAX(c2.started_at) FROM calls c2 WHERE c2.contact_id = $1::uuid AND c2.account_id = $2 AND c2.id <> $4::uuid) AS last_call_at`,
          [contactId, auth.accountId, workspaceId, callId, contactEmail, contactPhone],
        ).catch(() => ({ rows: [] })),
        pg.query(
          `SELECT c2.id, c2.direction, c2.status, c2.started_at, c2.duration_seconds, c2.answered_at, c2.recording_available,
                  u2.display_name AS agent_name,
                  (SELECT s.summary FROM call_summaries s WHERE s.call_id = c2.id LIMIT 1) AS summary
           FROM calls c2 LEFT JOIN users u2 ON u2.id = c2.agent_id
           WHERE c2.contact_id = $1::uuid AND c2.account_id = $2 AND c2.id <> $3::uuid
           ORDER BY c2.started_at DESC LIMIT 5`,
          [contactId, auth.accountId, callId],
        ).catch(() => ({ rows: [] })),
        pg.query(
          `SELECT cv.id, cv.subject, cv.status, cv.last_message_at, cv.created_at,
                  ch.name AS channel_name, ch.platform AS channel_platform,
                  (SELECT LEFT(COALESCE(m.body, ''), 180) FROM messages m WHERE m.conversation_id = cv.id ORDER BY m.created_at DESC LIMIT 1) AS last_message
           FROM conversations cv LEFT JOIN channels ch ON ch.id = cv.channel_id
           WHERE cv.account_id = $1 AND cv.workspace_id IS NOT DISTINCT FROM $2::uuid
             AND (
               EXISTS (
                 SELECT 1 FROM contact_identities ci
                 WHERE ci.contact_id = $3::uuid AND ci.channel_id = cv.channel_id
                   AND (
                     ci.source_id = cv.external_id
                     OR cv.external_id LIKE '%' || ci.source_id
                     OR COALESCE(cv.participant_data->>'phone', '') = ci.source_id
                     OR lower(COALESCE(cv.participant_data->>'email', '')) = lower(ci.source_id)
                   )
               )
               OR ($4::text IS NOT NULL AND lower(COALESCE(cv.participant_data->>'email', '')) = lower($4::text))
               OR (
                 length(regexp_replace(COALESCE($5::text, ''), '\\D', '', 'g')) > 5
                 AND regexp_replace(COALESCE(cv.participant_data->>'phone', ''), '\\D', '', 'g') = regexp_replace(COALESCE($5::text, ''), '\\D', '', 'g')
               )
             )
           ORDER BY cv.last_message_at DESC NULLS LAST, cv.created_at DESC LIMIT 5`,
          [auth.accountId, workspaceId, contactId, contactEmail, contactPhone],
        ).catch(() => ({ rows: [] })),
        pg.query(
          `SELECT t.id, t.title, t.status, t.priority, t.due_at, t.created_at, u.display_name AS assigned_name
           FROM crm_tasks t LEFT JOIN users u ON u.id = t.assigned_to
           WHERE t.contact_id = $1::uuid AND t.account_id = $2 AND t.status <> 'done'
           ORDER BY t.due_at ASC NULLS LAST, t.created_at DESC LIMIT 5`,
          [contactId, auth.accountId],
        ).catch(() => ({ rows: [] })),
        pg.query(
          `SELECT m.id, m.kind, m.content, m.source, m.created_at
           FROM ai_memories m
           WHERE m.account_id = $1 AND m.workspace_id IS NOT DISTINCT FROM $2::uuid AND m.active = TRUE
             AND (m.contact_id = $3::uuid OR ($4::uuid IS NOT NULL AND m.company_id = $4::uuid))
           ORDER BY m.created_at DESC LIMIT 6`,
          [auth.accountId, workspaceId, contactId, companyId],
        ).catch(() => ({ rows: [] })),
        pg.query(
          `SELECT e.id, e.provider, e.event_type, e.payload, e.created_at
           FROM integration_events e
           WHERE e.account_id = $1 AND e.contact_id = $2::uuid
           ORDER BY e.created_at DESC LIMIT 10`,
          [auth.accountId, contactId],
        ).catch(() => ({ rows: [] })),
      ]);
      const stat = safeRows<Record<string, unknown>>(statsRes)[0] ?? {};
      const toNumber = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const recentRecords = safeRows<Record<string, unknown>>(recordsRes).map((rec) => {
        const described = describeIntegrationEvent(String(rec.provider ?? ''), rec.event_type != null ? String(rec.event_type) : null, rec.payload);
        return {
          id: rec.id, created_at: rec.created_at, provider: described.provider, kind: described.kind,
          title: described.title, detail: described.detail, amount: described.amount,
          currency: described.currency, status: described.status, reference: described.reference,
        };
      });
      return {
        ...base,
        context: {
          contact: {
            id: contactId,
            name: row.contact_name ?? null,
            email: row.contact_email ?? null,
            phone: row.contact_phone ?? null,
            lifecycle_stage: row.lifecycle_stage ?? null,
            lead_source: row.lead_source ?? null,
            company_role: row.company_role ?? null,
            owner_name: row.owner_name ?? null,
            created_at: row.contact_created_at ?? null,
          },
          company: companyId ? {
            id: companyId,
            name: row.company_name ?? null,
            industry: row.company_industry ?? null,
            website: row.company_website ?? null,
            domain: row.company_domain ?? null,
            phone: row.company_phone ?? null,
            email: row.company_email ?? null,
          } : null,
          stats: {
            totalCalls: toNumber(stat.total_calls),
            missedCalls: toNumber(stat.missed_calls),
            totalConversations: toNumber(stat.total_conversations),
            openTasks: toNumber(stat.open_tasks),
            avgQaScore: stat.avg_qa_score != null ? Number(stat.avg_qa_score) : null,
            lastCallAt: stat.last_call_at ?? null,
          },
          recentCalls: safeRows<Record<string, unknown>>(recentCallsRes),
          recentConversations: safeRows<Record<string, unknown>>(recentConvosRes),
          openTasks: safeRows<Record<string, unknown>>(tasksRes),
          memories: safeRows<Record<string, unknown>>(memoriesRes),
          recentRecords,
        },
      };
    }));
    res.json({ activeCalls });
  } catch (err) {
    logger.error({ err }, 'Failed to load active calls');
    res.status(500).json({ error: 'Failed to load active calls' });
  }
});

// POST /api/phone/realtimekit/dial — dialpad outbound call via Cloudflare
// RealtimeKit. Creates an instant meeting and returns the agent's join
// token; the client opens the RealtimeKit join UI (camera/mic/screen share).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/realtimekit/dial', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const body = req.body as { to?: string; name?: string };
  const to = String(body.to ?? '').trim();
  if (!to) { res.status(422).json({ error: 'Enter a name or number to call' }); return; }
  const limits = await getPlanLimits(pg, auth.plan.tier, auth.accountId);
  if (!hasPlanFeature(limits, 'voice_calls')) {
    res.status(402).json({
      error: 'Voice and video calls are not included in your current plan. Upgrade to enable calling.',
      code: 'FEATURE_NOT_INCLUDED', feature: 'voice_calls',
    });
    return;
  }
  try {
    const rkCfg = await loadRealtimeKitConfig(pg);
    if (!realtimeKitConfigured(rkCfg)) {
      res.status(503).json({
        error: 'Cloudflare RealtimeKit is not configured on this server yet — a super admin adds Account ID, API token and App ID in Services → Platform apps → Cloudflare RealtimeKit.',
        code: 'REALTIMEKIT_NOT_CONFIGURED',
      });
      return;
    }
    const meetingId = await createRealtimeKitMeeting(`ConvoCX outbound call — ${to}`.slice(0, 120), rkCfg);
    const participant = await addRealtimeKitParticipant(meetingId, {
      customParticipantId: `agent-${auth.userId}`,
      name: auth.userEmail || body.name || 'Agent',
      presetName: rkCfg.presetHost,
    }, rkCfg);
    res.status(201).json({ mode: 'realtimekit', meetingId, authToken: participant.authToken, to });
  } catch (err) {
    logger.error({ err }, 'RealtimeKit dialpad call failed');
    res.status(502).json({ error: err instanceof Error ? err.message : 'Could not start the RealtimeKit call', code: 'REALTIMEKIT_FAILED' });
  }
});

// ── Phone data retention (privacy hardening) ─────────────────────────────

// GET /api/phone/retention
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/retention', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canManagePhone(auth)) { res.status(403).json({ error: 'Admin access required to view retention settings' }); return; }
  try {
    const retentionDays = await getPhoneRetentionDays(pg, auth.workspaceId ?? null);
    res.json({ retentionDays });
  } catch (err) {
    logger.error({ err }, 'Failed to load phone retention settings');
    res.status(500).json({ error: 'Failed to load retention settings' });
  }
});

// PATCH /api/phone/retention
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.patch('/retention', validate(z.object({ retentionDays: z.number().int().min(1).max(7300) })), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canManagePhone(auth)) { res.status(403).json({ error: 'Admin access required to update retention settings' }); return; }
  if (!auth.workspaceId) { res.status(422).json({ error: 'Workspace is not provisioned yet' }); return; }
  const { retentionDays } = req.body as { retentionDays: number };
  try {
    await pg.query(
      `INSERT INTO workspace_settings (workspace_id, key, value, updated_at)
       VALUES ($1::uuid, 'phone', jsonb_build_object('retentionDays', $2::int), NOW())
       ON CONFLICT (workspace_id, key) DO UPDATE
       SET value = COALESCE(workspace_settings.value, '{}'::jsonb) || EXCLUDED.value, updated_at = NOW()`,
      [auth.workspaceId, retentionDays],
    );
    await writeAuditLog(pg, auth, req, {
      action: 'phone.retention.update',
      entityType: 'workspace',
      entityId: auth.workspaceId,
      summary: `Set call retention to ${retentionDays} days`,
      metadata: { retentionDays },
    });
    res.json({ retentionDays });
  } catch (err) {
    logger.error({ err }, 'Failed to update phone retention settings');
    res.status(500).json({ error: 'Failed to update retention settings' });
  }
});

// POST /api/phone/retention/purge — delete calls older than retention window.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/retention/purge', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canManagePhone(auth)) { res.status(403).json({ error: 'Admin access required to purge call data' }); return; }
  try {
    const result = await purgeExpiredPhoneData(pg, {
      accountId: auth.accountId,
      workspaceId: auth.workspaceId ?? null,
    });
    await writeAuditLog(pg, auth, req, {
      action: 'phone.retention.purge',
      entityType: 'workspace',
      entityId: auth.workspaceId ?? null,
      summary: `Purged ${result.deletedCalls} call(s) older than ${result.retentionDays} days`,
      metadata: { ...result },
    });
    res.json(result);
  } catch (err) {
    logger.error({ err }, 'Failed to purge expired phone data');
    res.status(500).json({ error: 'Failed to purge expired call data' });
  }
});

// GET /api/phone/calls
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/calls', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  try {
    const values: unknown[] = [auth.accountId, auth.workspaceId ?? null];
    const conditions: string[] = ['c.account_id = $1', 'c.workspace_id IS NOT DISTINCT FROM $2::uuid'];
    let i = 3;
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const direction = typeof req.query.direction === 'string' ? req.query.direction.trim() : '';
    const qa = typeof req.query.qa === 'string' ? req.query.qa.trim() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (status) { conditions.push(`c.status = $${i++}`); values.push(status); }
    if (direction) { conditions.push(`c.direction = $${i++}`); values.push(direction); }
    if (qa === 'pending') {
      conditions.push(`c.recording_available = TRUE AND NOT EXISTS (SELECT 1 FROM qa_reviews r WHERE r.call_id = c.id AND r.status = 'completed' AND (r.review_source <> 'ai' OR r.requires_human_review = FALSE))`);
    } else if (qa === 'reviewed') {
      conditions.push(`EXISTS (SELECT 1 FROM qa_reviews r WHERE r.call_id = c.id AND r.status = 'completed')`);
    }
    if (search) {
      conditions.push(`(COALESCE(c.from_number,'') ILIKE '%' || $${i} || '%' OR COALESCE(c.to_number,'') ILIKE '%' || $${i} || '%' OR COALESCE(ct.name,'') ILIKE '%' || $${i} || '%' OR COALESCE(ct.email,'') ILIKE '%' || $${i} || '%')`);
      values.push(search);
      i += 1;
    }
    if (!canReviewQa(auth)) {
      conditions.push(`c.agent_id = $${i++}::uuid`);
      values.push(auth.userId);
    }
    const limit = Math.max(1, Math.min(200, parseInt(String(req.query.limit ?? '50'), 10) || 50));
    const offset = Math.max(0, parseInt(String(req.query.offset ?? '0'), 10) || 0);
    values.push(limit, offset);
    // skylos: ignore-start SKY-D211 WHERE clause is static fragments; all values are bound parameters
    const { rows } = await pg.query(
      `SELECT c.*, ct.name AS contact_name, ct.email AS contact_email, ct.phone AS contact_phone,
              u.display_name AS agent_name,
              (SELECT row_to_json(r) FROM (
                 SELECT r.id, r.total_score, r.status, r.notes, r.created_at, r.review_source, r.requires_human_review
                 FROM qa_reviews r WHERE r.call_id = c.id AND r.status = 'completed'
                 ORDER BY r.created_at DESC LIMIT 1
               ) r) AS qa_review,
              EXISTS(SELECT 1 FROM call_transcripts t WHERE t.call_id = c.id AND COALESCE(t.transcript, '') <> '') AS has_transcript,
              EXISTS(SELECT 1 FROM call_summaries s WHERE s.call_id = c.id) AS has_summary,
              (SELECT COUNT(*)::int FROM call_recordings rec WHERE rec.call_id = c.id AND rec.status = 'ready') AS recording_count
       FROM calls c
       LEFT JOIN contacts ct ON ct.id = c.contact_id
       LEFT JOIN users u ON u.id = c.agent_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY c.started_at DESC LIMIT $${i} OFFSET $${i + 1}`,
      values,
    );
    // skylos: ignore-end
    res.json({ calls: rows, limit, offset });
  } catch (err) {
    logger.error({ err }, 'Failed to list calls');
    res.status(500).json({ error: 'Failed to list calls' });
  }
});

// POST /api/phone/calls/outbound
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/calls/outbound', validate(z.object({
  to: z.string().min(3).max(50),
  phoneNumberId: z.string().uuid().optional(),
  contactId: z.string().uuid().nullable().optional(),
})), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const body = req.body as { to: string; phoneNumberId?: string; contactId?: string | null };
  if (!canManagePhone(auth)) { res.status(403).json({ error: 'Admin access required to start outbound calls' }); return; }
  const twilio = getTwilioConfig();
  if (!twilio) {
    res.status(503).json({ error: 'Telephony provider is not configured. Add TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN on the server to start outbound calls.', code: 'PHONE_PROVIDER_NOT_CONFIGURED' });
    return;
  }
  const to = normalizePhoneNumber(body.to);
  if (!to) { res.status(422).json({ error: 'Enter a valid destination phone number' }); return; }
  try {
    const numRes = body.phoneNumberId
      ? await pg.query('SELECT * FROM phone_numbers WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid AND status = $4 LIMIT 1', [body.phoneNumberId, auth.accountId, auth.workspaceId ?? null, 'active'])
      : await pg.query('SELECT * FROM phone_numbers WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND status = $3 ORDER BY created_at ASC LIMIT 1', [auth.accountId, auth.workspaceId ?? null, 'active']);
    const number = numRes.rows[0] as { id: string; phone_number: string; forwarding_to: string | null; account_id: string; workspace_id: string | null } | undefined;
    if (!number) { res.status(422).json({ error: 'Add an active business phone number first', code: 'PHONE_NUMBER_REQUIRED' }); return; }
    if (!number.forwarding_to) { res.status(422).json({ error: 'Set a forwarding/agent phone number on the business number before making outbound calls.', code: 'PHONE_FORWARDING_REQUIRED' }); return; }
    const contactId = body.contactId ?? await resolveContactForPhone(pg, auth.accountId, auth.workspaceId ?? null, to);
    const inserted = await pg.query<{ id: string }>(
      `INSERT INTO calls (account_id, workspace_id, phone_number_id, provider, direction, from_number, to_number, contact_id, agent_id, status, metadata)
       VALUES ($1, $2, $3, 'twilio', 'outbound', $4, $5, $6::uuid, $7::uuid, 'ringing', $8::jsonb) RETURNING id`,
      [auth.accountId, auth.workspaceId ?? null, number.id, number.phone_number, to, contactId, auth.userId, JSON.stringify({ bridgeTo: number.forwarding_to })],
    );
    const callId = inserted.rows[0]?.id;
    const base = baseWebhookUrl(req);
    const result = await createTwilioOutboundCall({
      to,
      from: number.phone_number,
      url: `${base}/outbound-bridge?callId=${encodeURIComponent(callId)}&numberId=${encodeURIComponent(number.id)}`,
      statusCallbackUrl: `${base}/status`,
      recordingStatusCallbackUrl: `${base}/recording?callId=${encodeURIComponent(callId)}`,
    });
    if (!result.ok || !result.callSid) {
      await pg.query(`UPDATE calls SET status = 'failed', metadata = metadata || $2::jsonb, updated_at = NOW() WHERE id = $1::uuid`, [callId, JSON.stringify({ providerError: result.data })]);
      res.status(502).json({ error: 'Telephony provider rejected the outbound call' });
      return;
    }
    const { rows } = await pg.query(
      `UPDATE calls SET provider_call_id = $2, metadata = metadata || $3::jsonb, updated_at = NOW() WHERE id = $1::uuid RETURNING *`,
      [callId, result.callSid, JSON.stringify({ twilioStatus: result.data.status ?? 'queued' })],
    );
    res.status(201).json({ call: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to start outbound call');
    res.status(500).json({ error: 'Failed to start outbound call' });
  }
});

// POST /api/phone/calls/:id/recording — store a recording uploaded by the app/bridge.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/calls/:id/recording', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const body = req.body as { dataBase64?: string; mimeType?: string; durationSeconds?: number };
  if (!body || typeof body.dataBase64 !== 'string' || !body.dataBase64.trim()) {
    res.status(422).json({ error: 'dataBase64 audio recording is required' });
    return;
  }
  try {
    const callRes = await pg.query<{ id: string; account_id: string; workspace_id: string | null; agent_id: string | null }>(
      'SELECT id, account_id, workspace_id, agent_id FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    const call = callRes.rows[0];
    if (!call) { res.status(404).json({ error: 'Call not found' }); return; }
    if (!canReviewQa(auth) && call.agent_id !== auth.userId) { res.status(403).json({ error: 'Not allowed to attach a recording to this call' }); return; }
    const base64 = body.dataBase64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length === 0 || buffer.length > 15 * 1024 * 1024) {
      res.status(413).json({ error: 'Recording must be under 15 MB' });
      return;
    }
    const mimeType = typeof body.mimeType === 'string' && body.mimeType ? body.mimeType.slice(0, 80) : 'audio/mpeg';
    const ext = mimeType.includes('wav') ? 'wav' : mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'mp3';
    const key = `recordings/${call.workspace_id || call.account_id}/${call.id}/${Date.now()}.${ext}`;
    let storageKey: string | null = null;
    let url: string | null = null;
    if (objectStoreConfigured()) {
      try {
        await putAttachment(key, buffer, mimeType);
        storageKey = key;
      } catch {
        url = `data:${mimeType};base64,${buffer.toString('base64')}`;
      }
    } else {
      url = `data:${mimeType};base64,${buffer.toString('base64')}`;
    }
    const { rows } = await pg.query(
      `INSERT INTO call_recordings (call_id, account_id, workspace_id, provider, storage_key, url, mime_type, duration_seconds, status)
       VALUES ($1::uuid, $2, $3, 'upload', $4, $5, $6, $7, 'ready') RETURNING *`,
      [call.id, call.account_id, call.workspace_id, storageKey, url, mimeType, body.durationSeconds ?? null],
    );
    await pg.query('UPDATE calls SET recording_available = TRUE, updated_at = NOW() WHERE id = $1::uuid', [call.id]);
    res.status(201).json({ recording: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to store call recording');
    res.status(500).json({ error: 'Failed to store recording' });
  }
});

// GET /api/phone/calls/:id/recording — authenticated playback proxy.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/calls/:id/recording', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  try {
    const callRes = await pg.query<{ id: string; agent_id: string | null }>(
      'SELECT id, agent_id FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    const call = callRes.rows[0];
    if (!call) { res.status(404).json({ error: 'Call not found' }); return; }
    if (!canReviewQa(auth) && call.agent_id !== auth.userId) { res.status(403).json({ error: 'Not allowed to listen to this recording' }); return; }
    const recRes = await pg.query<{ storage_key: string | null; url: string | null; mime_type: string | null }>(
      `SELECT storage_key, url, mime_type FROM call_recordings
       WHERE call_id = $1::uuid AND status = 'ready' ORDER BY created_at DESC LIMIT 1`,
      [call.id],
    );
    const rec = recRes.rows[0];
    if (!rec) { res.status(404).json({ error: 'Recording not available' }); return; }
    // Recording playback is a privacy-sensitive action: log who listened to
    // which call (best-effort, never blocks playback).
    await writeAuditLog(pg, auth, req, {
      action: 'phone.recording.playback',
      entityType: 'call',
      entityId: call.id,
      summary: 'Played call recording',
    });
    if (rec.storage_key) {
      const got = await getAttachment(rec.storage_key);
      if (!got) { res.status(404).json({ error: 'Recording file is not available in storage' }); return; }
      res.setHeader('Content-Type', got.contentType || rec.mime_type || 'audio/mpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(got.body);
      return;
    }
    if (rec.url?.startsWith('data:')) {
      const match = /^data:([^;]+);base64,(.*)$/.exec(rec.url);
      if (!match) { res.status(404).json({ error: 'Recording data is invalid' }); return; }
      res.setHeader('Content-Type', match[1]);
      res.send(Buffer.from(match[2], 'base64'));
      return;
    }
    if (rec.url) {
      const got = await fetchTwilioRecording(rec.url);
      if (!got.ok || !got.body) { res.status(404).json({ error: 'Recording could not be fetched from provider' }); return; }
      res.setHeader('Content-Type', got.contentType || rec.mime_type || 'audio/mpeg');
      res.send(got.body);
      return;
    }
    res.status(404).json({ error: 'Recording not available' });
  } catch (err) {
    logger.error({ err }, 'Failed to stream call recording');
    res.status(500).json({ error: 'Failed to load recording' });
  }
});

// GET /api/phone/calls/:id — full call detail with transcript, summary, QA.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/calls/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  try {
    const { rows } = await pg.query(
      `SELECT c.*, ct.name AS contact_name, ct.email AS contact_email, ct.phone AS contact_phone,
              u.display_name AS agent_name
       FROM calls c LEFT JOIN contacts ct ON ct.id = c.contact_id
       LEFT JOIN users u ON u.id = c.agent_id
       WHERE c.id = $1::uuid AND c.account_id = $2 AND c.workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    const call = rows[0] as Record<string, unknown> | undefined;
    if (!call) { res.status(404).json({ error: 'Call not found' }); return; }
    const reviewer = canReviewQa(auth);
    if (!reviewer && call.agent_id && call.agent_id !== auth.userId) {
      res.status(403).json({ error: 'Not allowed to view this call' });
      return;
    }
    const [recordings, transcript, summary, reviews] = await Promise.all([
      pg.query('SELECT id, provider, provider_recording_id, mime_type, duration_seconds, file_size, consent_recorded, status, created_at FROM call_recordings WHERE call_id = $1::uuid ORDER BY created_at DESC', [req.params.id]),
      pg.query('SELECT * FROM call_transcripts WHERE call_id = $1::uuid LIMIT 1', [req.params.id]),
      pg.query('SELECT * FROM call_summaries WHERE call_id = $1::uuid LIMIT 1', [req.params.id]),
      pg.query(
        reviewer
          ? `SELECT r.*, s.name AS scorecard_name, u.display_name AS reviewer_name
             FROM qa_reviews r
             LEFT JOIN qa_scorecards s ON s.id = r.scorecard_id
             LEFT JOIN users u ON u.id = r.reviewer_id
             WHERE r.call_id = $1::uuid ORDER BY r.created_at DESC`
          : `SELECT r.id, r.call_id, r.total_score, r.notes, r.status, r.created_at, r.review_source, r.review_reason
             FROM qa_reviews r
             WHERE r.call_id = $1::uuid AND r.status = 'completed' ORDER BY r.created_at DESC`,
        [req.params.id],
      ),
    ]);
    res.json({
      call,
      recordings: recordings.rows,
      transcript: transcript.rows[0] ?? null,
      summary: summary.rows[0] ?? null,
      // Agents only see the score and the coaching note — never the full
      // scorecard breakdown, reviewer identity or draft reviews.
      qaReviews: reviewer
        ? reviews.rows
        : reviews.rows.map((r) => {
            const row = r as Record<string, unknown>;
            return { id: row.id, total_score: row.total_score, notes: row.notes, status: row.status, created_at: row.created_at };
          }),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to load call detail');
    res.status(500).json({ error: 'Failed to load call detail' });
  }
});

// POST /api/phone/calls/:id/transfer — cold transfer an active call.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/calls/:id/transfer', validate(z.object({
  target: z.string().min(3).max(60),
  mode: z.enum(['cold', 'warm']).optional(),
})), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const body = req.body as { target: string; mode?: 'cold' | 'warm' };
  try {
    const callRes = await pg.query<{ id: string; provider_call_id: string | null; status: string; provider: string; metadata: Record<string, unknown> | null; agent_id: string | null }>(
      'SELECT id, provider_call_id, status, provider, metadata, agent_id FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    const call = callRes.rows[0];
    if (!call) {
      if (!canManagePhone(auth)) {
        res.status(403).json({ error: 'Admin access or the assigned call agent is required to transfer this call' });
        return;
      }
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    // Admins can transfer any live call; an agent can transfer their own call.
    if (!canManagePhone(auth) && call.agent_id !== auth.userId) {
      res.status(403).json({ error: 'Admin access or the assigned call agent is required to transfer this call' });
      return;
    }
    if (!['ringing', 'in_progress'].includes(call.status)) {
      res.status(409).json({ error: 'Only ringing or in-progress calls can be transferred' });
      return;
    }
    if (body.mode === 'warm') {
      res.status(422).json({ error: 'Warm consult transfer is not available yet — use cold transfer to route the call now.', code: 'WARM_TRANSFER_UNAVAILABLE' });
      return;
    }
    const target = normalizePhoneNumber(body.target);
    if (!target) { res.status(422).json({ error: 'Enter a valid transfer phone number' }); return; }
    if (!getTwilioConfig()) {
      res.status(503).json({ error: 'Telephony provider is not configured, so live call transfer is unavailable.', code: 'PHONE_PROVIDER_NOT_CONFIGURED' });
      return;
    }
    if (!call.provider_call_id) {
      res.status(409).json({ error: 'This call has no active provider leg to transfer.' });
      return;
    }
    const twiml = `<?xml version="1.0" encoding="UTF-8"?><Response><Dial timeout="30"><Number>${escapeXml(target)}</Number></Dial></Response>`;
    const result = await redirectTwilioCall(call.provider_call_id, twiml);
    if (!result.ok) { res.status(502).json({ error: 'Telephony provider rejected the transfer' }); return; }
    const { rows } = await pg.query(
      `UPDATE calls SET transferred_to = $2, transfer_mode = 'cold',
         metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb, updated_at = NOW()
       WHERE id = $1::uuid RETURNING *`,
      [call.id, target, JSON.stringify({ transfer: { to: target, mode: 'cold', at: new Date().toISOString(), by: auth.userId } })],
    );
    res.json({ transferred: true, call: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to transfer call');
    res.status(500).json({ error: 'Failed to transfer call' });
  }
});

// POST /api/phone/calls/:id/transcript — save/edit transcript + optionally summarize.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/calls/:id/transcript', validate(z.object({
  transcript: z.string().min(1).max(60000),
  segments: z.unknown().optional(),
  language: z.string().max(20).optional(),
  provider: z.string().max(40).optional(),
  autoSummarize: z.boolean().optional(),
})), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const body = req.body as { transcript: string; segments?: unknown; language?: string; provider?: string; autoSummarize?: boolean };
  try {
    const callRes = await pg.query<{
      id: string; account_id: string; workspace_id: string | null; contact_id: string | null;
      agent_id: string | null; direction: string; status: string; from_number: string | null; to_number: string | null;
      started_at: string | null; ended_at: string | null; duration_seconds: number; talk_seconds: number;
      voicemail: boolean; recording_available: boolean; disposition: string | null; notes: string | null;
    }>(
      `SELECT id, account_id, workspace_id, contact_id, agent_id, direction, status, from_number, to_number,
              started_at, ended_at, duration_seconds, talk_seconds, voicemail, recording_available, disposition, notes
       FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    const call = callRes.rows[0];
    if (!call) { res.status(404).json({ error: 'Call not found' }); return; }
    if (!canReviewQa(auth) && call.agent_id && call.agent_id !== auth.userId) {
      res.status(403).json({ error: 'Not allowed to edit this call transcript' });
      return;
    }
    const transcript = await saveCallTranscript(pg, call, {
      transcript: body.transcript, segments: body.segments, language: body.language, provider: body.provider ?? 'manual',
    });
    let summary: Record<string, unknown> | null = null;
    let memories: unknown[] = [];
    if (body.autoSummarize !== false) {
      const result = await summarizeCall(pg, { accountId: call.account_id, workspaceId: call.workspace_id, callId: call.id, userId: auth.userId });
      summary = result?.summary ?? null;
      memories = result?.memories ?? [];
    }
    res.json({ transcript, summary, memories });
  } catch (err) {
    logger.error({ err }, 'Failed to save call transcript');
    res.status(500).json({ error: 'Failed to save call transcript' });
  }
});

// POST /api/phone/calls/:id/summarize — (re)generate AI/rules summary + memories.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/calls/:id/summarize', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  try {
    if (!canReviewQa(auth)) {
      const own = await pg.query<{ agent_id: string | null }>(
        'SELECT agent_id FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
        [req.params.id, auth.accountId, auth.workspaceId ?? null],
      );
      const row = safeRows<{ agent_id: string | null }>(own)[0];
      if (!row) { res.status(404).json({ error: 'Call not found' }); return; }
      if (row.agent_id && row.agent_id !== auth.userId) { res.status(403).json({ error: 'Not allowed to summarise this call' }); return; }
    }
    const result = await summarizeCall(pg, { accountId: auth.accountId, workspaceId: auth.workspaceId ?? null, callId: req.params.id, userId: auth.userId });
    if (!result) {
      const callExists = await pg.query('SELECT 1 FROM calls WHERE id = $1::uuid AND account_id = $2 LIMIT 1', [req.params.id, auth.accountId]);
      res.status(callExists.rows[0] ? 422 : 404).json({ error: callExists.rows[0] ? 'Add or transcribe the call before summarising.' : 'Call not found', code: callExists.rows[0] ? 'TRANSCRIPT_REQUIRED' : undefined });
      return;
    }
    res.json(result);
  } catch (err) {
    logger.error({ err }, 'Failed to summarise call');
    res.status(500).json({ error: 'Failed to summarise call' });
  }
});

// POST /api/phone/calls/:id/transcribe — transcribe recording via OpenAI Whisper.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/calls/:id/transcribe', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  try {
    if (!canReviewQa(auth)) {
      const own = await pg.query<{ agent_id: string | null }>(
        'SELECT agent_id FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
        [req.params.id, auth.accountId, auth.workspaceId ?? null],
      );
      const row = safeRows<{ agent_id: string | null }>(own)[0];
      if (!row) { res.status(404).json({ error: 'Call not found' }); return; }
      if (row.agent_id && row.agent_id !== auth.userId) { res.status(403).json({ error: 'Not allowed to transcribe this call' }); return; }
    }
    const result = await transcribeCallFromRecording(pg, {
      accountId: auth.accountId, workspaceId: auth.workspaceId ?? null, callId: req.params.id, userId: auth.userId,
    });
    if (!result.ok) {
      const status = result.reason === 'not-found' ? 404 : result.reason === 'no-ai-key' ? 501 : 422;
      res.status(status).json({
        error: result.reason === 'no-ai-key'
          ? 'AI transcription requires a configured OpenAI key.'
          : result.reason === 'no-recording'
            ? 'No recording is available for this call yet.'
            : result.reason === 'recording-unavailable'
              ? 'Recording bytes are not available — upload the recording or check provider storage.'
              : 'Transcription failed.',
        code: result.reason,
      });
      return;
    }
    res.json(result);
  } catch (err) {
    logger.error({ err }, 'Failed to transcribe call');
    res.status(500).json({ error: 'Failed to transcribe call' });
  }
});

// ── QA scorecards + reviews ──────────────────────────────────────────────

// GET /api/phone/qa/scorecards
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/qa/scorecards', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canReviewQa(auth)) { res.status(403).json({ error: 'QA / team lead access required to view scorecards' }); return; }
  await ensureDefaultScorecard(pg, auth.accountId, auth.workspaceId ?? null);
  try {
    const { rows } = await pg.query(
      `SELECT * FROM qa_scorecards
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       ORDER BY active DESC, created_at ASC`,
      [auth.accountId, auth.workspaceId ?? null],
    );
    res.json({ scorecards: rows });
  } catch (err) {
    logger.error({ err }, 'Failed to load QA scorecards');
    res.status(500).json({ error: 'Failed to load QA scorecards' });
  }
});

const scorecardSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(2000).nullable().optional(),
  criteria: z.array(z.object({
    key: z.string().max(80).optional(),
    label: z.string().max(160),
    max: z.number().positive().max(100).optional(),
    guidance: z.string().max(500).nullable().optional(),
  })).min(1).max(30).optional(),
  active: z.boolean().optional(),
});

// POST /api/phone/qa/scorecards
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/qa/scorecards', validate(scorecardSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canReviewQa(auth)) { res.status(403).json({ error: 'Admin or QA Reviewer access required to manage QA scorecards' }); return; }
  const body = req.body as { name: string; description?: string | null; criteria?: Array<{ key?: string; label: string; max?: number; guidance?: string | null }>; active?: boolean };
  const criteria = (body.criteria?.length ? body.criteria : DEFAULT_SCORECARD_CRITERIA).map((c, idx) => ({
    key: (c.key || c.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `criterion_${idx + 1}`).slice(0, 80),
    label: c.label.trim().slice(0, 160),
    max: c.max ?? 20,
    ...(c.guidance?.trim() ? { guidance: c.guidance.trim().slice(0, 500) } : {}),
  }));
  try {
    const { rows } = await pg.query(
      `INSERT INTO qa_scorecards (account_id, workspace_id, name, description, criteria, active, created_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::uuid) RETURNING *`,
      [auth.accountId, auth.workspaceId ?? null, body.name.trim(), body.description?.trim() || null, JSON.stringify(criteria), body.active !== false, auth.userId],
    );
    res.status(201).json({ scorecard: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to create QA scorecard');
    res.status(500).json({ error: 'Failed to create QA scorecard' });
  }
});

// PATCH /api/phone/qa/scorecards/:id
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.patch('/qa/scorecards/:id', validate(scorecardSchema.partial()), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canReviewQa(auth)) { res.status(403).json({ error: 'Admin or QA Reviewer access required to manage QA scorecards' }); return; }
  const body = req.body as { name?: string; description?: string | null; criteria?: Array<{ key?: string; label: string; max?: number; guidance?: string | null }>; active?: boolean };
  const sets: string[] = ['updated_at = NOW()'];
  const values: unknown[] = [req.params.id, auth.accountId, auth.workspaceId ?? null];
  let i = 4;
  if (body.name !== undefined) { sets.push(`name = $${i++}`); values.push(body.name.trim()); }
  if (body.description !== undefined) { sets.push(`description = $${i++}`); values.push(body.description?.trim() || null); }
  if (body.active !== undefined) { sets.push(`active = $${i++}`); values.push(body.active); }
  if (body.criteria !== undefined) {
    const criteria = body.criteria.map((c, idx) => ({
      key: (c.key || c.label.toLowerCase().replace(/[^a-z0-9]+/g, '_') || `criterion_${idx + 1}`).slice(0, 80),
      label: c.label.trim().slice(0, 160), max: c.max ?? 20,
      ...(c.guidance?.trim() ? { guidance: c.guidance.trim().slice(0, 500) } : {}),
    }));
    sets.push(`criteria = $${i++}::jsonb`); values.push(JSON.stringify(criteria));
  }
  try {
    // skylos: ignore-start SKY-D211 SET clause is static column fragments; all values are bound parameters
    const { rows } = await pg.query(
      `UPDATE qa_scorecards SET ${sets.join(', ')}
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid RETURNING *`,
      values,
    );
    // skylos: ignore-end
    if (!rows[0]) { res.status(404).json({ error: 'Scorecard not found' }); return; }
    res.json({ scorecard: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update QA scorecard');
    res.status(500).json({ error: 'Failed to update QA scorecard' });
  }
});

// POST /api/phone/calls/:id/ai-review — score a call with the AI QA reviewer.
// Stores a completed review with per-criterion reasons and flags calls that
// need a human re-review (low confidence, sensitive topics, low scores).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/calls/:id/ai-review', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canReviewQa(auth)) { res.status(403).json({ error: 'QA / team lead access required to run AI QA reviews' }); return; }
  const body = (req.body ?? {}) as { scorecardId?: string | null };
  try {
    const result = await aiReviewCall(pg, {
      accountId: auth.accountId,
      workspaceId: auth.workspaceId ?? null,
      callId: req.params.id,
      userId: auth.userId,
      scorecardId: body.scorecardId ?? null,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.status(result.status).json({ review: result.review, mode: result.mode, flagged: result.flagged });
  } catch (err) {
    logger.error({ err }, 'Failed to run AI QA review');
    res.status(500).json({ error: 'Failed to run AI QA review' });
  }
});

// POST /api/phone/qa/ai-review — batch review recent calls that have a
// transcript and no completed review yet. Tiny cap keeps cost predictable.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/qa/ai-review', validate(z.object({
  scorecardId: z.string().uuid().nullable().optional(),
  limit: z.number().int().min(1).max(10).optional(),
})), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canReviewQa(auth)) { res.status(403).json({ error: 'QA / team lead access required to run AI QA reviews' }); return; }
  const body = req.body as { scorecardId?: string | null; limit?: number };
  const limit = Math.max(1, Math.min(10, Number(body.limit) || 5));
  try {
    const candidates = await pg.query<{ id: string }>(
      `SELECT c.id FROM calls c
       WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND EXISTS (SELECT 1 FROM call_transcripts t WHERE t.call_id = c.id AND COALESCE(t.transcript, '') <> '')
         AND NOT EXISTS (
           SELECT 1 FROM qa_reviews r WHERE r.call_id = c.id AND r.status = 'completed'
             AND (r.review_source <> 'ai' OR r.requires_human_review = FALSE)
         )
       ORDER BY c.started_at DESC LIMIT $3`,
      [auth.accountId, auth.workspaceId ?? null, limit],
    );
    let reviewed = 0;
    let flagged = 0;
    const results: Array<Record<string, unknown>> = [];
    for (const row of candidates.rows) {
      const result = await aiReviewCall(pg, {
        accountId: auth.accountId,
        workspaceId: auth.workspaceId ?? null,
        callId: row.id,
        userId: auth.userId,
        scorecardId: body.scorecardId ?? null,
      });
      if (result.ok) {
        reviewed += 1;
        if (result.flagged) flagged += 1;
        results.push({ callId: row.id, review: result.review, flagged: result.flagged, mode: result.mode });
      } else {
        results.push({ callId: row.id, error: result.error, code: result.code });
      }
    }
    res.json({ reviewed, flagged, remaining: Math.max(0, candidates.rows.length - reviewed), results });
  } catch (err) {
    logger.error({ err }, 'Failed to run batch AI QA reviews');
    res.status(500).json({ error: 'Failed to run AI QA reviews' });
  }
});

// GET /api/phone/qa/aggregate?days=30 — QA performance rollup for the period.
// Reviewers/admins see team totals, per-agent scores and per-criterion averages.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/qa/aggregate', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canReviewQa(auth)) { res.status(403).json({ error: 'QA / team lead access required to view QA aggregates' }); return; }
  const requested = Number(req.query.days);
  const days = [7, 30, 90, 365].includes(requested) ? requested : 30;
  const workspaceId = auth.workspaceId ?? null;
  const scope = `r.account_id = $1 AND r.workspace_id IS NOT DISTINCT FROM $2::uuid
    AND r.status = 'completed' AND r.created_at >= NOW() - ($3::int * INTERVAL '1 day')`;
  try {
    const [summaryRes, agentRes, criteriaRes, trendRes, pendingRes] = await Promise.all([
      pg.query<{ total_reviews: number; avg_score: number | null }>(
        `SELECT COUNT(*)::int AS total_reviews,
                ROUND(AVG(r.total_score)::numeric, 1)::float AS avg_score
         FROM qa_reviews r
         JOIN calls c ON c.id = r.call_id
         WHERE ${scope}`,
        [auth.accountId, workspaceId, days],
      ),
      pg.query<{ agent_id: string | null; agent_name: string; reviews: number; avg_score: number | null }>(
        `SELECT c.agent_id::text AS agent_id,
                COALESCE(NULLIF(u.display_name, ''), u.email, 'Unassigned') AS agent_name,
                COUNT(*)::int AS reviews,
                ROUND(AVG(r.total_score)::numeric, 1)::float AS avg_score
         FROM qa_reviews r
         JOIN calls c ON c.id = r.call_id
         LEFT JOIN users u ON u.id = c.agent_id
         WHERE ${scope}
         GROUP BY c.agent_id, u.display_name, u.email
         ORDER BY avg_score DESC NULLS LAST, reviews DESC`,
        [auth.accountId, workspaceId, days],
      ),
      pg.query<{ key: string; label: string; avg_score: number | null; avg_max: number | null; count: number }>(
        `SELECT COALESCE(s->>'key', 'criterion') AS key,
                COALESCE(MAX(s->>'label'), MAX(s->>'key'), 'Criterion') AS label,
                ROUND(AVG((s->>'score')::numeric), 1)::float AS avg_score,
                ROUND(AVG((s->>'max')::numeric), 1)::float AS avg_max,
                COUNT(*)::int AS count
         FROM qa_reviews r
         JOIN calls c ON c.id = r.call_id
         CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.scores, '[]'::jsonb)) AS s
         WHERE ${scope}
         GROUP BY 1
         ORDER BY 1`,
        [auth.accountId, workspaceId, days],
      ),
      pg.query<{ day: string; avg_score: number | null; reviews: number }>(
        `SELECT to_char(r.created_at, 'YYYY-MM-DD') AS day,
                ROUND(AVG(r.total_score)::numeric, 1)::float AS avg_score,
                COUNT(*)::int AS reviews
         FROM qa_reviews r
         JOIN calls c ON c.id = r.call_id
         WHERE ${scope}
         GROUP BY 1
         ORDER BY 1`,
        [auth.accountId, workspaceId, days],
      ),
      pg.query<{ pending: number }>(
        `SELECT COUNT(*)::int AS pending
         FROM calls c
         WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
           AND c.recording_available = TRUE
           AND NOT EXISTS (
             SELECT 1 FROM qa_reviews r WHERE r.call_id = c.id AND r.status = 'completed'
           )`,
        [auth.accountId, workspaceId],
      ),
    ]);
    const summary = summaryRes.rows[0] ?? { total_reviews: 0, avg_score: null };
    res.json({
      days,
      totalReviews: Number(summary.total_reviews ?? 0),
      avgScore: summary.avg_score != null ? Number(summary.avg_score) : null,
      pendingCalls: Number(pendingRes.rows[0]?.pending ?? 0),
      agents: agentRes.rows,
      criteria: criteriaRes.rows,
      trend: trendRes.rows,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to load QA aggregate');
    res.status(500).json({ error: 'Failed to load QA performance' });
  }
});

// GET /api/phone/qa/reviews
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/qa/reviews', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const reviewer = canReviewQa(auth);
  const callId = typeof req.query.call_id === 'string' ? req.query.call_id.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const values: unknown[] = [auth.accountId, auth.workspaceId ?? null];
  const conditions: string[] = ['r.account_id = $1', 'r.workspace_id IS NOT DISTINCT FROM $2::uuid'];
  let i = 3;
  if (callId) { conditions.push(`r.call_id = $${i++}::uuid`); values.push(callId); }
  if (status) { conditions.push(`r.status = $${i++}`); values.push(status); }
  if (!reviewer) {
    // Agents only see completed scores/notes for their own calls.
    conditions.push('r.status = \'completed\'');
    conditions.push(`c.agent_id = $${i++}::uuid`);
    values.push(auth.userId);
  }
  const selectFields = reviewer
    ? `r.*, s.name AS scorecard_name, u.display_name AS reviewer_name,
       c.from_number, c.to_number, c.started_at, c.direction, ct.name AS contact_name`
    : `r.id, r.call_id, r.total_score, r.notes, r.status, r.created_at,
       r.review_source, r.review_reason,
       c.from_number, c.to_number, c.started_at, c.direction, ct.name AS contact_name`;
  try {
    // skylos: ignore-start SKY-D211 select/where fragments are static strings; all values are bound parameters
    const { rows } = await pg.query(
      `SELECT ${selectFields}
       FROM qa_reviews r
       LEFT JOIN qa_scorecards s ON s.id = r.scorecard_id
       LEFT JOIN users u ON u.id = r.reviewer_id
       LEFT JOIN calls c ON c.id = r.call_id
       LEFT JOIN contacts ct ON ct.id = c.contact_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY r.created_at DESC LIMIT 100`,
      values,
    );
    // skylos: ignore-end
    res.json({ reviews: rows });
  } catch (err) {
    logger.error({ err }, 'Failed to list QA reviews');
    res.status(500).json({ error: 'Failed to list QA reviews' });
  }
});

const reviewSchema = z.object({
  callId: z.string().uuid(),
  scorecardId: z.string().uuid().optional(),
  scores: z.array(z.object({
    key: z.string().max(80).optional(),
    label: z.string().max(160).optional(),
    score: z.number(),
    max: z.number().positive().max(100).optional(),
  })).min(1).max(30),
  notes: z.string().max(5000).nullable().optional(),
  status: z.enum(['completed', 'draft']).optional(),
});

// POST /api/phone/qa/reviews
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/qa/reviews', validate(reviewSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!canReviewQa(auth)) { res.status(403).json({ error: 'QA / team lead access required to submit reviews' }); return; }
  const body = req.body as {
    callId: string; scorecardId?: string;
    scores: Array<{ key?: string; label?: string; score: number; max?: number }>;
    notes?: string | null; status?: 'completed' | 'draft';
  };
  try {
    const call = await pg.query<{ id: string }>(
      'SELECT id FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
      [body.callId, auth.accountId, auth.workspaceId ?? null],
    );
    if (!call.rows[0]) { res.status(404).json({ error: 'Call not found' }); return; }
    let scorecardId = body.scorecardId ?? null;
    let criteria: Array<{ key: string; label: string; max: number }> = DEFAULT_SCORECARD_CRITERIA;
    if (scorecardId) {
      const sc = await pg.query<{ criteria: Array<{ key: string; label: string; max: number }> }>(
        'SELECT criteria FROM qa_scorecards WHERE id = $1::uuid AND account_id = $2 LIMIT 1',
        [scorecardId, auth.accountId],
      );
      if (!sc.rows[0]) { res.status(404).json({ error: 'Scorecard not found' }); return; }
      criteria = sc.rows[0].criteria ?? DEFAULT_SCORECARD_CRITERIA;
    } else {
      await ensureDefaultScorecard(pg, auth.accountId, auth.workspaceId ?? null);
      const sc = await pg.query<{ id: string; criteria: Array<{ key: string; label: string; max: number }> }>(
        `SELECT id, criteria FROM qa_scorecards
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND active = TRUE
         ORDER BY created_at ASC LIMIT 1`,
        [auth.accountId, auth.workspaceId ?? null],
      );
      if (sc.rows[0]) { scorecardId = sc.rows[0].id; criteria = sc.rows[0].criteria ?? DEFAULT_SCORECARD_CRITERIA; }
    }
    const byKey = new Map(body.scores.map((s, idx) => [s.key || criteria[idx]?.key || `criterion_${idx + 1}`, s]));
    const normalizedScores = criteria.map((c, idx) => {
      const submitted = byKey.get(c.key) ?? body.scores[idx];
      const raw = Number(submitted?.score ?? 0);
      const max = Number(c.max ?? submitted?.max ?? 20);
      return { key: c.key, label: c.label, score: Math.max(0, Math.min(max, Number.isFinite(raw) ? raw : 0)), max };
    });
    const rawTotal = normalizedScores.reduce((sum, s) => sum + s.score, 0);
    const maxTotal = normalizedScores.reduce((sum, s) => sum + s.max, 0);
    const totalScore = maxTotal > 0 ? Math.round((rawTotal / maxTotal) * 10000) / 100 : 0;
    const { rows } = await pg.query(
      `INSERT INTO qa_reviews (call_id, account_id, workspace_id, scorecard_id, reviewer_id, scores, total_score, status, notes)
       VALUES ($1::uuid, $2, $3, $4::uuid, $5::uuid, $6::jsonb, $7, $8, $9) RETURNING *`,
      [body.callId, auth.accountId, auth.workspaceId ?? null, scorecardId, auth.userId, JSON.stringify(normalizedScores), totalScore, body.status ?? 'completed', body.notes?.trim() || null],
    );
    res.status(201).json({ review: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to submit QA review');
    res.status(500).json({ error: 'Failed to submit QA review' });
  }
});
