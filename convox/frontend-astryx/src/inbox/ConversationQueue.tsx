// ConvoCX unified inbox — conversation queue (CON-845, multi-select filters CON-853).
// Left pane: search, multi-select status/channel dropdowns, and the list.

import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  TextInput,
} from '@astryxdesign/core';
import { useState } from 'react';
import type { Conversation } from './types';
import type { InboxFilters } from './useInbox';
import { platformIcon } from '../brand/platformIcons';
import { AvatarCircle } from '../brand/AvatarCircle';
import { participantAvatar } from './participant';

const CHANNELS: Array<{ id: string; label: string }> = [
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'messenger', label: 'Messenger' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'email', label: 'Email' },
  { id: 'sms', label: 'SMS' },
  { id: 'web', label: 'Web chat' },
  { id: 'telegram', label: 'Telegram' },
];

// Assignment views live on the tabs below (Mine/Unassigned) — the status
// dropdown only carries real conversation statuses.
const STATUS_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'open', label: 'Open' },
  { id: 'pending', label: 'Pending' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'snoozed', label: 'Snoozed' },
];
const ASSIGNMENT_SENTINELS = ['unassigned', 'assigned-me'];

// Compact multi-select filter: a dropdown of checkboxes that stays open while
// several options are toggled, replacing the previous segmented control + button
// row (which consumed a lot of horizontal space). An empty selection = all.
function FilterDropdown({
  label,
  allLabel,
  testId,
  options,
  selected,
  onChange,
}: {
  label: string;
  allLabel: string;
  testId: string;
  options: Array<{ id: string; label: string }>;
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const count = selected.length;
  const toggle = (id: string, checked: boolean) => {
    onChange(checked ? [...selected, id] : selected.filter((s) => s !== id));
  };
  return (
    <DropdownMenu
      data-testid={testId}
      menuWidth={220}
      button={{
        label: count ? `${label} (${count})` : label,
        variant: count ? 'primary' : 'ghost',
        size: 'sm',
        endContent: count ? <Badge label={String(count)} variant="neutral" /> : undefined,
      }}
    >
      <DropdownMenuCheckboxItem
        label={allLabel}
        value={count === 0}
        onChange={(checked) => {
          if (checked) onChange([]);
        }}
      />
      {options.map((o) => (
        <DropdownMenuCheckboxItem
          key={o.id}
          label={o.label}
          value={selected.includes(o.id)}
          onChange={(checked) => toggle(o.id, checked)}
        />
      ))}
    </DropdownMenu>
  );
}

function channelLabel(id: string | undefined | null): string {
  if (!id) return 'Conversation';
  const ch = CHANNELS.find((c) => c.id === id);
  return ch?.label ?? id;
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  const now = Date.now();
  const diff = now - date.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'now';
  const hours = Math.floor(diff / 3600000);
  if (hours < 1) return `${mins}m`;
  const days = Math.floor(diff / 86400000);
  if (days < 1) return `${hours}h`;
  if (days < 7) return `${days}d`;
  return date.toLocaleDateString();
}

function participantNameRaw(c: Conversation): string {
  const p = (c.participant_data ?? {}) as { name?: string; email?: string; phone?: string; contactName?: string };
  // Known CRM contact wins; a purely numeric platform id is not a name.
  if (p.contactName) return p.contactName;
  const raw = p.name || p.email || '';
  if (raw && !/^\d+$/.test(raw.trim())) return raw;
  if (p.phone) return p.phone;
  const platform = c.channel_platform ?? '';
  if (platform === 'instagram') return 'Instagram user';
  if (platform === 'facebook') return 'Facebook user';
  if (platform === 'whatsapp') return 'WhatsApp user';
  return c.subject || `Conversation #${c.id.slice(0, 6)}`;
}

function participantName(c: Conversation): string {
  const base = participantNameRaw(c);
  if ((c.channel_platform ?? '') === 'website' && base && base !== 'Website visitor' && !base.startsWith('Website (')) {
    return `Website (${base})`;
  }
  return base;
}

interface QueueProps {
  conversations: Conversation[];
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  filters: InboxFilters;
  onFiltersChange: (f: InboxFilters) => void;
  onSelect: (id: string) => void;
  onRetry: () => void;
  onTogglePin?: (id: string) => void;
  currentUserId?: string | null;
  onLoadMore?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onBulkStatus?: (action: 'read' | 'resolved') => void;
  labels?: Array<{ id: string; name: string; color?: string | null }>;
  /** Multi-select: ids checked via the avatar hover select box. */
  selectedIds?: string[];
  onToggleSelect?: (id: string) => void;
  onSelectAll?: (ids: string[]) => void;
  onClearSelection?: () => void;
  onBulkSelected?: (action: 'read' | 'resolved' | 'open' | 'archive' | 'unarchive') => void;
}

export function ConversationQueue({
  conversations,
  loading,
  error,
  selectedId,
  filters,
  onFiltersChange,
  onSelect,
  onRetry,
  onTogglePin,
  currentUserId,
  onLoadMore,
  hasMore,
  loadingMore,
  onBulkStatus,
  labels = [],
  selectedIds = [],
  onToggleSelect,
  onSelectAll,
  onClearSelection,
  onBulkSelected,
}: QueueProps) {
  const [needsReplyOnly, setNeedsReplyOnly] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const visibleConversations = needsReplyOnly
    ? conversations.filter((c) => (c.needs_reply_count ?? 0) > 0)
    : conversations;
  const selectedSet = new Set(selectedIds);
  const allVisibleSelected = visibleConversations.length > 0 && visibleConversations.every((c) => selectedSet.has(c.id));
  const someVisibleSelected = visibleConversations.some((c) => selectedSet.has(c.id));
  return (
    <div className="ccx-inbox__queue" data-testid="inbox-queue">
      <div className="ccx-queue__head">
        <div className="ccx-queue__title-row">
          <span className="ccx-queue__title">Conversations</span>
          {!loading && !error && conversations.length > 0 && <Badge label={String(conversations.length)} variant="neutral" />}
          <span className="ccx-queue__title-spacer" />
          {onSelectAll && visibleConversations.length > 0 && (
            <label className="ccx-queue__select-all" data-testid="queue-select-all-wrap">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                ref={(el) => { if (el) el.indeterminate = !allVisibleSelected && someVisibleSelected; }}
                onChange={() => {
                  if (allVisibleSelected) onClearSelection?.();
                  else onSelectAll(visibleConversations.map((c) => c.id));
                }}
                aria-label={allVisibleSelected ? 'Clear conversation selection' : 'Select all conversations'}
                data-testid="queue-select-all"
              />
              <span>Select all</span>
            </label>
          )}
          {onBulkStatus && (
            <span className="ccx-queue__bulk-wrap">
              <button
                type="button"
                className="ccx-queue__bulk-btn"
                aria-label="Bulk actions for filtered conversations"
                aria-haspopup="menu"
                aria-expanded={bulkOpen}
                onClick={() => setBulkOpen((v) => !v)}
                data-testid="queue-bulk-toggle"
              >
                ⋯
              </button>
              {bulkOpen && (
                <span className="ccx-queue__bulk-menu" role="menu" data-testid="queue-bulk-menu">
                  <button type="button" role="menuitem" onClick={() => { setBulkOpen(false); onBulkStatus('read'); }} data-testid="queue-bulk-read">
                    Mark all filtered as read
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setBulkOpen(false); onBulkStatus('resolved'); }} data-testid="queue-bulk-resolved">
                    Mark all filtered as resolved
                  </button>
                </span>
              )}
            </span>
          )}
        </div>
        {selectedIds.length > 0 && onBulkSelected && (
          <div className="ccx-queue__selection-bar" data-testid="queue-selection-bar">
            <span className="ccx-queue__selection-count">{selectedIds.length} selected</span>
            <button type="button" onClick={() => onBulkSelected('read')} data-testid="queue-selected-read">Mark read</button>
            <button type="button" onClick={() => onBulkSelected('resolved')} data-testid="queue-selected-resolved">Resolve</button>
            <button type="button" onClick={() => onBulkSelected('open')} data-testid="queue-selected-open">Reopen</button>
            <button type="button" onClick={() => onBulkSelected('archive')} data-testid="queue-selected-archive">Archive</button>
            <button type="button" className="ccx-queue__selection-clear" onClick={() => onClearSelection?.()} data-testid="queue-selected-clear" aria-label="Clear selection">✕</button>
          </div>
        )}
        <div className="ccx-queue__filters-row" data-testid="queue-filter-row">
          <FilterDropdown
            label="Status"
            allLabel="All statuses"
            testId="inbox-status-filter"
            options={STATUS_OPTIONS}
            selected={filters.statuses.filter((s) => !ASSIGNMENT_SENTINELS.includes(s))}
            onChange={(statuses) => onFiltersChange({ ...filters, statuses: [...statuses, ...filters.statuses.filter((s) => ASSIGNMENT_SENTINELS.includes(s))] })}
          />
          {labels.length > 0 && (
            <FilterDropdown
              label="Labels"
              allLabel="All labels"
              testId="inbox-label-filter"
              options={labels.map((l) => ({ id: l.id, label: l.name }))}
              selected={filters.labels ?? []}
              onChange={(labelIds) => onFiltersChange({ ...filters, labels: labelIds })}
            />
          )}
          <FilterDropdown
            label="Channel"
            allLabel="All channels"
            testId="inbox-channel-filter"
            options={CHANNELS}
            selected={filters.channels}
            onChange={(channels) => onFiltersChange({ ...filters, channels })}
          />
        </div>
        <div className="ccx-queue__tabs" role="tablist" aria-label="Conversation views" data-testid="queue-tabs">
          {([
            { id: 'all' as const, label: 'All', count: conversations.length },
            { id: 'mine' as const, label: 'Mine', count: currentUserId ? conversations.filter((c) => c.assigned_to === currentUserId).length : 0 },
            { id: 'unassigned' as const, label: 'Unassigned', count: conversations.filter((c) => !c.assigned_to).length },
            { id: 'needs-reply' as const, label: 'Needs reply', count: conversations.filter((c) => (c.needs_reply_count ?? 0) > 0).length },
          ]).map((tab) => {
            const active = tab.id === 'needs-reply'
              ? needsReplyOnly
              : !needsReplyOnly && (filters.statuses.includes('assigned-me') ? 'mine' : filters.statuses.includes('unassigned') ? 'unassigned' : 'all') === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`ccx-queue__tab${active ? ' is-active' : ''}`}
                onClick={() => {
                  if (tab.id === 'needs-reply') {
                    setNeedsReplyOnly((v) => !v);
                  } else {
                    setNeedsReplyOnly(false);
                    onFiltersChange({ ...filters, statuses: tab.id === 'mine' ? ['assigned-me'] : tab.id === 'unassigned' ? ['unassigned'] : [] });
                  }
                }}
                data-testid={`queue-tab-${tab.id}`}
              >
                {tab.label}
                <span className="ccx-queue__tab-count">{tab.count}</span>
              </button>
            );
          })}
        </div>
        <div className="ccx-queue__search">
          <TextInput autoComplete="off"
            label="Search conversations"
            isLabelHidden
            placeholder="Search conversations…"
            value={filters.search}
            onChange={(value) => onFiltersChange({ ...filters, search: value })}
          />
        </div>
      </div>

      <div className="ccx-queue__rows" data-testid="inbox-queue-rows">
        {error && (
          <div className="ccx-queue__state">
            <Badge label="Failed to load" variant="error" />
            <Button label="Retry" variant="ghost" size="sm" onClick={onRetry} />
          </div>
        )}

        {loading && conversations.length === 0 && (
          <div className="ccx-queue__state">Loading conversations…</div>
        )}

        {!loading && !error && conversations.length === 0 && (
          <div className="ccx-queue__state">No conversations match this filter.</div>
        )}

        {visibleConversations.map((c) => {
          const unread = c.unread_count ?? 0;
          const subject = (c.subject ?? '').trim();
          const preview = (c.last_message_preview ?? '').trim();
          // Website chats already show "Website (Name)" — their subject is the raw visitor name, so hide the duplicate line.
          const showSubject = subject !== '' && subject !== preview && c.channel_platform !== 'website';
          return (
            <div
              key={c.id}
              className={`ccx-queue__row${selectedId === c.id ? ' is-active' : ''}${unread > 0 ? ' is-unread' : ''}${selectedSet.has(c.id) ? ' is-selected' : ''}`}
              onClick={() => onSelect(c.id)}
              data-testid="inbox-queue-row"
              role="button"
              tabIndex={0}
              aria-selected={selectedId === c.id}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(c.id);
                }
              }}
            >
              <div className={`ccx-queue__row-avatar${onToggleSelect ? ' ccx-queue__row-avatar--selectable' : ''}`}>
                <span className="ccx-queue__avatar-view">
                  <AvatarCircle name={participantName(c)} size={36} tone="customer" src={participantAvatar(c)} />
                </span>
                {onToggleSelect && (
                  <button
                    type="button"
                    className="ccx-queue__select"
                    aria-label={selectedSet.has(c.id) ? 'Deselect conversation' : 'Select conversation'}
                    aria-pressed={selectedSet.has(c.id)}
                    onClick={(e) => { e.stopPropagation(); onToggleSelect(c.id); }}
                    data-testid={`queue-select-${c.id}`}
                  >
                    <span className={`ccx-queue__select-box${selectedSet.has(c.id) ? ' is-checked' : ''}`} aria-hidden="true">
                      {selectedSet.has(c.id) ? '✓' : ''}
                    </span>
                  </button>
                )}
              </div>
              <div className="ccx-queue__row-body">
                <div className="ccx-queue__row-channel">
                  <span
                    className="ccx-channel-glyph"
                    style={{ color: platformIcon(c.channel_platform ?? 'website').color }}
                    title={c.channel_name || channelLabel(c.channel_platform)}
                  >
                    {platformIcon(c.channel_platform ?? 'website').icon}
                  </span>
                  {c.assigned_to_name && <span className="ccx-queue__row-assignee">{c.assigned_to_name.split(' ')[0]}</span>}
                </div>
                <div className="ccx-queue__row-top">
                  <span className="ccx-queue__row-name">
                    {c.is_pinned && <span className="ccx-queue__pin-flag" title="Pinned">📌</span>}
                    {participantName(c)}
                  </span>
                  <span className="ccx-queue__row-top-actions">
                    {onTogglePin && (
                      <button
                        type="button"
                        className={`ccx-queue__pin-btn${c.is_pinned ? ' is-pinned' : ''}`}
                        title={c.is_pinned ? 'Unpin' : 'Pin to top'}
                        aria-label={c.is_pinned ? 'Unpin conversation' : 'Pin conversation to top'}
                        onClick={(e) => { e.stopPropagation(); onTogglePin(c.id); }}
                        data-testid={`queue-pin-${c.id}`}
                      >
                        📌
                      </button>
                    )}
                    <span className="ccx-queue__row-time">{formatTime(c.last_message_at)}</span>
                  </span>
                </div>
                {showSubject && <div className="ccx-queue__row-subject">{subject}</div>}
                <div className="ccx-queue__row-preview">
                  {c.last_message_direction === 'outbound' && <span className="ccx-queue__row-reply-arrow" aria-hidden="true">↩</span>}
                  <span className="ccx-queue__row-preview-text">{preview || 'No messages yet'}</span>
                  {unread > 0 && <span className="ccx-queue__unread-badge" data-testid="queue-unread-count">{unread > 99 ? '99+' : unread}</span>}
                  {(c.needs_reply_count ?? 0) > 0 && (
                    <span className="ccx-queue__pill ccx-queue__pill--needs-reply" data-testid="queue-needs-reply" title="Customer waiting for a reply">
                      Needs reply
                    </span>
                  )}
                  {(c.mention_unread_count ?? 0) > 0 && (
                    <span className="ccx-queue__pill ccx-queue__pill--mention" data-testid="queue-mention" title="You were mentioned in a private note">
                      @you
                    </span>
                  )}
                </div>
                {(c.labels?.length ?? 0) > 0 && (
                  <div className="ccx-queue__row-labels">
                    {c.labels!.map((l) => (
                      <span key={l.id} className="ccx-queue__label" style={{ background: l.color || 'var(--color-accent, #1db954)' }}>
                        {l.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {hasMore && onLoadMore && (
          <div className="ccx-queue__load-more">
            <Button
              label={loadingMore ? 'Loading…' : 'Load more conversations'}
              variant="ghost"
              size="sm"
              isDisabled={loadingMore}
              onClick={onLoadMore}
              data-testid="queue-load-more"
            />
          </div>
        )}
      </div>
    </div>
  );
}