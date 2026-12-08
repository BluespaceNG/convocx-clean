export type PlanTier = 'starter' | 'growth' | 'business';
export type PlanStatus = 'active' | 'past_due' | 'canceled';
export type BillingInterval = 'month' | 'year';

export interface PlanLimits {
  channels: number;
  conversationsPerDay: number;
  users: number;
  features: string[];
}

export interface PlanUsage {
  channels: { used: number; limit: number };
  conversationsPerDay: { used: number; limit: number };
  users: { used: number; limit: number };
}

export interface AccountInfo {
  accountId: string;
  accountName: string;
  userEmail: string;
  role: string;
  roleLabel: string;
  permissions: string[];
  superAdminStage: number | null;
  isSuperAdmin: boolean;
  canImpersonate: boolean;
  impersonatedBy: string | null;
  plan: { tier: PlanTier; status: PlanStatus };
  limits: PlanLimits;
  trial: { endsAt: string; daysLeft: number } | null;
  nextPaymentDate: string | null;
}

export interface RolePermissionInfo {
  key: string;
  name: string;
  category: string;
  enabled: boolean;
}

export interface RoleInfo {
  key: string;
  name: string;
  description: string | null;
  scope: 'workspace' | 'platform';
  isSystem: boolean;
  permissions: RolePermissionInfo[];
}

export interface RbacRolesResponse {
  roles: RoleInfo[];
}

export interface SuperAdminInfo {
  userId: string;
  email: string;
  displayName: string;
  stage: number;
}

export interface PlanDefinition {
  tier: PlanTier;
  name: string;
  monthly: number;
  annual: number;
  currency: string;
  limits: PlanLimits;
}

export interface PlansResponse {
  /** Backend returns an array (tier embedded); kept as a flexible shape. */
  plans: Record<PlanTier, PlanDefinition> | PlanDefinition[];
}

/** Normalize either the legacy object map or the new array into a map. */
export function plansAsMap(plans: PlansResponse['plans']): Record<PlanTier, PlanDefinition> {
  if (Array.isArray(plans)) {
    const map = {} as Record<PlanTier, PlanDefinition>;
    for (const p of plans) map[p.tier] = p;
    return map;
  }
  return plans;
}

export interface CheckoutResponse {
  url: string;
  reference: string;
}

// ── Messaging types ──

export type ConversationStatus = 'open' | 'closed' | 'snoozed';
export type ConversationPriority = 'low' | 'normal' | 'high' | 'urgent';
export type MessageDirection = 'inbound' | 'outbound';

export interface Conversation {
  id: string;
  channel_id: string | null;
  channel_name?: string;
  channel_platform?: string;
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
  is_archived: boolean;
  is_starred: boolean;
  unread_count?: number;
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

export interface OutboundAttachmentInput {
  filename: string;
  contentType: string;
  dataBase64: string;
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
  attachments?: MessageAttachment[];
  delivered_at: string | null;
  created_at: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

export type ConnectionStatus = 'connected' | 'disconnected' | 'reconnecting' | 'configuring';
export type ChannelPlatform = 'email' | 'telegram' | 'facebook' | 'instagram' | 'twitter' | 'whatsapp' | 'tiktok' | 'sms' | 'voice' | 'website' | 'linkedin';

export interface Channel {
  id: string;
  name: string;
  platform: ChannelPlatform;
  platformMetadata: Record<string, unknown>;
  isActive: boolean;
  connectionStatus: ConnectionStatus;
  portalInboxId: number | null;
  connectionError: string | null;
  lastConnectedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformDefinition {
  id: ChannelPlatform;
  name: string;
  description: string;
  icon: string;
  fields: Array<{
    key: string;
    label: string;
    type: string;
    required: boolean;
    default?: string;
    placeholder?: string;
  }>;
}

// ── Admin types ──

export type AdminAccountStatus = 'active' | 'trial' | 'suspended' | 'cancelled' | 'deleted';

export interface AdminAccount {
  id: string;
  name: string;
  plan: PlanTier;
  status: AdminAccountStatus;
  owner: string;
  ownerEmail: string;
  members: number;
  conversations: number;
  created: string;
  isPaying: boolean;
  hasSubscription: boolean;
}

export interface AdminAccountDetail extends AdminAccount {
  ownerId: string;
  subscriptionCode: string | null;
  nextPaymentDate: string | null;
  teamMembers: Array<{
    id: string;
    email: string;
    displayName: string;
    role: string;
    avatarUrl: string | null;
    createdAt: string;
  }>;
}

export interface AdminAccountStats {
  total: number;
  active: number;
  trial: number;
  suspended: number;
  mrr: number;
}

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  avatarUrl: string | null;
  joined: string;
  accountName: string;
  accountId: string;
}

export interface AdminUserStats {
  total: number;
  admins: number;
  agents: number;
}

export interface AdminTeam {
  accountId: string;
  accountName: string;
  memberCount: number;
  ownerName: string;
  ownerEmail: string;
}

export interface AdminSettings {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  featureFlags: {
    ai: boolean;
    whatsappSignup: boolean;
    voice: boolean;
    api: boolean;
  };
  emailNotifications: boolean;
  alertThresholds: {
    maxConversations: number;
    maxMembers: number;
    diskPercent: number;
  };
  enforce2fa: boolean;
  sessionTimeoutMinutes: number;
  ipWhitelist: string[];
  slaPolicies: Array<{
    name: string;
    firstResponse: number;
    resolution: number;
  }>;
}
