// ConvoCX unified inbox — API client (CON-845, consumes the P1-T1 API).
// Same-origin contract: the app talks to /api + /ws which the dev proxy and
// the staging nginx both forward to the backend.

import type {
  Channel,
  ChannelPlatform,
  ContactConversationRef,
  ContactIdentity,
  ContactNote,
  Conversation,
  ConversationStatus,
  Label,
  LoginResponse,
  Macro,
  MeResponse,
  Message,
  MessageTemplate,
  PaginatedResponse,
  SuperAdminUser,
  TeamMember,
  Department,
  PlanInfo,
  Campaign,
  OutreachOverview,
  OutreachLead,
  OutreachDraft,
  OutreachActivity,
  OutreachCampaign,
  OutreachImportRow,
  UnifiedContact,
  WhatsAppTemplate,
} from './types';

export const TOKEN_STORAGE_KEY = 'convox_token';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) ?? sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Persist the token. `remember=false` keeps the session in sessionStorage only
 * ("save login" off) so it is cleared when the browser tab closes. */
export function setToken(token: string | null, remember = true): void {
  try {
    if (token) {
      if (remember) localStorage.setItem(TOKEN_STORAGE_KEY, token);
      else sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // storage unavailable (private mode) — in-memory only
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (options.body) headers['Content-Type'] = 'application/json';
  const authToken = token ?? getToken();
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;

  let res: Response;
  try {
    res = await fetch(path, { ...options, headers });
  } catch {
    throw new ApiError('Network error. Please check your connection.', 0);
  }

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // 401 with a token attached = dead session (revoked/expired/rotated).
    // Broadcast once; AuthProvider clears state and the gate explains.
    // Auth endpoints themselves are excluded (a bad login is not an expiry).
    if (res.status === 401 && authToken && !path.startsWith('/api/auth/')) {
      try {
        window.dispatchEvent(new Event('convox:session-expired'));
      } catch {
        // non-DOM (tests) — the ApiError below still carries the status
      }
    }
    throw new ApiError(
      res.status === 413
        ? 'That image is too large to upload — please choose a smaller image.'
        : typeof body === 'object' && body && 'error' in body ? String(body.error) : `API error ${res.status}`,
      res.status,
      body,
    );
  }
  return body as T;
}

export interface GlobalSearchResult {
  type: 'conversation' | 'message' | 'contact' | 'company' | 'article' | 'template' | 'campaign';
  id: string;
  title: string;
  subtitle?: string;
  meta?: string;
  conversationId?: string;
  updatedAt?: string;
}

export interface AuditLogRow {
  id: string;
  actor_user_id?: string | null;
  actor_email?: string | null;
  actor_role?: string | null;
  impersonated_by?: string | null;
  action: string;
  entity_type?: string | null;
  entity_id?: string | null;
  summary?: string | null;
  metadata?: Record<string, unknown>;
  ip_address?: string | null;
  created_at: string;
}

export interface AiUsageLedgerRow {
  id: string;
  feature: string;
  mode: string;
  provider: string;
  model?: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  credits_used: number;
  success: boolean;
  error?: string | null;
  latency_ms?: number | null;
  conversation_id?: string | null;
  metadata?: Record<string, unknown>;
  created_at: string;
}

/** Download a CSV/export endpoint with the session token and trigger the browser save. */
export async function downloadCsvFile(path: string, fallbackFilename: string): Promise<string> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new ApiError('Network error. Please check your connection.', 0);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(
      typeof body === 'object' && body && 'error' in body ? String((body as { error: unknown }).error) : `Export failed (${res.status})`,
      res.status,
      body,
    );
  }
  const disposition = res.headers?.get?.('Content-Disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match?.[1] ?? fallbackFilename;
  const blob = await res.blob();
  if (typeof URL.createObjectURL === 'function') {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else if (typeof aDownloadFallback === 'function') {
    aDownloadFallback(await blob.text(), filename);
  }
  return filename;
}

// Test seams (jsdom has no URL.createObjectURL).
let aDownloadFallback: ((text: string, filename: string) => void) | null = null;
export function setCsvDownloadFallback(fn: ((text: string, filename: string) => void) | null): void {
  aDownloadFallback = fn;
}

export const api = {
  // ── Auth ─────────────────────────────────────────────────────────────
  async login(email: string, password: string): Promise<LoginResponse> {
    return request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  async register(payload: {
    accountName: string;
    email: string;
    password: string;
    displayName?: string;
  }): Promise<LoginResponse> {
    return request<LoginResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** Current session profile (FR-1.2). Carries `role`, so the shell can
   * restore role-gated navigation after a reload — the JWT payload cannot. */
  async me(): Promise<MeResponse> {
    return request<MeResponse>('/api/auth/me');
  },

  /** Create a new workspace (FR-1.3); the creator becomes its workspace admin. */
  async createWorkspace(name: string): Promise<LoginResponse & { workspace: { id: string; name: string } }> {
    return request<LoginResponse & { workspace: { id: string; name: string } }>('/api/auth/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  },

  /** SSO start contract (stub until the backend provider handshake lands). */
  async ssoStart(provider: 'google' | 'microsoft' | 'oidc' | 'allpost'): Promise<{
    provider: string;
    configured: boolean;
    message: string;
    authUrl: string;
    clientId: string | null;
    redirectUri: string;
    state: string;
  }> {
    return request<{
      provider: string;
      configured: boolean;
      message: string;
      authUrl: string;
      clientId: string | null;
      redirectUri: string;
      state: string;
    }>(`/api/auth/sso/${provider}/start`);
  },

  // ── Conversations ────────────────────────────────────────────────────
  listConversations(params?: {
    search?: string;
    // Multi-select: statuses/channels may be single values or arrays, and the
    // status list may include the UI sentinels 'unassigned'/'assigned-me'.
    status?: ConversationStatus | string[];
    channel_id?: string | string[];
    assigned_to?: string;
    label?: string | string[];
    inbox_id?: number;
    starred?: boolean;
    archived?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<PaginatedResponse<Conversation>> {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.status) {
      qs.set('status', (Array.isArray(params.status) ? params.status : [params.status]).join(','));
    }
    if (params?.channel_id) {
      qs.set('channel_id', (Array.isArray(params.channel_id) ? params.channel_id : [params.channel_id]).join(','));
    }
    if (params?.assigned_to) qs.set('assigned_to', params.assigned_to);
    if (params?.label) qs.set('label', (Array.isArray(params.label) ? params.label : [params.label]).join(','));
    if (params?.inbox_id != null) qs.set('inbox_id', String(params.inbox_id));
    if (params?.starred !== undefined) qs.set('starred', String(params.starred));
    if (params?.archived !== undefined) qs.set('archived', String(params.archived));
    if (params?.limit != null) qs.set('limit', String(params.limit));
    if (params?.offset != null) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<PaginatedResponse<Conversation>>(`/api/conversations${suffix}`);
  },

  getConversation(id: string): Promise<{ conversation: Conversation }> {
    return request<{ conversation: Conversation }>(`/api/conversations/${encodeURIComponent(id)}`);
  },

  listMessages(id: string, before?: string): Promise<PaginatedResponse<Message>> {
    return request<PaginatedResponse<Message>>(`/api/conversations/${encodeURIComponent(id)}/messages${before ? `?before=${encodeURIComponent(before)}` : ''}`);
  },

  /** Needs-reply triage toggle on an inbound message (AllPost Engagement parity). */
  setMessageNeedsReply(conversationId: string, messageId: string, needed: boolean): Promise<{ ok: boolean; noReplyNeeded: boolean }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/needs-reply`, {
      method: 'POST',
      body: JSON.stringify({ needed }),
    });
  },

  /** Bulk-by-filter: mark every conversation matching the inbox filters. */
  bulkConversationStatus(
    action: 'read' | 'resolved' | 'open' | 'archive' | 'unarchive',
    filters: { search?: string; channel_id?: string[]; status?: string[]; assigned_to?: string; label?: string[] },
    conversationIds?: string[],
  ): Promise<{ updated: number }> {
    return request('/api/conversations/bulk-status', {
      method: 'POST',
      body: JSON.stringify({ action, filters, ...(conversationIds?.length ? { conversationIds } : {}) }),
    });
  },

  /** Private notes mentioning the current user (directly or via their teams). */
  listMentions(): Promise<{ mentions: { id: string; conversation_id: string; body: string | null; created_at: string; sender_name: string | null; conversation_subject: string | null; channel_platform: string | null }[] }> {
    return request('/api/conversations/mentions');
  },

  // Agent emoji reaction (Chatwoot parity): reacts on the provider + stores
  sendReaction(conversationId: string, messageId: string, emoji: string | null): Promise<{ ok: boolean; reaction: string | null }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/reaction`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
  },

  // Typing broadcast (collision detection: other agents see "<name> is typing…")
  sendTyping(conversationId: string, displayName: string): Promise<{ ok: boolean }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/typing`, {
      method: 'POST',
      body: JSON.stringify({ displayName }),
    });
  },

  sendMessage(id: string, body: string, opts?: {
    isPrivate?: boolean;
    attachments?: Array<{ filename: string; contentType: string; dataBase64: string }>;
    /** Email: subject override + cc/bcc (Chatwoot email parity). */
    subject?: string;
    cc?: string;
    bcc?: string;
    /** WhatsApp: send via an approved template instead of free text. */
    template?: { name: string; language?: string; components?: Array<Record<string, unknown>> };
    /** Quote/reply to an earlier message in this conversation. */
    replyToMessageId?: string;
  }): Promise<Message> {
    return request<Message>(`/api/conversations/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        body,
        ...(opts?.isPrivate ? { isPrivate: true } : {}),
        ...(opts?.attachments?.length ? { attachments: opts.attachments } : {}),
        ...(opts?.subject ? { subject: opts.subject } : {}),
        ...(opts?.cc ? { cc: opts.cc } : {}),
        ...(opts?.bcc ? { bcc: opts.bcc } : {}),
        ...(opts?.template ? { template: opts.template } : {}),
        ...(opts?.replyToMessageId ? { replyToMessageId: opts.replyToMessageId } : {}),
      }),
    });
  },

  // ── Unified contacts (one person, many channels) ──────────────────
  listContacts(search?: string, filters?: { lifecycle_stage?: string; owner_id?: string; company_id?: string }): Promise<{ contacts: UnifiedContact[] }> {
    const qs = new URLSearchParams();
    if (search?.trim()) qs.set('search', search.trim());
    if (filters?.lifecycle_stage) qs.set('lifecycle_stage', filters.lifecycle_stage);
    if (filters?.owner_id) qs.set('owner_id', filters.owner_id);
    if (filters?.company_id) qs.set('company_id', filters.company_id);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ contacts: UnifiedContact[] }>(`/api/contacts${suffix}`);
  },

  importContacts(contacts: Array<{ name?: string; email?: string; phone?: string }>): Promise<{ imported: number; skipped: number; total: number }> {
    return request('/api/contacts/import', { method: 'POST', body: JSON.stringify({ contacts }) });
  },

  createContact(payload: {
    name: string; email?: string; phone?: string; title?: string; company?: string;
    companyRole?: 'staff' | 'customer'; location?: string;
    lifecycleStage?: string; ownerId?: string | null; leadSource?: string | null;
  }): Promise<{ contact: UnifiedContact }> {
    return request('/api/contacts', { method: 'POST', body: JSON.stringify(payload) });
  },

  getContact(id: string): Promise<{ contact: UnifiedContact & Record<string, unknown>; identities: ContactIdentity[]; conversations: ContactConversationRef[]; notes: ContactNote[] }> {
    return request(`/api/contacts/${encodeURIComponent(id)}`);
  },

  listContactDuplicates(): Promise<{ duplicates: Array<{ matchOn: string; value: string; contacts: Array<{ id: string; name: string; email: string | null; phone: string | null; conversations: number }> }> }> {
    return request('/api/contacts/duplicates');
  },

  contactIntegrationEvents(id: string): Promise<{
    contact?: { id: string; name: string; email: string | null; phone: string | null };
    events: Array<{ id: string; provider: string; payload: string | null; event_type?: string | null; created_at: string; record?: Record<string, unknown> }>;
  }> {
    return request(`/api/contacts/${encodeURIComponent(id)}/integration-events`);
  },

  conversationIntegrationEvents(id: string): Promise<{
    contact?: { id: string; name: string; email: string | null; phone: string | null };
    events: Array<{ id: string; provider: string; event_type: string | null; payload: string | null; created_at: string }>;
  }> {
    return request(`/api/conversations/${encodeURIComponent(id)}/integration-events`);
  },

  contactForConversation(id: string): Promise<{
    contact: UnifiedContact;
    identities: ContactIdentity[];
    conversations: ContactConversationRef[];
    notes: ContactNote[];
  }> {
    return request(`/api/contacts/for-conversation/${encodeURIComponent(id)}`);
  },

  linkContacts(targetContactId: string, sourceContactId: string): Promise<{ contact: UnifiedContact }> {
    return request('/api/contacts/link', {
      method: 'POST',
      body: JSON.stringify({ targetContactId, sourceContactId }),
    });
  },

  updateContact(id: string, patch: {
    name?: string; email?: string | null; phone?: string | null;
    title?: string | null; company?: string | null; companyId?: string | null; companyRole?: 'staff' | 'customer';
    location?: string | null; avatarUrl?: string | null;
    lifecycleStage?: string; ownerId?: string | null; leadSource?: string | null;
    socialLinks?: { facebook?: string; twitter?: string; linkedin?: string; github?: string; instagram?: string; website?: string };
  }): Promise<{ contact: UnifiedContact }> {
    return request(`/api/contacts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  deleteContact(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/contacts/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  bulkContacts(payload: {
    contactIds: string[];
    action?: 'update' | 'delete';
    lifecycleStage?: string;
    ownerId?: string | null;
    leadSource?: string | null;
    companyRole?: 'staff' | 'customer';
  }): Promise<{ updated?: number; deleted?: number; contacts?: UnifiedContact[] }> {
    return request('/api/contacts/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  contactTimeline(id: string, limit = 50): Promise<{ events: import('./types').ContactTimelineEvent[]; total: number }> {
    return request(`/api/contacts/${encodeURIComponent(id)}/timeline?limit=${encodeURIComponent(String(limit))}`);
  },

  // ── CRM tasks & follow-ups ───────────────────────────────────────────
  listCrmTasks(params?: { contactId?: string; companyId?: string; status?: string; assignedTo?: string }): Promise<{ tasks: import('./types').CrmTask[] }> {
    const qs = new URLSearchParams();
    if (params?.contactId) qs.set('contact_id', params.contactId);
    if (params?.companyId) qs.set('company_id', params.companyId);
    if (params?.status) qs.set('status', params.status);
    if (params?.assignedTo) qs.set('assigned_to', params.assignedTo);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/crm/tasks${suffix}`);
  },

  createCrmTask(payload: {
    title: string; notes?: string | null; contactId?: string; companyId?: string;
    dueAt?: string | null; priority?: string; assignedTo?: string | null;
  }): Promise<{ task: import('./types').CrmTask }> {
    return request('/api/crm/tasks', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateCrmTask(id: string, patch: {
    title?: string; notes?: string | null; dueAt?: string | null;
    priority?: string; assignedTo?: string | null; status?: string;
  }): Promise<{ task: import('./types').CrmTask }> {
    return request(`/api/crm/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  deleteCrmTask(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/crm/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  // ── CRM companies + linked staff/customer records ───────────────────
  listCompanies(search?: string): Promise<{ companies: import('./types').Company[] }> {
    const suffix = search ? `?search=${encodeURIComponent(search)}` : '';
    return request(`/api/companies${suffix}`);
  },

  createCompany(payload: {
    name: string; domain?: string | null; website?: string | null; email?: string | null;
    phone?: string | null; industry?: string | null; address?: string | null; notes?: string | null;
  }): Promise<{ company: import('./types').Company }> {
    return request('/api/companies', { method: 'POST', body: JSON.stringify(payload) });
  },

  getCompany(id: string): Promise<{ company: import('./types').Company; contacts: import('./types').CompanyContact[] }> {
    return request(`/api/companies/${encodeURIComponent(id)}`);
  },

  updateCompany(id: string, patch: Partial<{
    name: string; domain: string | null; website: string | null; email: string | null;
    phone: string | null; industry: string | null; address: string | null; notes: string | null;
  }>): Promise<{ company: import('./types').Company }> {
    return request(`/api/companies/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },

  deleteCompany(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/companies/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  linkCompanyContact(companyId: string, contactId: string, role: 'staff' | 'customer'): Promise<{ contact: UnifiedContact }> {
    return request(`/api/companies/${encodeURIComponent(companyId)}/contacts`, {
      method: 'POST',
      body: JSON.stringify({ contactId, role }),
    });
  },

  unlinkCompanyContact(companyId: string, contactId: string): Promise<{ unlinked: boolean }> {
    return request(`/api/companies/${encodeURIComponent(companyId)}/contacts/${encodeURIComponent(contactId)}`, { method: 'DELETE' });
  },

  listContactNotes(id: string): Promise<{ notes: ContactNote[] }> {
    return request(`/api/contacts/${encodeURIComponent(id)}/notes`);
  },

  addContactNote(id: string, body: string): Promise<{ note: ContactNote }> {
    return request(`/api/contacts/${encodeURIComponent(id)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
  },

  // ── Automations (inbound routing rules) ────────────────────────────
  listAutomations(): Promise<{ rules: Array<{ id: string; name: string; enabled: boolean; channel_id: string | null; channel_name?: string | null; conditions: { keywords?: string[]; tone?: string | null }; actions: Array<Record<string, unknown>>; hits: number; last_matched_at: string | null }> }> {
    return request('/api/automations');
  },

  createAutomation(payload: { name: string; enabled?: boolean; channelId?: string | null; conditions?: { keywords?: string[]; tone?: string | null; match?: 'all' | 'any'; clauses?: Array<{ type: 'keyword' | 'tone' | 'channel'; operator?: string; value?: string }> }; actions: Array<Record<string, unknown>> }): Promise<{ rule: { id: string } }> {
    return request('/api/automations', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateAutomation(id: string, patch: { enabled?: boolean }): Promise<{ rule: { id: string } }> {
    return request(`/api/automations/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },

  deleteAutomation(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/automations/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  // ── Macros (one-click reply + actions) ────────────────────────────
  listMacros(): Promise<{ macros: Macro[] }> {
    return request('/api/macros');
  },

  createMacro(payload: { name: string; replyBody?: string; actions?: Array<Record<string, unknown>> }): Promise<{ macro: Macro }> {
    return request('/api/macros', { method: 'POST', body: JSON.stringify(payload) });
  },

  runMacro(id: string, conversationId: string): Promise<{ reply: string; actions: unknown }> {
    return request(`/api/macros/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      body: JSON.stringify({ conversationId }),
    });
  },

  deleteMacro(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/macros/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  startConversationVideo(id: string): Promise<{ meetingId: string; authToken: string }> {
    return request(`/api/conversations/${encodeURIComponent(id)}/video`, { method: 'POST', body: '{}' });
  },

  setConversationWidgetOptions(
    id: string,
    patch: { allowAttachments?: boolean; allowScreenShare?: boolean },
  ): Promise<{ options: { allowAttachments: boolean; allowScreenShare: boolean } }> {
    return request(`/api/conversations/${encodeURIComponent(id)}/widget-options`, {
      method: 'POST',
      body: JSON.stringify(patch),
    });
  },

  updateConversation(id: string, patch: {
    status?: ConversationStatus;
    priority?: Conversation['priority'];
    assigned_to?: string | null;
    is_archived?: boolean;
    is_starred?: boolean;
    is_pinned?: boolean;
    team_id?: string | null;
  }): Promise<Conversation> {
    return request<Conversation>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  markRead(id: string): Promise<Conversation> {
    return request<Conversation>(`/api/conversations/${encodeURIComponent(id)}/read`, {
      method: 'POST',
    });
  },

  conversationUnreadCount(): Promise<{ unread: number }> {
    return request<{ unread: number }>('/api/conversations/unread-count');
  },

  toggleArchive(id: string): Promise<Conversation> {
    return request<Conversation>(`/api/conversations/${encodeURIComponent(id)}/archive`, {
      method: 'POST',
    });
  },

  toggleStar(id: string): Promise<Conversation> {
    return request<Conversation>(`/api/conversations/${encodeURIComponent(id)}/star`, {
      method: 'POST',
    });
  },

  // ── Labels ───────────────────────────────────────────────────────────
  listLabels(params?: { kind?: 'label' | 'tag' }): Promise<{ labels: Label[] }> {
    const suffix = params?.kind ? `?kind=${params.kind}` : '';
    return request<{ labels: Label[] }>(`/api/labels${suffix}`);
  },

  createLabel(payload: { name: string; color: string; kind?: 'label' | 'tag' }): Promise<{ label: Label }> {
    return request<{ label: Label }>('/api/labels', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateLabel(id: string, payload: { name?: string; color?: string; kind?: 'label' | 'tag' }): Promise<{ label: Label }> {
    return request<{ label: Label }>(`/api/labels/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteLabel(id: string): Promise<{ deleted: boolean }> {
    return request<{ deleted: boolean }>(`/api/labels/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  assignLabel(conversationId: string, labelId: string): Promise<{ assigned: boolean }> {
    return request<{ assigned: boolean }>(`/api/labels/assign/${encodeURIComponent(conversationId)}`, {
      method: 'POST',
      body: JSON.stringify({ labelId }),
    });
  },

  removeLabel(labelId: string, conversationId: string): Promise<{ removed: boolean }> {
    return request<{ removed: boolean }>(`/api/labels/${encodeURIComponent(labelId)}/assign/${encodeURIComponent(conversationId)}`, {
      method: 'DELETE',
    });
  },

  createAllpostLink(payload: {
    mixpostAccountUuid: string;
    name?: string;
  }): Promise<{ channel: Channel }> {
    return request<{ channel: Channel }>('/api/channels/allpost-link', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ── Team (assignment) ────────────────────────────────────────────────
  listTeamMembers(): Promise<{ members: TeamMember[] }> {
    return request<{ members: TeamMember[] }>('/api/teams/members');
  },

  // ── Channels (native multi-channel connect, F-09..F-16) ──────────────
  listChannels(): Promise<{ channels: Channel[] }> {
    return request<{ channels: Channel[] }>('/api/channels');
  },

  listAllpostAccounts(): Promise<{
    accounts: {
      uuid: string;
      workspaceUuid: string;
      name: string;
      username?: string | null;
      provider: string;
      providerId: string;
      avatarUrl?: string | null;
      authorized: boolean;
      platform: string | null;
      manageable: boolean;
      manageUrl: string;
    }[];
  }> {
    return request('/api/channels/allpost-accounts');
  },

  listPlatforms(): Promise<{ platforms: ChannelPlatform[] }> {
    return request<{ platforms: ChannelPlatform[] }>('/api/channels/platforms/list');
  },

  createChannel(payload: { name: string; platform: string; credentials?: Record<string, unknown>; widgetConfig?: Record<string, unknown> }): Promise<{
    channel: Channel;
  }> {
    return request<{ channel: Channel }>('/api/channels', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** Outbound-initiated conversation (inbox "+ New conversation"). The
   *  backend delivers the first message through the channel's real send
   *  path (Gmail, SMTP, WhatsApp Cloud API, Telegram Bot, local widget). */
  createConversation(payload: {
    channelId: string;
    recipient?: { name?: string; email?: string; phone?: string; externalId?: string };
    subject?: string;
    body: string;
    template?: { name: string; language?: string; components?: Array<Record<string, unknown>> };
  }): Promise<{ conversation: { id: string; channel_id: string; channel_name?: string; channel_platform?: string }; messageId: string }> {
    return request('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** Manual email pull for the signed-in workspace (Gmail + IMAP channels). */
  syncEmail(): Promise<{ newConversations?: number; newMessages?: number }> {
    return request('/api/channels/sync/email', { method: 'POST' });
  },

  updateChannel(
    id: string,
    payload: { name?: string; credentials?: Record<string, unknown>; group?: string | null; widgetConfig?: Record<string, unknown>; autoReply?: { enabled?: boolean; message?: string; mode?: 'default' | 'custom' | 'disabled' } },
  ): Promise<{ channel: Channel }> {
    return request<{ channel: Channel }>(`/api/channels/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteChannel(id: string): Promise<{ deleted?: boolean }> {
    return request<{ deleted?: boolean }>(`/api/channels/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // ── Plans, billing, account ────────────────────────────────────────────
  listPlans(): Promise<{ plans: PlanInfo[] }> {
    return request<{ plans: PlanInfo[] }>('/api/plans');
  },

  startCheckout(payload: { plan: string; cycle: 'monthly' | 'annual' }): Promise<{ checkout_url?: string; authorization_url?: string; subscription_code?: string; [k: string]: unknown }> {
    return request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  cancelSubscription(): Promise<{ cancelled: boolean }> {
    return request('/api/billing/cancel', { method: 'POST' });
  },

  getAccount(): Promise<{ account: { id: string; name?: string; plan?: string; planTier?: string; trialDaysLeft?: number; users?: number; [k: string]: unknown } }> {
    // The backend returns the account fields flat ({accountId, accountName,
    // plan: {tier, status}, …}) — normalize into {account} for the pages.
    return request<Record<string, unknown>>('/api/account').then((body) => {
      const obj = (body ?? {}) as Record<string, unknown>;
      if (obj.account && typeof obj.account === 'object') {
        return body as { account: { id: string; [k: string]: unknown } };
      }
      return { account: obj as { id: string; [k: string]: unknown } };
    });
  },

  getAccountLimits(): Promise<Record<string, unknown>> {
    return request('/api/account/limits');
  },

  // ── Admin platform settings (OAuth services config) ────────────────────
  adminSettings(): Promise<Record<string, unknown>> {
    return request<Record<string, unknown>>('/api/admin/settings');
  },

  updateAdminSettings(updates: Record<string, unknown>): Promise<{ updated: boolean }> {
    return request<{ updated: boolean }>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  reconnectChannel(id: string): Promise<{ channel: Channel }> {
    return request<{ channel: Channel }>(`/api/channels/${encodeURIComponent(id)}/reconnect`, {
      method: 'POST',
    });
  },

  channelHealth(id: string): Promise<{ connected: boolean; status: string }> {
    return request<{ connected: boolean; status: string }>(
      `/api/channels/${encodeURIComponent(id)}/health`,
    );
  },

  // ── Growth / outreach agent ───────────────────────────────────────────
  getOutreachOverview(): Promise<OutreachOverview> {
    return request('/api/outreach/overview');
  },

  listOutreachLeads(params?: { status?: string; campaign_id?: string; search?: string }): Promise<{ leads: OutreachLead[]; total: number }> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.campaign_id) qs.set('campaign_id', params.campaign_id);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/outreach/leads${suffix}`);
  },

  getOutreachLead(id: string): Promise<{ lead: OutreachLead; drafts: OutreachDraft[]; activities: OutreachActivity[] }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}`);
  },

  importOutreach(payload: { campaignName?: string; channelId?: string | null; rows: OutreachImportRow[] }): Promise<{ campaign: OutreachCampaign; imported: number; skipped: number; leads: OutreachLead[] }> {
    return request('/api/outreach/import', { method: 'POST', body: JSON.stringify(payload) });
  },

  listInboxContacts(): Promise<{ contacts: import('./types').OutreachInboxContact[]; total: number }> {
    return request('/api/outreach/inbox-contacts');
  },

  discoverOutreach(payload: { query: string; location: string; provider?: 'osm' | 'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house'; radiusKm?: number; limit?: number }): Promise<import('./types').OutreachDiscoveryResult> {
    return request<import('./types').OutreachDiscoveryResult>('/api/outreach/discover', { method: 'POST', body: JSON.stringify(payload) });
  },

  discoverProviders(): Promise<{ providers: import('./types').OutreachDiscoveryProvider[]; managed?: import('./types').OutreachManagedDiscoveryQuota }> {
    return request('/api/outreach/discover/providers');
  },

  saveDiscoveryProviders(payload: { providers: Partial<Record<'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house', { apiKey?: string; enabled?: boolean; clearKey?: boolean }>> }): Promise<{ providers: import('./types').OutreachDiscoveryProvider[]; managed?: import('./types').OutreachManagedDiscoveryQuota }> {
    return request('/api/outreach/discover/providers', { method: 'PUT', body: JSON.stringify(payload) });
  },

  adminDiscoveryProviders(): Promise<{ providers: Array<{ key: string; label: string; configured: boolean; platformConfigured: boolean; envConfigured: boolean; source: string; keyHint: string | null; note: string }> }> {
    return request('/api/admin/console/discovery-providers');
  },

  adminSaveDiscoveryProviders(payload: { providers: Partial<Record<'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house', { apiKey?: string; enabled?: boolean; clearKey?: boolean }>> }): Promise<{ providers: Array<{ key: string; label: string; configured: boolean; platformConfigured: boolean; envConfigured: boolean; source: string; keyHint: string | null; note: string }> }> {
    return request('/api/admin/console/discovery-providers', { method: 'PUT', body: JSON.stringify(payload) });
  },

  applyOutreachAbWinner(id: string): Promise<{ campaign: import('./types').OutreachCampaign; winner: 'A' | 'B' }> {
    return request(`/api/outreach/campaigns/${encodeURIComponent(id)}/ab-winner`, { method: 'POST', body: JSON.stringify({}) });
  },

  importInboxContacts(payload?: { contactIds?: string[]; campaignId?: string }): Promise<{ campaign?: OutreachCampaign; imported: number; skipped: number; suppressed?: number; leads: OutreachLead[] }> {
    return request('/api/outreach/inbox-contacts/import', { method: 'POST', body: JSON.stringify(payload ?? {}) });
  },

  runOutreachCampaign(id: string): Promise<{ processed: number; qualified: number; rejected: number; failed: number; remaining: number; message?: string }> {
    return request(`/api/outreach/campaigns/${encodeURIComponent(id)}/run`, { method: 'POST', body: JSON.stringify({}) });
  },

  researchOutreachLead(id: string): Promise<{ lead: OutreachLead; drafts: OutreachDraft[] }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}/research`, { method: 'POST', body: JSON.stringify({}) });
  },

  approveOutreachLead(id: string): Promise<{ lead: OutreachLead; drafts: OutreachDraft[] }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}/approve`, { method: 'POST', body: JSON.stringify({}) });
  },

  bulkApproveOutreach(leadIds: string[]): Promise<{ approved: number; leadIds?: string[] }> {
    return request('/api/outreach/leads/bulk-approve', { method: 'POST', body: JSON.stringify({ leadIds }) });
  },

  rejectOutreachLead(id: string): Promise<{ lead: OutreachLead }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}/reject`, { method: 'POST', body: JSON.stringify({}) });
  },

  unsubscribeOutreachLead(id: string): Promise<{ lead: OutreachLead }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}/unsubscribe`, { method: 'POST', body: JSON.stringify({}) });
  },

  updateOutreachLead(id: string, patch: { companyName?: string; contactName?: string | null; contactTitle?: string | null; contactEmail?: string | null; location?: string | null; industry?: string | null }): Promise<{ lead: OutreachLead }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },

  updateOutreachDraft(id: string, patch: { subject?: string; body?: string }): Promise<{ draft: OutreachDraft }> {
    return request(`/api/outreach/drafts/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },

  sendOutreachLead(id: string, payload: { draftId?: string | null; channelId?: string | null }): Promise<{ lead: OutreachLead; draft: OutreachDraft; conversationId: string; providerMessageId: string }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}/send`, { method: 'POST', body: JSON.stringify(payload) });
  },

  verifyOutreachLeadEmail(id: string): Promise<{ lead: OutreachLead; verification: { status: string; roleBased: boolean; reason: string; mxHosts: string[]; checkedAt: string } }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}/verify-email`, { method: 'POST', body: JSON.stringify({}) });
  },

  verifyOutreachLeadMailbox(id: string, provider?: 'hunter' | 'listclean'): Promise<{ lead: OutreachLead; verification: { status: string; roleBased: boolean; freeEmail: boolean; reason: string; provider: string; mailboxResult: string | null; score: number | null; acceptAll: boolean; checkedAt: string } }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}/verify-mailbox`, { method: 'POST', body: JSON.stringify(provider ? { provider } : {}) });
  },

  logOutreachLinkedInTouch(id: string, payload: { note?: string; method?: 'connection' | 'message' | 'inmail' | 'other'; followUpAt?: string | null }): Promise<{ activity: Record<string, unknown>; task: Record<string, unknown> | null }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}/linkedin-touch`, { method: 'POST', body: JSON.stringify(payload) });
  },

  getOutreachProviders(): Promise<import('./types').GrowthProviderStatus> {
    return request<import('./types').GrowthProviderStatus>('/api/outreach/providers');
  },

  saveOutreachProviders(payload: { hunterApiKey?: string; hunterEnabled?: boolean; clearHunterKey?: boolean; listcleanApiKey?: string; listcleanEnabled?: boolean; clearListcleanKey?: boolean }): Promise<import('./types').GrowthProviderStatus> {
    return request<import('./types').GrowthProviderStatus>('/api/outreach/providers', { method: 'PUT', body: JSON.stringify(payload) });
  },

  cleanOutreachLeadsWithListclean(payload?: { campaignId?: string | null; limit?: number }): Promise<import('./types').OutreachBulkCleanResult> {
    return request<import('./types').OutreachBulkCleanResult>('/api/outreach/providers/listclean/clean-leads', { method: 'POST', body: JSON.stringify(payload ?? {}) });
  },

  startListcleanBatchClean(payload?: { campaignId?: string | null; limit?: number }): Promise<{ job: import('./types').OutreachBatchCleanJob }> {
    return request<{ job: import('./types').OutreachBatchCleanJob }>('/api/outreach/providers/listclean/batch-clean', { method: 'POST', body: JSON.stringify(payload ?? {}) });
  },

  getListcleanBatchCleanJob(id: string): Promise<{ job: import('./types').OutreachBatchCleanJob }> {
    return request<{ job: import('./types').OutreachBatchCleanJob }>(`/api/outreach/providers/listclean/jobs/${encodeURIComponent(id)}`);
  },

  enrichOutreachLead(id: string): Promise<{ provider: string; domain: string; candidates: import('./types').EnrichmentCandidate[] }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}/enrich`, { method: 'POST', body: JSON.stringify({}) });
  },

  registrySearch(company: string): Promise<import('./types').RegistrySearchResult> {
    return request<import('./types').RegistrySearchResult>(`/api/outreach/registry-search?company=${encodeURIComponent(company)}`);
  },

  // Growth Phase 2 — playbook (skills), insights/learning, suppression list
  getGrowthPlaybook(): Promise<{ playbook: import('./types').GrowthPlaybook }> {
    return request('/api/outreach/playbook');
  },

  saveGrowthPlaybook(patch: Partial<import('./types').GrowthPlaybook>): Promise<{ playbook: import('./types').GrowthPlaybook }> {
    return request('/api/outreach/playbook', { method: 'PUT', body: JSON.stringify(patch) });
  },

  getOutreachInsights(): Promise<import('./types').OutreachInsights> {
    return request('/api/outreach/insights');
  },

  listOutreachSuppressions(): Promise<{ suppressions: import('./types').OutreachSuppression[] }> {
    return request('/api/outreach/suppressions');
  },

  addOutreachSuppression(payload: { email?: string; domain?: string; reason?: string; note?: string }): Promise<{ suppression: import('./types').OutreachSuppression }> {
    return request('/api/outreach/suppressions', { method: 'POST', body: JSON.stringify(payload) });
  },

  deleteOutreachSuppression(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/outreach/suppressions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  // Growth Phase 3A — campaign schedule, calendar, draft scheduling
  getOutreachCampaignMailboxes(id: string): Promise<{ mailboxes: import('./types').OutreachCampaignMailbox[] }> {
    return request<{ mailboxes: import('./types').OutreachCampaignMailbox[] }>(`/api/outreach/campaigns/${encodeURIComponent(id)}/mailboxes`);
  },

  saveOutreachCampaignMailboxes(id: string, mailboxes: Array<{ channelId: string; enabled?: boolean; warmupEnabled?: boolean; warmupStartLimit?: number; warmupStep?: number; warmupMax?: number }>): Promise<{ mailboxes: import('./types').OutreachCampaignMailbox[] }> {
    return request<{ mailboxes: import('./types').OutreachCampaignMailbox[] }>(`/api/outreach/campaigns/${encodeURIComponent(id)}/mailboxes`, { method: 'PUT', body: JSON.stringify({ mailboxes }) });
  },

  updateOutreachCampaign(id: string, patch: Partial<import('./types').OutreachCampaignSchedule>): Promise<{ campaign: import('./types').OutreachCampaign }> {
    return request(`/api/outreach/campaigns/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },

  getOutreachCalendar(params?: { from?: string; to?: string }): Promise<{ scheduled: import('./types').OutreachCalendarItem[]; from: string; to: string }> {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/outreach/calendar${suffix}`);
  },

  scheduleOutreachDraft(id: string, scheduledAt: string | null): Promise<{ draft: import('./types').OutreachDraft }> {
    return request(`/api/outreach/drafts/${encodeURIComponent(id)}/schedule`, { method: 'POST', body: JSON.stringify({ scheduledAt }) });
  },

  // Growth Phase 3B — booking link, meetings, reminders, reassignment
  getBookingLink(userId?: string): Promise<{ bookingLink: import('./types').BookingLink; urlPath: string }> {
    return request(`/api/outreach/booking-link${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`);
  },

  getBookingAvailability(params?: {
    userId?: string; leadId?: string; contactId?: string; conversationId?: string;
  }): Promise<{ availability: import('./types').AgentBookingAvailability }> {
    const qs = new URLSearchParams();
    if (params?.userId) qs.set('userId', params.userId);
    if (params?.leadId) qs.set('leadId', params.leadId);
    if (params?.contactId) qs.set('contactId', params.contactId);
    if (params?.conversationId) qs.set('conversationId', params.conversationId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/outreach/booking-availability${suffix}`);
  },
  updateBookingLink(patch: Partial<Pick<import('./types').BookingLink, 'timezone' | 'avail_days' | 'window_start' | 'window_end' | 'slot_minutes' | 'active'>> & {
    availDays?: number[]; windowStart?: string; windowEnd?: string; slotMinutes?: number; userId?: string;
  }): Promise<{ bookingLink: import('./types').BookingLink; urlPath: string }> {
    return request('/api/outreach/booking-link', { method: 'PUT', body: JSON.stringify(patch) });
  },
  listMeetings(params?: { from?: string; to?: string; assigned_to?: string }): Promise<{ meetings: import('./types').OutreachMeeting[] }> {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.assigned_to) qs.set('assigned_to', params.assigned_to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/outreach/meetings${suffix}`);
  },
  getUpcomingMeetings(windowMinutes = 30): Promise<{ meetings: import('./types').OutreachMeeting[] }> {
    return request(`/api/outreach/meetings/upcoming?window=${encodeURIComponent(String(windowMinutes))}`);
  },
  getMeeting(id: string): Promise<import('./types').MeetingDetail> {
    return request(`/api/outreach/meetings/${encodeURIComponent(id)}`);
  },
  createMeeting(payload: {
    title?: string; scheduledAt: string; durationMinutes?: number; timezone?: string;
    location?: string; notes?: string; assignedTo?: string; leadId?: string; contactId?: string; conversationId?: string;
  }): Promise<{ meeting: import('./types').OutreachMeeting }> {
    return request('/api/outreach/meetings', { method: 'POST', body: JSON.stringify(payload) });
  },
  updateMeeting(id: string, patch: {
    title?: string; scheduledAt?: string; durationMinutes?: number; location?: string; notes?: string;
    status?: 'scheduled' | 'completed' | 'cancelled' | 'no_show';
  }): Promise<{ meeting: import('./types').OutreachMeeting }> {
    return request(`/api/outreach/meetings/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },
  reassignMeeting(id: string, payload: { assignedTo: string; reason?: string | null }): Promise<{ meeting: import('./types').OutreachMeeting; leadId: string | null; contactId: string | null }> {
    return request(`/api/outreach/meetings/${encodeURIComponent(id)}/reassign`, { method: 'POST', body: JSON.stringify(payload) });
  },
  reassignOutreachLead(id: string, payload: { ownerId: string; reassignMeetings?: boolean; reason?: string | null }): Promise<{ lead: import('./types').OutreachLead; meetingsMoved: number }> {
    return request(`/api/outreach/leads/${encodeURIComponent(id)}/reassign`, { method: 'POST', body: JSON.stringify(payload) });
  },
  getPublicBooking(token: string): Promise<import('./types').PublicBookingInfo> {
    return request(`/api/booking/${encodeURIComponent(token)}`, {}, null);
  },
  bookPublicMeeting(token: string, payload: { scheduledAt: string; name: string; email: string; phone?: string; company?: string; notes?: string }): Promise<{ meeting: { id: string; title: string; scheduled_at: string; duration_minutes: number; timezone: string; agentName?: string; workspaceName?: string; location?: string } }> {
    return request(`/api/booking/${encodeURIComponent(token)}`, { method: 'POST', body: JSON.stringify(payload) }, null);
  },

  // Growth Phase 3C — calendar blocks / leave / OOO settings
  listCalendarBlocks(params?: { from?: string; to?: string }): Promise<{ blocks: import('./types').CalendarBlock[] }> {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/outreach/calendar-blocks${suffix}`);
  },
  createCalendarBlock(payload: {
    userId?: string | null; title: string; kind?: string; startAt: string; endAt: string; timezone?: string;
    notes?: string | null; autoReplyEnabled?: boolean; autoReplyMessage?: string | null; backupUserId?: string | null;
  }): Promise<{ block: import('./types').CalendarBlock }> {
    return request('/api/outreach/calendar-blocks', { method: 'POST', body: JSON.stringify(payload) });
  },
  updateCalendarBlock(id: string, patch: {
    title?: string; kind?: string; startAt?: string; endAt?: string; timezone?: string;
    notes?: string | null; autoReplyEnabled?: boolean; autoReplyMessage?: string | null; backupUserId?: string | null;
  }): Promise<{ block: import('./types').CalendarBlock }> {
    return request(`/api/outreach/calendar-blocks/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },
  deleteCalendarBlock(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/outreach/calendar-blocks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  // ── Team invites ──────────────────────────────────────────────────────
  listInvites(): Promise<{ invites: { id: string; email: string; role: string; expiresAt: string; createdAt: string }[] }> {
    return request('/api/teams/invites');
  },

  inviteMember(payload: { email: string; role: 'admin' | 'agent' | 'qa_reviewer'; departmentId?: string }): Promise<{ invite: { id: string; email: string; role: string; inviteLink?: string; departmentId?: string | null } }> {
    return request('/api/teams/invite', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** Admin member management: edit name/role, suspend or reactivate. */
  updateTeamMember(id: string, patch: { displayName?: string; role?: 'admin' | 'agent' | 'qa_reviewer'; status?: 'active' | 'suspended' }): Promise<{ member: TeamMember }> {
    return request(`/api/teams/members/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  removeTeamMember(id: string): Promise<{ removed: boolean }> {
    return request(`/api/teams/members/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  /** Direct add: admin creates the agent account now (returns one-time temp password). */
  addTeamMember(payload: { email: string; displayName: string; role?: 'admin' | 'agent' | 'qa_reviewer'; departmentId?: string }): Promise<{ member: TeamMember; temporaryPassword: string }> {
    return request('/api/teams/members', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ── Departments (teams): shared-inbox groupings of agents ─────────────
  listDepartments(): Promise<{ departments: Department[] }> {
    return request('/api/teams/departments');
  },

  createDepartment(payload: { name: string; description?: string }): Promise<{ department: Department }> {
    return request('/api/teams/departments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateDepartment(id: string, patch: { name?: string; description?: string | null }): Promise<{ department: Department }> {
    return request(`/api/teams/departments/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  deleteDepartment(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/teams/departments/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  addDepartmentMember(departmentId: string, userId: string): Promise<{ added: boolean }> {
    return request(`/api/teams/departments/${encodeURIComponent(departmentId)}/members`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  },

  removeDepartmentMember(departmentId: string, userId: string): Promise<{ removed: boolean }> {
    return request(`/api/teams/departments/${encodeURIComponent(departmentId)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' });
  },

  // ── WhatsApp Embedded Signup (Meta) + voice capability ────────────────
  whatsappEmbeddedConfig(): Promise<{ configured: boolean; appId?: string; version?: string }> {
    return request('/api/channels/oauth/whatsapp/embedded/config');
  },

  whatsappEmbeddedConnect(payload: {
    wabaId: string;
    /** Optional: backend falls back to its system-user token. */
    systemUserAccessToken?: string;
    phoneNumberId?: string;
    phoneNumber?: string;
    businessName?: string;
    channelName?: string;
    voice?: boolean;
  }): Promise<{ channel: Channel }> {
    return request('/api/channels/oauth/whatsapp/embedded/connect', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ── Provider OAuth (one-click connect) ─────────────────────────────
  // Meta covers facebook + instagram, Gmail covers email. The backend
  // reports configured:false until its app credentials are set; the UI
  // always keeps the manual-credential path as fallback.
  oauthStatus(
    kind: 'meta' | 'gmail' | 'x' | 'tiktok' | 'instagram',
  ): Promise<{ platform: string; configured: boolean; active?: boolean; status?: string; note?: string; connectionMethod?: string }> {
    const path =
      kind === 'meta' ? '/api/channels/oauth/status'
      : kind === 'gmail' ? '/api/channels/oauth/gmail/status'
      : kind === 'x' ? '/api/channels/oauth/x/status'
      : kind === 'instagram' ? '/api/channels/oauth/instagram/status'
      : '/api/channels/oauth/tiktok/status';
    return request<{ platform: string; configured: boolean; active?: boolean; status?: string; note?: string; connectionMethod?: string }>(path);
  },

  oauthAuthorize(
    kind: 'meta' | 'gmail' | 'x' | 'tiktok' | 'instagram',
    platform: string,
  ): Promise<{ url: string; state?: string; platform?: string; connectionMethod?: string }> {
    const path =
      kind === 'meta' ? '/api/channels/oauth/authorize'
      : kind === 'gmail' ? '/api/channels/oauth/gmail/authorize'
      : kind === 'x' ? '/api/channels/oauth/x/authorize'
      : kind === 'instagram' ? '/api/channels/oauth/instagram/authorize'
      : '/api/channels/oauth/tiktok/authorize';
    return request<{ url: string; state?: string; platform?: string; connectionMethod?: string }>(path, {
      method: 'POST',
      body: JSON.stringify({ platform }),
    });
  },

  // ── Message templates (email / SMS / canned / broadcast) ────────────────
  listTemplates(params?: { category?: string; platform?: string }): Promise<{
    templates: MessageTemplate[];
  }> {
    const qs = new URLSearchParams();
    if (params?.category) qs.set('category', params.category);
    if (params?.platform) qs.set('platform', params.platform);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/templates${suffix}`);
  },

  createTemplate(payload: {
    platform?: 'inline' | 'email' | 'sms' | 'whatsapp';
    category?: string;
    name: string;
    subject?: string;
    body: string;
  }): Promise<{ template: MessageTemplate }> {
    return request('/api/templates', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateTemplate(
    id: string,
    payload: { platform?: string; category?: string; name?: string; subject?: string; body?: string },
  ): Promise<{ template: MessageTemplate }> {
    return request(`/api/templates/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteTemplate(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  // ── API tokens (real server-side cx_ tokens) ─────────────────────────
  listApiTokens(): Promise<{ tokens: Array<{ id: string; name: string; prefix: string; lastUsedAt: string | null; expiresAt?: string | null; expired?: boolean; rotatedFrom?: string | null; createdAt: string }> }> {
    return request('/api/account/tokens');
  },

  createApiToken(name: string, expiresInDays?: number, password?: string): Promise<{ token: string; apiToken: { id: string; name: string; prefix: string } }> {
    return request('/api/account/tokens', { method: 'POST', body: JSON.stringify({ name, ...(expiresInDays !== undefined ? { expiresInDays } : {}), password }) });
  },

  rotateApiToken(id: string, password?: string): Promise<{ token: string; apiToken: { id: string; name: string; prefix: string } }> {
    return request(`/api/account/tokens/${encodeURIComponent(id)}/rotate`, { method: 'POST', body: JSON.stringify({ password }) });
  },

  revokeApiToken(id: string, password?: string): Promise<{ revoked: boolean }> {
    return request(`/api/account/tokens/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ password }) });
  },

  // ── Knowledge base ────────────────────────────────────────────────────
  listKnowledge(): Promise<{ articles: Array<{ id: string; title: string; category: string; body: string; updated_at: string }> }> {
    return request('/api/knowledge');
  },

  createKnowledge(payload: { title: string; category: string; body: string }): Promise<{ article: { id: string; title: string; category: string; body: string; updated_at: string } }> {
    return request('/api/knowledge', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateKnowledge(id: string, payload: { title: string; category: string; body: string }): Promise<{ article: { id: string; title: string; category: string; body: string; updated_at: string } }> {
    return request(`/api/knowledge/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },

  deleteKnowledge(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/knowledge/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  reportsSummary(): Promise<{
    total: number;
    statusCounts: Record<string, number>;
    channelCounts: Record<string, number>;
    unassigned: number; unread: number; starred: number;
    open: number; resolved: number; resolutionRate: number;
    days: Array<{ label: string; iso: string; count: number }>;
    byAgent: Array<{ agent_id: string; agent_name: string; total: number; open: number; resolved: number; resolution_rate: number }>;
    byTeam: Array<{ team_id: string; team_name: string; total: number; open: number; resolved: number; resolution_rate: number }>;
  }> {
    return request('/api/reports/summary');
  },

  csatSummary(): Promise<{ total: number; average: number | null; buckets: number[] }> {
    return request<{ total: number; average: number | null; buckets: number[] }>('/api/csat');
  },

  // ── WhatsApp templates (Meta Cloud API, with Meta approval status) ─────
  listWhatsAppTemplates(channelId: string): Promise<{
    templates: WhatsAppTemplate[];
  }> {
    return request(`/api/channels/oauth/whatsapp/${encodeURIComponent(channelId)}/templates`);
  },

  createWhatsAppTemplate(
    channelId: string,
    payload: { name: string; category?: string; language?: string; body: string; header?: string; footer?: string; example?: string },
  ): Promise<{ template: WhatsAppTemplate }> {
    return request(`/api/channels/oauth/whatsapp/${encodeURIComponent(channelId)}/templates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteWhatsAppTemplate(channelId: string, name: string): Promise<{ deleted: boolean }> {
    return request(
      `/api/channels/oauth/whatsapp/${encodeURIComponent(channelId)}/templates/${encodeURIComponent(name)}`,
      { method: 'DELETE' },
    );
  },

  // ── Campaigns (broadcast to a segment) ─────────────────────────────────
  listCampaigns(): Promise<{ campaigns: Campaign[] }> {
    return request('/api/campaigns');
  },

  createCampaign(payload: {
    name: string;
    channelId: string;
    templateId?: string;
    segmentLabelId?: string | null;
    body?: string;
    recipients?: Array<{ name?: string; email?: string; phone?: string }>;
  }): Promise<{ campaign: Campaign }> {
    return request('/api/campaigns', { method: 'POST', body: JSON.stringify(payload) });
  },

  resendCampaignFailed(id: string): Promise<{ retried: number; sent: number; failed: number }> {
    return request(`/api/campaigns/${encodeURIComponent(id)}/resend-failed`, { method: 'POST', body: '{}' });
  },

  updateCampaign(id: string, patch: { name?: string; channelId?: string; templateId?: string; segmentLabelId?: string | null; body?: string }): Promise<{ campaign: Campaign }> {
    return request(`/api/campaigns/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  sendCampaign(id: string): Promise<{ campaign: Campaign; errors?: string[] }> {
    return request(`/api/campaigns/${encodeURIComponent(id)}/send`, { method: 'POST', body: '{}' });
  },

  // ── AI assistance (suggest replies, summarise) ─────────────────────────
  aiSuggest(conversationId: string): Promise<{ suggestions: string[]; source: 'ai' | 'rules' }> {
    return request('/api/ai/suggest', {
      method: 'POST',
      body: JSON.stringify({ conversationId }),
    });
  },

  aiSummarise(conversationId: string): Promise<{ summary: string }> {
    return request('/api/ai/summarise', {
      method: 'POST',
      body: JSON.stringify({ conversationId }),
    });
  },

  // ── Admin console (system status, overview, app webhooks) ──────────────
  adminOverview(): Promise<{ users: number; workspaces: number; conversations: number; warnings: string[] }> {
    return request('/api/admin/console/overview');
  },

  adminSystemStatus(): Promise<{
    health: { label: string; value: string }[];
    warnings: { key: string; message: string }[];
    versions: { label: string; value: string }[];
    server: { label: string; value: string }[];
    uploads: { label: string; value: string }[];
    features: { key: string; label: string; value: string }[];
    mail: { label: string; value: string }[];
  }> {
    return request('/api/admin/console/system-status');
  },

  adminTestMail(to: string): Promise<{ ok: boolean; message?: string }> {
    return request('/api/admin/console/system-status/test-mail', {
      method: 'POST',
      body: JSON.stringify({ to }),
    });
  },

  adminTestStorage(): Promise<{ ok: boolean; message?: string }> {
    return request('/api/admin/console/system-status/test-storage', { method: 'POST' });
  },

  listSystemWebhooks(): Promise<{
    webhooks: { id: string; name: string; url: string; method: string; maxAttempts: number; active: boolean; hasSecret: boolean; events: string[]; createdAt?: string | null }[];
  }> {
    return request('/api/admin/console/webhooks');
  },

  createSystemWebhook(payload: { name: string; url: string; events?: string[]; active?: boolean; secret?: string }): Promise<{ webhook: { id: string } }> {
    return request('/api/admin/console/webhooks', { method: 'POST', body: JSON.stringify(payload) });
  },

  deleteSystemWebhook(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/admin/console/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  // ── Super admin console (RBAC platform) ────────────────────────────────
  createPlatformUser(payload: {
    email: string;
    password: string;
    displayName?: string;
    role: 'agent' | 'workspace_admin' | 'super_admin_s1' | 'super_admin_s2';
    accountName?: string;
  }): Promise<{ user: { id: string; email: string; displayName: string; role: string; accountName: string } }> {
    return request('/api/rbac/users', { method: 'POST', body: JSON.stringify(payload) });
  },

  superAdminUsers(): Promise<{ users: SuperAdminUser[] }> {
    return request('/api/rbac/users');
  },

  impersonate(userId: string, workspaceId?: string): Promise<{ token: string; user: { id: string; email: string; role: string } }> {
    return request('/api/rbac/impersonate', {
      method: 'POST',
      body: JSON.stringify({ userId, ...(workspaceId ? { workspaceId } : {}) }),
    });
  },

  listSuperAdmins(): Promise<{ superAdmins: { userId: string; email: string; displayName: string; stage: number }[] }> {
    return request('/api/rbac/super-admins');
  },

  setSuperAdminStage(userId: string, stage: number | null): Promise<{ userId: string; stage: number | null }> {
    return request(`/api/rbac/super-admins/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ stage }),
    });
  },

  // ── Integrations (per-workspace connections) ───────────────────────────
  listIntegrations(): Promise<{
    providers: Record<string, { key: string; label: string; secret?: boolean; required?: boolean }[]>;
    connections: Array<{ id: string; provider: string; status: string; config: Record<string, unknown>; webhookUrl: string; createdAt: string }>;
    platformOauth: Record<string, boolean>;
    platformDisabled?: Record<string, boolean>;
    planHasIntegrations: boolean;
  }> {
    return request('/api/integrations');
  },

  testIntegrationLead(provider: string, overrides?: { name?: string; email?: string; phone?: string; company?: string; message?: string }): Promise<{
    ok: boolean; provider: string; contactId: string | null; taskId: string | null; eventId: string;
    lead: { name?: string; email?: string; phone?: string; company?: string };
  }> {
    return request(`/api/integrations/${encodeURIComponent(provider)}/test-lead`, {
      method: 'POST',
      body: JSON.stringify(overrides ?? {}),
    });
  },

  connectIntegration(
    provider: string,
    credentials: Record<string, string>,
  ): Promise<{ connection: { id: string; provider: string; webhookUrl: string }; webhookUrl: string; webhookRegistration?: { ok: boolean; message?: string } }> {
    return request(`/api/integrations/${encodeURIComponent(provider)}/connect`, {
      method: 'POST',
      body: JSON.stringify({ credentials }),
    });
  },

  disconnectIntegration(provider: string): Promise<{ disconnected: boolean }> {
    return request(`/api/integrations/${encodeURIComponent(provider)}`, { method: 'DELETE' });
  },

  wooAuthorize(storeUrl: string): Promise<{ url: string; storeUrl: string }> {
    return request('/api/integrations/woocommerce/authorize', {
      method: 'POST',
      body: JSON.stringify({ storeUrl }),
    });
  },

  oneClickAuthorize(provider: string, extra?: Record<string, unknown>): Promise<{ url: string }> {
    return request(`/api/integrations/${encodeURIComponent(provider)}/authorize`, {
      method: 'POST',
      body: JSON.stringify(extra ?? {}),
    });
  },

  testSlackIntegration(): Promise<{ ok: boolean; channel?: string }> {
    return request('/api/integrations/slack/test', { method: 'POST', body: '{}' });
  },

  testOpenAiIntegration(): Promise<{ ok: boolean; models?: number }> {
    return request('/api/integrations/openai/test', { method: 'POST', body: '{}' });
  },

  translateText(payload: { text: string; target?: string; source?: string }): Promise<{ translatedText: string; target: string }> {
    return request('/api/integrations/google-translate/translate', { method: 'POST', body: JSON.stringify(payload) });
  },

  dialogflowDetect(payload: { text: string; sessionId?: string; language?: string }): Promise<{ fulfillmentText: string; intentName: string | null; confidence: number | null }> {
    return request('/api/integrations/dialogflow/detect', { method: 'POST', body: JSON.stringify(payload) });
  },

  shopifyAuthorize(shop: string): Promise<{ url: string; shop: string }> {
    return request('/api/integrations/shopify/authorize', {
      method: 'POST',
      body: JSON.stringify({ shop }),
    });
  },

  integrationEvents(provider: string): Promise<{ events: { id: string; provider: string; payload: string | null; event_type?: string | null; contact_id?: string | null; created_at: string }[] }> {
    return request(`/api/integrations/${encodeURIComponent(provider)}/events`);
  },

  integrationWebhookUrl(provider: string): Promise<{ webhookUrl: string }> {
    return request(`/api/integrations/${encodeURIComponent(provider)}/webhook`);
  },

  // ── Workspace settings (Brand Voice, AI behaviour) ──────────────────────
  workspaceSettings(): Promise<Record<string, unknown>> {
    return request('/api/settings/workspace');
  },

  updateWorkspaceSettings(updates: Record<string, unknown>): Promise<{ updated: boolean }> {
    return request('/api/settings/workspace', {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  brandVoiceTest(payload: { prompt: string }): Promise<{ text: string }> {
    return request('/api/ai/brandvoice/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  brandVoiceAutocomplete(payload: { businessName?: string; industry?: string; mission?: string }): Promise<{
    mission?: string;
    personality?: string;
    targetAudience?: string;
  }> {
    return request('/api/ai/brandvoice/autocomplete', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ── Enterprise Console (super users) ───────────────────────────────────
  enterpriseOverview(): Promise<{
    users: number; workspaces: number; conversations: number; mrr: number; arr: number;
    payingCustomers: number; activeTrials: number; pastDue: number; canceling: number;
    byPlan: { tier: string; count: number; mrr: number }[];
    usersChart: { day: string; count: number }[];
    workspacesChart: { day: string; count: number }[];
    disconnectedChannels: number;
    warnings: string[];
    attention?: Array<{ key: string; label: string; count: number; section: string }>;
  }> {
    return request('/api/enterprise/overview');
  },

  enterpriseHealth(): Promise<{ disconnected: number; byPlatform: { platform: string; count: number }[]; mostAffected: { name: string; count: number }[] }> {
    return request('/api/enterprise/health');
  },

  enterpriseUsers(params?: { q?: string; role?: string; page?: number; perPage?: number }): Promise<{ users: { id: string; name: string; email: string; avatarUrl?: string | null; role?: string; effectiveRole?: string; workspaces: number; createdAt: string }[]; total?: number; page?: number; perPage?: number }> {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.role) qs.set('role', params.role);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.perPage) qs.set('perPage', String(params.perPage));
    const s = qs.toString();
    return request(`/api/enterprise/users${s ? `?${s}` : ''}`);
  },

  enterpriseDeleteUser(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/enterprise/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  enterpriseUser(id: string): Promise<{
    user: { id: string; name: string; email: string; avatarUrl: string | null; role: string; effectiveRole: string; superAdminStage: number | null; accountId: string; accountName: string; plan: string; createdAt: string };
    canImpersonate: boolean;
    linkedProviders: { provider: string; providerUserId: string; providerWorkspaceId: string | null }[];
    workspaces: { id: string; name: string; accountId: string; accountName: string; plan: string; planStatus: string; role: string; status: string; joinedAt: string | null; isHome: boolean; channels: number; conversations: number; members: number }[];
  }> {
    return request(`/api/enterprise/users/${encodeURIComponent(id)}`);
  },

  enterpriseCreateUser(payload: { name?: string; email: string; password: string; accountId?: string }): Promise<{ user: { id: string } }> {
    return request('/api/enterprise/users', { method: 'POST', body: JSON.stringify(payload) });
  },

  enterpriseWorkspaces(params?: { q?: string; plan?: string; statusTab?: string; page?: number; perPage?: number }): Promise<{ workspaces: { id: string; name: string; plan: string; planStatus?: string; owner?: string | null; channels: number; createdAt: string }[]; total?: number; page?: number; perPage?: number; statusCounts?: { all: number; paying: number; active: number; trialing: number; past_due: number; canceled: number } }> {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.plan) qs.set('plan', params.plan);
    if (params?.statusTab) qs.set('statusTab', params.statusTab);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.perPage) qs.set('perPage', String(params.perPage));
    const s = qs.toString();
    return request(`/api/enterprise/workspaces${s ? `?${s}` : ''}`);
  },

  enterpriseWorkspaceLimits(id: string): Promise<{ plan: string; override: Record<string, unknown>; aiCreditsGrant: number; effective: Record<string, unknown>; planLimits: Record<string, unknown> }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}/limits`);
  },

  enterprisePatchWorkspaceLimits(id: string, limits: Record<string, number | null | '' | string[]>): Promise<{ override: Record<string, unknown> }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}/limits`, {
      method: 'PATCH',
      body: JSON.stringify({ limits }),
    });
  },

  enterprisePatchAiCreditsGrant(id: string, grant: number): Promise<{ workspace: { id: string; ai_credits_grant: number } }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}/ai-credits`, {
      method: 'PATCH',
      body: JSON.stringify({ grant }),
    });
  },

  enterpriseSetTrialEnd(id: string, endsAt: string): Promise<{ workspace: { id: string; trial_ends_at: string } }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}/trial-end`, {
      method: 'POST',
      body: JSON.stringify({ endsAt }),
    });
  },

  enterpriseEndTrial(id: string): Promise<{ workspace: { id: string; trial_ends_at: string } }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}/end-trial`, { method: 'POST', body: '{}' });
  },

  enterpriseAttachWorkspaceUser(id: string, userId: string, roleKey: string): Promise<{ membership: { userId: string; roleKey: string } }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}/users`, {
      method: 'POST',
      body: JSON.stringify({ userId, roleKey }),
    });
  },

  enterpriseUpdateWorkspaceUserRole(id: string, userId: string, roleKey: string): Promise<{ membership: { userId: string; roleKey: string } }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}/users`, {
      method: 'PUT',
      body: JSON.stringify({ userId, roleKey }),
    });
  },

  enterpriseDetachWorkspaceUser(id: string, userId: string): Promise<{ removed: boolean }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
  },

  enterpriseDeleteWorkspace(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      body: JSON.stringify({ confirm: true }),
    });
  },

  enterpriseCreateWorkspace(payload: { name: string; ownerEmail?: string }): Promise<{ workspace: { id: string } }> {
    return request('/api/enterprise/workspaces', { method: 'POST', body: JSON.stringify(payload) });
  },

  enterpriseSetWorkspacePlan(id: string, plan: 'starter' | 'growth' | 'business' | 'unlimited', status?: 'active' | 'past_due' | 'canceled'): Promise<{ workspace: { id: string; name: string; plan: string; plan_status: string }; mixpostSync?: { status: string; detail?: string } }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}/plan`, {
      method: 'PATCH',
      body: JSON.stringify({ plan, ...(status ? { status } : {}) }),
    });
  },

  enterpriseWorkspace(id: string): Promise<{
    workspace: { id: string; name: string; plan: string; planStatus?: string; avatarUrl?: string | null; owner?: { display_name: string; email: string } | null; monthly: number; mixpostPlan?: { workspaceUuid: string; planId: number | null; planName: string | null; monthlyAmount: number | null; free: boolean } | null; limitsOverride?: Record<string, unknown>; aiCreditsGrant?: number; trialEndsAt?: string | null };
    users: { id: string; display_name: string; email: string; role: string; created_at: string; membership_role?: string | null; membership_status?: string | null }[];
    channels: { id: string; name: string; platform: string; connection_status: string; created_at: string }[];
    usage: Record<string, { used: number; limit: number | null }>;
    receipts: { id: string; invoice_number: string; amount: string; tax: string; currency: string; billing_date: string }[];
  }> {
    return request(`/api/enterprise/workspaces/${encodeURIComponent(id)}`);
  },

  enterpriseReceipts(q?: string): Promise<{ receipts: { id: string; invoiceNumber: string; workspace?: string | null; amount: number; tax: number; currency: string; billingDate: string }[] }> {
    return request(`/api/enterprise/receipts${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  },

  /** Download a receipt PDF (authed fetch -> blob -> anchor download). */
  async enterpriseReceiptPdf(id: string, invoiceNumber: string): Promise<void> {
    const token = getToken();
    const res = await fetch(`/api/enterprise/receipts/${encodeURIComponent(id)}/pdf`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError('Failed to download receipt PDF', res.status);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `receipt-${invoiceNumber}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // ── RBAC matrix (Admin Console) ──────────────────────────────────────
  listRbacRoles(): Promise<{ roles: Array<{ key: string; name: string; description: string | null; scope: string; isSystem: boolean; permissions: Array<{ key: string; name: string; category: string; enabled: boolean }> }> }> {
    return request('/api/rbac/roles');
  },

  setRbacPermission(roleKey: string, permissionKey: string, enabled: boolean): Promise<{ updated: boolean }> {
    return request(`/api/rbac/roles/${encodeURIComponent(roleKey)}/permissions/${encodeURIComponent(permissionKey)}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    });
  },

  createRbacRole(payload: { name: string; description?: string; permissions?: string[]; baseRole?: string }): Promise<{ role: { key: string; name: string } }> {
    return request('/api/rbac/roles', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateRbacRole(roleKey: string, payload: { name?: string; description?: string | null; permissions?: string[] }): Promise<{ role: { key: string; name: string } }> {
    return request(`/api/rbac/roles/${encodeURIComponent(roleKey)}`, { method: 'PUT', body: JSON.stringify(payload) });
  },

  deleteRbacRole(roleKey: string): Promise<{ deleted: boolean }> {
    return request(`/api/rbac/roles/${encodeURIComponent(roleKey)}`, { method: 'DELETE' });
  },

  enterpriseCreateReceipt(payload: { invoiceNumber: string; accountId?: string; planLabel?: string; amount: number; tax?: number; currency?: string; billingDate?: string }): Promise<{ receipt: { id: string } }> {
    return request('/api/enterprise/receipts', { method: 'POST', body: JSON.stringify(payload) });
  },

  enterpriseDeleteReceipt(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/enterprise/receipts/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  enterprisePlans(): Promise<{ plans: { tier: string; name: string; monthly: string; yearly: string; currency: string; active: boolean; recommended: boolean; sort_order: number; limits?: { channels?: number | null; users?: number | null; conversationsPerDay?: number | null; departments?: number | null; templates?: number | null; aiCredits?: number | null; storageMb?: number | null; csvImportRows?: number | null; features?: string[] } | null; builtin?: boolean; monthly_discount_percent?: number | null; monthly_discount_code?: string | null; yearly_discount_percent?: number | null; yearly_discount_code?: string | null }[] }> {
    return request('/api/enterprise/plans');
  },

  enterpriseUpsertPlan(payload: { tier: string; name: string; monthly?: number; yearly?: number; active?: boolean; recommended?: boolean; sortOrder?: number; limits?: { channels?: number | null; users?: number | null; conversationsPerDay?: number | null; departments?: number | null; templates?: number | null; aiCredits?: number | null; storageMb?: number | null; csvImportRows?: number | null; features?: string[] }; monthlyDiscountPercent?: number | null; monthlyDiscountCode?: string | null; yearlyDiscountPercent?: number | null; yearlyDiscountCode?: string | null }): Promise<{ plan: { tier: string } }> {
    return request('/api/enterprise/plans', { method: 'POST', body: JSON.stringify(payload) });
  },

  enterpriseUpdatePlan(tier: string, patch: { active?: boolean; recommended?: boolean; monthly?: number; yearly?: number; limits?: { channels?: number | null; users?: number | null; conversationsPerDay?: number | null; departments?: number | null; templates?: number | null; aiCredits?: number | null; storageMb?: number | null; csvImportRows?: number | null; features?: string[] }; monthlyDiscountPercent?: number | null; monthlyDiscountCode?: string | null; yearlyDiscountPercent?: number | null; yearlyDiscountCode?: string | null }): Promise<{ updated: boolean }> {
    return request(`/api/enterprise/plans/${encodeURIComponent(tier)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  // ── User settings (My Settings) ────────────────────────────────────────
  updateMe(payload: { displayName?: string; avatar?: string | null }): Promise<{ user: { id: string; display_name: string; avatar_url: string | null } }> {
    return request('/api/auth/me', { method: 'PATCH', body: JSON.stringify(payload) });
  },

  getNotificationPrefs(): Promise<{ prefs: Record<string, unknown> }> {
    return request('/api/auth/me/notification-prefs');
  },

  saveNotificationPrefs(prefs: Record<string, unknown>): Promise<{ prefs: Record<string, unknown> }> {
    return request('/api/auth/me/notification-prefs', { method: 'PUT', body: JSON.stringify({ prefs }) });
  },

  // ── Web Push (VAPID) ───────────────────────────────────────────────────
  getVapidPublicKey(): Promise<{ publicKey: string | null }> {
    return request('/api/push/vapid-public-key');
  },

  subscribePush(subscription: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<{ subscribed: boolean }> {
    return request('/api/push/subscribe', { method: 'POST', body: JSON.stringify(subscription) });
  },

  unsubscribePush(endpoint: string): Promise<{ unsubscribed: boolean }> {
    return request('/api/push/unsubscribe', { method: 'DELETE', body: JSON.stringify({ endpoint }) });
  },

  changePassword(payload: { currentPassword: string; newPassword: string }): Promise<{ changed: boolean }> {
    return request('/api/auth/change-password', { method: 'POST', body: JSON.stringify(payload) });
  },

  // ── Workspace management (rename / delete / switcher) ──────────────────
  switchWorkspace(accountId: string): Promise<{ token: string; workspace: { id: string; workspaceId: string | null; name: string } }> {
    return request('/api/auth/workspaces/switch', {
      method: 'POST',
      body: JSON.stringify({ accountId }),
    });
  },

  listWorkspaces(): Promise<{ workspaces: { id: string; workspaceId?: string | null; name: string; role: string; current: boolean }[] }> {
    return request('/api/auth/workspaces-managed');
  },

  renameWorkspace(name: string, avatar?: string | null): Promise<{ workspace: { id: string; name: string; avatarUrl?: string | null }; token: string }> {
    return request('/api/auth/workspaces-managed/current', {
      method: 'PATCH',
      body: JSON.stringify(avatar === undefined ? { name } : { name, avatar }),
    });
  },

  /** Upload a workspace avatar (client resizes to 256px, sends a data URL). */
  uploadWorkspaceAvatar(dataUrl: string): Promise<{ workspace: { avatarUrl?: string | null } }> {
    return request('/api/auth/workspaces-managed/current', {
      method: 'PATCH',
      body: JSON.stringify({ name: ' ', avatar: dataUrl }),
    });
  },

  removeWorkspaceAvatar(): Promise<{ workspace: { avatarUrl?: string | null } }> {
    return request('/api/auth/workspaces-managed/current', {
      method: 'PATCH',
      body: JSON.stringify({ name: ' ', avatar: null }),
    });
  },

  deleteWorkspace(): Promise<{ deleted: boolean }> {
    return request('/api/auth/workspaces-managed/current', { method: 'DELETE' });
  },

  // ── Outgoing webhooks (AllPost parity) ─────────────────────────────────
  listOutgoingWebhooks(): Promise<{
    webhooks: { id: string; name: string; url: string; method: string; contentType: string; maxAttempts: number; active: boolean; hasSecret: boolean; events: string[]; createdAt?: string | null; lastDelivery?: { status: string; responseCode: number | null; createdAt: string | null } | null }[];
  }> {
    return request('/api/webhooks-out');
  },

  createOutgoingWebhook(payload: {
    name: string;
    url: string;
    method?: string;
    contentType?: string;
    maxAttempts?: number;
    active?: boolean;
    secret?: string;
    events?: string[];
  }): Promise<{ webhook: { id: string; name: string } }> {
    return request('/api/webhooks-out', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateOutgoingWebhook(id: string, patch: { name?: string; url?: string; active?: boolean; secret?: string; events?: string[]; maxAttempts?: number }): Promise<{ webhook: { id: string } }> {
    return request(`/api/webhooks-out/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  deleteOutgoingWebhook(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/webhooks-out/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  outgoingWebhookDeliveries(id: string, status?: 'delivered' | 'failed'): Promise<{
    deliveries: { id: string; event: string; status: string; response_code: number | null; response_body: string | null; error: string | null; attempt: number; payload: string | null; created_at: string }[];
  }> {
    return request(`/api/webhooks-out/${encodeURIComponent(id)}/deliveries${status ? `?status=${status}` : ''}`);
  },

  /** WhatsApp voice: initiate an outbound call on a connected channel. */
  initiateWhatsAppCall(channelId: string, payload: { to: string; conversationId?: string }): Promise<{ callId: string | null; messageId: string | null }> {
    return request(`/api/channels/oauth/whatsapp/${encodeURIComponent(channelId)}/calls`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  whatsappCallAction(channelId: string, payload: { callId: string; action: 'answer' | 'reject' | 'mute' | 'unmute' | 'terminate' }): Promise<{ ok: boolean }> {
    return request(`/api/channels/oauth/whatsapp/${encodeURIComponent(channelId)}/calls/action`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  resendWebhookDelivery(webhookId: string, deliveryId: string): Promise<{ delivery: { id: string; status: string; response_code: number | null; created_at: string } }> {
    return request(`/api/webhooks-out/${encodeURIComponent(webhookId)}/deliveries/${encodeURIComponent(deliveryId)}/resend`, { method: 'POST', body: '{}' });
  },

  testOutgoingWebhook(webhookId: string): Promise<{ delivery: { id: string; status: string; response_code: number | null; error?: string | null; created_at: string } }> {
    return request(`/api/webhooks-out/${encodeURIComponent(webhookId)}/test`, { method: 'POST', body: '{}' });
  },

  // ── Server-side global search ─────────────────────────────────────────
  globalSearch(q: string, limit = 6): Promise<{ query: string; results: GlobalSearchResult[] }> {
    const qs = new URLSearchParams({ q, limit: String(limit) });
    return request(`/api/search?${qs.toString()}`);
  },

  // ── Workspace audit log (admin viewer) ────────────────────────────────
  auditLogs(params?: { search?: string; action?: string; limit?: number; offset?: number }): Promise<{
    logs: AuditLogRow[]; total: number; actions: string[]; limit: number; offset: number;
  }> {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.action) qs.set('action', params.action);
    if (params?.limit != null) qs.set('limit', String(params.limit));
    if (params?.offset != null) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/audit-logs${suffix}`);
  },

  // ── AI token-mode usage ledger ────────────────────────────────────────
  aiUsage(limit = 100): Promise<{
    summary: { calls: number; tokenCalls: number; ruleCalls: number; promptTokens: number; completionTokens: number; totalTokens: number; creditsUsed: number };
    rows: AiUsageLedgerRow[];
  }> {
    return request(`/api/ai/usage?limit=${encodeURIComponent(String(limit))}`);
  },

  // ── CSV exports (contacts + conversations) ────────────────────────────
  exportContactsCsv(search?: string): Promise<string> {
    const suffix = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    return downloadCsvFile(`/api/contacts/export${suffix}`, 'contacts.csv');
  },

  exportConversationsCsv(params?: { search?: string; status?: string | string[]; channel_id?: string | string[]; archived?: boolean }): Promise<string> {
    const qs = new URLSearchParams();
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    if (Array.isArray(params?.status)) { if (params.status.length) qs.set('status', params.status.join(',')); }
    else if (params?.status) qs.set('status', params.status);
    if (Array.isArray(params?.channel_id)) { if (params.channel_id.length) qs.set('channel_id', params.channel_id.join(',')); }
    else if (params?.channel_id) qs.set('channel_id', params.channel_id);
    if (params?.archived !== undefined) qs.set('archived', String(params.archived));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return downloadCsvFile(`/api/conversations/export${suffix}`, 'conversations.csv');
  },

  // ── Phone & call QA ───────────────────────────────────────────────────
  phoneDashboard(): Promise<{
    provider: { provider: string; configured: boolean };
    stats: {
      callsToday: number; missedToday: number; voicemailsToday: number; minutesToday: number;
      activeCalls: number; totalCalls: number; recordings: number;
      qaPending: number; avgQaScore: number | null; completedReviews: number;
    };
    recentCalls: import('./types').PhoneCall[];
  }> {
    return request('/api/phone/dashboard');
  },

  listPhoneNumbers(): Promise<{ numbers: import('./types').PhoneNumber[]; provider: { provider: string; configured: boolean } }> {
    return request('/api/phone/numbers');
  },

  createPhoneNumber(payload: {
    provider?: string; phoneNumber: string; friendlyName?: string | null;
    forwardingTo?: string | null; config?: Record<string, unknown>;
  }): Promise<{ number: import('./types').PhoneNumber; webhookUrls: Record<string, string> }> {
    return request('/api/phone/numbers', { method: 'POST', body: JSON.stringify(payload) });
  },

  updatePhoneNumber(id: string, patch: {
    friendlyName?: string | null; forwardingTo?: string | null;
    status?: string; config?: Record<string, unknown>;
  }): Promise<{ number: import('./types').PhoneNumber; webhookUrls: Record<string, string> }> {
    return request(`/api/phone/numbers/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },

  deletePhoneNumber(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/phone/numbers/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  phoneActiveCalls(): Promise<{ activeCalls: import('./types').PhoneActiveCall[] }> {
    return request('/api/phone/active-calls');
  },

  listPhoneCalls(params?: {
    status?: string; direction?: string; qa?: string; search?: string; limit?: number; offset?: number;
  }): Promise<{ calls: import('./types').PhoneCall[]; limit: number; offset: number }> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.direction) qs.set('direction', params.direction);
    if (params?.qa) qs.set('qa', params.qa);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit != null) qs.set('limit', String(params.limit));
    if (params?.offset != null) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/phone/calls${suffix}`);
  },

  getPhoneCall(id: string): Promise<{
    call: import('./types').PhoneCall;
    recordings: import('./types').CallRecording[];
    transcript: import('./types').CallTranscript | null;
    summary: import('./types').CallSummary | null;
    qaReviews: import('./types').QaReview[];
  }> {
    return request(`/api/phone/calls/${encodeURIComponent(id)}`);
  },

  startOutboundCall(payload: { to: string; phoneNumberId?: string; contactId?: string | null }): Promise<{ call: import('./types').PhoneCall }> {
    return request('/api/phone/calls/outbound', { method: 'POST', body: JSON.stringify(payload) });
  },

  phoneRealtimeKitDial(payload: { to: string; name?: string }): Promise<{ mode: string; meetingId: string; authToken: string; to: string }> {
    return request('/api/phone/realtimekit/dial', { method: 'POST', body: JSON.stringify(payload) });
  },

  declineCallRequest(conversationId: string): Promise<{ ok: boolean; action: string; updated: number }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/call-request`, {
      method: 'POST',
      body: JSON.stringify({ action: 'decline' }),
    });
  },

  transferPhoneCall(id: string, payload: { target: string; mode?: 'cold' | 'warm' }): Promise<{ transferred: boolean; call: import('./types').PhoneCall }> {
    return request(`/api/phone/calls/${encodeURIComponent(id)}/transfer`, { method: 'POST', body: JSON.stringify(payload) });
  },

  savePhoneTranscript(id: string, payload: {
    transcript: string; segments?: unknown; language?: string; provider?: string; autoSummarize?: boolean;
  }): Promise<{ transcript: import('./types').CallTranscript; summary: import('./types').CallSummary | null; memories?: import('./types').AiMemory[] }> {
    return request(`/api/phone/calls/${encodeURIComponent(id)}/transcript`, { method: 'POST', body: JSON.stringify(payload) });
  },

  summarizePhoneCall(id: string): Promise<{ summary: import('./types').CallSummary; memories: import('./types').AiMemory[]; mode: string; followUpTaskId?: string | null }> {
    return request(`/api/phone/calls/${encodeURIComponent(id)}/summarize`, { method: 'POST', body: '{}' });
  },

  transcribePhoneCall(id: string): Promise<{ ok: boolean; transcript?: import('./types').CallTranscript; summary?: import('./types').CallSummary | null; memories?: import('./types').AiMemory[] }> {
    return request(`/api/phone/calls/${encodeURIComponent(id)}/transcribe`, { method: 'POST', body: '{}' });
  },

  async phoneRecordingBlob(id: string): Promise<Blob> {
    const token = getToken();
    const res = await fetch(`/api/phone/calls/${encodeURIComponent(id)}/recording`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new ApiError(
        typeof body === 'object' && body && 'error' in body ? String((body as { error: unknown }).error) : `Recording unavailable (${res.status})`,
        res.status,
        body,
      );
    }
    return res.blob();
  },

  listQaScorecards(): Promise<{ scorecards: import('./types').QaScorecard[] }> {
    return request('/api/phone/qa/scorecards');
  },

  createQaScorecard(payload: {
    name: string; description?: string | null;
    criteria?: Array<{ key?: string; label: string; max?: number; guidance?: string | null }>;
  }): Promise<{ scorecard: import('./types').QaScorecard }> {
    return request('/api/phone/qa/scorecards', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateQaScorecard(id: string, payload: {
    name?: string; description?: string | null;
    criteria?: Array<{ key?: string; label: string; max?: number; guidance?: string | null }>;
    active?: boolean;
  }): Promise<{ scorecard: import('./types').QaScorecard }> {
    return request(`/api/phone/qa/scorecards/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },

  listQaReviews(params?: { callId?: string; status?: string }): Promise<{ reviews: import('./types').QaReview[] }> {
    const qs = new URLSearchParams();
    if (params?.callId) qs.set('call_id', params.callId);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/phone/qa/reviews${suffix}`);
  },

  qaAggregate(days = 30): Promise<import('./types').QaAggregate> {
    return request(`/api/phone/qa/aggregate?days=${encodeURIComponent(String(days))}`);
  },

  createQaReview(payload: {
    callId: string; scorecardId?: string;
    scores: Array<{ key?: string; label?: string; score: number; max?: number }>;
    notes?: string | null; status?: 'completed' | 'draft';
  }): Promise<{ review: import('./types').QaReview }> {
    return request('/api/phone/qa/reviews', { method: 'POST', body: JSON.stringify(payload) });
  },

  aiReviewPhoneCall(id: string, payload?: { scorecardId?: string | null }): Promise<{ review: import('./types').QaReview; mode: string; flagged: boolean }> {
    return request(`/api/phone/calls/${encodeURIComponent(id)}/ai-review`, { method: 'POST', body: JSON.stringify(payload ?? {}) });
  },

  aiReviewPendingQa(payload?: { scorecardId?: string | null; limit?: number }): Promise<{ reviewed: number; flagged: number; remaining: number; results: Array<Record<string, unknown>> }> {
    return request('/api/phone/qa/ai-review', { method: 'POST', body: JSON.stringify(payload ?? {}) });
  },

  // ── AI memories ───────────────────────────────────────────────────────
  listAiMemories(params?: {
    contactId?: string; companyId?: string; source?: string; kind?: string; search?: string; limit?: number;
  }): Promise<{
    memories: import('./types').AiMemory[];
    summary: { total: number; byKind: Record<string, number>; bySource: Record<string, number> };
  }> {
    const qs = new URLSearchParams();
    if (params?.contactId) qs.set('contact_id', params.contactId);
    if (params?.companyId) qs.set('company_id', params.companyId);
    if (params?.source) qs.set('source', params.source);
    if (params?.kind) qs.set('kind', params.kind);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit != null) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/ai/memories${suffix}`);
  },

  createAiMemory(payload: {
    content: string; kind?: string; contactId?: string | null; companyId?: string | null;
    conversationId?: string | null; callId?: string | null; confidence?: number;
  }): Promise<{ memory: import('./types').AiMemory }> {
    return request('/api/ai/memories', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateAiMemory(id: string, patch: { content?: string; kind?: string; active?: boolean }): Promise<{ memory: import('./types').AiMemory }> {
    return request(`/api/ai/memories/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },

  deleteAiMemory(id: string): Promise<{ deleted: boolean }> {
    return request(`/api/ai/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  learnAiMemories(payload: { contactId?: string; conversationId?: string; callId?: string; text?: string; source?: string }): Promise<{
    memories: import('./types').AiMemory[]; mode: string; saved: number;
  }> {
    return request('/api/ai/memories/learn', { method: 'POST', body: JSON.stringify(payload) });
  },
};
/** Decode the JWT payload of the stored session token (no verification —
 *  the server verifies on every request; this is for UI hints like the
 *  impersonation banner). */
export function tokenPayload(): Record<string, unknown> | null {
  const token = getToken();
  if (!token) return null;
  try {
    const part = token.split('.')[1];
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}
