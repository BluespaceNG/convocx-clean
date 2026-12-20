import { config } from '../config';
import { logger } from '../config/logger';

// Owned Gmail OAuth (PRD v6.1 FR-3.2.5, D4) — ConvoCX registers its own Google
// Cloud OAuth client. The connect flow is a standard Google OAuth dialog; we
// exchange the code for a refresh token, then use the Gmail API to stream
// inbound messages into ConvoCX conversations and send replies back through
// email. Credentials are stored encrypted in the channels row (vault pattern
// from CON-836). The Gmail API is called directly over HTTPS (no SDK), keeping
// the backend dependency surface small.

const OAUTH_AUTH_BASE = 'https://accounts.google.com/o/oauth2/v2/auth';
const OAUTH_TOKEN_BASE = 'https://oauth2.googleapis.com/token';
const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

export interface GmailTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
}

export interface GmailProfile {
  emailAddress: string;
  messagesTotal?: number;
  threadsTotal?: number;
}

export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: {
    headers?: Array<{ name: string; value: string }>;
    mimeType?: string;
    body?: { size?: number; data?: string };
    parts?: GmailPayloadPart[];
  };
  raw?: string;
}

export interface GmailPayloadPart {
  mimeType?: string;
  filename?: string;
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPayloadPart[];
  headers?: Array<{ name: string; value: string }>;
}

export interface GmailParsedMessage {
  id: string;
  threadId: string;
  fromName?: string;
  fromEmail?: string;
  toName?: string;
  toEmail?: string;
  subject?: string;
  date?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string;
  autoSubmitted?: string;
  precedence?: string;
  autoResponseSuppress?: string;
  listId?: string;
  textBody?: string;
  htmlBody?: string;
  attachments: Array<{
    filename: string;
    mimeType: string;
    size: number;
    attachmentId?: string;
    data?: string;
  }>;
}

export interface GmailSendOptions {
  to: string;
  subject: string;
  textBody?: string;
  htmlBody?: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  from: string;
  cc?: string[];
  bcc?: string[];
  listUnsubscribe?: string;
  automated?: boolean;
  attachments?: Array<{ filename: string; mimeType: string; data: Buffer }>;
}

export function isGmailConfigured(): boolean {
  return Boolean(config.gmail.clientId && config.gmail.clientSecret && config.gmail.redirectUri);
}

export const gmailConfigured = isGmailConfigured;

export function buildGmailAuthorizeUrl(state: string, redirectUri: string = config.gmail.redirectUri): string {
  const qs = new URLSearchParams({
    client_id: config.gmail.clientId,
    redirect_uri: redirectUri,
    scope: config.gmail.scopes.join(' '),
    state,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
  });
  return `${OAUTH_AUTH_BASE}?${qs.toString()}`;
}

export async function exchangeGmailCodeForToken(code: string, redirectUri: string = config.gmail.redirectUri): Promise<GmailTokenResponse> {
  const body = new URLSearchParams({
    code,
    client_id: config.gmail.clientId,
    client_secret: config.gmail.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  const res = await fetch(OAUTH_TOKEN_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    const text = await res.text();
    logger.error({ status: res.status, body: text }, 'Gmail code exchange failed');
    throw new Error(`Gmail code exchange failed: ${res.status}`);
  }
  const json = (await res.json()) as GmailTokenResponse;
  if (!json.refresh_token) {
    logger.error('Gmail token exchange returned no refresh_token (missing access_type=offline/prompt=consent)');
    throw new Error('Gmail code exchange returned no refresh token');
  }
  return json;
}

export async function refreshGmailAccessToken(refreshToken: string): Promise<GmailTokenResponse> {
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: config.gmail.clientId,
    client_secret: config.gmail.clientSecret,
    grant_type: 'refresh_token',
  });
  const res = await fetch(OAUTH_TOKEN_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    const text = await res.text();
    logger.error({ status: res.status, body: text }, 'Gmail token refresh failed');
    throw new Error(`Gmail token refresh failed: ${res.status}`);
  }
  return res.json() as Promise<GmailTokenResponse>;
}

