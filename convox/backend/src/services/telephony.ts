/**
 * Telephony provider integration (Twilio Programmable Voice first).
 *
 * Credentials come from env (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN) so the
 * integration is provider-ready without storing secrets in phone number rows.
 * When credentials are absent, webhook ingestion and call log/recording/QA/AI
 * features still work for simulated/provider-bridged calls; outbound/transfer
 * APIs return a clear PROVIDER_NOT_CONFIGURED error.
 */
import crypto from 'crypto';
import { logger } from '../config/logger';

export interface TwilioConfig {
  accountSid: string;
  authToken: string;
}

export function getTwilioConfig(): TwilioConfig | null {
  const accountSid = (process.env.TWILIO_ACCOUNT_SID ?? '').trim();
  const authToken = (process.env.TWILIO_AUTH_TOKEN ?? '').trim();
  if (!accountSid || !authToken) return null;
  return { accountSid, authToken };
}

export function telephonyProviderStatus(): { provider: string; configured: boolean } {
  return { provider: 'twilio', configured: Boolean(getTwilioConfig()) };
}

export function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function normalizePhoneNumber(value: unknown): string {
  const raw = String(value ?? '').trim();
  const digits = raw.replace(/[^\d+]/g, '');
  if (!digits) return '';
  return digits.startsWith('+') ? `+${digits.slice(1).replace(/\+/g, '')}` : `+${digits.replace(/\+/g, '')}`;
}

export async function twilioApi(
  method: 'GET' | 'POST',
  path: string,
  params?: Record<string, string>,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const cfg = getTwilioConfig();
  if (!cfg) return { ok: false, status: 503, data: { error: 'Twilio is not configured' } };
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}${path}`;
  const auth = Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString('base64');
  try {
    const body = params ? new URLSearchParams(params).toString() : undefined;
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Basic ${auth}`,
        ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(body ? { body } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) logger.warn({ status: res.status, path, data }, 'Twilio API request failed');
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    logger.warn({ err, path }, 'Twilio API request error');
    return { ok: false, status: 502, data: { error: 'Twilio request failed' } };
  }
}

export async function createTwilioOutboundCall(input: {
  to: string;
  from: string;
  url: string;
  statusCallbackUrl: string;
  recordingStatusCallbackUrl?: string;
}): Promise<{ ok: boolean; status: number; callSid?: string; data: Record<string, unknown> }> {
  const params: Record<string, string> = {
    To: input.to,
    From: input.from,
    Url: input.url,
    StatusCallback: input.statusCallbackUrl,
    StatusCallbackEvent: 'initiated ringing answered completed',
    StatusCallbackMethod: 'POST',
    Record: 'true',
  };
  if (input.recordingStatusCallbackUrl) {
    params.RecordingStatusCallback = input.recordingStatusCallbackUrl;
    params.RecordingStatusCallbackMethod = 'POST';
  }
  const result = await twilioApi('POST', '/Calls.json', params);
  const sid = typeof result.data.sid === 'string' ? result.data.sid : undefined;
  return { ok: result.ok, status: result.status, callSid: sid, data: result.data };
}

export async function redirectTwilioCall(callSid: string, twiml: string): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  return twilioApi('POST', `/Calls/${encodeURIComponent(callSid)}.json`, { Twiml: twiml });
}

export async function fetchTwilioRecording(url: string): Promise<{ ok: boolean; status: number; body?: Buffer; contentType?: string }> {
  const cfg = getTwilioConfig();
  if (!cfg) return { ok: false, status: 503 };
  const auth = Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString('base64');
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) return { ok: false, status: res.status };
    return {
      ok: true,
      status: res.status,
      body: Buffer.from(await res.arrayBuffer()),
      contentType: res.headers.get('content-type') ?? 'audio/mpeg',
    };
  } catch (err) {
    logger.warn({ err }, 'Failed to fetch Twilio recording');
    return { ok: false, status: 502 };
  }
}

/** Validate Twilio's X-Twilio-Signature when TWILIO_AUTH_TOKEN is configured. */
export function validateTwilioSignature(
  url: string,
  params: Record<string, unknown>,
  signature: string | undefined,
): boolean {
  const cfg = getTwilioConfig();
  if (!cfg) return true; // provider credentials not configured yet — accept simulated callbacks
  if (!signature) return false;
  const sorted = Object.keys(params).sort();
  let data = url;
  for (const key of sorted) {
    const value = Array.isArray(params[key]) ? String((params[key] as unknown[])[0] ?? '') : String(params[key] ?? '');
    data += key + value;
  }
  const expected = crypto.createHmac('sha1', cfg.authToken).update(data).digest('base64');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function twilioVoiceTwiml(input: {
  baseUrl: string;
  callId: string;
  forwardingTo?: string | null;
  voicemailGreeting?: string;
}): string {
  const recordingCb = `${input.baseUrl}/recording?callId=${encodeURIComponent(input.callId)}`;
  if (input.forwardingTo) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Dial timeout="25" answerOnBridge="true" record="record-from-answer" recordingStatusCallback="${escapeXml(recordingCb)}" recordingStatusCallbackMethod="POST">
    <Number>${escapeXml(input.forwardingTo)}</Number>
  </Dial>
</Response>`;
  }
  const greeting = input.voicemailGreeting || 'Thanks for calling. No one is available right now. Please leave a message after the tone.';
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice">${escapeXml(greeting)}</Say>
  <Record maxLength="180" playBeep="true" recordingStatusCallback="${escapeXml(recordingCb)}" recordingStatusCallbackMethod="POST" />
</Response>`;
}

export function twilioOutboundBridgeTwiml(input: {
  baseUrl: string;
  callId: string;
  callerId: string;
  bridgeTo: string;
}): string {
  const recordingCb = `${input.baseUrl}/recording?callId=${encodeURIComponent(input.callId)}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice">Connecting your call.</Say>
  <Dial timeout="30" answerOnBridge="true" callerId="${escapeXml(input.callerId)}" record="record-from-answer" recordingStatusCallback="${escapeXml(recordingCb)}" recordingStatusCallbackMethod="POST">
    <Number>${escapeXml(input.bridgeTo)}</Number>
  </Dial>
</Response>`;
}
