import { config } from '../config';
import { logger } from '../config/logger';
import { verifyMetaWebhookSignature } from './metaGraph';

// WhatsApp Meta Cloud API adapter (PRD v6.1 FR-3.2.3, D4). ConvoCX owns the
// Meta app (CON-836 runbook §2); customers connect their WhatsApp Business
// Account (WABA) through the Embedded Signup flow — Meta's client-side SDK
// returns a system-user access token + WABA id, and the frontend hands them
// back to this backend to provision a channel (see routes/whatsappOAuth.ts).
//
// The Cloud API (graph.facebook.com/{version}/{phone-number-id}/messages) is
// called directly over HTTPS, keeping the backend dependency surface small and
// matching the gmail/metaGraph adapter style. Templates and the 24h customer
// service window are handled here; inbound webhook ingestion lives in
// services/whatsappIngest.ts.

const GRAPH_BASE = 'https://graph.facebook.com';
const GRAPH_PATH_RE = /^\/[A-Za-z0-9_/-]+$/;
const META_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface WhatsAppSendResult {
  messageId?: string;
  error?: string;
  code?: number;
  errorSubcode?: number;
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  status: string;
  category: string;
  language: string;
  components: Array<Record<string, unknown>>;
}

export interface WhatsAppPhoneNumberInfo {
  id: string;
  displayPhoneNumber?: string;
  verifiedName?: string;
  qualityRating?: string;
  codeVerificationStatus?: string;
}

export interface WhatsAppWebhookMessage {
  from: string;
  id: string;
  timestamp: string;
  type: 'text' | 'image' | 'video' | 'audio' | 'document' | 'location' | 'contacts' | 'sticker' | 'reaction' | 'unsupported';
  textBody?: string;
  caption?: string;
  media?: { mimeType?: string; sha256?: string; id?: string } | null;
  errors?: Array<{ code?: number; title?: string }>;
  // Raw Meta payload fields (webhook shape) — present on the raw message
  // before normalizeWhatsAppMessage collapses them into textBody/caption/media.
  text?: { body?: string };
  image?: { mime_type?: string; sha256?: string; id?: string; caption?: string };
  video?: { mime_type?: string; sha256?: string; id?: string; caption?: string };
  audio?: { mime_type?: string; sha256?: string; id?: string };
  document?: { mime_type?: string; sha256?: string; id?: string; caption?: string };
  location?: { latitude?: number; longitude?: number; name?: string; address?: string };
}

export interface WhatsAppWebhookValue {
  messaging_product: 'whatsapp';
  metadata: {
    display_phone_number: string;
    phone_number_id: string;
  };
  contacts?: Array<{ wa_id: string; profile?: { name?: string } }>;
  messages?: WhatsAppWebhookMessage[];
  statuses?: Array<{
    id?: string;
    status?: string;
    timestamp?: string;
    recipient_id?: string;
  }>;
}

export interface WhatsAppWebhookEntry {
  id: string;
  changes: Array<{ field: string; value: WhatsAppWebhookValue }>;
}

export interface WhatsAppWebhookPayload {
  object: 'whatsapp';
  entry?: WhatsAppWebhookEntry[];
}

export function isWhatsAppConfigured(): boolean {
  // Owned Meta app (embedded signup) requires app id + app secret. The Cloud
  // API send path additionally needs per-channel credentials which live in the
  // channels row, so "configured" here only gates the connect flow.
  return Boolean(config.meta.appId && config.meta.appSecret);
}

export const whatsAppConfigured = isWhatsAppConfigured;

export interface WhatsAppEmbeddedConfig {
  configured: boolean;
  appId: string | null;
  version: string | null;
  /** Meta-hosted Embedded Signup landing URL — one-click popup, no SDK. */
  onboardUrl: string | null;
  /** Backend holds a system-user token, so the browser never pastes one. */
  hasSystemToken: boolean;
  note: string;
}

export function getWhatsAppEmbeddedConfig(): WhatsAppEmbeddedConfig {
  if (!isWhatsAppConfigured()) {
    return {
      configured: false,
      appId: null,
      version: null,
      onboardUrl: null,
      hasSystemToken: false,
      note: 'Meta app not configured (FACEBOOK_APP_ID / FACEBOOK_APP_SECRET). See CON-836 runbook §2.',
    };
  }
  const configId = process.env.WHATSAPP_CONFIG_ID || '';
  const onboardUrl = configId
    ? `https://business.facebook.com/messaging/whatsapp/onboard/?app_id=${config.meta.appId}&config_id=${configId}&extras=${encodeURIComponent(JSON.stringify({ sessionInfoVersion: '3', version: 'v4' }))}`
    : null;
  return {
    configured: true,
    appId: config.meta.appId,
    version: config.meta.apiVersion.replace('v', ''),
    onboardUrl,
    hasSystemToken: Boolean(process.env.WHATSAPP_SYSTEM_USER_TOKEN),
    note: 'WhatsApp Embedded Signup is available. The frontend opens Meta\'s hosted onboarding and posts the session back to /api/channels/oauth/whatsapp/embedded/connect.',
  };
}

