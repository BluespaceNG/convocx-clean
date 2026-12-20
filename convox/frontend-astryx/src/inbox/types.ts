// ConvoCX unified inbox — API types (CON-845, consumes the P1-T1 API).

export type ConversationStatus = 'open' | 'pending' | 'resolved' | 'snoozed';
export type ConversationPriority = 'low' | 'normal' | 'high' | 'urgent';
export type MessageDirection = 'inbound' | 'outbound';

export interface ConversationLabel {
  id: string;
  name: string;
  color: string;
}

export interface Conversation {
  id: string;
  channel_id: string | null;
  channel_name?: string;
  channel_platform?: string;
  metadata?: Record<string, unknown>;
  wa_window?: { within24h: boolean; lastInboundAt: string | null; hoursElapsed: number | null } | null;
  external_id: string | null;
  subject: string | null;
  status: ConversationStatus;
  priority: ConversationPriority;
  assigned_to: string | null;
  assigned_to_name?: string;
  participant_data: Record<string, unknown>;
  last_message_at: string | null;
  last_message_preview?: string;
  last_message_direction?: MessageDirection;
  account_id: string;
  workspace_id?: string | null;
  is_archived: boolean;
  is_starred: boolean;
  is_pinned: boolean;
  unread_count?: number;
  needs_reply_count?: number;
  mention_unread_count?: number;
  team_id?: string | null;
  team_name?: string;
  last_read_at?: string | null;
  labels?: ConversationLabel[];
  created_at: string;
  updated_at: string;
}

export type AttachmentFileType = 'image' | 'audio' | 'video' | 'file';

export interface MessageAttachment {
  id: string;
  fileType: AttachmentFileType;
  dataUrl: string;
  thumbUrl?: string;
  extension?: string;
  fileSize?: number;
  width?: number;
  height?: number;
}

export interface Message {
  id: string;
  conversation_id: string;
  external_id: string | null;
  direction: MessageDirection;
  body: string | null;
  html_body: string | null;
  metadata: Record<string, unknown>;
  sender_data: Record<string, unknown>;
  is_private?: boolean;
  attachments?: MessageAttachment[];
  delivered_at: string | null;
  read_at?: string | null;
  created_at: string;
}

export type PlanTier = 'starter' | 'growth' | 'business';

export interface PlanInfo {
  tier: PlanTier;
  name: string;
  monthly: number;
  annual: number;
  currency: string;
  limits: { users?: number; channels?: number; conversations?: number; [k: string]: unknown };
}

export interface Label {
  id: string;
  name: string;
  color: string;
  /** 'label' = coloured conversation group; 'tag' = plain keyword chip. */
  kind?: 'label' | 'tag';
}

