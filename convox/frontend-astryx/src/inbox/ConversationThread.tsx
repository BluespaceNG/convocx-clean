// ConvoCX unified inbox — conversation thread + reply composer (CON-845).
// Middle pane: message list with read receipts, plus the reply composer.

import { Fragment, useEffect, useRef, useState } from 'react';
import {
  Avatar,
  Button,
  ChatComposer,
  ChatMessage,
  ChatMessageBubble,
  ChatMessageList,
  ChatMessageMetadata,
  Divider,
  EmptyState,
} from '@astryxdesign/core';
import { api } from './api';
import { AiSettingsDialog } from './AiSettingsDialog';
import type { Conversation, Message } from './types';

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
  onSend: (body: string) => void;
  onBack?: () => void;
  canSend: boolean;
  onToggleStar?: () => void;
  onToggleArchive?: () => void;
}


export function ConversationThread({ conversation, messages, loading, sending, onSend, onBack, canSend, onToggleStar, onToggleArchive, privateNote, onPrivateNoteChange }: ThreadProps & { privateNote: boolean; onPrivateNoteChange: (v: boolean) => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [summarising, setSummarising] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length, conversation?.id]);

  // Reset composer + AI state when the conversation changes.
  useEffect(() => {
    setDraft('');
    setSuggestError(null);
    setSummary(null);
    setSummaryError(null);
    setSummaryOpen(false);
  }, [conversation?.id]);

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
  const displayName = participant.name || participant.email || conversation.subject || 'Conversation';

  return (
    <div className="ccx-inbox__thread" data-testid="inbox-thread">
      <div className="ccx-thread__head">
        {onBack && (
          <span className="ccx-thread__back">
            <Button label="Back to inbox" variant="ghost" size="sm" onClick={onBack} />
          </span>
        )}
        <Avatar name={displayName} size="md" />
        <div style={{ minWidth: 0 }}>
          <div className="ccx-thread__name">{displayName}</div>
          <div className="ccx-thread__meta">
            <span className={`ccx-status ccx-status--${conversation.status}`}>{conversation.status}</span>
            {conversation.channel_name && <span>{conversation.channel_name}</span>}
            {(conversation.unread_count ?? 0) > 0 && <span>{conversation.unread_count} unread</span>}
          </div>
        </div>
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
          <ChatMessageList gap={2} density="compact">
            {messages.map((m, i) => {
              const sender = senderOf(m);
              const senderInfo = (m.sender_data ?? {}) as { name?: string; type?: string };
              const prev = messages[i - 1];
              const isNewDay = !prev || dayLabel(prev.created_at) !== dayLabel(m.created_at);
              return (
                <Fragment key={m.id}>
                  {isNewDay && (
                    <Divider className="ccx-thread__day" label={dayLabel(m.created_at)} />
                  )}
                  <ChatMessage
                    sender={sender}
                    avatar={<Avatar name={senderInfo.name ?? (m.direction === 'outbound' ? 'You' : displayName)} size="md" />}
                  >
                    {/* Mixpost MessageCard treatment (verified 2026-12-07):
                        inbound = ghost row (avatar + name + text, no panel);
                        outbound = square primary-50 wash panel, full column
                        width. Keeps core components; styling via ccx classes
                        so Astryx upgrades can't silently regress it. */}
                    <ChatMessageBubble
                      variant={m.direction === 'outbound' ? 'filled' : 'ghost'}
                      className={`${m.direction === 'outbound' ? 'ccx-msg-outbound' : 'ccx-msg-inbound'}${m.is_private ? ' ccx-msg-private' : ''}`}
                      width={m.direction === 'outbound' ? '100%' : undefined}
                      name={m.is_private ? `Private note · ${senderInfo.name ?? 'Agent'}` : m.direction === 'outbound' ? 'You' : senderInfo.name ?? displayName}
                      metadata={
                        <ChatMessageMetadata
                          timestamp={formatTime(m.created_at)}
                          status={messageStatus(m)}
                        />
                      }
                    >
                      {m.body || ''}
                    </ChatMessageBubble>
                  </ChatMessage>
                </Fragment>
              );
            })}
          </ChatMessageList>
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
        <div className="ccx-thread__composer-tools">
          <Button
            label={suggesting ? 'Thinking…' : 'AI suggest reply'}
            icon={<SparkIcon />}
            variant="ghost"
            size="sm"
            isDisabled={!canSend || suggesting || sending}
            onClick={() => void suggestReply()}
            data-testid="thread-ai-suggest"
          />
          {suggestError && <span className="ccx-thread__composer-note">{suggestError}</span>}
        </div>
        <AiSettingsDialog open={aiSettingsOpen} onOpenChange={setAiSettingsOpen} />
        <ChatComposer
          value={draft}
          onChange={setDraft}
          onSubmit={(value: string) => {
            onSend(value);
            setDraft('');
          }}
          isDisabled={!canSend || sending}
          placeholder={canSend ? 'Type your reply…' : 'Reconnecting…'}
          density="compact"
          status={sending ? { type: 'warning', message: 'Sending…' } : undefined}
        />
      </div>
    </div>
  );
}