export function buildWhatsAppGraphUrl(version: string, path: string, query: Record<string, string | undefined>): string {
  if (!GRAPH_PATH_RE.test(path)) throw new Error('Invalid WhatsApp Graph API path');
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v != null && v !== '') qs.set(k, v);
  }
  return `${GRAPH_BASE}/${version}${path}${qs.toString() ? `?${qs.toString()}` : ''}`;
}

async function graphGet<T>(path: string, params: Record<string, string | undefined>): Promise<T> {
  const url = buildWhatsAppGraphUrl(config.meta.apiVersion, path, params);
  const res = await fetch(url);
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number; error_subcode?: number } };
  if (!res.ok || json.error?.message) {
    const err = new Error(json.error?.message || `WhatsApp Graph API GET ${path} failed: ${res.status}`) as Error & {
      code?: number;
      errorSubcode?: number;
    };
    err.code = json.error?.code;
    err.errorSubcode = json.error?.error_subcode;
    throw err;
  }
  return json;
}

async function graphPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const url = buildWhatsAppGraphUrl(config.meta.apiVersion, path, {});
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
  if (!res.ok || json.error?.message) {
    const err = new Error(json.error?.message || `WhatsApp Graph API POST ${path} failed: ${res.status}`) as Error & { code?: number };
    err.code = json.error?.code;
    throw err;
  }
  return json;
}

async function graphDelete<T>(path: string, params: Record<string, string | undefined>): Promise<T> {
  const url = buildWhatsAppGraphUrl(config.meta.apiVersion, path, params);
  const res = await fetch(url, { method: 'DELETE' });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
  if (!res.ok || json.error?.message) {
    const err = new Error(json.error?.message || `WhatsApp Graph API DELETE ${path} failed: ${res.status}`) as Error & { code?: number };
    err.code = json.error?.code;
    throw err;
  }
  return json;
}

/**
 * Verify a pair of WhatsApp Business Management credentials (system-user token
 * from Embedded Signup, or a WABA access token) against the Graph API. Returns
 * WABA identity when valid. `reachable` distinguishes a definitive rejection
 * (Meta answered) from a network failure so callers can degrade gracefully.
 */
export async function validateWhatsAppWaba(
  wabaId: string,
  accessToken: string,
): Promise<{ valid: boolean; reachable: boolean; name?: string; id?: string; error?: string }> {
  if (!META_ID_RE.test(wabaId)) {
    return { valid: false, reachable: true, error: 'Invalid WhatsApp Business Account ID' };
  }
  try {
    const json = await graphGet<{ id?: string; name?: string }>(`/${encodeURIComponent(wabaId)}`, {
      access_token: accessToken,
      fields: 'id,name',
    });
    return { valid: true, reachable: true, name: json.name, id: json.id };
  } catch (err: any) {
    if (err.code !== undefined || err.message?.includes('Graph API')) {
      return { valid: false, reachable: true, error: err.message };
    }
    logger.warn({ err }, 'WhatsApp WABA validation network failure');
    return { valid: false, reachable: false, error: 'WhatsApp Graph API unreachable — credentials not verified' };
  }
}

/**
 * List the phone numbers on a WABA so Embedded Signup can pick the number to
 * attach, or the connect flow can resolve a phone number id from the WABA.
 */
export async function listWhatsAppPhoneNumbers(
  wabaId: string,
  accessToken: string,
): Promise<WhatsAppPhoneNumberInfo[]> {
  if (!META_ID_RE.test(wabaId)) throw new Error('Invalid WhatsApp Business Account ID');
  const json = await graphGet<{ data?: Array<{ id: string; display_phone_number?: string; verified_name?: string; quality_rating?: string; code_verification_status?: string }> }>(
    `/${encodeURIComponent(wabaId)}/phone_numbers`,
    { access_token: accessToken },
  );
  return (json.data ?? []).map((p) => ({
    id: p.id,
    displayPhoneNumber: p.display_phone_number,
    verifiedName: p.verified_name,
    qualityRating: p.quality_rating,
    codeVerificationStatus: p.code_verification_status,
  }));
}

