// ConvoCX unified inbox — data hook (CON-845).
// Owns conversations, filters, selection, messages, and mutations, and wires
// the WebSocket stream into live updates + notifications.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { useInboxSocket } from './socket';
import { attachmentKind } from './fileTypes';
import type { Conversation, ConversationStatus, Label, Message, TeamMember } from './types';
import { playNotificationTone } from './notificationTones';

export type ChannelFilter = string | 'all';
export type StatusFilter = ConversationStatus | 'all' | 'unassigned' | 'assigned-me';

export interface InboxFilters {
  search: string;
  /** Selected channel ids; empty array = all channels. */
  channels: string[];
  /** Selected statuses (incl. UI sentinels unassigned/assigned-me); empty array = all. */
  statuses: string[];
  /** Selected label ids; empty array = all labels. */
  labels: string[];
}

const EMPTY_FILTERS: InboxFilters = { search: '', channels: [], statuses: [], labels: [] };

interface StoredNotificationPrefs {
  newMessageTone?: string;
  newConversation?: boolean;
  unreadReminders?: boolean;
  unreadReminderTone?: string;
}

function readNotificationPrefs(): StoredNotificationPrefs {
  try {
    return JSON.parse(localStorage.getItem('convox.notification-prefs') ?? '{}') as StoredNotificationPrefs;
  } catch {
    return {};
  }
}

/** Queue order mirrors the server: pinned first, then most recent activity. */
function sortConversations(list: Conversation[]): Conversation[] {
  return [...list].sort((a, b) => {
    if (!!a.is_pinned !== !!b.is_pinned) return a.is_pinned ? -1 : 1;
    const ta = a.last_message_at ? Date.parse(a.last_message_at) : 0;
    const tb = b.last_message_at ? Date.parse(b.last_message_at) : 0;
    if (tb !== ta) return tb - ta;
    return Date.parse(b.created_at ?? '') - Date.parse(a.created_at ?? '');
  });
}

