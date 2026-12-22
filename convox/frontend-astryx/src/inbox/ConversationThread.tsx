// ConvoCX unified inbox — conversation thread + reply composer (CON-845).
// Middle pane: message list with read receipts, plus the reply composer.

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import {
  Button,
  ChatComposer,
  ChatMessage,
  ChatMessageBubble,
  ChatMessageList,
  ChatMessageMetadata,
  EmptyState,
  Selector,
} from '@astryxdesign/core';
import { api } from './api';
import { useAuth } from './auth';
import { uiIcon } from '../brand/uiIcons';
import { AvatarCircle } from '../brand/AvatarCircle';
import { AiSettingsDialog } from './AiSettingsDialog';
import { buildRealtimeKitJoinHtml } from '../widget/joinHtml';
import { approvedTemplates, buildTemplateComponents, substituteTemplateTokens, templateVarCount } from './whatsappTemplates';
import type { Conversation, ConversationStatus, Message, TeamMember } from './types';
import { BusinessContextSummary } from './BusinessContextSummary';
import { BookMeetingDialog } from './BookMeetingDialog';
import { describeIntegrationRecord, formatRecordAmount } from './integrationRecords';
import { attachmentKind, inferContentType } from './fileTypes';
import { platformLabel } from './platformLabels';
import { participantAvatar } from './participant';

function summarizeAppEvent(provider: string, eventType: string | null, payload: string | null): string {
  const rec = describeIntegrationRecord({ provider, event_type: eventType, payload });
  const parts: string[] = [];
  const amount = formatRecordAmount(rec);
  if (amount) parts.push(amount);
  if (rec.items.length > 0) parts.push(rec.items.map((i) => i.name).slice(0, 2).join(', '));
  if (rec.detail) parts.push(rec.detail);
  return `${provider} · ${rec.title}${parts.length ? ` · ${parts.join(' · ')}` : ''}`;
}

function senderOf(m: Message): 'user' | 'assistant' {
  return m.direction === 'outbound' ? 'user' : 'assistant';
}

function messageStatus(m: Message): 'read' | 'delivered' | 'sent' {
  if (m.read_at) return 'read';
  if (m.direction === 'outbound') return 'delivered';
  return 'delivered';
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(d, today)) return 'Today';
  if (sameDay(d, yesterday)) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

function StarIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  );
}

function ArchiveIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="21 8 21 21 3 21 3 8" />
      <rect x="1" y="3" width="22" height="5" />
      <line x1="10" y1="12" x2="14" y2="12" />
    </svg>
  );
}

function CogIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function SparkIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M19 15l.9 2.4L22 18.3l-2.1.9L19 21l-.9-1.8-2.1-.9 2.1-.9L19 15z" />
    </svg>
  );
}

interface ThreadProps {
  conversation: Conversation | null;
  messages: Message[];
  loading: boolean;
  sending: boolean;
  onSend: (body: string, extras?: { attachments?: Array<{ filename: string; contentType: string; dataBase64: string }>; subject?: string; cc?: string; bcc?: string; template?: { name: string; language?: string; components?: Array<Record<string, unknown>> }; replyTo?: { messageId: string; snippet?: string; author?: string; direction?: 'inbound' | 'outbound' } }) => void;
  onBack?: () => void;
  canSend: boolean;
  onToggleStar?: () => void;
  onToggleArchive?: () => void;
  /** Header status dropdown (replaces the static status pill). */
  onStatusChange?: (status: ConversationStatus) => void;
  /** Other agents typing in this conversation (collision detection). */
  typingUsers?: Array<{ userId: string; displayName: string; at: number }>;
  onReact?: (messageId: string, emoji: string | null) => void;
  team?: TeamMember[];
  departments?: Array<{ id: string; name: string }>;
  currentUserId?: string | null;
  onLoadEarlier?: (conversationId: string) => Promise<number>;
  onToggleNeedsReply?: (messageId: string, needed: boolean) => void;
  /** Mobile/tablet: open the customer profile side panel as an overlay. */
  onToggleDetails?: () => void;
  /** Refresh the open thread's messages (after call actions). */
  onRefreshMessages?: () => void;
}


