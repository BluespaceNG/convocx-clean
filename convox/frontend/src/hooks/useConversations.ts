import { useState, useCallback } from 'react';
import { get, post, patch } from '../api/client';
import type {
  Conversation,
  Message,
  OutboundAttachmentInput,
  PaginatedResponse,
} from '../api/types';

export interface FetchConversationsOptions {
  search?: string;
  status?: string;
  inboxId?: number;
  channelId?: string;
  assignedTo?: string;
  dateFrom?: string;
  dateTo?: string;
  starred?: boolean;
  archived?: boolean;
  starredIds?: string[];
  archivedIds?: string[];
}

export function useConversations(token: string | null) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchConversations = useCallback(async (searchOrOptions?: string | FetchConversationsOptions) => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();

      if (typeof searchOrOptions === 'string') {
        if (searchOrOptions) params.set('search', searchOrOptions);
      } else if (searchOrOptions) {
        if (searchOrOptions.search) params.set('search', searchOrOptions.search);
        if (searchOrOptions.status) params.set('status', searchOrOptions.status);
        if (searchOrOptions.inboxId) params.set('inbox_id', String(searchOrOptions.inboxId));
        if (searchOrOptions.archived !== undefined) params.set('archived', String(searchOrOptions.archived));
        if (searchOrOptions.starred !== undefined) params.set('starred', String(searchOrOptions.starred));
        if (searchOrOptions.channelId) params.set('channel_id', searchOrOptions.channelId);
        if (searchOrOptions.assignedTo) params.set('assigned_to', searchOrOptions.assignedTo);
        if (searchOrOptions.dateFrom) params.set('date_from', searchOrOptions.dateFrom);
        if (searchOrOptions.dateTo) params.set('date_to', searchOrOptions.dateTo);
        if (searchOrOptions.starredIds?.length) params.set('starred_ids', searchOrOptions.starredIds.join(','));
        if (searchOrOptions.archivedIds?.length) params.set('archived_ids', searchOrOptions.archivedIds.join(','));
      }

      const result = await get<PaginatedResponse<Conversation>>(
        `/conversations?${params.toString()}`,
        token,
      );
      setConversations(result.data);
      setTotal(result.total);
    } catch (err: any) {
      setError(err.message || 'Failed to load conversations');
    } finally {
      setLoading(false);
    }
  }, [token]);

  const retryConversations = useCallback(() => {
    fetchConversations();
  }, [fetchConversations]);

  return { conversations, total, loading, error, fetchConversations, retryConversations };
}

export function useMessages(conversationId: string | null, token: string | null) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchMessages = useCallback(async () => {
    if (!token || !conversationId) return;
    setLoading(true);
    setError(null);
    try {
      const result = await get<PaginatedResponse<Message>>(
        `/conversations/${conversationId}/messages`,
        token,
      );
      setMessages(result.data);
    } catch (err: any) {
      setError(err.message || 'Failed to load messages');
    } finally {
      setLoading(false);
    }
  }, [token, conversationId]);

  const retryMessages = useCallback(() => {
    fetchMessages();
  }, [fetchMessages]);

  const sendMessage = useCallback(async (body: string, attachments?: OutboundAttachmentInput[]) => {
    if (!token || !conversationId) return null;
    const message = await post<Message>(
      `/conversations/${conversationId}/messages`,
      attachments?.length ? { body, attachments } : { body },
      token,
    );
    return message;
  }, [token, conversationId]);

  const addMessage = useCallback((message: Message) => {
    setMessages((prev) => {
      const exists = prev.find((m) => m.id === message.id);
      if (exists) return prev;
      return [...prev, message];
    });
  }, []);

  const updateConversation = useCallback(async (
    id: string,
    data: { status?: string; priority?: string; assigned_to?: string | null },
  ) => {
    if (!token) return null;
    return patch<Conversation>(`/conversations/${id}`, data, token);
  }, [token]);

  return { messages, loading, error, fetchMessages, retryMessages, sendMessage, addMessage, updateConversation };
}
