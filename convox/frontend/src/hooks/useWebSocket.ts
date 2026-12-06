import { useEffect, useRef, useCallback, useState } from 'react';
import type { Message, Conversation } from '../api/types';

interface WsMessage {
  type: string;
  message?: Message;
  conversation?: Conversation;
  userId?: string;
}

const MAX_BACKOFF = 30000;
const BASE_DELAY = 1000;

export function useWebSocket(token: string | null, conversationIds: string[]) {
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCount = useRef(0);
  const mounted = useRef(true);
  const intentionalClose = useRef(false);
  const messageHandlers = useRef<Set<(msg: Message) => void>>(new Set());
  const conversationHandlers = useRef<Set<(c: Conversation) => void>>(new Set());
  const currentConvoIds = useRef<string[]>([]);
  const tokenRef = useRef<string | null>(token);

  tokenRef.current = token;
  currentConvoIds.current = conversationIds;

  const onMessage = useCallback((handler: (msg: Message) => void) => {
    messageHandlers.current.add(handler);
    return () => { messageHandlers.current.delete(handler); };
  }, []);

  const onConversationUpdate = useCallback((handler: (c: Conversation) => void) => {
    conversationHandlers.current.add(handler);
    return () => { conversationHandlers.current.delete(handler); };
  }, []);

  const subscribeToConversations = useCallback((ws: WebSocket, ids: string[]) => {
    if (ws.readyState === WebSocket.OPEN && ids.length > 0) {
      ws.send(JSON.stringify({ type: 'subscribe', conversationIds: ids }));
    }
  }, []);

  const connect = useCallback(() => {
    if (!tokenRef.current) return;
    if (intentionalClose.current) return;
    if (!mounted.current) return;

    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const host = window.location.host;
    const ws = new WebSocket(`${protocol}://${host}/ws?token=${tokenRef.current}`);

    ws.onopen = () => {
      retryCount.current = 0;
      setConnected(true);
      subscribeToConversations(ws, currentConvoIds.current);
      wsRef.current = ws;
    };

    ws.onmessage = (event) => {
      try {
        const data: WsMessage = JSON.parse(event.data);

        if (data.type === 'connected') {
          subscribeToConversations(ws, currentConvoIds.current);
          return;
        }

        if (data.type === 'new_message' && data.message) {
          messageHandlers.current.forEach((h) => h(data.message!));
        }
        if (data.type === 'conversation_updated' && data.conversation) {
          conversationHandlers.current.forEach((h) => h(data.conversation!));
        }
      } catch {
        // ignore parse errors
      }
    };

    ws.onclose = (event) => {
      setConnected(false);
      wsRef.current = null;

      if (intentionalClose.current || !mounted.current) return;

      const shouldReconnect = event.code !== 1000 && event.code !== 1005;
      if (shouldReconnect && tokenRef.current) {
        const delay = Math.min(BASE_DELAY * Math.pow(2, retryCount.current), MAX_BACKOFF);
        retryCount.current += 1;
        reconnectTimer.current = setTimeout(() => {
          connect();
        }, delay);
      }
    };

    ws.onerror = () => {
      ws.close();
    };
  }, [subscribeToConversations]);

  useEffect(() => {
    mounted.current = true;
    intentionalClose.current = false;
    connect();

    return () => {
      mounted.current = false;
      intentionalClose.current = true;
      if (reconnectTimer.current) {
        clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close(1000, 'unmount');
        wsRef.current = null;
      }
    };
  }, [token, connect]);

  useEffect(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      subscribeToConversations(wsRef.current, conversationIds);
    }
  }, [conversationIds, subscribeToConversations]);

  return { connected, onMessage, onConversationUpdate };
}
