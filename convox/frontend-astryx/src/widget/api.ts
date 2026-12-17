// ConvoCX web chat widget — API client (FR-3.2.1)
// Talks to the public widget endpoints: branding config + message ingest.
// Optional JWT identity is forwarded as a header so the workspace can later
// correlate visitors to signed identities (FR-3.2.1 "JWT identity").

export interface WidgetInitConfig {
  /** Public site key assigned to the channel (required). */
  siteKey: string;
  /** API base, e.g. https://app.convocx.com/api (default: same origin). */
  apiBase?: string;
  /** Optional signed JWT identifying the visitor (FR-3.2.1). */
  identityJwt?: string;
  /** Launcher title/subtitle. Defaults to the channel config from the API. */
  title?: string;
  greeting?: string;
  primaryColor?: string;
  /** Where the bubble sits. */
  position?: 'right' | 'left';
  /** Chat Bubble mark variant: inverted swaps logo colours (legible when widget colour equals logo colour). */
  logoVariant?: 'default' | 'inverted';
  /** Optional inline pre-chat config (used by the widget settings preview). */
  preChat?: {
    enabled: boolean;
    fields: Array<{ key: string; label: string; required: boolean; type?: 'text' | 'email' | 'phone' | 'number' }>;
  };
}

export interface WidgetConfigResponse {
  config: {
    enabled: boolean;
    name: string;
    greeting: string;
    primaryColor: string;
    chatBubble: string;
    siteKey: string;
    title?: string;
    position?: 'left' | 'right';
    logoVariant?: 'default' | 'inverted';
    ai?: { enabled: boolean; knowledgeBase: boolean; customerRecords: boolean };
    preChat?: {
      enabled: boolean;
      fields: Array<{ key: string; label: string; required: boolean; type?: 'text' | 'email' | 'phone' | 'number' }>;
    };
  };
}

export interface WidgetMessageResponse {
  ok: boolean;
  conversation_id: string;
  message_id: string;
}

export interface WidgetIngestPayload {
  siteKey: string;
  visitor?: Record<string, string>;
  body: string;
  metadata?: Record<string, unknown>;
  attachments?: Array<{ filename: string; contentType: string; dataBase64: string }>;
}

export interface WidgetPollMessage {
  id: string;
  direction: 'in' | 'out';
  body: string;
  at: string;
  attachments?: Array<{ name?: string; fileType?: string; dataUrl?: string }>;
  system?: boolean;
}

export interface WidgetConversationState {
  status: string;
  options: { allowAttachments: boolean; allowScreenShare: boolean };
  videoMeetingId?: string | null;
  callRequestStatus?: 'ringing' | 'answered' | 'declined' | null;
  csatAvailable?: boolean;
  csatSubmitted?: boolean;
  csatMessage?: string;
  messages: WidgetPollMessage[];
}

export interface WidgetArticle {
  id: string;
  title: string;
  category: string;
  body: string;
  updatedAt: string;
}

export class WidgetApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
    this.name = 'WidgetApiError';
  }
}

export function normalizeApiBase(apiBase?: string): string {
  if (!apiBase) return '/api';
  return apiBase.replace(/\/+$/, '');
}