/**
 * Validate a single phone number id + access token pair against the Cloud API.
 * Confirms the token is live and belongs to the given phone number.
 */
export async function validateWhatsAppPhoneNumber(
  phoneNumberId: string,
  accessToken: string,
): Promise<{ valid: boolean; reachable: boolean; phoneNumber?: string; verifiedName?: string; error?: string }> {
  if (!META_ID_RE.test(phoneNumberId)) {
    return { valid: false, reachable: true, error: 'Invalid WhatsApp phone number ID' };
  }
  try {
    const json = await graphGet<{ id?: string; display_phone_number?: string; verified_name?: string }>(
      `/${encodeURIComponent(phoneNumberId)}`,
      {
        access_token: accessToken,
        fields: 'id,display_phone_number,verified_name',
      },
    );
    return { valid: true, reachable: true, phoneNumber: json.display_phone_number, verifiedName: json.verified_name };
  } catch (err: any) {
    if (err.code !== undefined || err.message?.includes('Graph API')) {
      return { valid: false, reachable: true, error: err.message };
    }
    logger.warn({ err }, 'WhatsApp phone number validation network failure');
    return { valid: false, reachable: false, error: 'WhatsApp Graph API unreachable — phone number not verified' };
  }
}

/**
 * Send a message via the WhatsApp Cloud API. Text sends are only allowed inside
 * the 24h customer service window; template sends are allowed anytime. The
 * caller decides which based on the conversation's last inbound timestamp.
 */
export async function sendWhatsAppMessage(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  message: {
    text?: string;
    template?: { name: string; language: { code: string }; components?: Array<Record<string, unknown>> };
    /** Quote/reply to an inbound or outbound message id (Cloud API context). */
    contextMessageId?: string;
  },
): Promise<WhatsAppSendResult> {
  const url = buildWhatsAppGraphUrl(config.meta.apiVersion, `/${phoneNumberId}/messages`, {
    access_token: accessToken,
  });

  const body: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
  };
  if (message.template) {
    body.type = 'template';
    body.template = message.template;
  } else {
    body.type = 'text';
    body.text = { body: message.text ?? '' };
    if (message.contextMessageId) body.context = { message_id: message.contextMessageId };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!res.ok || json.error?.message) {
    return {
      error: json.error?.message || `WhatsApp message send failed: ${res.status}`,
      code: json.error?.code,
      errorSubcode: json.error?.error_subcode,
    };
  }
  return { messageId: json.messages?.[0]?.id };
}

/** Send an emoji reaction (WhatsApp reactions both ways): POST /{pnid}/messages type=reaction. Empty emoji removes the reaction. */
export async function sendWhatsAppReaction(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  messageId: string,
  emoji: string,
): Promise<WhatsAppSendResult> {
  const url = buildWhatsAppGraphUrl(config.meta.apiVersion, `/${phoneNumberId}/messages`, {
    access_token: accessToken,
  });
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'reaction',
      reaction: { message_id: messageId, emoji },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!res.ok || json.error?.message) {
    return {
      error: json.error?.message || `WhatsApp reaction failed: ${res.status}`,
      code: json.error?.code,
      errorSubcode: json.error?.error_subcode,
    };
  }
  return { messageId: json.messages?.[0]?.id };
}

/**
 * Upload media to the WhatsApp Cloud API and return its media id
 * (WhatsApp attachments: POST /{phone-number-id}/media, multipart).
 */
export async function uploadWhatsAppMedia(
  phoneNumberId: string,
  accessToken: string,
  file: { buffer: Buffer; contentType: string; filename: string },
): Promise<{ mediaId?: string; error?: string }> {
  const url = buildWhatsAppGraphUrl(config.meta.apiVersion, `/${phoneNumberId}/media`, {
    access_token: accessToken,
  });
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.contentType }), file.filename);
  form.append('messaging_product', 'whatsapp');
  form.append('type', file.contentType);
  const res = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
  const json = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
  if (!res.ok || json.error?.message) {
    return { error: json.error?.message || `WhatsApp media upload failed: ${res.status}` };
  }
  return { mediaId: json.id };
}

/** Initiate an outbound WhatsApp voice call (Calling API). Requires the
 *  whatsapp_business_calling permission on the app + an eligible WABA;
 *  Meta errors surface verbatim so the UI can explain them honestly. */
