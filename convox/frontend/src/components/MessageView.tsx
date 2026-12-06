import React, { useRef, useEffect } from 'react';
import type { Message, Conversation, MessageAttachment } from '../api/types';
import { Skeleton } from './Skeleton';
import { EmptyState } from './EmptyState';
import { ErrorDisplay } from './ErrorDisplay';

interface Props {
  conversation: Conversation | null;
  messages: Message[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onToggleStar?: () => void;
  onToggleArchive?: () => void;
  isStarred?: boolean;
  isArchived?: boolean;
  showBack?: boolean;
  onBack?: () => void;
  typingName?: string | null;
}

function formatMessageTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function formatDateDividerLabel(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const time = formatMessageTime(iso);

  if (isSameCalendarDay(date, now)) return `Today, ${time}`;

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameCalendarDay(date, yesterday)) return `Yesterday, ${time}`;

  const diffDays = Math.floor(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
      new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) /
      86400000,
  );
  if (diffDays < 7) {
    return `${date.toLocaleDateString('en-US', { weekday: 'long' })}, ${time}`;
  }
  return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time}`;
}

function isSystemMessage(msg: Message): boolean {
  return (msg.metadata as Record<string, unknown> | undefined)?.type === 'system';
}

const channelLabels: Record<string, string> = {
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  email: 'Email',
  twitter: 'X (Twitter)',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  facebook: 'Facebook',
  sms: 'SMS',
  voice: 'Voice',
  website: 'Web Chat',
  tiktok: 'TikTok',
};

function initials(name: string): string {
  const parts = name.replace(/^@/, '').split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0]?.slice(0, 2) || '??').toUpperCase();
}

function formatFileSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachmentView({ attachment }: { attachment: MessageAttachment }) {
  switch (attachment.fileType) {
    case 'image':
      return (
        <a href={attachment.dataUrl} target="_blank" rel="noopener noreferrer" className="msg-attachment">
          <img
            className="msg-attachment-image"
            src={attachment.thumbUrl || attachment.dataUrl}
            alt={attachment.extension ? `Image attachment (.${attachment.extension})` : 'Image attachment'}
            loading="lazy"
          />
        </a>
      );
    case 'audio':
      return (
        <div className="msg-attachment">
          <audio className="msg-attachment-audio" controls preload="metadata" src={attachment.dataUrl} aria-label="Audio attachment" />
        </div>
      );
    case 'video':
      return (
        <div className="msg-attachment">
          <video className="msg-attachment-video" controls preload="metadata" src={attachment.dataUrl} aria-label="Video attachment" />
        </div>
      );
    default:
      return (
        <a href={attachment.dataUrl} target="_blank" rel="noopener noreferrer" className="msg-attachment msg-attachment-file">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
          </svg>
          <span>
            {attachment.extension ? `.${attachment.extension} file` : 'Attachment'}
            {attachment.fileSize ? ` (${formatFileSize(attachment.fileSize)})` : ''}
          </span>
        </a>
      );
  }
}

export function MessageView({ conversation, messages, loading, error, onRetry, onToggleStar, onToggleArchive, isStarred, isArchived, showBack, onBack, typingName }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  if (!conversation) {
    return (
      <div className="message-panel">
        <div className="empty-thread">
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
          </svg>
          <h2>Select a conversation</h2>
          <p>Pick a conversation from the list to view messages, or start a new one.</p>
        </div>
      </div>
    );
  }

  const participantName =
    (conversation.participant_data as any)?.name ?? conversation.subject ?? 'Unknown';
  const platform = conversation.channel_platform ?? 'email';
  const platformLabel = channelLabels[platform] ?? platform;

  return (
    <div className="message-panel">
      <div className="message-header">
        <div className="mh-left">
          {showBack && onBack && (
            <button
              className="icon-btn"
              onClick={onBack}
              aria-label="Back to conversation list"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="15 18 9 12 15 6"/>
              </svg>
            </button>
          )}
          <div className="mh-avatar">{initials(participantName)}</div>
          <div>
            <div className="mh-name">{participantName}</div>
            <div className="mh-status">
              via {platformLabel}
              {conversation.assigned_to_name ? (
                <span className="mh-assignee" title={`Assigned to ${conversation.assigned_to_name}`}>
                  {' · '}Assigned to {conversation.assigned_to_name}
                </span>
              ) : (
                <span className="mh-assignee unassigned" title="Not assigned to any agent">
                  {' · '}Unassigned
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="mh-actions">
          {onToggleStar && (
            <button
              className="icon-btn"
              onClick={onToggleStar}
              title={isStarred ? 'Unstar conversation' : 'Star conversation'}
              aria-label={isStarred ? 'Unstar conversation' : 'Star conversation'}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill={isStarred ? 'var(--status-warning-fg)' : 'none'} stroke={isStarred ? 'var(--status-warning-fg)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
              </svg>
            </button>
          )}
          {onToggleArchive && (
            <button
              className="icon-btn"
              onClick={onToggleArchive}
              title={isArchived ? 'Unarchive conversation' : 'Archive conversation'}
              aria-label={isArchived ? 'Unarchive conversation' : 'Archive conversation'}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={isArchived ? 'var(--status-warning-fg)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="21 8 21 21 3 21 3 8" />
                <rect x="1" y="3" width="22" height="5" />
                <line x1="10" y1="12" x2="14" y2="12" />
              </svg>
            </button>
          )}
        </div>
      </div>

      <div className="message-body" aria-live="polite" aria-relevant="additions">
        {error && !loading && (
          <ErrorDisplay message={error} onRetry={onRetry} inline />
        )}
        {loading && messages.length === 0 && (
          <Skeleton variant="message-row" count={5} />
        )}
        {!loading && !error && messages.length === 0 && (
          <EmptyState
            icon="messages"
            title="No messages yet"
            description="Send the first message to start the conversation."
          />
        )}
        {messages.map((msg, index) => {
          const prevMsg = index > 0 ? messages[index - 1] : null;
          const showDateDivider =
            !prevMsg ||
            !isSameCalendarDay(new Date(prevMsg.created_at), new Date(msg.created_at));

          const dateDivider = showDateDivider ? (
            <div className="date-divider" key={`divider-${msg.id}`}>
              <span>{formatDateDividerLabel(msg.created_at)}</span>
            </div>
          ) : null;

          if (isSystemMessage(msg)) {
            return (
              <React.Fragment key={msg.id}>
                {dateDivider}
                <div className="sys-message">{msg.body}</div>
              </React.Fragment>
            );
          }

          const isInbound = msg.direction === 'inbound';
          const senderName =
            (msg.sender_data as any)?.name ?? (isInbound ? participantName : 'You');

          return (
            <React.Fragment key={msg.id}>
              {dateDivider}
              <div className={`msg ${isInbound ? 'inbound' : 'outbound'}`}>
                <div className="msg-stack">
                  <span className="msg-sender">{senderName}</span>
                  {msg.body && <div className="msg-bubble">{msg.body}</div>}
                  {msg.attachments?.map((att) => (
                    <AttachmentView key={att.id} attachment={att} />
                  ))}
                  <span className="msg-time">
                    {formatMessageTime(msg.created_at)}
                    {!isInbound && (
                      <span className="msg-receipt" aria-label="Read">{'\u2713\u2713'}</span>
                    )}
                  </span>
                </div>
              </div>
            </React.Fragment>
          );
        })}
        {typingName && (
          <div className="typing-indicator">
            <div className="typing-dots" aria-hidden="true">
              <span></span><span></span><span></span>
            </div>
            {typingName} is typing...
          </div>
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
