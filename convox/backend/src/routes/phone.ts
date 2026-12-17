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

export const phoneWebhooksRouter: Router = Router();
export const phoneRouter: Router = Router();

const ADMIN_ROLES = new Set(['workspace_admin', 'super_admin_s1', 'super_admin_s2']);
function isAdminRole(role: string | undefined | null): boolean {
  return Boolean(role && ADMIN_ROLES.has(role));
}

const DEFAULT_SCORECARD_CRITERIA = [
  { key: 'opening', label: 'Professional opening', max: 20 },
  { key: 'listening', label: 'Listening & empathy', max: 20 },
  { key: 'resolution', label: 'Issue resolution', max: 25 },
  { key: 'accuracy', label: 'Accuracy & compliance', max: 20 },
  { key: 'closing', label: 'Clear next steps / closing', max: 15 },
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
    const { rows } = await pg.query(
      `UPDATE phone_numbers SET ${sets.join(', ')}
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid RETURNING *`,
      values,
    );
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
              AND NOT EXISTS (SELECT 1 FROM qa_reviews r WHERE r.call_id = c.id AND r.status = 'completed')) AS qa_pending,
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
      conditions.push(`c.recording_available = TRUE AND NOT EXISTS (SELECT 1 FROM qa_reviews r WHERE r.call_id = c.id AND r.status = 'completed')`);
    } else if (qa === 'reviewed') {
      conditions.push(`EXISTS (SELECT 1 FROM qa_reviews r WHERE r.call_id = c.id AND r.status = 'completed')`);
    }
    if (search) {
      conditions.push(`(COALESCE(c.from_number,'') ILIKE '%' || $${i} || '%' OR COALESCE(c.to_number,'') ILIKE '%' || $${i} || '%' OR COALESCE(ct.name,'') ILIKE '%' || $${i} || '%' OR COALESCE(ct.email,'') ILIKE '%' || $${i} || '%')`);
      values.push(search);
      i += 1;
    }
    if (!isAdminRole(auth.role)) {
      conditions.push(`c.agent_id = $${i++}::uuid`);
      values.push(auth.userId);
    }
    const limit = Math.max(1, Math.min(200, parseInt(String(req.query.limit ?? '50'), 10) || 50));
    const offset = Math.max(0, parseInt(String(req.query.offset ?? '0'), 10) || 0);
    values.push(limit, offset);
    const { rows } = await pg.query(
      `SELECT c.*, ct.name AS contact_name, ct.email AS contact_email, ct.phone AS contact_phone,
              u.display_name AS agent_name,
              (SELECT row_to_json(r) FROM (
                 SELECT r.id, r.total_score, r.status, r.notes, r.created_at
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
  if (!isAdminRole(auth.role)) { res.status(403).json({ error: 'Admin access required to start outbound calls' }); return; }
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
    if (!isAdminRole(auth.role) && call.agent_id !== auth.userId) { res.status(403).json({ error: 'Not allowed to attach a recording to this call' }); return; }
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
    if (!isAdminRole(auth.role) && call.agent_id !== auth.userId) { res.status(403).json({ error: 'Not allowed to listen to this recording' }); return; }
    const recRes = await pg.query<{ storage_key: string | null; url: string | null; mime_type: string | null }>(
      `SELECT storage_key, url, mime_type FROM call_recordings
       WHERE call_id = $1::uuid AND status = 'ready' ORDER BY created_at DESC LIMIT 1`,
      [call.id],
    );
    const rec = recRes.rows[0];
    if (!rec) { res.status(404).json({ error: 'Recording not available' }); return; }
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
    if (!isAdminRole(auth.role) && call.agent_id && call.agent_id !== auth.userId) {
      res.status(403).json({ error: 'Not allowed to view this call' });
      return;
    }
    const [recordings, transcript, summary, reviews] = await Promise.all([
      pg.query('SELECT id, provider, provider_recording_id, mime_type, duration_seconds, file_size, consent_recorded, status, created_at FROM call_recordings WHERE call_id = $1::uuid ORDER BY created_at DESC', [req.params.id]),
      pg.query('SELECT * FROM call_transcripts WHERE call_id = $1::uuid LIMIT 1', [req.params.id]),
      pg.query('SELECT * FROM call_summaries WHERE call_id = $1::uuid LIMIT 1', [req.params.id]),
      pg.query(
        `SELECT r.*, s.name AS scorecard_name, u.display_name AS reviewer_name
         FROM qa_reviews r
         LEFT JOIN qa_scorecards s ON s.id = r.scorecard_id
         LEFT JOIN users u ON u.id = r.reviewer_id
         WHERE r.call_id = $1::uuid ORDER BY r.created_at DESC`,
        [req.params.id],
      ),
    ]);
    res.json({
      call,
      recordings: recordings.rows,
      transcript: transcript.rows[0] ?? null,
      summary: summary.rows[0] ?? null,
      qaReviews: reviews.rows,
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
  if (!isAdminRole(auth.role)) { res.status(403).json({ error: 'Admin or team lead access required to transfer calls' }); return; }
  try {
    const callRes = await pg.query<{ id: string; provider_call_id: string | null; status: string; provider: string; metadata: Record<string, unknown> | null }>(
      'SELECT id, provider_call_id, status, provider, metadata FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    const call = callRes.rows[0];
    if (!call) { res.status(404).json({ error: 'Call not found' }); return; }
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
  })).min(1).max(30).optional(),
  active: z.boolean().optional(),
});

// POST /api/phone/qa/scorecards
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.post('/qa/scorecards', validate(scorecardSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  if (!isAdminRole(auth.role)) { res.status(403).json({ error: 'Admin access required to manage QA scorecards' }); return; }
  const body = req.body as { name: string; description?: string | null; criteria?: Array<{ key?: string; label: string; max?: number }>; active?: boolean };
  const criteria = (body.criteria?.length ? body.criteria : DEFAULT_SCORECARD_CRITERIA).map((c, idx) => ({
    key: (c.key || c.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `criterion_${idx + 1}`).slice(0, 80),
    label: c.label.trim().slice(0, 160),
    max: c.max ?? 20,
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
  if (!isAdminRole(auth.role)) { res.status(403).json({ error: 'Admin access required to manage QA scorecards' }); return; }
  const body = req.body as { name?: string; description?: string | null; criteria?: Array<{ key?: string; label: string; max?: number }>; active?: boolean };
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
    }));
    sets.push(`criteria = $${i++}::jsonb`); values.push(JSON.stringify(criteria));
  }
  try {
    const { rows } = await pg.query(
      `UPDATE qa_scorecards SET ${sets.join(', ')}
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid RETURNING *`,
      values,
    );
    if (!rows[0]) { res.status(404).json({ error: 'Scorecard not found' }); return; }
    res.json({ scorecard: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update QA scorecard');
    res.status(500).json({ error: 'Failed to update QA scorecard' });
  }
});

// GET /api/phone/qa/reviews
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
phoneRouter.get('/qa/reviews', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const callId = typeof req.query.call_id === 'string' ? req.query.call_id.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const values: unknown[] = [auth.accountId, auth.workspaceId ?? null];
  const conditions: string[] = ['r.account_id = $1', 'r.workspace_id IS NOT DISTINCT FROM $2::uuid'];
  let i = 3;
  if (callId) { conditions.push(`r.call_id = $${i++}::uuid`); values.push(callId); }
  if (status) { conditions.push(`r.status = $${i++}`); values.push(status); }
  try {
    const { rows } = await pg.query(
      `SELECT r.*, s.name AS scorecard_name, u.display_name AS reviewer_name,
              c.from_number, c.to_number, c.started_at, c.direction,
              ct.name AS contact_name
       FROM qa_reviews r
       LEFT JOIN qa_scorecards s ON s.id = r.scorecard_id
       LEFT JOIN users u ON u.id = r.reviewer_id
       LEFT JOIN calls c ON c.id = r.call_id
       LEFT JOIN contacts ct ON ct.id = c.contact_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY r.created_at DESC LIMIT 100`,
      values,
    );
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
  if (!isAdminRole(auth.role)) { res.status(403).json({ error: 'QA / team lead access required to submit reviews' }); return; }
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