async function gmailGet<T>(accessToken: string, path: string, params: Record<string, string | undefined> = {}): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== '') qs.set(k, v);
  }
  const url = `${GMAIL_API_BASE}${path}${qs.toString() ? `?${qs.toString()}` : ''}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const text = await res.text();
    logger.error({ status: res.status, body: text, path }, 'Gmail API GET failed');
    throw new Error(`Gmail API GET ${path} failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

async function gmailPost<T>(accessToken: string, path: string, bodyJson: unknown): Promise<T> {
  const url = `${GMAIL_API_BASE}${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(bodyJson),
  });
  if (!res.ok) {
    const text = await res.text();
    logger.error({ status: res.status, body: text, path }, 'Gmail API POST failed');
    throw new Error(`Gmail API POST ${path} failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export async function getGmailProfile(accessToken: string): Promise<GmailProfile> {
  return gmailGet<GmailProfile>(accessToken, '/profile');
}

export interface GmailMessageList {
  messages?: Array<{ id: string; threadId?: string }>;
  nextPageToken?: string;
  resultSizeEstimate?: number;
}

export async function listGmailMessages(
  accessToken: string,
  opts: { query?: string; maxResults?: number; pageToken?: string } = {},
): Promise<GmailMessageList> {
  return gmailGet<GmailMessageList>(accessToken, '/messages', {
    q: opts.query,
    maxResults: opts.maxResults ? String(opts.maxResults) : undefined,
    pageToken: opts.pageToken,
  });
}

export async function getGmailMessage(accessToken: string, id: string, format: 'full' | 'metadata' | 'minimal' | 'raw' = 'full'): Promise<GmailMessage> {
  return gmailGet<GmailMessage>(accessToken, `/messages/${id}`, { format });
}

function decodeBody(data?: string): string {
  if (!data) return '';
  // Gmail returns body parts as base64url-encoded (RFC 4648 §5).
  const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
  try {
    return Buffer.from(normalized, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function findHeader(headers: Array<{ name: string; value: string }> | undefined, name: string): string | undefined {
  const lower = name.toLowerCase();
  return headers?.find((h) => h.name.toLowerCase() === lower)?.value;
}

function extractParts(part: GmailPayloadPart, acc: { text: string; html: string; attachments: GmailParsedMessage['attachments'] }): void {
  if (part.body?.data && part.mimeType === 'text/plain' && !acc.text) {
    acc.text = decodeBody(part.body.data);
    return;
  }
  if (part.body?.data && part.mimeType === 'text/html' && !acc.html) {
    acc.html = decodeBody(part.body.data);
    return;
  }
  if (part.filename && part.mimeType !== 'text/plain' && part.mimeType !== 'text/html') {
    acc.attachments.push({
      filename: part.filename,
      mimeType: part.mimeType || 'application/octet-stream',
      size: part.body?.size ?? 0,
      attachmentId: part.body?.attachmentId,
      data: part.body?.data ? decodeBody(part.body.data) : undefined,
    });
    return;
  }
  for (const sub of part.parts ?? []) {
    extractParts(sub, acc);
  }
}

export function parseGmailMessage(message: GmailMessage): GmailParsedMessage {
  const headers = message.payload?.headers ?? [];
  const fromHeader = findHeader(headers, 'From') || '';
  const toHeader = findHeader(headers, 'To') || '';
  const [fromName, fromEmail] = parseEmailHeader(fromHeader);
  const [toName, toEmail] = parseEmailHeader(toHeader);

  const acc: { text: string; html: string; attachments: GmailParsedMessage['attachments'] } = {
    text: '',
    html: '',
    attachments: [],
  };
  if (message.payload) {
    extractParts(message.payload, acc);
  }

  return {
    id: message.id,
    threadId: message.threadId,
    fromName,
    fromEmail,
    toName,
    toEmail,
    subject: findHeader(headers, 'Subject'),
    date: findHeader(headers, 'Date'),
    messageId: findHeader(headers, 'Message-ID'),
    inReplyTo: findHeader(headers, 'In-Reply-To'),
    references: findHeader(headers, 'References'),
    autoSubmitted: findHeader(headers, 'Auto-Submitted'),
    precedence: findHeader(headers, 'Precedence'),
    autoResponseSuppress: findHeader(headers, 'X-Auto-Response-Suppress'),
    listId: findHeader(headers, 'List-Id'),
    textBody: acc.text,
    htmlBody: acc.html,
    attachments: acc.attachments,
  };
}

function parseEmailHeader(header: string): [string | undefined, string | undefined] {
  // Handles `Name <email@example.com>` and bare `email@example.com`.
  const match = header.match(/^([^<]*)\s*<([^>]+)>$/);
  if (match) {
    const name = match[1].trim().replace(/^"|"$/g, '');
    return [name || undefined, match[2].trim()];
  }
  const bare = header.trim();
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(bare)) {
    return [undefined, bare];
  }
  return [header.trim() || undefined, undefined];
}

function mimeToken(value: string): string {
  return value.replace(/[\r\n"\\]/g, '').slice(0, 200);
}

function mimeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').slice(0, 1000);
}

export function buildRawMessage(opts: GmailSendOptions): string {
  const fromHeader = [
    `To: ${mimeHeader(opts.to)}`,
    `From: ${mimeHeader(opts.from)}`,
    `Subject: ${mimeHeader(opts.subject)}`,
    'MIME-Version: 1.0',
  ];
  if (opts.cc?.length) fromHeader.push(`Cc: ${opts.cc.map(mimeHeader).join(', ')}`);
  if (opts.bcc?.length) fromHeader.push(`Bcc: ${opts.bcc.map(mimeHeader).join(', ')}`);
  if (opts.inReplyTo) fromHeader.push(`In-Reply-To: ${mimeHeader(opts.inReplyTo)}`);
  if (opts.references) fromHeader.push(`References: ${mimeHeader(opts.references)}`);
  if (opts.listUnsubscribe) fromHeader.push(`List-Unsubscribe: ${mimeHeader(opts.listUnsubscribe)}`);
  if (opts.automated) {
    fromHeader.push('Auto-Submitted: auto-replied', 'X-Auto-Response-Suppress: All');
  }
  fromHeader.push(`Date: ${new Date().toUTCString()}`);

  const attachments = opts.attachments ?? [];
  if (attachments.length === 0) {
    fromHeader.push('Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit');
    return `${fromHeader.join('\r\n')}\r\n\r\n${opts.textBody || opts.htmlBody || ''}`;
  }

  const boundary = `convox-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  fromHeader.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
  const parts: string[] = [
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    opts.textBody || opts.htmlBody || '',
  ];
  for (const att of attachments) {
    const filename = mimeToken(att.filename || 'attachment');
    const mimeType = mimeToken(att.mimeType || 'application/octet-stream');
    const encoded = att.data.toString('base64').replace(/(.{76})/g, '$1\r\n').replace(/\r\n$/, '');
    parts.push(
      `--${boundary}`,
      `Content-Type: ${mimeType}; name="${filename}"`,
      `Content-Disposition: attachment; filename="${filename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      encoded,
    );
  }
  parts.push(`--${boundary}--`);
  return `${fromHeader.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`;
}

export function base64urlEncode(input: string | Buffer): string {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function sendGmailMessage(
  accessToken: string,
  opts: GmailSendOptions,
): Promise<{ id: string; threadId: string }> {
  const raw = buildRawMessage(opts);
  const payload = {
    raw: base64urlEncode(raw),
    threadId: opts.threadId ?? undefined,
  };
  const result = await gmailPost<{ id: string; threadId: string }>(accessToken, '/messages/send', payload);
  return result;
}

export function getGmailAppVerificationStatus(): { status: string; configured: boolean; note: string } {
  return {
    status: config.gmail.clientId ? 'configured' : 'unconfigured',
    configured: isGmailConfigured(),
    note: isGmailConfigured()
      ? 'Gmail OAuth is configured — owned-app connect available.'
      : 'Gmail OAuth not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GMAIL_OAUTH_REDIRECT_URI). Generic IMAP/SMTP connect remains available.',
  };
}