export function ConversationThread({ conversation, messages, loading, sending, onSend, onBack, canSend, onToggleStar, onToggleArchive, onStatusChange, privateNote, onPrivateNoteChange, typingUsers = [], onReact, team = [], departments = [], currentUserId, onLoadEarlier, onToggleNeedsReply, onToggleDetails, onRefreshMessages }: ThreadProps & { privateNote: boolean; onPrivateNoteChange: (v: boolean) => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState('');
  const [, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [summarising, setSummarising] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [attachments, setAttachments] = useState<Array<{ filename: string; contentType: string; dataBase64: string; fileType: string; dataUrl: string }>>([]);
  const [widgetOptions, setWidgetOptions] = useState({ allowAttachments: false, allowScreenShare: false });
  const [appEvents, setAppEvents] = useState<Array<{ id: string; provider: string; event_type: string | null; payload: string | null; created_at: string; record?: Record<string, unknown> }>>([]);
  const [businessOpen, setBusinessOpen] = useState(false);
  const [businessLoading, setBusinessLoading] = useState(false);
  // Folding: day groups can be collapsed individually or all at once.
  const [collapsedDays, setCollapsedDays] = useState<Set<string>>(() => new Set());

  const loadAppEvents = useCallback(async () => {
    if (!conversation?.id) return;
    setBusinessLoading(true);
    try {
      const res = await api.conversationIntegrationEvents(conversation.id);
      setAppEvents(res.events ?? []);
    } catch {
      setAppEvents([]);
    } finally {
      setBusinessLoading(false);
    }
  }, [conversation?.id]);

  useEffect(() => {
    setAppEvents([]);
    setBusinessOpen(false);
    void loadAppEvents();
    // Refresh while the conversation stays open so newly paid/placed orders
    // appear during the session (in addition to the manual refresh button).
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void loadAppEvents(); }, 15000);
    return () => clearInterval(timer);
  }, [loadAppEvents]);
  const [videoJoin, setVideoJoin] = useState<{ meetingId: string; authToken: string } | null>(null);
  const [videoBusy, setVideoBusy] = useState(false);
  const [rtkError, setRtkError] = useState<string | null>(null);
  const [hiddenCallRequests, setHiddenCallRequests] = useState<Set<string>>(() => new Set());
  const [decliningCallRequest, setDecliningCallRequest] = useState(false);
  const incomingCallRequest = [...messages].reverse().find((mm) => {
    const cr = ((mm.metadata ?? {}) as { callRequest?: { callRequestId?: string; requestId?: string; status?: string } }).callRequest;
    const id = cr?.callRequestId ?? cr?.requestId;
    return Boolean(id && cr?.status === 'ringing' && !hiddenCallRequests.has(id));
  });
  const incomingCallRequestId = (() => {
    const cr = ((incomingCallRequest?.metadata ?? {}) as { callRequest?: { callRequestId?: string; requestId?: string } }).callRequest;
    return cr?.callRequestId ?? cr?.requestId ?? null;
  })();

  const startVideoCall = async () => {
    if (!conversation || videoBusy) return;
    setVideoBusy(true);
    setRtkError(null);
    try {
      const res = await api.startConversationVideo(conversation.id);
      setWidgetOptions((prev) => ({ ...prev, allowScreenShare: true }));
      setVideoJoin(res);
      if (incomingCallRequestId) setHiddenCallRequests((prev) => new Set(prev).add(incomingCallRequestId));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not start the video call';
      setRtkError(msg);
      setSuggestError(msg);
    } finally {
      setVideoBusy(false);
    }
  };
  const declineIncomingCall = async () => {
    if (!conversation || !incomingCallRequestId || decliningCallRequest) return;
    setDecliningCallRequest(true);
    setRtkError(null);
    try {
      await api.declineCallRequest(conversation.id);
      setHiddenCallRequests((prev) => new Set(prev).add(incomingCallRequestId));
      onRefreshMessages?.();
    } catch (err: unknown) {
      setRtkError(err instanceof Error ? err.message : 'Could not decline the call request');
    } finally {
      setDecliningCallRequest(false);
    }
  };

  // Agent-activated widget capabilities (website chat only), from conversation metadata.
  useEffect(() => {
    const meta = (conversation?.metadata ?? {}) as { widgetOptions?: { allowAttachments?: unknown; allowScreenShare?: unknown } };
    setWidgetOptions({
      allowAttachments: meta.widgetOptions?.allowAttachments === true,
      allowScreenShare: meta.widgetOptions?.allowScreenShare === true,
    });
  }, [conversation?.id, conversation?.metadata]);

  const toggleWidgetOption = async (key: 'allowAttachments' | 'allowScreenShare') => {
    if (!conversation) return;
    const next = { ...widgetOptions, [key]: !widgetOptions[key] };
    setWidgetOptions(next);
    try {
      const res = await api.setConversationWidgetOptions(conversation.id, { [key]: next[key] });
      setWidgetOptions(res.options);
    } catch (err: unknown) {
      setWidgetOptions(widgetOptions);
      setSuggestError(err instanceof Error ? err.message : 'Could not update widget options');
    }
  };
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [reactionFor, setReactionFor] = useState<string | null>(null);
  const [quote, setQuote] = useState<{ id: string; snippet: string; author: string; direction: 'inbound' | 'outbound' } | null>(null);
  const [subject, setSubject] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [earlierExhausted, setEarlierExhausted] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [templates, setTemplates] = useState<Array<{ name: string; language?: string; status?: string; components?: Array<Record<string, unknown>> }>>([]);
  const [templateVars, setTemplateVars] = useState<Record<number, string>>({});
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [canned, setCanned] = useState<Array<{ id: string; name: string; body: string }>>([]);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length, conversation?.id]);

  // WhatsApp templates load when a WhatsApp thread opens.
  useEffect(() => {
    if (conversation?.channel_platform === 'whatsapp' && conversation.channel_id) {
      api.listWhatsAppTemplates(conversation.channel_id)
        .then((r) => setTemplates(approvedTemplates((r.templates ?? []) as Array<{ name: string; language?: string; status?: string; components?: Array<Record<string, unknown>> }>)))
        .catch(() => setTemplates([]));
    } else {
      setTemplates([]);
    }
  }, [conversation?.id, conversation?.channel_platform, conversation?.channel_id]);

  // Canned responses (Chatwoot '/'-triggered CannedResponse picker).
  useEffect(() => {
    api.listTemplates().then((r) => setCanned(r.templates.map((tpl) => ({ id: tpl.id, name: tpl.name, body: tpl.body }))))
      .catch(() => setCanned([]));
  }, []);

  // Reset composer + AI state when the conversation changes.
  useEffect(() => {
    setDraft('');
    setSuggestError(null);
    setSummary(null);
    setSummaryError(null);
    setSummaryOpen(false);
    setAttachments([]);
    setEmojiOpen(false);
    setQuote(null);
    setSubject('');
    setCc('');
    setBcc('');
    setTemplateName('');
    setTemplateVars({});
    setTemplatesOpen(false);
    setEarlierExhausted(false);
    setCollapsedDays(new Set());
    // Email: prefill the subject with the ongoing conversation's subject
    // (still editable — Chatwoot reply parity).
    setSubject(
      conversation?.channel_platform === 'email'
        ? (conversation.subject ?? '').replace(/^(Re:\s*)+/i, '')
        : '',
    );
  }, [conversation?.id]);

  // ── Composer helpers (Chatwoot rich-text parity) ────────────────────
  const { user: authUser } = useAuth();
  const lastTypingRef = useRef(0);
  const notifyTyping = useCallback(() => {
    if (!conversation) return;
    // Throttle: one event per 3s per thread (was one POST per keystroke).
    const now = Date.now();
    if (now - lastTypingRef.current < 3000) return;
    lastTypingRef.current = now;
    const name = authUser?.displayName || authUser?.email || 'Agent';
    api.sendTyping(conversation.id, name).catch(() => {});
  }, [conversation, authUser]);

  const cannedMatches = draft.startsWith('/') && !privateNote
    ? canned.filter((c) => `/${c.name}`.toLowerCase().startsWith(draft.split(' ')[0].toLowerCase()) || c.name.toLowerCase().startsWith(draft.slice(1).toLowerCase())).slice(0, 6)
    : [];

  // Macro replies arrive from the contact panel (window event) — drop the
  // composed reply into the composer draft instead of discarding it.
  useEffect(() => {
    const onMacro = (ev: Event) => {
      const body = (ev as CustomEvent<{ body?: string }>).detail?.body;
      if (!body) return;
      setDraft((prev) => (prev.trim() ? `${prev}\n${body}` : body));
      requestAnimationFrame(() => taRef.current?.focus());
    };
    window.addEventListener('ccx:macro-reply', onMacro);
    return () => window.removeEventListener('ccx:macro-reply', onMacro);
  }, []);

  const taSelection = () => {
    const ta = taRef.current;
    if (!ta) return { start: draft.length, end: draft.length };
    return { start: ta.selectionStart ?? draft.length, end: ta.selectionEnd ?? draft.length };
  };

  const setDraftWithFocus = (value: string, selStart: number, selEnd: number) => {
    setDraft(value);
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(selStart, selEnd);
      }
    });
  };

  const wrapSelection = (before: string, after = before, placeholder = '') => {
    const { start, end } = taSelection();
    const sel = draft.slice(start, end) || placeholder;
    const value = `${draft.slice(0, start)}${before}${sel}${after}${draft.slice(end)}`;
    setDraftWithFocus(value, start + before.length, start + before.length + sel.length);
  };

  const prefixLines = (prefix: string) => {
    const { start, end } = taSelection();
    const block = draft.slice(start, end) || draft; // no selection → whole draft
    const offset = draft.slice(0, start).length - (draft.slice(start, end) ? 0 : start);
    void offset;
    const lines = block.split('\n').map((l) => (l.startsWith(prefix) ? l : `${prefix}${l}`)).join('\n');
    const value = draft.slice(start, end) !== ''
      ? `${draft.slice(0, start)}${lines}${draft.slice(end)}`
      : `${draft}${draft && !draft.endsWith('\n') ? '\n' : ''}${lines}`;
    setDraftWithFocus(value, start, start + lines.length);
  };

  const insertAtCursor = (text: string) => {
    const { start, end } = taSelection();
    const value = `${draft.slice(0, start)}${text}${draft.slice(end)}`;
    setDraftWithFocus(value, start + text.length, start + text.length);
  };

  // Private-note @mention autocomplete: trailing @query in the draft.
  const mentionMatch = privateNote ? draft.match(/(?:^|\s)@([\p{L}0-9_.-]*)$/u) : null;
  const mentionQuery = mentionMatch?.[1]?.toLowerCase() ?? null;
  const mentionSuggestions = mentionQuery === null ? [] : [
    ...team.map((m) => ({ kind: 'user' as const, id: m.id, name: m.displayName })),
    ...departments.map((d) => ({ kind: 'team' as const, id: d.id, name: d.name })),
  ].filter((s) => s.name.toLowerCase().includes(mentionQuery)).slice(0, 6);
  const insertMention = (name: string) => {
    setDraft((d) => d.replace(/@[\p{L}0-9_.-]*$/u, `@${name} `));
  };
  const mentionNames = [...team.map((m) => m.displayName), ...departments.map((d) => d.name)]
    .sort((a, b) => b.length - a.length);
  const renderNoteBody = (body: string) => {
    if (mentionNames.length === 0) return body;
    const pattern = new RegExp(`@(${mentionNames.map((n) => n.replace(/[.*+?^${'{}'}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
    const parts = body.split(pattern);
    return parts.map((part, i) => {
      const isName = mentionNames.some((n) => n.toLowerCase() === part.toLowerCase());
      return isName ? <span key={i} className="ccx-msg__mention">@{part}</span> : <Fragment key={i}>{part}</Fragment>;
    });
  };

  const [callBusy, setCallBusy] = useState(false);
  const [bookMeetingOpen, setBookMeetingOpen] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [callOverrides, setCallOverrides] = useState<Record<string, { status?: string; muted?: boolean }>>({});
  const [callStartedAt, setCallStartedAt] = useState<Record<string, number>>({});
  const [, setCallTick] = useState(0);
  const startCall = async () => {
    if (!conversation?.channel_id || callBusy) return;
    const pd = (conversation.participant_data ?? {}) as Record<string, unknown>;
    const to = String(pd.phone ?? pd.external_id ?? pd.providerId ?? '').replace(/^whatsapp:/, '');
    if (!to) { setCallError('No WhatsApp number is linked to this conversation yet.'); return; }
    setCallBusy(true);
    setCallError(null);
    try {
      const res = await api.initiateWhatsAppCall(conversation.channel_id, { to, conversationId: conversation.id });
      if (res.callId) {
        setCallStartedAt((prev) => ({ ...prev, [res.callId as string]: Date.now() }));
        setCallOverrides((prev) => ({ ...prev, [res.callId as string]: { ...(prev[res.callId as string] ?? {}), status: 'initiating' } }));
      }
      onRefreshMessages?.();
    } catch (err: unknown) {
      setCallError(err instanceof Error ? err.message : 'Could not start the WhatsApp call');
    } finally {
      setCallBusy(false);
    }
  };
  const actOnCall = async (callId: string, action: 'answer' | 'reject' | 'mute' | 'unmute' | 'terminate') => {
    if (!conversation?.channel_id || callBusy) return;
    setCallBusy(true);
    setCallError(null);
    try {
      await api.whatsappCallAction(conversation.channel_id, { callId, action });
      if (action === 'answer') setCallStartedAt((prev) => (prev[callId] ? prev : { ...prev, [callId]: Date.now() }));
      setCallOverrides((prev) => {
        const cur = prev[callId] ?? {};
        if (action === 'mute') return { ...prev, [callId]: { ...cur, muted: true } };
        if (action === 'unmute') return { ...prev, [callId]: { ...cur, muted: false } };
        const nextStatus = action === 'answer' ? 'ongoing' : action === 'reject' ? 'rejected' : action === 'terminate' ? 'ended' : cur.status;
        return { ...prev, [callId]: { ...cur, status: nextStatus } };
      });
      onRefreshMessages?.();
    } catch (err: unknown) {
      setCallError(err instanceof Error ? err.message : 'Call action failed');
    } finally {
      setCallBusy(false);
    }
  };
  const callMetaOf = (mm: Message) => ((mm.metadata ?? {}) as { call?: { callId?: string | null; status?: string; direction?: string; from?: string } }).call;
  const latestCallMessage = [...messages].reverse().find((mm) => {
    const c = callMetaOf(mm);
    return Boolean(c && c.callId);
  });
  const latestCallMeta = latestCallMessage ? callMetaOf(latestCallMessage) : null;
  const latestCallId = latestCallMeta?.callId ?? null;
  const latestCallStatus = latestCallId ? (callOverrides[latestCallId]?.status ?? latestCallMeta?.status ?? '') : '';
  const callActive = Boolean(latestCallId && !['ended', 'rejected', 'failed', 'terminated'].includes(latestCallStatus));
  const incomingRingCallId = callActive && latestCallStatus === 'ringing' && latestCallMessage?.direction === 'inbound' ? latestCallId : null;
  const activeCallId = callActive && !incomingRingCallId ? latestCallId : null;
  const callMuted = activeCallId ? Boolean(callOverrides[activeCallId]?.muted) : false;
  const callStatusLabel = latestCallStatus === 'initiating'
    ? 'Calling via WhatsApp…'
    : latestCallStatus === 'ringing'
      ? (activeCallId ? 'Ringing…' : 'Incoming call')
      : latestCallStatus === 'ongoing'
        ? (callMuted ? 'Ongoing · muted' : 'Ongoing')
        : latestCallStatus === 'answer'
          ? 'Connected'
          : 'Connecting…';
  const activeCallStartedTs = activeCallId
    ? (callStartedAt[activeCallId] ?? (latestCallMessage ? new Date(latestCallMessage.created_at).getTime() : Date.now()))
    : 0;
  const activeCallSeconds = activeCallId ? Math.max(0, Math.floor((Date.now() - activeCallStartedTs) / 1000)) : 0;
  const activeCallTimer = `${String(Math.floor(activeCallSeconds / 60)).padStart(2, '0')}:${String(activeCallSeconds % 60).padStart(2, '0')}`;
  useEffect(() => {
    if (!activeCallId) return;
    const timer = window.setInterval(() => setCallTick((t) => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, [activeCallId]);
  const waWindow = conversation?.channel_platform === 'whatsapp' ? (conversation.wa_window ?? null) : null;
  const waClosed = !!waWindow && !waWindow.within24h;
  const selectedTemplate = templates.find((x) => x.name === templateName) ?? null;
  const selectedVarCount = templateVarCount(selectedTemplate);

  const submit = () => {
    const isEmail = conversation?.channel_platform === 'email';
    const isWhatsApp = conversation?.channel_platform === 'whatsapp';
    if (!draft.trim() && attachments.length === 0 && !(isWhatsApp && templateName)) return;
    if (isWhatsApp && waClosed && !templateName) return;
    onSend(
      draft.trim(),
      {
        ...(attachments.length
          ? { attachments: attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, dataBase64: a.dataBase64 })) }
          : {}),
        ...(isEmail && subject.trim() ? { subject: subject.trim() } : {}),
        ...(isEmail && cc.trim() ? { cc: cc.trim() } : {}),
        ...(isEmail && bcc.trim() ? { bcc: bcc.trim() } : {}),
        ...(isWhatsApp && templateName ? { template: { name: templateName, language: selectedTemplate?.language || 'en_US', components: buildTemplateComponents(selectedTemplate, templateVars) } } : {}),
        ...(quote ? { replyTo: { messageId: quote.id, snippet: quote.snippet, author: quote.author, direction: quote.direction } } : {}),
      },
    );
    setDraft('');
    setAttachments([]);
    setEmojiOpen(false);
    setQuote(null);
    setTemplateName('');
    setTemplateVars({});
  };

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    Array.from(files).slice(0, 5).forEach((file) => {
      // Browsers can omit File.type for HEIC/MOV/AVI (drag/drop, mobile
      // pickers); infer from the filename so previews/providers classify it.
      const contentType = inferContentType(file.name, file.type);
      const fileType = attachmentKind(contentType);
      const reader = new FileReader();
      reader.onload = () => {
        const raw = String(reader.result ?? '');
        const base64 = raw.split(',')[1] ?? '';
        setAttachments((prev) => [...prev, {
          filename: file.name,
          contentType,
          dataBase64: base64,
          fileType,
          dataUrl: `data:${contentType};base64,${base64}`,
        }]);
      };
      reader.readAsDataURL(file);
    });
  };

  const toggleRecording = async () => {
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => chunksRef.current.push(e.data);
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result ?? '');
          setAttachments((prev) => [...prev, {
            filename: `voice-note-${Date.now()}.webm`,
            contentType: blob.type || 'audio/webm',
            dataBase64: dataUrl.split(',')[1] ?? '',
            fileType: 'audio',
            dataUrl,
          }]);
        };
        reader.readAsDataURL(blob);
        stream.getTracks().forEach((tr) => tr.stop());
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
    } catch {
      // mic denied — no-op (composer stays usable)
    }
  };

  const suggestReply = async () => {
    if (!conversation) return;
    setSuggesting(true);
    setSuggestError(null);
    try {
      const { suggestions, source } = await api.aiSuggest(conversation.id);
      if ((suggestions ?? []).length > 0) {
        setDraft(suggestions[0]);
        if (source === 'rules') setSuggestError('AI service not configured — suggestion from your saved templates.');
      } else {
        setSuggestError('No suggestion available for this conversation yet.');
      }
    } catch (err: unknown) {
      setSuggestError(err instanceof Error ? err.message : 'Suggestion failed');
    } finally {
      setSuggesting(false);
    }
  };

  const summarise = async () => {
    if (!conversation) return;
    setSummarising(true);
    setSummaryError(null);
    setSummaryOpen(true);
    try {
      const { summary: text } = await api.aiSummarise(conversation.id);
      setSummary(text ?? '');
    } catch (err: unknown) {
      setSummaryError(err instanceof Error ? err.message : 'Summarisation failed');
      setSummary(null);
    } finally {
      setSummarising(false);
    }
  };

  const messageDays = Array.from(new Set(messages.map((m) => dayLabel(m.created_at))));
  const toggleDay = (day: string) => {
    setCollapsedDays((prev) => {
      const next = new Set(prev);
      if (next.has(day)) next.delete(day); else next.add(day);
      return next;
    });
  };
  const collapseAllDays = () => setCollapsedDays(new Set(messageDays));
  const expandAllDays = () => setCollapsedDays(new Set());

  if (!conversation) {
    return (
      <div className="ccx-inbox__thread" data-testid="inbox-thread">
        <div className="ccx-thread__empty">
          <EmptyState title="Select a conversation" description="Choose a conversation from the queue to view the thread and reply." />
        </div>
      </div>
    );
  }

  const participant = (conversation.participant_data ?? {}) as { name?: string; email?: string; phone?: string };
  const rawDisplayName = participant.name || participant.email || conversation.subject || 'Conversation';
  const displayName = conversation.channel_platform === 'website' && rawDisplayName !== 'Website visitor'
    ? `Website (${rawDisplayName})`
    : rawDisplayName;

  return (
    <div className="ccx-inbox__thread" data-testid="inbox-thread">
      <div className="ccx-thread__head">
        <div className="ccx-thread__identity">
          {onBack && (
            <span className="ccx-thread__back">
              <button
                type="button"
                className="ccx-thread__back-btn"
                onClick={onBack}
                aria-label="Back to inbox"
                title="Back to inbox"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M15 18l-6-6 6-6" />
                </svg>
                <span className="ccx-thread__back-label">Back to inbox</span>
              </button>
            </span>
          )}
          <AvatarCircle name={displayName} size={36} tone="customer" src={participantAvatar(conversation)} />
          <div className="ccx-thread__who">
            <div className="ccx-thread__name" title={displayName}>{displayName}</div>
            <div className="ccx-thread__meta">
              {typingUsers.length > 0 && (
                <span className="ccx-thread__typing" data-testid="thread-typing">
                  {typingUsers.map((u) => u.displayName.split(' ')[0]).join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing…
                </span>
              )}
              {onStatusChange ? (
                <Selector
                  label="Status"
                  isLabelHidden
                  value={conversation.status}
                  onChange={(v) => onStatusChange(v as ConversationStatus)}
                  options={[
                    { value: 'open', label: 'Open' },
                    { value: 'pending', label: 'Pending' },
                    { value: 'resolved', label: 'Resolved' },
                  ]}
                  size="sm"
                  data-testid="thread-status-selector"
                />
              ) : (
                <span className={`ccx-status ccx-status--${conversation.status}`}>{conversation.status}</span>
              )}
              {conversation.channel_platform && (
                <span className="ccx-thread__chip" title={conversation.channel_name || undefined}>{platformLabel(conversation.channel_platform)}</span>
              )}
              {(conversation.unread_count ?? 0) > 0 && <span className="ccx-thread__chip ccx-thread__chip--unread">{conversation.unread_count} unread</span>}
            </div>
          </div>
          {onToggleDetails && (
            <Button
              label="Profile"
              variant="ghost"
              size="sm"
              icon={uiIcon('user', 17)}
              onClick={onToggleDetails}
              className="ccx-thread__profile-btn"
              data-testid="thread-profile-toggle"
            />
          )}
        </div>
        <div className="ccx-thread__toolbar" data-testid="thread-toolbar">
          <Button
            label={`Business context${appEvents.length ? ` (${appEvents.length})` : ''}`}
            variant={appEvents.length ? 'primary' : 'ghost'}
            size="sm"
            icon={uiIcon('building', 15)}
            onClick={() => { setBusinessOpen(true); void loadAppEvents(); }}
            data-testid="thread-business-context"
          />
          {conversation?.channel_platform === 'website' && (
            <>
              <Button
                label={widgetOptions.allowAttachments ? 'Customer attachments enabled' : 'Allow customer attachments'}
                isIconOnly
                variant={widgetOptions.allowAttachments ? 'primary' : 'ghost'}
                size="sm"
                icon={uiIcon('paperclip', 16)}
                onClick={() => void toggleWidgetOption('allowAttachments')}
                data-testid="thread-widget-attach-toggle"
                aria-pressed={widgetOptions.allowAttachments}
              />
              <Button
                label={widgetOptions.allowScreenShare ? 'Screen sharing on' : 'Allow screen sharing'}
                variant={widgetOptions.allowScreenShare ? 'primary' : 'ghost'}
                size="sm"
                onClick={() => void toggleWidgetOption('allowScreenShare')}
                data-testid="thread-widget-screenshare-toggle"
                aria-pressed={widgetOptions.allowScreenShare}
              />
              <Button
                label={videoBusy ? 'Starting…' : 'RealtimeKit call'}
                variant="ghost"
                size="sm"
                isDisabled={videoBusy}
                onClick={() => void startVideoCall()}
                data-testid="thread-video-call"
              />
            </>
          )}
          {conversation?.channel_platform === 'whatsapp' && conversation.channel_id && (
            <Button
              label={callBusy ? 'Calling…' : 'WhatsApp call'}
              variant="ghost"
              size="sm"
              icon={uiIcon('phone', 15)}
              isDisabled={callBusy || Boolean(callActive)}
              onClick={() => void startCall()}
              data-testid="thread-call"
            />
          )}
          {conversation && (
            <Button
              label="Book meeting"
              variant="ghost"
              size="sm"
              icon={uiIcon('phone', 15)}
              onClick={() => setBookMeetingOpen(true)}
              data-testid="thread-book-meeting"
            />
          )}
          <div className="ccx-thread__actions">
            <Button
              label={summarising ? 'Summarising…' : 'Summarise conversation'}
              isIconOnly
              variant={summary ? 'primary' : 'ghost'}
              size="sm"
              icon={<SparkIcon />}
              onClick={() => void summarise()}
              data-testid="thread-summarise"
            />
            <Button
              label="AI settings"
              isIconOnly
              variant="ghost"
              size="sm"
              icon={<CogIcon />}
              onClick={() => setAiSettingsOpen(true)}
              data-testid="thread-ai-settings"
            />
            {onToggleStar && (
              <Button
                label={conversation.is_starred ? 'Unstar conversation' : 'Star conversation'}
                icon={<StarIcon />}
                isIconOnly
                variant={conversation.is_starred ? 'primary' : 'ghost'}
                size="sm"
                onClick={onToggleStar}
                data-testid="thread-star"
                aria-pressed={conversation.is_starred}
              />
            )}
            {onToggleArchive && (
              <Button
                label={conversation.is_archived ? 'Unarchive conversation' : 'Archive conversation'}
                icon={<ArchiveIcon />}
                isIconOnly
                variant="ghost"
                size="sm"
                onClick={onToggleArchive}
                data-testid="thread-archive"
                aria-pressed={conversation.is_archived}
              />
            )}
          </div>
        </div>
      </div>

      {appEvents.length > 0 && (
        <button
          type="button"
          className="ccx-thread__context-strip"
          onClick={() => { setBusinessOpen(true); void loadAppEvents(); }}
          data-testid="thread-business-strip"
          style={{
            display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left',
            border: 'none', borderBottom: '1px solid var(--color-border-default, #e5e7eb)',
            background: 'var(--color-background-subtle, #f7f7fb)', padding: '6px 14px', cursor: 'pointer',
            fontSize: 12,
          }}
        >
          <span style={{ fontWeight: 700 }}>App activity</span>
          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {summarizeAppEvent(appEvents[0].provider, appEvents[0].event_type, appEvents[0].payload)}
          </span>
          <span>{new Date(appEvents[0].created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </button>
      )}
      {businessOpen && (
        <div className="ccx-bctx-drawer" data-testid="thread-business-panel">
          <div className="ccx-bctx-drawer__panel">
            <div className="ccx-bctx-drawer__head">
              <div>
                <strong>Business context</strong>
                <span>Orders, payments, CRM deals &amp; lead forms</span>
              </div>
              <span className="ccx-bctx-drawer__actions">
                <Button label="Refresh" variant="ghost" size="sm" onClick={() => void loadAppEvents()} data-testid="thread-business-refresh" />
                <Button label="Close" variant="ghost" size="sm" onClick={() => setBusinessOpen(false)} data-testid="thread-business-close" />
              </span>
            </div>
            <p className="ccx-channels__cred-desc">
              Live app records automatically matched to this customer’s CRM contact by email/phone across Shopify,
              WooCommerce, Paystack, Stripe, Zoho CRM, lead forms (Facebook, LinkedIn, Google Ads, TikTok) and other connected apps.
            </p>
            {businessLoading && appEvents.length === 0 ? (
              <div className="ccx-channels__state">Loading app activity…</div>
            ) : appEvents.length === 0 ? (
              <div className="ccx-channels__state" data-testid="thread-business-empty">No orders, products, payments, deals or leads linked to this customer yet.</div>
            ) : (
              <BusinessContextSummary events={appEvents} eventTestId="thread-business-event" />
            )}
          </div>
        </div>
      )}
      {summaryOpen && (
        <div className="ccx-thread__summary" data-testid="thread-summary-panel">
          <div className="ccx-thread__summary-head">
            <span className="ccx-thread__summary-title">AI summary</span>
            <button
              type="button"
              className="ccx-thread__summary-close"
              onClick={() => setSummaryOpen(false)}
              aria-label="Close summary"
            >
              ×
            </button>
          </div>
          {summarising ? (
            <p className="ccx-thread__summary-text">Summarising conversation…</p>
          ) : summaryError ? (
            <p className="ccx-thread__summary-text ccx-thread__summary-text--error">{summaryError}</p>
          ) : (
            <p className="ccx-thread__summary-text">{summary}</p>
          )}
        </div>
      )}

      <div className="ccx-thread__body" ref={listRef} data-testid="inbox-thread-messages">
        {loading && messages.length === 0 && (
          <div className="ccx-thread__state">Loading messages…</div>
        )}

        {!loading && messages.length === 0 && (
          <EmptyState title="No messages yet" description="This conversation has no messages. Start the conversation below." />
        )}

        {!loading && messages.length > 0 && (
          <>
          {onLoadEarlier && !earlierExhausted && messages.length >= 50 && (
            <div className="ccx-thread__earlier">
              <Button
                label={loadingEarlier ? 'Loading…' : 'Load earlier messages'}
                variant="ghost"
                size="sm"
                isDisabled={loadingEarlier}
                onClick={() => {
                  if (!conversation) return;
                  setLoadingEarlier(true);
                  void onLoadEarlier(conversation.id)
                    .then((added) => { if (added < 50) setEarlierExhausted(true); })
                    .catch(() => setEarlierExhausted(true))
                    .finally(() => setLoadingEarlier(false));
                }}
                data-testid="thread-load-earlier"
              />
            </div>
          )}
          {messageDays.length > 0 && (
            <div className="ccx-thread__fold-bar" data-testid="thread-fold-bar">
              <span className="ccx-thread__fold-label">{messageDays.length} day{messageDays.length === 1 ? '' : 's'} · {messages.length} message{messages.length === 1 ? '' : 's'}</span>
              {collapsedDays.size > 0 ? (
                <Button label="Expand all" variant="ghost" size="sm" onClick={expandAllDays} data-testid="thread-expand-all" />
              ) : (
                <Button label="Collapse all days" variant="ghost" size="sm" onClick={collapseAllDays} data-testid="thread-collapse-all" />
              )}
            </div>
          )}
          <ChatMessageList gap={2} density="compact">
            {messages.map((m, i) => {
              const sender = senderOf(m);
              const senderInfo = (m.sender_data ?? {}) as { name?: string; type?: string };
              const prev = messages[i - 1];
              const day = dayLabel(m.created_at);
              const isNewDay = !prev || dayLabel(prev.created_at) !== day;
              const isCollapsed = collapsedDays.has(day);
              if (!isNewDay && isCollapsed) return null;
              const dayCount = messages.filter((x) => dayLabel(x.created_at) === day).length;
              return (
                <Fragment key={m.id}>
                  {isNewDay && (
                    <button
                      type="button"
                      className={`ccx-thread__day ccx-thread__day-toggle${isCollapsed ? ' is-collapsed' : ''}`}
                      onClick={() => toggleDay(day)}
                      aria-expanded={!isCollapsed}
                      title={isCollapsed ? `Expand ${day}` : `Collapse ${day}`}
                      data-testid={`thread-day-toggle-${day}`}
                    >
                      <span className="ccx-thread__day-chevron" aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
                      <span>{day}</span>
                      <span className="ccx-thread__day-count">{dayCount} message{dayCount === 1 ? '' : 's'}</span>
                    </button>
                  )}
                  {!isCollapsed && <ChatMessage
                    sender={sender}
                    avatar={<AvatarCircle
                      tone={m.direction === 'outbound' ? 'agent' : 'customer'}
                      name={m.direction === 'outbound'
                        ? (senderInfo.name && senderInfo.name !== 'You' ? senderInfo.name : 'Agent')
                        : (senderInfo.name && !/^\d+$/.test(senderInfo.name) && senderInfo.name.length < 40 ? senderInfo.name : displayName)}
                      src={(senderInfo as { avatarUrl?: string; avatar_url?: string }).avatarUrl ?? (senderInfo as { avatar_url?: string }).avatar_url}
                    />}
                  >
                    {/* AllPost MessageCard treatment (verified 2026-12-07):
                        inbound = ghost row (avatar + name + text, no panel);
                        outbound = square primary-50 wash panel, full column
                        width. Keeps core components; styling via ccx classes
                        so Astryx upgrades can't silently regress it. */}
                    <ChatMessageBubble
                      variant={m.direction === 'outbound' ? 'filled' : 'ghost'}
                      className={`${m.direction === 'outbound' ? 'ccx-msg-outbound' : 'ccx-msg-inbound'}${m.is_private ? ' ccx-msg-private' : ''}`}
                      width={m.direction === 'outbound' ? '100%' : undefined}
                      metadata={
                        <ChatMessageMetadata
                          timestamp={formatTime(m.created_at)}
                          status={messageStatus(m)}
                        />
                      }
                    >
                      {(() => {
                        const meta = (m.metadata ?? {}) as { meta?: { replyTo?: { mid: string; snippet: string | null }; reaction?: string }; replyTo?: { mid?: string | null; snippet?: string | null; author?: string; messageId?: string }; agentReaction?: string | null; attachments?: Array<{ fileType: string; dataUrl: string; name?: string; fileSize?: number }> };
                        const quoted = meta.replyTo ?? meta.meta?.replyTo;
                        const reactions = [meta.meta?.reaction, meta.agentReaction].filter(Boolean) as string[];
                        return (
                          <>
                            {quoted && (
                              <div className="ccx-msg__quoted" data-testid={`msg-quote-${m.id}`}>
                                <span className="ccx-msg__quoted-bar" />
                                <span className="ccx-msg__quoted-text">{'author' in quoted && quoted.author ? `${quoted.author}: ` : ''}{quoted.snippet ?? quoted.mid ?? 'Quoted message'}</span>
                              </div>
                            )}
                            {m.is_private && (
                              <span className="ccx-msg__note-caption">
                                {uiIcon('lock', 11)}
                                <span>Private note{senderInfo.name ? ` · ${senderInfo.name}` : ''}{(() => {
                                  const ids = ((m.metadata ?? {}) as { mentionedUserIds?: string[] }).mentionedUserIds ?? [];
                                  return currentUserId && ids.includes(currentUserId) ? ' · Mentions you' : '';
                                })()}</span>
                              </span>
                            )}
                            <div className="ccx-msg__body">
                              {m.is_private ? renderNoteBody(m.body || '') : (m.body || '')}
                            </div>
                            {(meta.attachments ?? []).length ? (
                              <div className="ccx-msg__attachments">
                                {(meta.attachments ?? []).map((a, i) => (
                                  a.fileType === 'image'
                                    ? <img key={i} className="ccx-msg__attachment-img" src={a.dataUrl} alt={a.name ?? 'attachment'} />
                                    : a.fileType === 'audio'
                                      ? <audio key={i} className="ccx-msg__attachment-audio" controls src={a.dataUrl} />
                                      : <a key={i} className="ccx-msg__attachment-file" href={a.dataUrl} download={a.name}>{uiIcon('paperclip', 13)}{a.name ?? 'attachment'}</a>
                                ))}
                              </div>
                            ) : null}
                            {reactions.length > 0 && (
                              <span className="ccx-msg__reactions" data-testid={`msg-reactions-${m.id}`}>
                                {reactions.map((r, i) => <span key={i} className="ccx-msg__reaction-chip">{r}</span>)}
                              </span>
                            )}
                    {/* Agent reaction (Chatwoot parity): hover picker reacts on
                        the provider too (Messenger reaction API). */}
                    {!m.is_private && m.direction === 'inbound' && onToggleNeedsReply && (
                              <span className="ccx-msg__needsreply-wrap">
                        <button
                          type="button"
                          className="ccx-msg__needsreply-btn"
                          title={((m.metadata ?? {}) as { no_reply_needed?: boolean }).no_reply_needed ? 'This message is marked no-reply-needed — click to mark needs reply again' : 'Mark as no reply needed'}
                          aria-label="Toggle needs reply"
                          onClick={() => onToggleNeedsReply(m.id, !!((m.metadata ?? {}) as { no_reply_needed?: boolean }).no_reply_needed)}
                          data-testid={`msg-needsreply-${m.id}`}
                        >
                          {((m.metadata ?? {}) as { no_reply_needed?: boolean }).no_reply_needed ? '↩ Needs reply' : '✓ No reply needed'}
                        </button>
                              </span>
                            )}
                    {!m.is_private && (
                              <span className="ccx-msg__quote-wrap">
                        <button
                          type="button"
                          className="ccx-msg__quote-btn"
                          title="Quote this message"
                          aria-label={`Quote message ${m.id}`}
                          onClick={() => {
                            const author = m.direction === 'outbound'
                              ? (senderInfo.name && senderInfo.name !== 'You' ? senderInfo.name : 'Agent')
                              : (senderInfo.name && !/^\d+$/.test(senderInfo.name) && senderInfo.name.length < 40 ? senderInfo.name : displayName);
                            setQuote({
                              id: m.id,
                              snippet: (m.body ?? (meta.attachments?.length ? 'Attachment' : '')).slice(0, 240),
                              author,
                              direction: m.direction,
                            });
                            setReactionFor(null);
                            requestAnimationFrame(() => taRef.current?.focus());
                          }}
                          data-testid={`msg-quote-btn-${m.id}`}
                        >
                          {uiIcon('quote', 12)}
                        </button>
                              </span>
                    )}
                    {!m.is_private && onReact && (
                              <span className="ccx-msg__react-wrap">
                      <button
                        type="button"
                        className="ccx-msg__react-btn"
                        title="React"
                        aria-label={`React to message ${m.id}`}
                        onClick={() => setReactionFor(reactionFor === m.id ? null : m.id)}
                        data-testid={`msg-react-btn-${m.id}`}
                      >
                        ☺
                      </button>
                      {reactionFor === m.id && (
                        <span className="ccx-msg__react-pop" data-testid={`msg-react-pop-${m.id}`}>
                          {['👍', '❤️', '😂', '😮', '😢', '🙏'].map((e) => (
                            <button
                              key={e}
                              type="button"
                              className={meta.agentReaction === e ? 'is-active' : undefined}
                            title={meta.agentReaction === e ? 'Click again to remove your reaction' : 'React'}
                            onClick={() => { onReact?.(m.id, meta.agentReaction === e ? null : e); setReactionFor(null); }}
                              data-testid={`msg-react-${m.id}-${e}`}
                            >
                              {e}
                            </button>
                          ))}
                                </span>
                              )}
                              </span>
                            )}
                          </>
                        );
                      })()}
                    </ChatMessageBubble>
                  </ChatMessage>}
                </Fragment>
              );
            })}
          </ChatMessageList>
          </>
        )}
      </div>

      <div className="ccx-thread__composer" data-testid="inbox-composer">
        <div className="ccx-thread__tabs" role="tablist" aria-label="Reply mode">
          <button
            type="button"
            role="tab"
            aria-selected={!privateNote}
            className={!privateNote ? 'is-active' : ''}
            onClick={() => onPrivateNoteChange(false)}
            data-testid="composer-tab-reply"
          >
            Reply
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={privateNote}
            className={privateNote ? 'is-active is-private' : 'is-private'}
            onClick={() => onPrivateNoteChange(true)}
            data-testid="composer-tab-note"
          >
            Private note
          </button>
        </div>
        {conversation?.channel_platform === 'email' && !privateNote && (
          <div className="ccx-composer__email-fields" data-testid="composer-email-fields">
            <input className="ccx-composer__field" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="composer-subject" />
            <div className="ccx-composer__email-row">
              <input className="ccx-composer__field" placeholder="Cc" value={cc} onChange={(e) => setCc(e.target.value)} data-testid="composer-cc" />
              <input className="ccx-composer__field" placeholder="Bcc" value={bcc} onChange={(e) => setBcc(e.target.value)} data-testid="composer-bcc" />
            </div>
          </div>
        )}
        {incomingCallRequest && incomingCallRequestId && (
          <div className="ccx-rtk-incoming" data-testid="thread-incoming-rtk-call">
            <span className="ccx-rtk-incoming__icon" aria-hidden="true">{uiIcon('phone', 18)}</span>
            <div className="ccx-rtk-incoming__who">
              <strong>{displayName}</strong>
              <span>Incoming RealtimeKit call request — voice, video &amp; screen sharing</span>
            </div>
            <div className="ccx-rtk-incoming__actions">
              <Button label={videoBusy ? 'Joining…' : 'Answer call'} variant="primary" size="sm" isDisabled={videoBusy} onClick={() => void startVideoCall()} data-testid="thread-rtk-answer" />
              <Button label={decliningCallRequest ? 'Declining…' : 'Decline'} variant="ghost" size="sm" isDisabled={decliningCallRequest} onClick={() => void declineIncomingCall()} data-testid="thread-rtk-decline" />
            </div>
          </div>
        )}
        {rtkError && (
          <div className="ccx-wa-call-error" role="alert" data-testid="thread-rtk-error">{rtkError}</div>
        )}
        {incomingRingCallId && (
          <div className="ccx-wa-incoming" data-testid="composer-call-banner">
            <span className="ccx-wa-incoming__icon" aria-hidden="true">{uiIcon('phone', 18)}</span>
            <div className="ccx-wa-incoming__who">
              <strong>{displayName}</strong>
              <span>Incoming WhatsApp voice call…</span>
            </div>
            <div className="ccx-wa-incoming__actions">
              <Button label="Answer" variant="primary" size="sm" isDisabled={callBusy} onClick={() => void actOnCall(incomingRingCallId, 'answer')} data-testid="composer-call-answer" />
              <Button label="Reject" variant="ghost" size="sm" isDisabled={callBusy} onClick={() => void actOnCall(incomingRingCallId, 'reject')} data-testid="composer-call-reject" />
            </div>
          </div>
        )}
        {activeCallId && (
          <div className="ccx-wa-call-dock" data-testid="thread-call-dock" data-status={latestCallStatus}>
            <span className="ccx-wa-call-dock__pulse" aria-hidden="true">{uiIcon('phone', 16)}</span>
            <div className="ccx-wa-call-dock__who">
              <strong>{displayName}</strong>
              <span>{callStatusLabel} · <span data-testid="thread-call-timer">{activeCallTimer}</span></span>
            </div>
            <div className="ccx-wa-call-dock__actions">
              <Button
                label={callMuted ? 'Unmute' : 'Mute'}
                variant="ghost"
                size="sm"
                isDisabled={callBusy || latestCallStatus !== 'ongoing'}
                onClick={() => void actOnCall(activeCallId, callMuted ? 'unmute' : 'mute')}
                data-testid="thread-call-mute"
              />
              <Button
                label="End call"
                variant="destructive"
                size="sm"
                isDisabled={callBusy}
                onClick={() => void actOnCall(activeCallId, 'terminate')}
                data-testid="thread-call-end"
              />
            </div>
          </div>
        )}
        {callError && (
          <div className="ccx-wa-call-error" role="alert" data-testid="thread-call-error">{callError}</div>
        )}
        {conversation?.channel_platform === 'whatsapp' && !privateNote && waWindow && (
          <div className={`ccx-composer__wa-window${waClosed ? ' is-closed' : ''}`} data-testid="composer-wa-window">
            {waClosed ? (
              <span>WhatsApp 24-hour window closed — pick an approved template to send{templates.length === 0 ? '. No approved templates found for this channel yet.' : '.'}</span>
            ) : (
              <span>WhatsApp window open{waWindow.hoursElapsed != null ? ` · ${Math.max(0, 24 - waWindow.hoursElapsed).toFixed(0)}h left` : ''}</span>
            )}
          </div>
        )}
        {conversation?.channel_platform === 'whatsapp' && !privateNote && templates.length > 0 && (
          <div className="ccx-composer__wa-templates" data-testid="composer-wa-templates">
            <button type="button" className="ccx-composer__tool" onClick={() => setTemplatesOpen((v) => !v)} data-testid="composer-template-toggle">
              📋 Templates ({templates.length})
            </button>
            {templateName && <span className="ccx-composer__tpl-active">{templateName}</span>}
            {templatesOpen && (
              <div className="ccx-composer__tpl-pop">
                {templates.map((tpl) => (
                  <button
                    key={tpl.name}
                    type="button"
                    className="ccx-composer__canned-item"
                    onClick={() => { setTemplateName(tpl.name); setTemplateVars({}); setTemplatesOpen(false); }}
                    data-testid={`composer-tpl-${tpl.name}`}
                  >
                    <span className="ccx-composer__canned-name">{tpl.name}</span>
                    <span className="ccx-composer__canned-body">{tpl.status ?? 'approved'} · {tpl.language ?? 'en_US'}</span>
                  </button>
                ))}
              </div>
            )}
            {templateName && selectedVarCount > 0 && (
              <div className="ccx-composer__tpl-vars" data-testid="composer-tpl-vars">
                {Array.from({ length: selectedVarCount }, (_, i) => i + 1).map((n) => (
                  <input
                    key={n}
                    className="ccx-composer__field"
                    placeholder={`{{${n}}}`}
                    value={templateVars[n] ?? ''}
                    onChange={(e) => setTemplateVars((prev) => ({ ...prev, [n]: e.target.value }))}
                    data-testid={`composer-tpl-var-${n}`}
                  />
                ))}
              </div>
            )}
          </div>
        )}
        {cannedMatches.length > 0 && (
          <div className="ccx-composer__canned" data-testid="composer-canned">
            {cannedMatches.map((c) => (
              <button
                key={c.id}
                type="button"
                className="ccx-composer__canned-item"
                onClick={() => {
                    const pd = (conversation?.participant_data ?? {}) as Record<string, unknown>;
                    const substituted = substituteTemplateTokens(c.body, {
                      name: String(pd.contactName ?? pd.name ?? ''),
                      email: typeof pd.email === 'string' ? pd.email : null,
                      phone: typeof pd.phone === 'string' ? pd.phone : null,
                    });
                    setDraft(substituted);
                    setDraftWithFocus(substituted, substituted.length, substituted.length);
                  }}
                data-testid={`composer-canned-${c.id}`}
              >
                <span className="ccx-composer__canned-name">{c.name}</span>
                <span className="ccx-composer__canned-body">{c.body.slice(0, 80)}</span>
              </button>
            ))}
          </div>
        )}
        {privateNote && mentionSuggestions.length > 0 && (
          <div className="ccx-composer__mentions" data-testid="composer-mentions">
            {mentionSuggestions.map((s) => (
              <button
                key={`${s.kind}-${s.id}`}
                type="button"
                className="ccx-composer__mention-item"
                onMouseDown={(e) => { e.preventDefault(); insertMention(s.name); }}
                data-testid={`composer-mention-${s.id}`}
              >
                <span className={`ccx-composer__mention-kind ccx-composer__mention-kind--${s.kind}`}>{s.kind === 'team' ? 'Team' : 'Agent'}</span>
                {s.name}
              </button>
            ))}
          </div>
        )}
        {videoJoin && (
          <div className="ccx-rtk-modal" data-testid="thread-video-dialog">
            <div className="ccx-rtk-modal__panel">
              <div className="ccx-rtk-modal__head">
                <div>
                  <strong>RealtimeKit call</strong>
                  <span>Camera, microphone and screen sharing are in the meeting controls</span>
                </div>
                <button type="button" onClick={() => setVideoJoin(null)} data-testid="thread-video-close" className="ccx-rtk-modal__leave">Leave call</button>
              </div>
              <iframe
                title="RealtimeKit call"
                className="ccx-rtk-modal__frame"
                allow="camera; microphone; display-capture; fullscreen"
                allowFullScreen
                sandbox="allow-scripts allow-forms allow-popups"
                srcDoc={buildRealtimeKitJoinHtml(videoJoin.authToken)}
              />
            </div>
          </div>
        )}
        <AiSettingsDialog open={aiSettingsOpen} onOpenChange={setAiSettingsOpen} />
        <BookMeetingDialog
          open={bookMeetingOpen}
          onClose={() => setBookMeetingOpen(false)}
          conversationId={conversation?.id}
          defaultTitle={`Meeting with ${displayName}`}
          onBooked={() => { onRefreshMessages?.(); }}
        />
        <ChatComposer
          value={draft}
          onChange={setDraft}
          onSubmit={() => submit()}
          isDisabled={!canSend || sending}
          placeholder={
            privateNote
              ? 'Private note — only your team sees this. @mention teammates.'
              : canSend
                ? "Shift + enter for a new line. Start with '/' for a canned response."
                : 'Reconnecting…'
          }
          density="compact"
          className={privateNote ? 'ccx-composer--note' : undefined}
          status={sending ? { type: 'warning', message: 'Sending…' } : undefined}
          /* Rich-text formatting (Chatwoot parity): selection wrapping. */
          headerActions={
            <div className="ccx-composer__fmt" role="toolbar" aria-label="Formatting">
              <button type="button" className="ccx-composer__fmt-btn ccx-composer__fmt-btn--bold" title="Bold" onClick={() => wrapSelection('**')} data-testid="composer-bold">{uiIcon('bold', 14)}</button>
              <button type="button" className="ccx-composer__fmt-btn ccx-composer__fmt-btn--italic" title="Italic" onClick={() => wrapSelection('_')} data-testid="composer-italic">{uiIcon('italic', 14)}</button>
              <button type="button" className="ccx-composer__fmt-btn" title="Link" onClick={() => wrapSelection('[', '](https://)', 'label')} data-testid="composer-link">{uiIcon('link', 14)}</button>
              <button type="button" className="ccx-composer__fmt-btn" title="Quote" onClick={() => prefixLines('> ')} data-testid="composer-quote">{uiIcon('quote', 14)}</button>
              <button type="button" className="ccx-composer__fmt-btn" title="Bulleted list" onClick={() => prefixLines('- ')} data-testid="composer-ul">{uiIcon('listUl', 14)}</button>
              <button type="button" className="ccx-composer__fmt-btn" title="Numbered list" onClick={() => { let n = 1; const { start, end } = taSelection(); const block = draft.slice(start, end) || draft; const lines = block.split('\n').map((l) => (l.startsWith(`${n}. `) ? l : `${n++}. ${l}`)).join('\n'); const value = draft.slice(start, end) !== '' ? `${draft.slice(0, start)}${lines}${draft.slice(end)}` : `${draft}${draft && !draft.endsWith('\n') ? '\n' : ''}${lines}`; setDraftWithFocus(value, start, start + lines.length); }} data-testid="composer-ol">{uiIcon('listOl', 14)}</button>
              <button type="button" className="ccx-composer__fmt-btn" title="Code" onClick={() => wrapSelection('`')} data-testid="composer-code">{uiIcon('code', 14)}</button>
            </div>
          }
          /* Quote + attachments preview drawer (Chatwoot parity). */
          drawer={quote || attachments.length > 0 ? (
            <div className="ccx-composer__drawer" data-testid="composer-drawer">
              {quote && (
                <div className="ccx-composer__quote" data-testid="composer-quote-preview">
                  <span className="ccx-composer__quote-bar" />
                  <span className="ccx-composer__quote-main">
                    <span className="ccx-composer__quote-author">Replying to {quote.author}</span>
                    <span className="ccx-composer__quote-text">{quote.snippet || 'Message'}</span>
                  </span>
                  <button
                    type="button"
                    className="ccx-composer__quote-clear"
                    aria-label="Cancel quote"
                    title="Cancel quote"
                    onClick={() => setQuote(null)}
                    data-testid="composer-quote-clear"
                  >
                    ×
                  </button>
                </div>
              )}
              {attachments.length > 0 && (
                <div className="ccx-composer__attachments" data-testid="composer-attachments">
                  {attachments.map((a, i) => (
                    <span className="ccx-composer__chip" key={`${a.filename}-${i}`}>
                      {a.fileType === 'image' && a.dataUrl ? <img src={a.dataUrl} alt={a.filename} /> : <span className="ccx-composer__chip-icon">{uiIcon(a.fileType === 'audio' ? 'mic' : 'paperclip', 13)}</span>}
                      <span className="ccx-composer__chip-name" title={a.filename}>{a.fileType === 'audio' ? 'Voice note' : a.filename}</span>
                      <button type="button" aria-label={`Remove ${a.filename}`} onClick={() => setAttachments((prev) => prev.filter((_, j) => j !== i))}>×</button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : undefined}
          /* Left footer: emoji · attach · voice · AI (Chatwoot footer parity). */
          footerActions={
            <div className="ccx-composer__tools" role="toolbar" aria-label="Composer tools">
              <div className="ccx-composer__emoji-wrap">
                <button type="button" className="ccx-composer__tool" title="Emoji" aria-label="Emoji" onClick={() => setEmojiOpen((v) => !v)} data-testid="composer-emoji">{uiIcon('emoji', 17)}</button>
                {emojiOpen && (
                  <div className="ccx-composer__emoji" data-testid="composer-emoji-panel">
                    {['👍','🙏','😊','🎉','❤️','😂','😮','😢','🔥','✅','❌','⚡','🚀','👏','💯','🤝','👀','🙏🏽','😅','🥳','💡','📎','📞','📧','⏰','📌','🔒','🤖','🫶','🌟','🛠️','📞'].map((e) => (
                      <button key={e} type="button" className="ccx-composer__emoji-item" onClick={() => { insertAtCursor(e); setEmojiOpen(false); }}>{e}</button>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" className="ccx-composer__tool" title="Attach file" aria-label="Attach file" onClick={() => fileInputRef.current?.click()} data-testid="composer-attach">{uiIcon('paperclip', 17)}</button>
              <button type="button" className={`ccx-composer__tool${recording ? ' is-recording' : ''}`} title={recording ? 'Stop recording' : 'Record voice note'} aria-label="Voice note" onClick={() => void toggleRecording()} data-testid="composer-voice">{uiIcon('mic', 17)}</button>
              <button type="button" className="ccx-composer__tool ccx-composer__tool--ai" title="AI suggest reply" aria-label="AI assist" onClick={() => void suggestReply()} data-testid="composer-ai">{uiIcon('sparkles', 17)}<span>AI</span></button>
              {suggestError && <span className="ccx-thread__composer-note">{suggestError}</span>}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}
                aria-hidden="true"
              />
            </div>
          }
          /* Custom input: cursor-aware rich text + Ctrl/Cmd+Enter shortcut. */
          input={
            <textarea
              ref={taRef}
              className="ccx-composer__input"
              value={draft}
              onChange={(e) => { setDraft(e.target.value); notifyTyping(); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  submit();
                }
              }}
              disabled={!canSend || sending}
              rows={3}
              data-testid="composer-input"
            />
          }
          sendButton={
            <Button
              label={privateNote ? 'Add note' : 'Send'}
              variant="primary"
              size="sm"
              isDisabled={!canSend || sending || (!draft.trim() && attachments.length === 0 && !(conversation?.channel_platform === 'whatsapp' && templateName)) || (waClosed && !templateName)}
              onClick={() => submit()}
              data-testid="composer-send"
            />
          }
        />
      </div>
    </div>
  );
}