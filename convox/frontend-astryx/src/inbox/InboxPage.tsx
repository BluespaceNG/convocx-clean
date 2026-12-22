// ConvoCX unified inbox — three-pane workspace page (CON-845, shell CON-853).
// Composes the queue, thread, composer, details, command bar, and toasts as the
// routed content of the app shell. The shell owns the top nav + side nav.

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { useAuth } from './auth';
import { useInbox } from './useInbox';
import { ConversationQueue } from './ConversationQueue';
import { ConversationThread } from './ConversationThread';
import { ConversationDetails } from './ConversationDetails';
import { ContactPanel } from './ContactPanel';
import { CommandBar } from './CommandBar';
import { Notifications } from './Notifications';
import './inbox.css';

export type ThemeMode = 'dark' | 'light';

export interface InboxPageProps {
  mode: ThemeMode;
  onToggleMode: () => void;
}

export function InboxPage({ mode }: InboxPageProps) {
  const { token } = useAuth();
  const inbox = useInbox(token);
  const [sending, setSending] = useState(false);

  const { selectedId, selectedConversation } = inbox;
  const [privateNote, setPrivateNote] = useState(false);

  // Deep link from global search / notifications: #/inbox?conversation=<id>.
  useEffect(() => {
    const apply = () => {
      const match = /[?&]conversation=([^&]+)/.exec(window.location.hash ?? '');
      if (!match) return;
      try {
        const id = decodeURIComponent(match[1]);
        if (id) inbox.selectConversation(id);
      } catch { /* malformed hash — ignore */ }
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inbox.selectConversation]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const toggleSelectId = useCallback((id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);
  const selectAllIds = useCallback((ids: string[]) => {
    setSelectedIds(ids);
  }, []);
  const clearSelection = useCallback(() => setSelectedIds([]), []);
  const runSelectedBulk = useCallback(async (action: 'read' | 'resolved' | 'open' | 'archive' | 'unarchive') => {
    if (selectedIds.length === 0) return;
    await inbox.bulkSelectedStatus(action, selectedIds);
    setSelectedIds([]);
  }, [inbox, selectedIds]);

  const focusSearch = useCallback(() => {
    document.querySelector<HTMLInputElement>('[data-testid="inbox-queue"] input[type="text"]')?.focus();
  }, []);

  const handleSend = useCallback(async (
    body: string,
    extras?: {
      attachments?: Array<{ filename: string; contentType: string; dataBase64: string }>;
      subject?: string; cc?: string; bcc?: string;
      template?: { name: string; language?: string; components?: Array<Record<string, unknown>> };
      replyTo?: { messageId: string; snippet?: string; author?: string; direction?: 'inbound' | 'outbound' };
    },
  ) => {
    const attachments = extras?.attachments;
    if (!body.trim() && !(attachments && attachments.length) && !extras?.template) return;
    setSending(true);
    try {
      await inbox.sendMessage(body, {
        ...(privateNote ? { isPrivate: true } : {}),
        ...(attachments?.length ? { attachments } : {}),
        ...(extras?.subject ? { subject: extras.subject } : {}),
        ...(extras?.cc ? { cc: extras.cc } : {}),
        ...(extras?.bcc ? { bcc: extras.bcc } : {}),
        ...(extras?.template ? { template: extras.template } : {}),
        ...(extras?.replyTo ? { replyTo: extras.replyTo } : {}),
      });
      if (privateNote) setPrivateNote(false);
    } finally {
      setSending(false);
    }
  }, [inbox, privateNote]);

  const handleAssign = useCallback((userId: string | null) => {
    if (!selectedId) return;
    inbox.updateConversation(selectedId, { assigned_to: userId });
  }, [selectedId, inbox]);

  const handleStatusChange = useCallback((status: import('./types').ConversationStatus) => {
    if (!selectedId) return;
    inbox.updateConversation(selectedId, { status });
  }, [selectedId, inbox]);

  const commandActions = {
    setStatusFilter: (s: import('./useInbox').StatusFilter) => inbox.setFilters((f) => ({ ...f, statuses: s === 'all' ? [] : [s] })),
    setChannelFilter: (c: import('./useInbox').ChannelFilter) => inbox.setFilters((f) => ({ ...f, channels: c === 'all' ? [] : [c] })),
    selectConversation: inbox.selectConversation,
    setStatus: handleStatusChange,
    assignTo: handleAssign,
    toggleStar: () => selectedId && inbox.toggleStar(selectedId),
    toggleArchive: () => selectedId && inbox.toggleArchive(selectedId),
    focusSearch,
  };

  // Column collapse (LibreDesk-style): collapse the queue or the single
  // side pane to give the thread the full width. State is per-session.
  const [queueCollapsed, setQueueCollapsed] = useState(false);
  const [detailsCollapsed, setDetailsCollapsed] = useState(false);

  // Resizable columns: drag handles widen/narrow the queue and side panes;
  // widths persist per browser. Double-click a handle resets to default.
  const WIDTHS_KEY = 'convox.inboxWidths';
  const readWidths = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? '{}') as { queue?: number; side?: number };
      return {
        queue: Math.min(560, Math.max(220, raw.queue ?? 340)),
        side: Math.min(560, Math.max(240, raw.side ?? 320)),
      };
    } catch {
      return { queue: 340, side: 320 };
    }
  };
  const [widths, setWidths] = useState(readWidths);
  const dragRef = useRef<{ side: 'queue' | 'side'; startX: number; startW: number; handle: HTMLElement } | null>(null);
  const [dragging, setDragging] = useState<'queue' | 'side' | null>(null);

  useEffect(() => {
    try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(widths)); } catch { /* storage unavailable */ }
  }, [widths]);

  const startDrag = (side: 'queue' | 'side') => (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    dragRef.current = { side, startX: e.clientX, startW: side === 'queue' ? widths.queue : widths.side, handle };
    setDragging(side);
  };
  const moveDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    if (d.side === 'queue') {
      setWidths((w) => ({ ...w, queue: Math.min(560, Math.max(220, d.startW + dx)) }));
    } else {
      setWidths((w) => ({ ...w, side: Math.min(560, Math.max(240, d.startW - dx)) }));
    }
  };
  const endDrag = () => {
    dragRef.current = null;
    setDragging(null);
  };

  // Mobile profile sheet: opening a conversation from the profile must close
  // the overlay and land on that conversation's thread (and "Back to
  // conversation" closes it on tablet/mobile where it is an overlay).
  const handleGoConversation = useCallback((id: string) => {
    inbox.selectConversation(id);
    setDetailsCollapsed(false);
  }, [inbox]);
  const closeSidePanel = useCallback(() => setDetailsCollapsed(false), []);

  return (
    <>
      {/* B-3.2 fit-and-finish: surface realtime connectivity instead of
          silently going stale. Warning tone only while reconnecting; idle
          (no token) and live states render nothing. */}
      {inbox.realtimeStatus === 'reconnecting' && (
        <div className="ccx-realtime-banner" role="status" data-testid="inbox-realtime-reconnecting">
          Connection lost — reconnecting live updates…
        </div>
      )}
      <div
        className={`ccx-inbox${selectedId ? ' has-thread' : ''}${queueCollapsed ? ' queue-collapsed' : ''}${detailsCollapsed ? ' details-collapsed' : ''}`}
        style={{ '--ccx-queue-w': `${widths.queue}px`, '--ccx-side-w': `${widths.side}px` } as CSSProperties}
        data-theme-test={mode}
        data-testid="ccx-inbox"
      >
        <ConversationQueue
          conversations={inbox.conversations}
          loading={inbox.loading}
          error={inbox.error}
          selectedId={selectedId}
          filters={inbox.filters}
          onFiltersChange={(f) => inbox.setFilters((prev) => ({ ...prev, ...f }))}
          onSelect={inbox.selectConversation}
          onTogglePin={(id) => inbox.togglePin(id)}
          currentUserId={inbox.currentUserId ?? null}
          onRetry={inbox.fetchConversations}
          onLoadMore={() => void inbox.loadMoreConversations()}
          hasMore={inbox.hasMore}
          loadingMore={inbox.loadingMore}
          onBulkStatus={(action) => { void inbox.bulkStatus(action); }}
          labels={inbox.labels}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelectId}
          onSelectAll={selectAllIds}
          onClearSelection={clearSelection}
          onBulkSelected={(action) => { void runSelectedBulk(action); }}
        />

        <button
          type="button"
          className="ccx-inbox__collapse ccx-inbox__collapse--left"
          onClick={() => setQueueCollapsed((v) => !v)}
          aria-label={queueCollapsed ? 'Show conversation list' : 'Hide conversation list'}
          aria-expanded={!queueCollapsed}
          title={queueCollapsed ? 'Show conversation list' : 'Hide conversation list'}
          data-testid="inbox-collapse-left"
        >
          {queueCollapsed ? '»' : '«'}
        </button>

        <div
          className={`ccx-inbox__resize ccx-inbox__resize--left${dragging === 'queue' ? ' is-dragging' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize conversation list"
          title="Drag to resize · double-click to reset"
          data-testid="inbox-resize-queue"
          onPointerDown={startDrag('queue')}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={() => setWidths((w) => ({ ...w, queue: 340 }))}
        />

        <ConversationThread
          conversation={selectedConversation}
          messages={inbox.messages}
          loading={inbox.messagesLoading}
          sending={sending}
          onSend={handleSend}
          privateNote={privateNote}
          onPrivateNoteChange={setPrivateNote}
          onBack={() => inbox.selectConversation(null)}
          canSend={!!token}
          onToggleStar={() => selectedId && inbox.toggleStar(selectedId)}
          onToggleArchive={() => selectedId && inbox.toggleArchive(selectedId)}
          typingUsers={inbox.typingUsers.filter((u) => u.conversationId === selectedId)}
          onReact={(messageId, emoji) => selectedId && inbox.reactToMessage(selectedId, messageId, emoji)}
          team={inbox.team}
          departments={inbox.departments}
          currentUserId={inbox.currentUserId ?? null}
          onLoadEarlier={(id) => inbox.loadEarlierMessages(id)}
          onToggleNeedsReply={(messageId, needed) => selectedId && void inbox.setMessageNeedsReply(selectedId, messageId, needed).catch(() => {})}
          onToggleDetails={() => setDetailsCollapsed((v) => !v)}
          onRefreshMessages={() => selectedId && void inbox.refreshMessages(selectedId)}
          onStatusChange={handleStatusChange}
        />

        <button
          type="button"
          className="ccx-inbox__collapse ccx-inbox__collapse--right"
          onClick={() => setDetailsCollapsed((v) => !v)}
          aria-label={detailsCollapsed ? 'Show side panel' : 'Hide side panel'}
          aria-expanded={!detailsCollapsed}
          title={detailsCollapsed ? 'Show side panel' : 'Hide side panel'}
          data-testid="inbox-collapse-right"
        >
          {detailsCollapsed ? '«' : '»'}
        </button>

        <div
          className={`ccx-inbox__resize ccx-inbox__resize--right${dragging === 'side' ? ' is-dragging' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize side panel"
          title="Drag to resize · double-click to reset"
          data-testid="inbox-resize-side"
          onPointerDown={startDrag('side')}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={() => setWidths((w) => ({ ...w, side: 320 }))}
        />

        {/* Single side pane (Chatwoot ContactPanel parity): contact
            identity first, then conversation details — one scroll column. */}
        <div className="ccx-inbox__side" data-testid="inbox-side">
          <div className="ccx-side__mobilebar">
            <button
              type="button"
              className="ccx-side__back"
              onClick={closeSidePanel}
              data-testid="inbox-side-back"
            >
              <span aria-hidden="true">←</span>
              <span>Back to conversation</span>
            </button>
          </div>
          <ContactPanel
            conversationId={selectedId}
            onGoConversation={handleGoConversation}
            onClose={closeSidePanel}
          />
          <ConversationDetails
            conversation={selectedConversation}
            team={inbox.team}
            labels={inbox.labels}
            departments={inbox.departments}
            onAssignTeam={(teamId) => selectedId && inbox.updateConversation(selectedId, { team_id: teamId })}
            currentUserId={inbox.currentUserId ?? null}
            onAssign={handleAssign}
            onPriorityChange={(p) => selectedId && inbox.updateConversation(selectedId, { priority: p ?? undefined })}
            onToggleLabel={(label) => selectedId && (selectedConversation?.labels?.some((l) => l.id === label.id)
              ? inbox.removeLabel(selectedId, label.id)
              : inbox.assignLabel(selectedId, label))}
          />
        </div>
      </div>

      <CommandBar actions={commandActions} enabled={!!token} />

      <Notifications
        notifications={inbox.notifications}
        onDismiss={(id) => inbox.setNotifications((prev) => prev.filter((n) => n.id !== id))}
      />
    </>
  );
}