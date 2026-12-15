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
    preChat?: {
      enabled: boolean;
      fields: Array<{ key: 'name' | 'email' | 'phone'; label: string; required: boolean }>;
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
  visitor?: { name?: string; email?: string; phone?: string; externalId?: string };
  body: string;
  metadata?: Record<string, unknown>;
}

export class WidgetApiError extends Error {
  constructor(
    message: string,
    public status: number,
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
): Promise<WidgetMessageResponse> {
  const base = normalizeApiBase(cfg.apiBase);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.identityJwt) headers['Authorization'] = `Bearer ${cfg.identityJwt}`;

  const res = await fetch(`${base}/widget/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new WidgetApiError(detail?.error || 'Failed to send message', res.status);
  }

  return (await res.json()) as WidgetMessageResponse;
}