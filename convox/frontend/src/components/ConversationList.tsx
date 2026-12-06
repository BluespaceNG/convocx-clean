import React, { useState, useEffect, useMemo } from 'react';
import type { Conversation, ChannelPlatform } from '../api/types';
import { Skeleton } from './Skeleton';
import { EmptyState } from './EmptyState';
import { ErrorDisplay } from './ErrorDisplay';

export interface ConversationFilters {
  channel?: ChannelPlatform | null;
  status?: string | null;
  starred?: boolean;
  archived?: boolean;
}

interface Props {
  conversations: Conversation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSearch: (q: string) => void;
  filters: ConversationFilters;
  onFiltersChange: (filters: ConversationFilters) => void;
  starredIds: Set<string>;
  archivedIds: Set<string>;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  fullWidth?: boolean;
  onCreateConversation?: () => void;
}

const channelColors: Record<string, string> = {
  whatsapp: 'var(--color-channel-whatsapp)',
  telegram: 'var(--color-channel-telegram)',
  email: 'var(--color-channel-email)',
  twitter: 'var(--color-channel-twitter)',
  instagram: 'var(--color-channel-instagram)',
  linkedin: 'var(--color-channel-linkedin)',
  facebook: 'var(--color-channel-facebook)',
  sms: 'var(--color-channel-sms)',
  voice: 'var(--color-channel-voice)',
  website: 'var(--color-channel-web)',
  tiktok: 'var(--color-channel-tiktok)',
};

const CHANNEL_DOT_CLASS: Record<string, string> = {
  whatsapp: 'channel-dot-wa',
  telegram: 'channel-dot-tg',
  email: 'channel-dot-em',
  twitter: 'channel-dot-tw',
};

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

const statusLabels: Record<string, string> = {
  open: 'Open',
  closed: 'Closed',
  snoozed: 'Snoozed',
};

function formatTime(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'now';
  if (diffMins < 60) return `${diffMins}m`;
  if (diffHours < 24) return `${diffHours}h`;
  if (diffDays < 7) return `${diffDays}d`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function initials(name: string): string {
  const parts = name.replace(/^@/, '').split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0]?.slice(0, 2) || '??').toUpperCase();
}

