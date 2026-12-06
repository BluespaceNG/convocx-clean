import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useConversations, useMessages } from '../hooks/useConversations';
import { useWebSocket } from '../hooks/useWebSocket';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useConversationFlags } from '../hooks/useConversationFlags';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { ConversationList, type ConversationFilters } from '../components/ConversationList';
import { MessageView } from '../components/MessageView';
import { MessageComposer } from '../components/MessageComposer';
import { ContactPanel } from '../components/ContactPanel';
import type { ChannelPlatform, OutboundAttachmentInput } from '../api/types';
import '../styles/inbox.css';

function filtersFromParams(params: URLSearchParams): ConversationFilters {
  const channel = params.get('channel') as ChannelPlatform | null;
  const status = params.get('status');
  const starred = params.get('starred') === '1';
  const archived = params.get('archived') === '1';
  return {
    channel: channel || null,
    status: status || null,
    starred: starred || undefined,
    archived: archived || undefined,
  };
}

function paramsFromFilters(filters: ConversationFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.channel) params.set('channel', filters.channel);
  if (filters.status) params.set('status', filters.status);
  if (filters.starred) params.set('starred', '1');
  if (filters.archived) params.set('archived', '1');
  return params;
}

export function InboxPage() {
  const { token } = useAuth();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const [searchParams, setSearchParams] = useSearchParams();
  const { conversations, loading: convosLoading, error: convosError, fetchConversations, retryConversations } = useConversations(token);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<ConversationFilters>(() => filtersFromParams(searchParams));
  const [showMessages, setShowMessages] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);

  useUnsavedChanges(hasDraft);

  const { starredIds, archivedIds, toggleStarred, toggleArchived } = useConversationFlags(token);

  const { messages, loading: msgsLoading, error: msgsError, fetchMessages, retryMessages, sendMessage, addMessage, updateConversation: _updateConversation } =
    useMessages(selectedId, token);

  const conversationIds = useMemo(
    () => conversations.map((c) => c.id),
    [conversations],
  );

  const { connected, onMessage, onConversationUpdate } = useWebSocket(token, conversationIds);

  const handleFiltersChange = useCallback((newFilters: ConversationFilters) => {
    setFilters(newFilters);
    setSearchParams(paramsFromFilters(newFilters), { replace: true });
  }, [setSearchParams]);

  // Auto-select first conversation
  useEffect(() => {
    if (conversations.length > 0 && !selectedId) {
      setSelectedId(conversations[0].id);
    }
  }, [conversations, selectedId]);

  // Fetch messages when a conversation is selected
  useEffect(() => {
    if (selectedId) {
      fetchMessages();
    }
  }, [selectedId, fetchMessages]);

  // Handle real-time new messages
  useEffect(() => {
    return onMessage((msg) => {
      if (msg.conversation_id === selectedId) {
        addMessage(msg);
      }
    });
  }, [onMessage, selectedId, addMessage]);

  // Handle real-time conversation updates
  useEffect(() => {
    return onConversationUpdate(() => {
      fetchConversations({ search });
    });
  }, [onConversationUpdate, fetchConversations, search]);

  // Fetch conversations with current search and filters
  useEffect(() => {
    fetchConversations({
      search: search || undefined,
      status: filters.status || undefined,
      channelId: filters.channel || undefined,
      starred: filters.starred || undefined,
      archived: filters.archived || undefined,
      starredIds: filters.starred ? Array.from(starredIds) : undefined,
      archivedIds: filters.archived ? Array.from(archivedIds) : undefined,
    });
  }, [fetchConversations, search, filters.status, filters.channel, filters.starred, filters.archived, starredIds, archivedIds]);

  const handleSearch = useCallback((q: string) => {
    setSearch(q);
    fetchConversations({
      search: q || undefined,
      status: filters.status || undefined,
      channelId: filters.channel || undefined,
      starred: filters.starred || undefined,
      archived: filters.archived || undefined,
      starredIds: filters.starred ? Array.from(starredIds) : undefined,
      archivedIds: filters.archived ? Array.from(archivedIds) : undefined,
    });
  }, [fetchConversations, filters, starredIds, archivedIds]);

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    if (isMobile) {
      setShowMessages(true);
    }
  }, [isMobile]);

  const handleBack = useCallback(() => {
    setShowMessages(false);
  }, []);

  const handleSend = useCallback(async (body: string, attachments?: OutboundAttachmentInput[]) => {
    const msg = await sendMessage(body, attachments);
    if (msg) {
      addMessage(msg);
    }
  }, [sendMessage, addMessage]);

  // After sending, refresh the conversation list to update preview
  const handleSendAndRefresh = useCallback(async (body: string, attachments?: OutboundAttachmentInput[]) => {
    await handleSend(body, attachments);
    fetchConversations({
      search: search || undefined,
      status: filters.status || undefined,
      channelId: filters.channel || undefined,
      starred: filters.starred || undefined,
      archived: filters.archived || undefined,
      starredIds: filters.starred ? Array.from(starredIds) : undefined,
      archivedIds: filters.archived ? Array.from(archivedIds) : undefined,
    });
  }, [handleSend, fetchConversations, search, filters, starredIds, archivedIds]);

  const selectedConversation = conversations.find((c) => c.id === selectedId) ?? null;

  const threadColumn = (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
      <MessageView
        conversation={selectedConversation}
        messages={messages}
        loading={msgsLoading}
        error={msgsError}
        onRetry={retryMessages}
        onToggleStar={() => selectedConversation && toggleStarred(selectedConversation.id)}
        onToggleArchive={() => selectedConversation && toggleArchived(selectedConversation.id)}
        isStarred={selectedConversation ? starredIds.has(selectedConversation.id) : false}
        isArchived={selectedConversation ? archivedIds.has(selectedConversation.id) : false}
        showBack={isMobile}
        onBack={handleBack}
      />
      {selectedConversation && (
        <MessageComposer
          onSend={handleSendAndRefresh}
          disabled={!connected && token !== null}
          onDraftChange={setHasDraft}
          allowVoiceNotes={selectedConversation.channel_platform === 'whatsapp'}
        />
      )}
    </div>
  );

  if (isMobile) {
    return (
      <div className="page-inbox">
        {!showMessages ? (
          <ConversationList
            conversations={conversations}
            selectedId={selectedId}
            onSelect={handleSelect}
            onSearch={handleSearch}
            filters={filters}
            onFiltersChange={handleFiltersChange}
            starredIds={starredIds}
            archivedIds={archivedIds}
            loading={convosLoading}
            error={convosError}
            onRetry={retryConversations}
          />
        ) : (
          threadColumn
        )}
      </div>
    );
  }

  return (
    <div className="page-inbox">
      <ConversationList
        conversations={conversations}
        selectedId={selectedId}
        onSelect={handleSelect}
        onSearch={handleSearch}
        filters={filters}
        onFiltersChange={handleFiltersChange}
        starredIds={starredIds}
        archivedIds={archivedIds}
        loading={convosLoading}
      />
      {threadColumn}
      {isDesktop && selectedConversation && (
        <ContactPanel conversation={selectedConversation} />
      )}
    </div>
  );
}