export function useInbox(token: string | null) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [filters, setFilters] = useState<InboxFilters>(EMPTY_FILTERS);
  const [labels, setLabels] = useState<Label[]>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<Message[]>([]);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const fetchConversations = useCallback(async (overrides?: Partial<InboxFilters>) => {
    const f = { ...filtersRef.current, ...(overrides ?? {}) };
    setLoading(true);
    setError(null);
    try {
      const res = await api.listConversations({
        search: f.search || undefined,
        channel_id: f.channels.length ? f.channels : undefined,
        status: f.statuses.length ? f.statuses : undefined,
        // "assigned-me" is a UI sentinel resolved server-side to the current user.
        assigned_to: f.statuses.includes('assigned-me') && currentUserId ? currentUserId : undefined,
        label: f.labels?.length ? f.labels : undefined,
        // Always query the native unified queue: archived=false is passed
        // explicitly so locally stored widget/email/WhatsApp conversations
        // are included alongside all other channels.
        archived: false,
      });
      setConversations(sortConversations(res.data));
      setTotal(res.total ?? res.data.length);
      // After starting a new conversation from the compose dialog, auto-open it.
      const openHint = (() => {
        try {
          return sessionStorage.getItem('convox_open_conversation');
        } catch {
          return null;
        }
      })();
      if (openHint) {
        try {
          sessionStorage.removeItem('convox_open_conversation');
        } catch { /* ignore */ }
        if (res.data.some((c) => c.id === openHint)) setSelectedId(openHint);
      }
      // Fire-and-forget email pull so fresh inbound mail (Gmail/IMAP) shows up
      // between the backend's fast poller ticks (default 15s).
      void api.syncEmail().catch(() => {});
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load conversations');
    } finally {
      setLoading(false);
    }
  }, [currentUserId]);

  const loadMoreConversations = useCallback(async () => {
    if (loadingMore) return;
    const f = filtersRef.current;
    setLoadingMore(true);
    try {
      const res = await api.listConversations({
        search: f.search || undefined,
        channel_id: f.channels.length ? f.channels : undefined,
        status: f.statuses.length ? f.statuses : undefined,
        assigned_to: f.statuses.includes('assigned-me') && currentUserId ? currentUserId : undefined,
        label: f.labels?.length ? f.labels : undefined,
        archived: false,
        limit: 50,
        offset: conversationsRef.current.length,
      });
      setTotal(res.total ?? conversationsRef.current.length + res.data.length);
      setConversations((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return sortConversations([...prev, ...res.data.filter((c) => !seen.has(c.id))]);
      });
    } catch { /* keep current page */ } finally {
      setLoadingMore(false);
    }
  }, [currentUserId, loadingMore]);

  /** Bulk-by-filter: apply to the whole filtered view. */
  const bulkStatus = useCallback(async (action: 'read' | 'resolved') => {
    const f = filtersRef.current;
    const res = await api.bulkConversationStatus(action, {
      search: f.search || undefined,
      channel_id: f.channels.length ? f.channels : undefined,
      status: f.statuses.length ? f.statuses : undefined,
      assigned_to: f.statuses.includes('assigned-me') && currentUserId ? currentUserId : undefined,
      label: f.labels?.length ? f.labels : undefined,
    });
    await fetchConversations();
    return res.updated;
  }, [currentUserId, fetchConversations]);

  /** Bulk actions for explicitly selected conversations (multi-select). */
  const bulkSelectedStatus = useCallback(async (
    action: 'read' | 'resolved' | 'open' | 'archive' | 'unarchive',
    conversationIds: string[],
  ) => {
    if (conversationIds.length === 0) return 0;
    const res = await api.bulkConversationStatus(action, {}, conversationIds);
    await fetchConversations();
    return res.updated;
  }, [fetchConversations]);

  /** Load the previous page of messages (cursor = oldest loaded created_at). */
  const loadEarlierMessages = useCallback(async (conversationId: string): Promise<number> => {
    const oldest = messagesRef.current[0];
    if (!oldest) return 0;
    const res = await api.listMessages(conversationId, oldest.created_at);
    const fresh = res.data.filter((m) => !messagesRef.current.some((x) => x.id === m.id));
    if (fresh.length > 0) {
      setMessages((prev) => [...fresh, ...prev]);
    }
    return fresh.length;
  }, []);

  const setMessageNeedsReply = useCallback(async (conversationId: string, messageId: string, needed: boolean) => {
    await api.setMessageNeedsReply(conversationId, messageId, needed);
    setMessages((prev) => prev.map((m) => (m.id === messageId
      ? { ...m, metadata: { ...(m.metadata ?? {}), no_reply_needed: !needed } }
      : m)));
    void fetchConversations();
  }, [fetchConversations]);

  // Macro runs (and other cross-pane actions) ask for a queue refresh.
  useEffect(() => {
    const onRefetch = () => { void fetchConversations(); };
    window.addEventListener('convox:refetch-conversations', onRefetch);
    return () => window.removeEventListener('convox:refetch-conversations', onRefetch);
  }, [fetchConversations]);

  // initial + refetch when filters change
  useEffect(() => {
    fetchConversations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.search, filters.channels, filters.statuses, filters.labels, currentUserId]);

  const loadMeta = useCallback(async () => {
    try {
      const [lbl, tm] = await Promise.all([api.listLabels(), api.listTeamMembers()]);
      setLabels(lbl.labels);
      setTeam(tm.members);
      try {
        const deps = await api.listDepartments();
        setDepartments(deps.departments.map((d) => ({ id: d.id, name: d.name })));
      } catch { /* departments optional */ }
    } catch {
      // meta load is non-fatal
    }
  }, []);

  useEffect(() => {
    if (token) loadMeta();
  }, [token, loadMeta]);

  const fetchMessages = useCallback(async (conversationId: string) => {
    setMessagesLoading(true);
    try {
      const res = await api.listMessages(conversationId);
      setMessages(res.data);
      api.markRead(conversationId).then((updated) => {
        setConversations((prev) => prev.map((c) => (c.id === conversationId ? { ...c, unread_count: 0, last_read_at: updated.last_read_at ?? c.last_read_at } : c)));
        setMessages((prev) => prev.map((m) => (m.direction === 'inbound' && !m.read_at ? { ...m, read_at: updated.last_read_at ?? new Date().toISOString() } : m)));
      }).catch(() => {});
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load messages');
    } finally {
      setMessagesLoading(false);
    }
  }, []);

  const selectConversation = useCallback((id: string | null) => {
    setSelectedId(id);
    if (id) {
      fetchMessages(id);
    } else {
      setMessages([]);
    }
  }, [fetchMessages]);

  const sendMessage = useCallback(async (
    body: string,
    opts?: {
      isPrivate?: boolean;
      attachments?: Array<{ filename: string; contentType: string; dataBase64: string }>;
      subject?: string;
      cc?: string;
      bcc?: string;
      template?: { name: string; language?: string; components?: Array<Record<string, unknown>> };
      replyTo?: { messageId: string; snippet?: string; author?: string; direction?: 'inbound' | 'outbound' };
    },
  ) => {
    if (!selectedId) return null;
    const convoId = selectedId;
    const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const nowIso = new Date().toISOString();
    // Optimistic bubble: agent replies (including attached files/images) show
    // instantly instead of waiting on upload/provider/scan latency.
    const optimisticAttachments = (opts?.attachments ?? []).map((a) => ({
      fileType: attachmentKind(a.contentType),
      dataUrl: `data:${a.contentType};base64,${a.dataBase64}`,
      name: a.filename,
      fileSize: Math.round(a.dataBase64.length * 0.75),
    }));
    const preview = (body || (opts?.attachments?.length ? `📎 ${opts.attachments[0].filename}` : '')).slice(0, 120);
    const optimistic: Message = {
      id: localId,
      conversation_id: convoId,
      external_id: null,
      direction: 'outbound',
      body,
      html_body: null,
      metadata: {
        ...(optimisticAttachments.length ? { attachments: optimisticAttachments } : {}),
        ...(opts?.replyTo ? {
          replyTo: {
            messageId: opts.replyTo.messageId,
            mid: null,
            snippet: (opts.replyTo.snippet ?? '').slice(0, 240),
            author: opts.replyTo.author ?? 'Customer',
            direction: opts.replyTo.direction ?? 'inbound',
          },
        } : {}),
      },
      sender_data: { name: 'You', type: 'agent' },
      is_private: opts?.isPrivate ?? false,
      delivered_at: null,
      created_at: nowIso,
    };
    setMessages((prev) => [...prev, optimistic]);
    setConversations((prev) =>
      prev.map((c) => (c.id === convoId ? { ...c, last_message_preview: preview, last_message_at: nowIso, last_message_direction: 'outbound' } : c)),
    );
    try {
      const { replyTo: replyToOpt, ...apiOpts } = opts ?? {};
      const msg = await api.sendMessage(convoId, body, {
        ...apiOpts,
        ...(replyToOpt ? { replyToMessageId: replyToOpt.messageId } : {}),
      });
      // The WS event (published before this response resolves) may already
      // have replaced the optimistic bubble — dedupe by id either way.
      setMessages((prev) => {
        const cleaned = prev.filter((m) => !(m.id.startsWith('local-') && m.conversation_id === convoId && m.body === body));
        return cleaned.some((m) => m.id === msg.id) ? cleaned : [...cleaned, msg];
      });
      setConversations((prev) =>
        prev.map((c) => (c.id === convoId ? { ...c, last_message_preview: preview, last_message_at: msg.created_at, last_message_direction: 'outbound' } : c)),
      );
      return msg;
    } catch (err: any) {
      setMessages((prev) => prev.filter((m) => m.id !== localId));
      setError(err?.message ?? 'Failed to send message');
      return null;
    }
  }, [selectedId]);

  const reactToMessage = useCallback(async (conversationId: string, messageId: string, emoji: string | null) => {
    try {
      const res = await api.sendReaction(conversationId, messageId, emoji);
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, metadata: { ...(m.metadata ?? {}), agentReaction: res.reaction } } : m)));
      return res;
    } catch (err: any) {
      setError(err?.message ?? 'Reaction failed');
      return null;
    }
  }, []);

  const updateConversation = useCallback(async (id: string, patch: Parameters<typeof api.updateConversation>[1]) => {
    try {
      const updated = await api.updateConversation(id, patch);
      setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
      return updated;
    } catch (err: any) {
      setError(err?.message ?? 'Failed to update conversation');
      return null;
    }
  }, []);

  const togglePin = useCallback(async (id: string) => {
    try {
      const current = conversations.find((c) => c.id === id)?.is_pinned ?? false;
      const updated = await api.updateConversation(id, { is_pinned: !current });
      setConversations((prev) => sortConversations(prev.map((c) => (c.id === id ? updated : c))));
    } catch (err: any) {
      setError(err?.message ?? 'Failed to toggle pin');
    }
  }, [conversations]);

  const toggleStar = useCallback(async (id: string) => {
    try {
      const updated = await api.toggleStar(id);
      setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
    } catch (err: any) {
      setError(err?.message ?? 'Failed to update star');
    }
  }, []);

  const toggleArchive = useCallback(async (id: string) => {
    try {
      const updated = await api.toggleArchive(id);
      setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
      if (selectedId === id) setSelectedId(null);
    } catch (err: any) {
      setError(err?.message ?? 'Failed to archive conversation');
    }
  }, [selectedId]);

  const assignLabel = useCallback(async (conversationId: string, label: Label) => {
    try {
      await api.assignLabel(conversationId, label.id);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conversationId
            ? { ...c, labels: [...(c.labels ?? []).filter((l) => l.id !== label.id), label] }
            : c,
        ),
      );
    } catch (err: any) {
      setError(err?.message ?? 'Failed to assign label');
    }
  }, []);

  const removeLabel = useCallback(async (conversationId: string, labelId: string) => {
    try {
      await api.removeLabel(labelId, conversationId);
      setConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? { ...c, labels: (c.labels ?? []).filter((l) => l.id !== labelId) } : c)),
      );
    } catch (err: any) {
      setError(err?.message ?? 'Failed to remove label');
    }
  }, []);

  // Real-time: new messages + conversation updates
  const [typingUsers, setTypingUsers] = useState<Array<{ userId: string; displayName: string; conversationId: string; at: number }>>([]);
  // Coalesced refetch for events about conversations not in the loaded list
  // (brand-new inbound threads): the WS payload is partial (no channel/
  // participant), so a list refetch is the reliable way to surface them.
  const refetchQueuedRef = useRef(false);
  const queueRefetch = useCallback(() => {
    if (refetchQueuedRef.current) return;
    refetchQueuedRef.current = true;
    void fetchConversations().finally(() => { refetchQueuedRef.current = false; });
  }, [fetchConversations]);
  const socketRef = useInboxSocket({
    token,
    enabled: !!token,
    onMessage: (msg) => {
      const preview = (msg.body ?? '').slice(0, 120);
      if (msg.direction === 'inbound') {
        const prefs = readNotificationPrefs();
        if (prefs.newConversation !== false) playNotificationTone(prefs.newMessageTone ?? 'chime');
      }
      const isOpenThread = msg.conversation_id === selectedIdRef.current;
      if (isOpenThread) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          if (msg.direction === 'outbound') {
            // Reconcile our optimistic bubble with the real persisted message.
            const localIdx = prev.findIndex((m) => m.id.startsWith('local-') && m.conversation_id === msg.conversation_id && (m.body ?? '') === (msg.body ?? ''));
            if (localIdx >= 0) return prev.map((m, i) => (i === localIdx ? msg : m));
          }
          return [...prev, msg];
        });
        if (msg.direction === 'inbound') {
          void api.markRead(msg.conversation_id).catch(() => {});
        }
      } else {
        setNotifications((prev) => (prev.some((n) => n.id === msg.id) ? prev : [...prev, msg]));
      }
      // Keep the queue live: update preview/activity, bump unread for
      // inbound, and re-sort (pinned, then most recent first). Unknown ids
      // are brand-new threads — refetch so they appear without a refresh.
      setConversations((prev) => {
        if (!prev.some((c) => c.id === msg.conversation_id)) {
          queueRefetch();
          return prev;
        }
        return sortConversations(prev.map((c) => (c.id === msg.conversation_id
          ? {
              ...c,
              last_message_preview: preview || c.last_message_preview,
              last_message_at: msg.created_at ?? c.last_message_at,
              last_message_direction: msg.direction ?? c.last_message_direction,
              unread_count: msg.direction === 'inbound' && !isOpenThread ? (c.unread_count ?? 0) + 1 : c.unread_count,
            }
          : c)));
      });
    },
    onMessageUpdate: (msg) => {
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, ...msg } : m)));
    },
    onTyping: (typing) => {
      if (typing.userId === currentUserId) return;
      setTypingUsers((prev) => [...prev.filter((u) => u.userId !== typing.userId && Date.now() - u.at < 4000), typing]);
      // prune stale entries
      setTimeout(() => setTypingUsers((prev) => prev.filter((u) => Date.now() - u.at < 4000)), 4200);
    },
    onConversationUpdate: (conv) => {
      setConversations((prev) => {
        if (!prev.some((c) => c.id === conv.id)) {
          queueRefetch();
          return prev;
        }
        return sortConversations(prev.map((c) => (c.id === conv.id ? { ...c, ...conv } : c)));
      });
    },
    onAuthenticated: setCurrentUserId,
  });
  const { connected: socketLive, status: socketStatus, subscribe: socketSubscribe } = socketRef;

  // Subscribe the open conversation: per-thread events (new_message,
  // message_updated, typing) arrive without any account fallback.
  useEffect(() => {
    if (selectedId) socketSubscribe([selectedId]);
  }, [selectedId, socketSubscribe]);

  // Deep-linked conversation (global search) may not be in the current queue
  // page: fetch it directly so the thread can open.
  useEffect(() => {
    if (!selectedId) return;
    if (conversationsRef.current.some((c) => c.id === selectedId)) return;
    let cancelled = false;
    api.getConversation(selectedId)
      .then((res) => {
        if (cancelled || !res?.conversation) return;
        setConversations((prev) => (prev.some((c) => c.id === selectedId) ? prev : [res.conversation, ...prev]));
      })
      .catch(() => { /* missing/forbidden conversation — selection stays empty */ });
    return () => { cancelled = true; };
  }, [selectedId]);

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  // Spaced unread reminder (agent side): a gentle tone every 3 minutes while
  // unread messages are waiting and the tab/window is in the background.
  const totalUnread = useMemo(
    () => conversations.reduce((sum, c) => sum + Math.max(0, Number(c.unread_count ?? 0)), 0),
    [conversations],
  );
  const totalUnreadRef = useRef(0);
  totalUnreadRef.current = totalUnread;
  useEffect(() => {
    try {
      window.dispatchEvent(new CustomEvent('convox:unread-count', { detail: { count: totalUnread } }));
    } catch { /* non-DOM test */ }
  }, [totalUnread]);
  const reminderAtRef = useRef(0);
  useEffect(() => {
    if (totalUnread > 0) {
      if (!reminderAtRef.current) reminderAtRef.current = Date.now();
    } else {
      reminderAtRef.current = 0;
    }
  }, [totalUnread]);
  useEffect(() => {
    if (!token) return;
    const tick = () => {
      if (totalUnreadRef.current <= 0) return;
      const prefs = readNotificationPrefs();
      if (prefs.unreadReminders === false) return;
      const away = typeof document !== 'undefined' && (document.visibilityState === 'hidden' || !document.hasFocus());
      if (!away) {
        reminderAtRef.current = Date.now();
        return;
      }
      if (!reminderAtRef.current) reminderAtRef.current = Date.now();
      if (Date.now() - reminderAtRef.current >= 3 * 60 * 1000) {
        playNotificationTone(prefs.unreadReminderTone ?? 'soft');
        reminderAtRef.current = Date.now();
      }
    };
    const timer = window.setInterval(tick, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') reminderAtRef.current = Date.now();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [token]);

  return {
    conversations,
    loading,
    error,
    labels,
    team,
    selectedId,
    selectedConversation,
    messages,
    messagesLoading,
    filters,
    setFilters,
    selectConversation,
    sendMessage,
    reactToMessage,
    socketSubscribe,
    typingUsers,
    updateConversation,
    toggleStar,
    togglePin,
    toggleArchive,
    assignLabel,
    removeLabel,
    fetchConversations,
    refreshMessages: fetchMessages,
    total,
    hasMore: total > conversations.length,
    loadMoreConversations,
    loadingMore,
    bulkStatus,
    bulkSelectedStatus,
    setMessageNeedsReply,
    loadEarlierMessages,
    departments,
    currentUserId,
    notifications,
    setNotifications,
    clearNotifications: () => setNotifications([]),
    /** WebSocket liveness for the reconnect banner (B-3.2 fit-and-finish). */
    realtimeLive: socketLive,
    realtimeStatus: socketStatus,
  };
}