export function ConversationList({
  conversations,
  selectedId,
  onSelect,
  onSearch,
  filters,
  onFiltersChange,
  starredIds,
  archivedIds,
  loading,
  error,
  onRetry,
  onCreateConversation,
}: Props) {
  const [search, setSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => onSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search, onSearch]);

  const availableChannels = useMemo(() => {
    const channels = new Set<string>();
    for (const c of conversations) {
      const platform = c.channel_platform;
      if (platform) channels.add(platform);
    }
    return Array.from(channels).sort();
  }, [conversations]);

  const availableStatuses = useMemo(() => {
    const statuses = new Set<string>();
    for (const c of conversations) {
      statuses.add(c.status);
    }
    return Array.from(statuses).sort();
  }, [conversations]);

  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      if (filters.channel && c.channel_platform !== filters.channel) return false;
      if (filters.status && c.status !== filters.status) return false;
      if (filters.starred && !starredIds.has(c.id)) return false;
      if (filters.archived && !archivedIds.has(c.id)) return false;
      return true;
    });
  }, [conversations, filters, starredIds, archivedIds]);

  const toggleChannel = (channel: string) => {
    onFiltersChange({
      ...filters,
      channel: filters.channel === channel ? null : (channel as ChannelPlatform),
    });
  };

  const toggleStatus = (status: string) => {
    onFiltersChange({
      ...filters,
      status: filters.status === status ? null : status,
    });
  };

  const toggleStarred = () => {
    onFiltersChange({ ...filters, starred: !filters.starred, archived: false });
  };

  const toggleArchived = () => {
    onFiltersChange({ ...filters, archived: !filters.archived, starred: false });
  };

  const activeFilterCount = [filters.channel, filters.status, filters.starred, filters.archived].filter(Boolean).length;
  const hasActiveFilters = activeFilterCount > 0;

  return (
    <div className="conversation-list">
      <div className="conv-header">
        <h2 className="conv-header-title">All Conversations</h2>
        <div className="conv-header-actions">
          <button
            type="button"
            className="icon-btn primary"
            aria-label="New conversation"
            onClick={onCreateConversation ?? (() => console.log('new conversation: not implemented'))}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
          </button>
        </div>
      </div>

      <div className="search-box">
        <div className="search-input-wrapper">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <input
            type="search"
            placeholder="Search conversations..."
            aria-label="Search conversations"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="filter-row" role="group" aria-label="Filter conversations">
        <button
          className={`filter-pill${!hasActiveFilters ? ' active' : ''}`}
          aria-pressed={!hasActiveFilters}
          onClick={() => onFiltersChange({})}
        >
          All
        </button>

        {availableStatuses.map((st) => (
          <button
            key={`st-${st}`}
            className={`filter-pill${filters.status === st ? ' active' : ''}`}
            onClick={() => toggleStatus(st)}
            aria-label={`Filter by ${statusLabels[st] ?? st}`}
            aria-pressed={filters.status === st}
          >
            {statusLabels[st] ?? st}
          </button>
        ))}

        {availableStatuses.length > 0 && availableChannels.length > 0 && (
          <span className="filter-divider" />
        )}

        {availableChannels.map((ch) => (
          <button
            key={`ch-${ch}`}
            className={`filter-pill${filters.channel === ch ? ' active' : ''}`}
            onClick={() => toggleChannel(ch)}
            aria-label={`Filter by ${channelLabels[ch] ?? ch}`}
            aria-pressed={filters.channel === ch}
          >
            {channelLabels[ch] ?? ch}
          </button>
        ))}

        <span className="filter-divider" />

        <button
          className={`filter-pill${filters.starred ? ' active' : ''}`}
          onClick={toggleStarred}
          aria-label="Filter starred"
          aria-pressed={!!filters.starred}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill={filters.starred ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ marginRight: 4, verticalAlign: '-1px' }}>
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
          </svg>
          Starred
        </button>

        <button
          className={`filter-pill${filters.archived ? ' active' : ''}`}
          onClick={toggleArchived}
          aria-label="Filter archived"
          aria-pressed={!!filters.archived}
        >
          Archived
        </button>

        {hasActiveFilters && (
          <button
            className="filter-pill"
            onClick={() => onFiltersChange({})}
            aria-label="Clear all filters"
            style={{ color: 'var(--text-muted)' }}
          >
            Clear ({activeFilterCount})
          </button>
        )}
      </div>

      <div className="conv-list">
        {error && !loading && (
          <ErrorDisplay message={error} onRetry={onRetry} inline />
        )}
        {loading && conversations.length === 0 && (
          <div style={{ padding: 'var(--space-4)' }}>
            <Skeleton variant="card" count={6} />
          </div>
        )}
        {!loading && !error && filteredConversations.length === 0 && conversations.length > 0 && (
          <div style={{
            padding: 'var(--space-8)',
            textAlign: 'center',
            color: 'var(--text-muted)',
            fontSize: 'var(--text-sm)',
          }}>
            No conversations match the active filters
          </div>
        )}
        {!loading && !error && conversations.length === 0 && (
          <EmptyState
            icon="inbox"
            title="No conversations yet"
            description="Messages from your connected channels will appear here. Connect a channel to get started."
          />
        )}
        <div role="listbox" aria-label="Conversations">
        {filteredConversations.map((c) => {
          const isSelected = c.id === selectedId;
          const platform = c.channel_platform ?? 'email';
          const participantName =
            (c.participant_data as any)?.name ?? c.subject ?? 'Unknown';
          const isStarred = starredIds.has(c.id);
          const dotClass = CHANNEL_DOT_CLASS[platform];

          return (
            <button
              key={c.id}
              type="button"
              className={`conv-row${isSelected ? ' active' : ''}`}
              role="option"
              aria-selected={isSelected}
              onClick={() => onSelect(c.id)}
              aria-label={`Conversation with ${participantName}${isStarred ? ', starred' : ''}`}
            >
              <div
                className="conv-avatar"
                style={{ background: channelColors[platform] ?? 'var(--color-neutral-400)' }}
              >
                {initials(participantName)}
              </div>

              <div className="conv-meta">
                <div className="conv-name">
                  {isStarred && (
                    <span style={{ color: 'var(--status-warning-fg)' }}>{'★'}</span>
                  )}
                  {participantName}
                </div>
                <div className="conv-preview">{c.last_message_preview ?? ''}</div>
                <div className="conv-channel">
                  <span
                    className={`channel-dot${dotClass ? ` ${dotClass}` : ''}`}
                    style={dotClass ? undefined : { background: channelColors[platform] ?? 'var(--color-neutral-400)' }}
                  />
                  {channelLabels[platform] ?? platform}
                  {c.assigned_to_name && (
                    <span className="conv-assignee" title={`Assigned to ${c.assigned_to_name}`}>
                      {' · '}{c.assigned_to_name}
                    </span>
                  )}
                </div>
              </div>

              <div className="conv-right">
                <span className="conv-time">{formatTime(c.last_message_at)}</span>
                {c.status === 'closed' && (
                  <span className="conv-status-badge status-closed">Closed</span>
                )}
                {(c.unread_count ?? 0) > 0 ? (
                  <span className="unread-badge" aria-label={`${c.unread_count} unread messages`}>
                    {(c.unread_count ?? 0) > 99 ? '99+' : c.unread_count}
                  </span>
                ) : (
                  c.status === 'open' && !isSelected && (
                    <span className="unread-dot" aria-label="Unread messages" />
                  )
                )}
              </div>
            </button>
          );
        })}
        </div>
      </div>
    </div>
  );
}