export async function initiateWhatsAppCall(
  phoneNumberId: string,
  accessToken: string,
  to: string,
): Promise<{ callId?: string; error?: string; code?: number }> {
  const url = buildWhatsAppGraphUrl(config.meta.apiVersion, `/${phoneNumberId}/calls`, {
    access_token: accessToken,
  });
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      actions: [{ action: 'connect' }],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    id?: string; call_id?: string; error?: { message?: string; code?: number };
  };
  if (!res.ok || json.error?.message) {
    return { error: json.error?.message || `WhatsApp call initiation failed: ${res.status}`, code: json.error?.code };
  }
  return { callId: json.call_id ?? json.id };
}

export type WhatsAppCallActionType = 'answer' | 'reject' | 'mute' | 'unmute' | 'terminate';

/** Answer / reject / mute / terminate an existing WhatsApp call. */
export async function whatsappCallAction(
  phoneNumberId: string,
  accessToken: string,
  callId: string,
  action: WhatsAppCallActionType,
): Promise<{ ok: boolean; error?: string; code?: number }> {
  const url = buildWhatsAppGraphUrl(config.meta.apiVersion, `/${phoneNumberId}/calls`, {
    access_token: accessToken,
  });
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      call_id: callId,
      actions: [{ action }],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number } };
  if (!res.ok || json.error?.message) {
    return { ok: false, error: json.error?.message || `WhatsApp call action failed: ${res.status}`, code: json.error?.code };
  }
  return { ok: true };
}

const WA_MEDIA_TYPE: Record<string, string> = {
  image: 'image',
  audio: 'audio',
  video: 'video',
  file: 'document',
};

/**
 * Send a media message (WhatsApp attachments both ways, Chatwoot parity):
 * type image|audio|video|document with the uploaded media id + caption.
 */
export async function sendWhatsAppMedia(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  media: { type: string; mediaId: string; caption?: string; contextMessageId?: string },
): Promise<WhatsAppSendResult> {
  const url = buildWhatsAppGraphUrl(config.meta.apiVersion, `/${phoneNumberId}/messages`, {
    access_token: accessToken,
  });
  const waType = WA_MEDIA_TYPE[media.type] ?? 'document';
  const payload: Record<string, unknown> = { id: media.mediaId };
  if (media.caption && waType !== 'audio' && waType !== 'sticker') payload.caption = media.caption;

  const body: Record<string, unknown> = { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: waType, [waType]: payload };
  if (media.contextMessageId) body.context = { message_id: media.contextMessageId };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!res.ok || json.error?.message) {
    return {
      error: json.error?.message || `WhatsApp media send failed: ${res.status}`,
      code: json.error?.code,
      errorSubcode: json.error?.error_subcode,
    };
  }
  return { messageId: json.messages?.[0]?.id };
}

/**
 * List message templates for a WABA (FR-3.2.3 templates). Templates are the
 * only message type permitted outside the 24h window.
 */
export async function listWhatsAppTemplates(
  wabaId: string,
  accessToken: string,
  opts: { status?: string; limit?: number } = {},
): Promise<WhatsAppTemplate[]> {
  const json = await graphGet<{
    data?: Array<{
      id?: string;
      name?: string;
      status?: string;
      category?: string;
      language?: string;
      components?: Array<Record<string, unknown>>;
    }>;
  }>(`/${wabaId}/message_templates`, {
    access_token: accessToken,
    status: opts.status,
    limit: opts.limit ? String(opts.limit) : undefined,
  });
  return (json.data ?? []).map((t) => ({
    id: t.id ?? '',
    name: t.name ?? '',
    status: t.status ?? '',
    category: t.category ?? '',
    language: t.language ?? '',
    components: t.components ?? [],
  }));
}

/**
 * Create a message template on the WABA (Meta reviews it; status becomes
 * PENDING then APPROVED/REJECTED). Body supports {{1}} style placeholder
 * tokens; optional footer and quick-reply buttons.
 */
export async function createWhatsAppTemplate(
  wabaId: string,
  accessToken: string,
  input: { name: string; category: string; language: string; bodyText: string; headerText?: string; footerText?: string; exampleText?: string },
): Promise<WhatsAppTemplate> {
  const components: Array<Record<string, unknown>> = [
    { type: 'BODY', text: input.bodyText },
  ];
  if (input.headerText) components.push({ type: 'HEADER', format: 'TEXT', text: input.headerText });
  if (input.footerText) components.push({ type: 'FOOTER', text: input.footerText });
  if (input.exampleText) {
    const example = { body_text: input.exampleText.split('{{') };
    components.push({ type: 'EXAMPLE', example });
  }
  const json = await graphPost<{ id?: string; status?: string; category?: string }>(`/${wabaId}/message_templates`, {
    access_token: accessToken,
    name: input.name,
    category: input.category,
    language: input.language,
    components,
  });
  return {
    id: json.id ?? '',
    name: input.name,
    status: json.status ?? 'PENDING',
    category: json.category ?? input.category,
    language: input.language,
    components,
  };
}

