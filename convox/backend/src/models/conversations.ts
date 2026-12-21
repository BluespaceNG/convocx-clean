// Domain types for the messaging system

// PRD FR-2.2: open / pending / resolved / snoozed. The local inbox uses
// open/pending/resolved; snoozed is reserved for the snooze feature.
export type ConversationStatus = 'open' | 'pending' | 'resolved' | 'snoozed';
export type ConversationPriority = 'low' | 'normal' | 'high' | 'urgent';
export type MessageDirection = 'inbound' | 'outbound';

export interface Channel {
  id: string;
  name: string;
  platform: string;
  platform_metadata: Record<string, unknown>;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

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
  /** WhatsApp 24h customer-service window (null/absent for other platforms). */
  wa_window?: { within24h: boolean; lastInboundAt: string | null; hoursElapsed: number | null } | null;
  external_id: string | null;
  subject: string | null;
  status: ConversationStatus;
  priority: ConversationPriority;
  assigned_to: string | null;
  team_id?: string | null;
  team_name?: string;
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
  attachments?: MessageAttachment[];
  delivered_at: string | null;
  read_at?: string | null;
  created_at: string;
  is_private?: boolean;
}

export interface OutboundAttachment {
  filename: string;
  contentType: string;
  data: Buffer;
}

export interface ConversationWithMessages extends Conversation {
  messages: Message[];
}

export interface ListConversationsParams {
  /** Single status or a list of statuses (OR'd together). */
  status?: ConversationStatus | ConversationStatus[];
  priority?: ConversationPriority;
  assigned_to?: string;
  /** Single channel id or a list of channel ids (OR'd together). */
  channel_id?: string | string[];
  search?: string;
  archived?: boolean;
  starred?: boolean;
  label?: string | string[];
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
}

export interface ListMessagesParams {
  before?: string;
  limit?: number;
}

export interface SendMessagePayload {
  body: string;
  html_body?: string;
  direction?: MessageDirection;
  /** LibreDesk parity: internal note, never sent to the provider. */
  isPrivate?: boolean;
  /** Chatwoot parity: images/audio/video/files persisted with the message
   *  (metadata.attachments); text still goes to the provider as the caption. */
  attachments?: Array<{ fileType: string; dataUrl: string; name?: string; extension?: string; fileSize?: number }>;
  /** Private-note mentions resolved server-side from @Name tokens in body. */
  mentionedUserIds?: string[];
  mentionedTeamIds?: string[];
  /** Quoted message preview (metadata.replyTo) — all chat channels. */
  replyTo?: {
    messageId: string;
    mid: string | null;
    snippet: string;
    author: string;
    direction: MessageDirection;
  };
}

export interface UpdateConversationPayload {
  status?: ConversationStatus;
  priority?: ConversationPriority;
  assigned_to?: string | null;
  is_archived?: boolean;
  is_starred?: boolean;
  is_pinned?: boolean;
  team_id?: string | null;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}