export interface Channel {
  id: string;
  name: string;
  platform: string;
  platformMetadata?: Record<string, unknown> | null;
  isActive: boolean;
  connectionStatus: string;
  portalInboxId: number | null;
  connectionError?: string | null;
  lastConnectedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelPlatformField {
  key: string;
  label: string;
  type: 'text' | 'email' | 'number' | 'password';
  required?: boolean;
  placeholder?: string;
  default?: string;
}

export interface ChannelPlatform {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  oauth?: boolean;
  oauthPlatform?: string;
  fields?: ChannelPlatformField[];
}

export interface TeamMember {
  id: string;
  email: string;
  displayName: string;
  role: string;
  status?: string;
  avatarUrl: string | null;
  createdAt: string;
  departments?: { id: string; name: string }[];
}

/** Department (team): shared-inbox grouping of agents inside a workspace. */
export interface Department {
  id: string;
  name: string;
  description: string | null;
  createdAt?: string;
  members: { id: string; email: string; displayName: string }[];
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface LoginResponse {
  token: string;
  user: {
    id: string;
    email: string;
    displayName: string;
    role: string;
    roleLabel?: string;
    permissions?: string[];
    isSuperAdmin?: boolean;
    superAdminStage?: number | null;
    canImpersonate?: boolean;
    accountId: string;
    accountName: string;
    plan: string;
    /** Optional workspace modules disabled by admins or bundle host. */
    disabledModules?: string[];
    /** Workspace admin toggle: let agents see CSAT in Reports. */
    csatVisibleToAgents?: boolean;
  };
}

/** GET /api/auth/me — authoritative session profile (includes `role`, which the
 * JWT payload does not carry, so role-gated UI survives a page reload). */
export interface MeResponse {
  user: {
    id: string;
    email: string;
    displayName: string;
    role: string;
    roleLabel?: string;
    permissions?: string[];
    canImpersonate?: boolean;
    isSuperAdmin?: boolean;
    superAdminStage?: number | null;
    avatarUrl?: string | null;
    disabledModules?: string[];
  };
  account: {
    id: string;
    name: string;
    plan: string;
    planStatus?: string;
  };
  disabledModules?: string[];
  csatVisibleToAgents?: boolean;
}
/** Workspace message template (email / SMS / canned reply / broadcast body). */
export interface MessageTemplate {
  id: string;
  platform: 'inline' | 'email' | 'sms' | 'whatsapp' | string;
  category: string;
  name: string;
  subject?: string | null;
  body: string;
  created_at: string;
  updated_at: string;
}

/** WhatsApp template as returned by Meta's Cloud API (with approval status). */
export interface WhatsAppTemplate {
  id: string;
  name: string;
  status: string; // PENDING | APPROVED | REJECTED | PAUSED
  category: string;
  language: string;
  components: Array<Record<string, unknown>>;
}

/** Broadcast campaign to a segment (label) over a channel. */
export type OutreachLeadStatus = 'new' | 'researching' | 'qualified' | 'rejected' | 'approved' | 'contacted' | 'replied' | 'unsubscribed' | 'bounced' | string;

export interface OutreachDraft {
  id: string;
  lead_id: string;
  step: number;
  kind: string;
  subject: string;
  body: string;
  status: 'draft' | 'approved' | 'sent' | 'skipped' | string;
  approved_at?: string | null;
  sent_at?: string | null;
  scheduled_at?: string | null;
  scheduled_by?: string | null;
  schedule_error?: string | null;
  original_subject?: string | null;
  original_body?: string | null;
  edit_count?: number;
  edited_at?: string | null;
  conversation_id?: string | null;
  provider_message_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface OutreachCampaignSchedule {
  timezone: string;
  sendWindowStart: string;
  sendWindowEnd: string;
  sendDays: number[];
  followUpDelayDays: number;
  autoFollowups: boolean;
  abTestEnabled?: boolean;
  abSubjectB?: string | null;
  abBodyB?: string | null;
  abFollowupSubjectB?: string | null;
  abFollowupBodyB?: string | null;
  abFollowup2SubjectB?: string | null;
  abFollowup2BodyB?: string | null;
  abAutoWinner?: boolean;
  abSplitPercent?: number;
}

export interface OutreachCalendarItem {
  id: string;
  step: number;
  subject: string;
  status: string;
  scheduled_at: string;
  scheduled_by?: string | null;
  schedule_error?: string | null;
  lead_id: string;
  company_name: string;
  contact_name?: string | null;
  contact_email?: string | null;
  lead_status: string;
  is_hot?: boolean;
  campaign_id: string;
  campaign_name?: string | null;
  campaign_timezone?: string | null;
  channel_id?: string | null;
  channel_name?: string | null;
}

export interface OutreachResearch {
  url?: string;
  domain?: string | null;
  title?: string;
  description?: string;
  summary?: string;
  headings?: string[];
  textExcerpt?: string;
  emails?: string[];
  linkedinUrl?: string;
  decisionMakers?: Array<{ name: string; title: string; sourceUrl?: string }>;
  pages?: Array<{ url: string; title?: string; description?: string; headings?: string[] }>;
  fetchedAt?: string;
  error?: string;
  note?: string;
  qualificationSource?: string;
  qualifyThreshold?: number;
  scoreBreakdown?: Array<{ label: string; points: number }> | null;
}

export interface OutreachLead {
  id: string;
  campaign_id: string;
  campaign_name?: string | null;
  campaign_channel_id?: string | null;
  contact_id?: string | null;
  conversation_id?: string | null;
  owner_id?: string | null;
  owner_name?: string | null;
  company_name: string;
  domain?: string | null;
  website_url?: string | null;
  contact_name?: string | null;
  contact_title?: string | null;
  contact_email?: string | null;
  email_status?: 'valid' | 'role_based' | 'unknown' | 'invalid' | string | null;
  email_verified_at?: string | null;
  email_status_note?: string | null;
  location?: string | null;
  industry?: string | null;
  source: string;
  source_ref?: string | null;
  status: OutreachLeadStatus;
  score?: number | null;
  fit_reasons?: string[];
  research?: OutreachResearch;
  research_error?: string | null;
  is_hot?: boolean;
  approved_at?: string | null;
  replied_at?: string | null;
  bounced_at?: string | null;
  bounce_type?: 'hard' | 'soft' | string | null;
  bounce_note?: string | null;
  soft_bounce_count?: number | null;
  last_soft_bounce_at?: string | null;
  bounce_paused_at?: string | null;
  last_reply_at?: string | null;
  last_activity_at?: string;
  created_at: string;
  updated_at: string;
  draft_count?: number;
  sent_count?: number;
  next_send_step?: number | null;
  approved_drafts?: number;
}

export interface OutreachCampaignMailbox {
  channelId: string;
  name: string;
  selected: boolean;
  enabled: boolean;
  warmupEnabled: boolean;
  warmupStartedAt?: string | null;
  warmupStartLimit: number;
  warmupStep: number;
  warmupMax: number;
  warmupDay: number;
  sentLast24h: number;
  effectiveDailyCap: number | null;
}

export interface OutreachDiscoveryCandidate {
  companyName: string;
  websiteUrl: string | null;
  domain: string | null;
  contactEmail: string | null;
  location: string | null;
  industry: string | null;
  source: string;
  sourceRef: string;
  phone: string | null;
}

export interface OutreachDiscoveryResult {
  provider?: string;
  query: string;
  location: string;
  radiusKm: number;
  candidates: OutreachDiscoveryCandidate[];
  attribution: string;
}

export interface OutreachManagedDiscoveryQuota {
  plan?: string;
  enabled: boolean;
  used: number;
  limit: number | null;
  remaining: number | null;
  allowed: boolean;
}

export interface OutreachDiscoveryProvider {
  key: 'osm' | 'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house' | string;
  label: string;
  configured: boolean;
  note: string;
  workspaceConfigured?: boolean;
  workspaceEnabled?: boolean;
  serverConfigured?: boolean;
  source?: 'workspace' | 'server' | 'none' | string;
  keyHint?: string | null;
}

export interface OutreachBulkCleanResult {
  processed: number;
  valid: number;
  role_based: number;
  unknown: number;
  invalid: number;
  results: Array<{ leadId: string; email: string; status: string; reason: string }>;
}

export interface OutreachBatchCleanJob {
  id: string;
  provider: string;
  kind: string;
  status: 'submitted' | 'processing' | 'completed' | 'failed' | string;
  externalId?: string | null;
  emailCount: number;
  summary?: Record<string, number>;
  error?: string | null;
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string | null;
}

export interface OutreachInboxContact {
  id: string;
  contact_name?: string | null;
  contact_email: string;
  phone?: string | null;
  lifecycle_stage?: string | null;
  company_name?: string | null;
  owner_id?: string | null;
  conversation_id?: string | null;
  conversation_subject?: string | null;
  conversation_count: number;
  last_message_at?: string | null;
  created_at?: string;
}

export interface OutreachCampaign {
  id: string;
  name: string;
  status: string;
  channel_id?: string | null;
  channel_name?: string | null;
  lead_count?: number;
  pending_count?: number;
  qualified_count?: number;
  approved_count?: number;
  contacted_count?: number;
  replied_count?: number;
  hot_count?: number;
  sent_count?: number;
  timezone?: string | null;
  send_window_start?: string | null;
  send_window_end?: string | null;
  send_days?: number[] | null;
  follow_up_delay_days?: number | null;
  auto_followups?: boolean | null;
  ab_test_enabled?: boolean | null;
  ab_subject_b?: string | null;
  ab_body_b?: string | null;
  ab_followup_subject_b?: string | null;
  ab_followup_body_b?: string | null;
  ab_followup2_subject_b?: string | null;
  ab_followup2_body_b?: string | null;
  ab_auto_winner?: boolean | null;
  ab_split_percent?: number | null;
  ab_winner?: 'A' | 'B' | null;
  created_at: string;
  updated_at: string;
}

export interface OutreachActivity {
  id: string;
  type: string;
  detail?: string | null;
  metadata?: Record<string, unknown>;
  lead_id?: string | null;
  campaign_id?: string | null;
  company_name?: string | null;
  contact_name?: string | null;
  actor_name?: string | null;
  created_at: string;
}

export interface OutreachMailbox {
  id: string;
  name: string;
  connected: boolean;
}

export interface OutreachMetrics {
  total_leads: number;
  needs_review: number;
  qualified: number;
  approved: number;
  contacted: number;
  replies: number;
  hot: number;
  rejected?: number;
  unsubscribed?: number;
  bounced?: number;
  found_today?: number;
  pending_research?: number;
  sent_total?: number;
  sent_today?: number;
  sent_7d?: number;
  sent_30d?: number;
}

export interface OutreachReplyLead {
  id: string;
  company_name: string;
  contact_name?: string | null;
  contact_email?: string | null;
  is_hot?: boolean;
  last_reply_at?: string | null;
  conversation_id?: string | null;
  status: string;
}

export interface OutreachOverview {
  metrics: OutreachMetrics;
  campaigns: OutreachCampaign[];
  recent_activity: OutreachActivity[];
  recent_replies: OutreachReplyLead[];
  review_leads: Array<Pick<OutreachLead, 'id' | 'company_name' | 'domain' | 'contact_name' | 'contact_title' | 'contact_email' | 'score' | 'fit_reasons' | 'status' | 'campaign_name'>>;
  mailboxes: OutreachMailbox[];
  ai_configured: boolean;
  generated_at: string;
}

export interface GrowthPlaybook {
  idealCustomer: string;
  offer: string;
  proofPoints: string;
  tone: string;
  cta: string;
  bannedClaims: string;
  language: string;
  aiMode: 'ai' | 'templates';
  dailySendLimit: number;
  qualifyThreshold: number;
  firstEmailSubject: string;
  firstEmailBody: string;
}

export interface OutreachSuppression {
  id: string;
  email?: string | null;
  domain?: string | null;
  reason: string;
  note?: string | null;
  source: string;
  created_at: string;
}

export interface OutreachInsights {
  pipeline: {
    total_leads: number;
    qualified: number;
    approved: number;
    contacted: number;
    replied: number;
    hot: number;
    unsubscribed: number;
    rejected: number;
    bounced: number;
    soft_bounced: number;
    reply_rate: number;
    hot_rate: number;
    unsubscribe_rate: number;
    bounce_rate: number;
  };
  ab_test?: {
    min_sample?: number;
    variants: Array<{
      variant: 'A' | 'B';
      leads: number;
      sent: number;
      replied: number;
      hot: number;
      bounced: number;
      reply_rate: number;
      bounce_rate: number;
    }>;
    campaigns?: Array<{
      campaign_id: string;
      campaign_name: string;
      enabled: boolean;
      subject_b: string | null;
      has_body_b: boolean;
      winner: 'A' | 'B' | null;
      suggested_winner: 'A' | 'B' | null;
      can_apply_winner: boolean;
      variants: Array<{
        variant: 'A' | 'B';
        leads: number;
        sent: number;
        replied: number;
        hot: number;
        bounced: number;
        reply_rate: number;
        bounce_rate: number;
      }>;
    }>;
  };
  deliverability?: {
    sent: number;
    hard_bounced: number;
    soft_bounced: number;
    bounce_rate: number;
    hard_bounce_rate: number;
    windows?: {
      sent_7d: number;
      sent_30d: number;
      replied_30d: number;
      bounced_30d: number;
      bounce_rate_30d: number;
      reply_rate_30d: number;
    };
    by_mailbox?: Array<{
      channel_id: string;
      channel_name: string;
      sent_7d: number;
      sent_30d: number;
      replied_30d: number;
      bounced_30d: number;
      reply_rate_30d: number;
      bounce_rate_30d: number;
    }>;
    daily?: Array<{ day: string; sent: number; replied: number; bounced: number }>;
    by_domain?: Array<{
      domain: string;
      reached: number;
      replied: number;
      bounced: number;
      reply_rate: number;
      bounce_rate: number;
    }>;
    by_campaign: Array<{
      campaign_id: string;
      campaign_name: string;
      reached: number;
      replied: number;
      reply_rate: number;
      hard_bounced: number;
      soft_bounced: number;
      bounce_rate: number;
    }>;
    recent_bounces: Array<{
      id: string;
      company_name: string;
      contact_email?: string | null;
      bounce_type?: 'hard' | 'soft' | string | null;
      bounce_note?: string | null;
      bounced_at?: string | null;
    }>;
  };
  drafts: {
    total: number;
    sent: number;
    approved: number;
    edited: number;
    total_edits: number;
    edit_rate: number;
  };
  steps: Array<{
    step: number;
    leads_contacted: number;
    replied: number;
    hot: number;
    unsubscribed: number;
    bounced?: number;
  }>;
  recent_replies: Array<{
    id: string;
    company_name: string;
    contact_name?: string | null;
    is_hot: boolean;
    last_reply_at?: string | null;
    first_subject?: string | null;
  }>;
  ai: {
    calls: number;
    token_calls: number;
    fallback_calls: number;
    error_calls: number;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    credits_used: number;
    credits_limit: number | null;
  };
  safety: {
    suppressed: number;
    sent_last_24h: number;
    daily_send_limit: number;
  };
  generated_at: string;
}

export interface GrowthProviderKeyStatus {
  configured: boolean;
  enabled: boolean;
  keyHint: string | null;
}

export interface GrowthProviderStatus {
  providers: {
    hunter: GrowthProviderKeyStatus;
    listclean: GrowthProviderKeyStatus;
  };
  notes: string[];
}

export interface EnrichmentCandidate {
  email: string;
  name: string;
  firstName: string | null;
  lastName: string | null;
  position: string | null;
  confidence: number | null;
  seniority: string | null;
  department: string | null;
  linkedin: string | null;
  decisionMaker: boolean;
  verificationStatus: string | null;
}

export interface RegistrySearchMatch {
  name: string;
  number: string;
  status: string | null;
  type?: string | null;
  address?: string | null;
  incorporated?: string | null;
  officers: Array<{ name: string; role: string | null; appointed_on?: string | null; resigned_on?: string | null; occupation?: string | null }>;
  officersUrl?: string | null;
}

export interface RegistrySearchResult {
  configured: boolean;
  provider: string;
  jurisdiction: string;
  query: string;
  matches: RegistrySearchMatch[];
  links: Array<{ key: string; label: string; url: string; cost: string }>;
  notes: string[];
}

export interface OutreachMeeting {
  id: string;
  account_id?: string;
  workspace_id?: string | null;
  assigned_to?: string | null;
  assigned_to_name?: string | null;
  assigned_to_email?: string | null;
  lead_id?: string | null;
  contact_id?: string | null;
  conversation_id?: string | null;
  title: string;
  scheduled_at: string;
  duration_minutes: number;
  timezone: string;
  status: 'scheduled' | 'completed' | 'cancelled' | 'no_show' | string;
  location?: string | null;
  booked_by_name?: string | null;
  booked_by_email?: string | null;
  booked_by_phone?: string | null;
  notes?: string | null;
  source?: string;
  reminder_sent_at?: string | null;
  contact_name?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  company_name?: string | null;
  lead_status?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface CalendarBlock {
  id: string;
  user_id: string | null;
  user_name?: string | null;
  title: string;
  kind: string;
  start_at: string;
  end_at: string;
  timezone: string;
  notes?: string | null;
  auto_reply_enabled: boolean;
  auto_reply_message?: string | null;
  backup_user_id?: string | null;
  backup_user_name?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface BookingLink {
  id: string;
  token: string;
  timezone: string;
  avail_days: number[];
  window_start: string;
  window_end: string;
  slot_minutes: number;
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface PublicBookingSlot { start: string; label: string; }
export interface PublicBookingDay { date: string; label: string; slots: PublicBookingSlot[]; }
export interface AgentBookingMeeting {
  id: string;
  title: string;
  scheduled_at: string;
  duration_minutes: number;
  timezone: string;
  status: string;
  lead_id?: string | null;
  contact_id?: string | null;
  conversation_id?: string | null;
}

export interface AgentBookingBlock {
  id: string;
  title: string;
  kind: string;
  start_at: string;
  end_at: string;
}

export interface AgentBookingCalendarDay extends PublicBookingDay {
  isoWeekday: number;
  isWorkingDay: boolean;
  windowStart: string;
  windowEnd: string;
  blocks: AgentBookingBlock[];
  status: 'open' | 'partial' | 'non_working' | 'blocked' | 'full' | string;
}

export interface AgentBookingAvailability {
  userId: string;
  agentName: string;
  workspaceName: string;
  timezone: string;
  slotMinutes: number;
  openDays: number[];
  windowStart: string;
  windowEnd: string;
  days: PublicBookingDay[];
  calendarDays?: AgentBookingCalendarDay[];
  meetings: AgentBookingMeeting[];
  blocks: AgentBookingBlock[];
  customerScope?: { leadId?: string | null; contactId?: string | null; conversationId?: string | null };
}

export interface PublicBookingInfo {
  agentName: string;
  workspaceName: string;
  timezone: string;
  slotMinutes: number;
  openDays: number[];
  windowStart: string;
  windowEnd: string;
  days: PublicBookingDay[];
}

export interface MeetingDetail {
  meeting: OutreachMeeting;
  contact: Record<string, unknown> | null;
  lead: Record<string, unknown> | null;
  activities: OutreachActivity[];
  drafts: Array<Pick<OutreachDraft, 'id' | 'step' | 'kind' | 'subject' | 'status' | 'sent_at' | 'scheduled_at'>>;
}

export interface OutreachImportRow {
  company?: string;
  companyName?: string;
  domain?: string;
  website?: string;
  websiteUrl?: string;
  name?: string;
  contactName?: string;
  email?: string;
  contactEmail?: string;
  title?: string;
  contactTitle?: string;
  location?: string;
  industry?: string;
}

export interface Campaign {
  id: string;
  name: string;
  channel_id: string | null;
  template_id: string | null;
  segment_label_id: string | null;
  body: string;
  status: 'draft' | 'sent' | 'failed' | string;
  total: number;
  sent: number;
  failed: number;
  failed_recipients?: number;
  recipients?: Array<{ name?: string; email?: string; phone?: string }>;
  template_name?: string | null;
  segment_name?: string | null;
  channel_name?: string | null;
  created_at: string;
  updated_at: string;
}

/** A platform user as seen by a super admin (impersonation target). */
export interface SuperAdminUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  accountName?: string | null;
  createdAt: string;
}

export interface UnifiedContact {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
  channels: string[];
  identities: number;
  conversations: number;
  last_activity_at?: string | null;
  created_at?: string;
  /** Chatwoot ContactInfo parity (stored in additional_attributes). */
  title?: string | null;
  company?: string | null;
  company_id?: string | null;
  company_role?: 'staff' | 'customer' | string | null;
  location?: string | null;
  social?: { facebook?: string; twitter?: string; linkedin?: string; github?: string; instagram?: string; website?: string };
  lifecycle_stage?: 'lead' | 'qualified' | 'customer' | 'churned' | string | null;
  owner_id?: string | null;
  owner_name?: string | null;
  lead_source?: string | null;
}

export type CrmTaskStatus = 'open' | 'done';
export type CrmTaskPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface CrmTask {
  id: string;
  account_id?: string;
  workspace_id?: string | null;
  contact_id?: string | null;
  company_id?: string | null;
  title: string;
  notes?: string | null;
  due_at?: string | null;
  status: CrmTaskStatus | string;
  priority: CrmTaskPriority | string;
  assigned_to?: string | null;
  assigned_to_name?: string | null;
  created_by?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at?: string;
  contact_name?: string | null;
  company_name?: string | null;
}

export interface ContactTimelineEvent {
  id: string;
  type: 'conversation' | 'note' | 'task' | 'app' | 'call';
  title: string;
  description?: string;
  at: string;
  meta?: Record<string, unknown>;
}

export interface Company {
  id: string;
  name: string;
  domain?: string | null;
  website?: string | null;
  email?: string | null;
  phone?: string | null;
  industry?: string | null;
  address?: string | null;
  notes?: string | null;
  contacts: number;
  staff_count: number;
  customer_count: number;
  created_at: string;
  updated_at: string;
}

export interface CompanyContact {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
  company_role: 'staff' | 'customer' | string;
  title?: string | null;
  location?: string | null;
  conversations: number;
}

export interface ContactIdentity {
  channel_id: string | null;
  source_id: string;
  provider: string;
  handle?: string | null;
  channel_name?: string | null;
  channel_platform?: string | null;
}

export interface ContactConversationRef {
  id: string;
  subject?: string | null;
  channel_name?: string | null;
  channel_platform?: string | null;
  last_message_at?: string | null;
  status: string;
}

export interface ContactNote {
  id: string;
  body: string;
  author_id?: string | null;
  created_at: string;
}

export interface ContactDetail extends Omit<UnifiedContact, 'identities' | 'conversations'> {
  geoCountryCode?: string | null;
  identities: ContactIdentity[];
  conversations: ContactConversationRef[];
  notes: ContactNote[];
}

export interface Macro {
  id: string;
  name: string;
  replyBody: string;
  actions: Array<Record<string, unknown>>;
}

export interface PhoneNumber {
  id: string;
  account_id?: string;
  workspace_id?: string | null;
  provider: string;
  phone_number: string;
  friendly_name?: string | null;
  status: string;
  forwarding_to?: string | null;
  config?: Record<string, unknown>;
  webhookUrls?: Record<string, string>;
  created_at?: string;
  updated_at?: string;
}

export interface PhoneCall {
  id: string;
  account_id?: string;
  workspace_id?: string | null;
  phone_number_id?: string | null;
  provider?: string;
  provider_call_id?: string | null;
  direction: 'inbound' | 'outbound' | string;
  from_number?: string | null;
  to_number?: string | null;
  contact_id?: string | null;
  conversation_id?: string | null;
  agent_id?: string | null;
  queue_name?: string | null;
  status: string;
  started_at: string;
  answered_at?: string | null;
  ended_at?: string | null;
  duration_seconds?: number;
  talk_seconds?: number;
  voicemail?: boolean;
  recording_available?: boolean;
  disposition?: string | null;
  notes?: string | null;
  transferred_to?: string | null;
  transfer_mode?: string | null;
  metadata?: Record<string, unknown>;
  contact_name?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  agent_name?: string | null;
  qa_review?: { id: string; total_score: number | null; status?: string; notes?: string | null; created_at?: string; review_source?: string; requires_human_review?: boolean } | null;
  has_transcript?: boolean;
  has_summary?: boolean;
  recording_count?: number;
}

export interface CallContextContact {
  id: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  lifecycle_stage?: string | null;
  lead_source?: string | null;
  company_role?: string | null;
  owner_name?: string | null;
  created_at?: string | null;
}

export interface CallContextCompany {
  id: string;
  name?: string | null;
  industry?: string | null;
  website?: string | null;
  domain?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface CallHistoryStats {
  totalCalls: number;
  missedCalls: number;
  totalConversations: number;
  openTasks: number;
  avgQaScore: number | null;
  lastCallAt?: string | null;
}

export interface CallBusinessContext {
  contact: CallContextContact;
  company: CallContextCompany | null;
  stats: CallHistoryStats;
  recentCalls: Array<{
    id: string; direction: string; status: string; started_at: string;
    duration_seconds?: number | null; answered_at?: string | null;
    recording_available?: boolean; agent_name?: string | null; summary?: string | null;
  }>;
  recentConversations: Array<{
    id: string; subject?: string | null; status?: string | null;
    channel_name?: string | null; channel_platform?: string | null;
    last_message_at?: string | null; created_at?: string | null; last_message?: string | null;
  }>;
  openTasks: Array<{
    id: string; title: string; status: string; priority?: string | null;
    due_at?: string | null; created_at?: string | null; assigned_name?: string | null;
  }>;
  memories: Array<{ id: string; kind: string; content: string; source?: string | null; created_at?: string | null }>;
  recentRecords: Array<{
    id: string; created_at?: string | null; provider?: string; kind?: string; title?: string;
    detail?: string; amount?: number | null; currency?: string | null;
    status?: string | null; reference?: string | null;
  }>;
}

export interface PhoneActiveCall extends PhoneCall {
  talk_seconds?: number;
  answered_at?: string | null;
  context?: CallBusinessContext | null;
}

export interface CallRecording {
  id: string;
  call_id?: string;
  provider?: string;
  provider_recording_id?: string | null;
  storage_key?: string | null;
  url?: string | null;
  mime_type?: string;
  duration_seconds?: number | null;
  file_size?: number | null;
  consent_recorded?: boolean;
  status: string;
  created_at?: string;
}

export interface CallTranscript {
  id: string;
  call_id?: string;
  status: string;
  language?: string;
  transcript?: string | null;
  segments?: unknown;
  provider?: string;
  error?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface CallSummary {
  id?: string;
  call_id?: string;
  summary: string;
  outcome?: string | null;
  sentiment?: string | null;
  next_steps?: string[];
  follow_up_task_id?: string | null;
  model?: string | null;
  mode?: string;
  created_at?: string;
  updated_at?: string;
}

export interface QaScorecardCriterion {
  key: string;
  label: string;
  max: number;
  guidance?: string | null;
}

export interface QaScorecard {
  id: string;
  name: string;
  description?: string | null;
  criteria: QaScorecardCriterion[];
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface QaReview {
  id: string;
  call_id: string;
  scorecard_id?: string | null;
  scorecard_name?: string | null;
  reviewer_id?: string | null;
  reviewer_name?: string | null;
  review_source?: 'human' | 'ai' | string;
  ai_confidence?: number | null;
  requires_human_review?: boolean;
  review_reason?: string | null;
  criteria_reasons?: Array<{ key: string; label: string; score: number; max: number; reason: string }>;
  scores: Array<{ key?: string; label?: string; score: number; max: number }>;
  total_score: number | null;
  status: string;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
  from_number?: string | null;
  to_number?: string | null;
  started_at?: string | null;
  direction?: string | null;
  contact_name?: string | null;
}

export interface QaAggregate {
  days: number;
  totalReviews: number;
  avgScore: number | null;
  pendingCalls: number;
  agents: Array<{ agent_id: string | null; agent_name: string; reviews: number; avg_score: number | null }>;
  criteria: Array<{ key: string; label: string; avg_score: number | null; avg_max: number | null; count: number }>;
  trend: Array<{ day: string; avg_score: number | null; reviews: number }>;
}

export interface AiMemory {
  id: string;
  account_id?: string;
  workspace_id?: string | null;
  contact_id?: string | null;
  company_id?: string | null;
  conversation_id?: string | null;
  call_id?: string | null;
  source: string;
  source_id?: string | null;
  kind: string;
  content: string;
  confidence?: number;
  active?: boolean;
  created_at: string;
  updated_at?: string;
  contact_name?: string | null;
  company_name?: string | null;
}