/** Delete a message template from the WABA. */
export async function deleteWhatsAppTemplate(
  wabaId: string,
  accessToken: string,
  name: string,
): Promise<{ deleted: boolean }> {
  await graphDelete<{ success?: boolean }>(`/${wabaId}/message_templates`, {
    access_token: accessToken,
    name,
  });
  return { deleted: true };
}

/**
 * Parse a WhatsApp Cloud API webhook payload (object=whatsapp) into normalized
 * inbound messages + metadata. Returns null entries for non-message changes
 * (delivery statuses etc.) which callers should skip.
 */
export function parseWhatsAppWebhook(payload: WhatsAppWebhookPayload): Array<{
  phoneNumberId: string;
  displayPhoneNumber: string;
  contactName?: string;
  from: string;
  message: WhatsAppWebhookMessage;
}> {
  const results: Array<{
    phoneNumberId: string;
    displayPhoneNumber: string;
    contactName?: string;
    from: string;
    message: WhatsAppWebhookMessage;
  }> = [];

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== 'messages') continue;
      const value = change.value;
      if (!value || value.messaging_product !== 'whatsapp') continue;

      const contact = value.contacts?.[0];
      const contactName = contact?.profile?.name;
      const from = contact?.wa_id ?? value.messages?.[0]?.from;

      for (const raw of value.messages ?? []) {
        const message = normalizeWhatsAppMessage(raw);
        if (!message || !from) continue;
        results.push({
          phoneNumberId: value.metadata.phone_number_id,
          displayPhoneNumber: value.metadata.display_phone_number,
          contactName,
          from,
          message,
        });
      }
    }
  }
  return results;
}

function normalizeWhatsAppMessage(raw: WhatsAppWebhookMessage): WhatsAppWebhookMessage | null {
  const base: WhatsAppWebhookMessage = {
    from: raw.from,
    id: raw.id,
    timestamp: raw.timestamp,
    type: raw.type,
    errors: raw.errors,
  };
  switch (raw.type) {
    case 'text':
      return { ...base, type: 'text', textBody: raw.text?.body ?? raw.textBody ?? '' };
    case 'image':
    case 'video':
    case 'audio':
    case 'document':
      return {
        ...base,
        type: raw.type,
        caption: raw.image?.caption ?? raw.video?.caption ?? raw.document?.caption ?? raw.caption,
        media: {
          mimeType: raw.image?.mime_type ?? raw.video?.mime_type ?? raw.audio?.mime_type ?? raw.document?.mime_type,
          sha256: raw.image?.sha256 ?? raw.video?.sha256 ?? raw.audio?.sha256 ?? raw.document?.sha256,
          id: raw.image?.id ?? raw.video?.id ?? raw.audio?.id ?? raw.document?.id,
        },
      };
    case 'location':
      return { ...base, type: 'location' };
    case 'contacts':
      return { ...base, type: 'contacts' };
    case 'sticker':
      return { ...base, type: 'sticker' };
    case 'reaction':
      return { ...base, type: 'reaction' };
    default:
      return { ...base, type: 'unsupported' };
  }
}

export interface WhatsAppWindowState {
  within24h: boolean;
  lastInboundAt: Date | null;
  hoursElapsed: number | null;
}

/**
 * 24h customer service window (FR-3.2.3): free-form text replies are only
 * allowed within 24h of the customer's last inbound message. Outside it, the
 * agent must send an approved template instead.
 */
export function evaluate24hWindow(lastInboundAt: Date | string | null): WhatsAppWindowState {
  if (!lastInboundAt) {
    return { within24h: false, lastInboundAt: null, hoursElapsed: null };
  }
  const last = lastInboundAt instanceof Date ? lastInboundAt : new Date(lastInboundAt);
  const elapsedMs = Date.now() - last.getTime();
  const hoursElapsed = elapsedMs / 3_600_000;
  return { within24h: elapsedMs < 24 * 3_600_000, lastInboundAt: last, hoursElapsed: Math.max(0, hoursElapsed) };
}

export function verifyWhatsAppWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  return verifyMetaWebhookSignature(rawBody, signatureHeader);
}