export async function fetchWidgetConfig(
  cfg: WidgetInitConfig,
  signal?: AbortSignal,
): Promise<WidgetConfigResponse | null> {
  const base = normalizeApiBase(cfg.apiBase);
  const url = `${base}/widget/config?siteKey=${encodeURIComponent(cfg.siteKey)}`;
  const res = await fetch(url, { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new WidgetApiError('Failed to load widget config', res.status);
  return (await res.json()) as WidgetConfigResponse;
}

export async function postWidgetMessage(
  cfg: WidgetInitConfig,
  payload: WidgetIngestPayload,
  signal?: AbortSignal,
  opts?: { visitorToken?: string | null },
): Promise<WidgetMessageResponse & { visitorToken?: string }> {
  const base = normalizeApiBase(cfg.apiBase);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.identityJwt) headers['Authorization'] = `Bearer ${cfg.identityJwt}`;
  else if (opts?.visitorToken) headers['Authorization'] = `Bearer ${opts.visitorToken}`;

  const res = await fetch(`${base}/widget/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new WidgetApiError(detail?.error || 'Failed to send message', res.status, detail?.code);
  }

  return (await res.json()) as WidgetMessageResponse;
}
/** Poll agent replies + widget options. 'invalid' = token rejected (reset session). */
export async function fetchConversationState(
  cfg: WidgetInitConfig,
  visitorToken: string,
): Promise<WidgetConversationState | 'invalid' | null> {
  const base = normalizeApiBase(cfg.apiBase);
  try {
    const res = await fetch(`${base}/widget/conversation`, {
      headers: { Authorization: `Bearer ${visitorToken}` },
    });
    if (res.status === 401 || res.status === 404) return 'invalid';
    if (!res.ok) return null;
    return (await res.json()) as WidgetConversationState;
  } catch {
    return null;
  }
}

/** Submit a CSAT rating for this visitor's (ended) conversation. */
export async function rateWidgetChat(
  cfg: WidgetInitConfig,
  visitorToken: string,
  rating: number,
  feedback?: string,
): Promise<boolean> {
  const base = normalizeApiBase(cfg.apiBase);
  const res = await fetch(`${base}/widget/csat`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${visitorToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ rating, ...(feedback ? { feedback } : {}) }),
  });
  return res.ok;
}

/** Public help-centre articles for this widget's workspace. */
export async function fetchWidgetArticles(cfg: WidgetInitConfig): Promise<WidgetArticle[]> {
  const base = normalizeApiBase(cfg.apiBase);
  try {
    const res = await fetch(`${base}/widget/articles?siteKey=${encodeURIComponent(cfg.siteKey)}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { articles?: WidgetArticle[] };
    return data.articles ?? [];
  } catch {
    return [];
  }
}

export async function endWidgetChat(
  cfg: WidgetInitConfig,
  visitorToken: string,
): Promise<{ ended: boolean; csatAvailable?: boolean }> {
  const base = normalizeApiBase(cfg.apiBase);
  try {
    const res = await fetch(`${base}/widget/end`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${visitorToken}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) return { ended: false };
    return (await res.json()) as { ended: boolean; csatAvailable?: boolean };
  } catch {
    return { ended: false };
  }
}

export async function transferWidgetEmail(
  cfg: WidgetInitConfig,
  visitorToken: string,
  email: string,
  name?: string,
): Promise<{
  transferred: boolean;
  emailSent?: boolean;
  emailTicketCreated?: boolean;
  ticketId?: string | null;
  ticketSubject?: string | null;
  emailedTo?: string;
}> {
  const base = normalizeApiBase(cfg.apiBase);
  const res = await fetch(`${base}/widget/transfer-email`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${visitorToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, ...(name ? { name } : {}) }),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new WidgetApiError(detail?.error || 'Could not transfer to email', res.status);
  }
  return (await res.json()) as {
    transferred: boolean;
    emailSent?: boolean;
    emailTicketCreated?: boolean;
    ticketId?: string | null;
    ticketSubject?: string | null;
    emailedTo?: string;
  };
}

/** Ask the team for a RealtimeKit voice/video call (creates/queues a call request). */
export async function requestWidgetCall(
  cfg: WidgetInitConfig,
  visitorToken: string,
): Promise<{ ok: boolean; meetingId: string; callRequestId: string }> {
  const base = normalizeApiBase(cfg.apiBase);
  const res = await fetch(`${base}/widget/request-call`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${visitorToken}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new WidgetApiError(detail?.error || 'Could not request a call', res.status);
  }
  return (await res.json()) as { ok: boolean; meetingId: string; callRequestId: string };
}

/** Exchange the visitor token for a RealtimeKit participant authToken. */
export async function joinWidgetVideoCall(
  cfg: WidgetInitConfig,
  visitorToken: string,
): Promise<{ meetingId: string; authToken: string }> {
  const base = normalizeApiBase(cfg.apiBase);
  const res = await fetch(`${base}/widget/join-video`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${visitorToken}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new WidgetApiError(detail?.error || 'Could not join the video call', res.status);
  }
  return (await res.json()) as { meetingId: string; authToken: string };
}
