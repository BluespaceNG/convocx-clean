import { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import jwt from 'jsonwebtoken';
import { createClient } from 'redis';
import { config } from '../config';
import { logger } from '../config/logger';

interface JwtPayload {
  userId: string;
  email: string;
  accountId: string;
}

interface AuthenticatedSocket extends WebSocket {
  userId?: string;
  accountId?: string;
  subscribedChannels?: Set<string>;
}

function heartbeat(this: WebSocket) {
  (this as any).isAlive = true;
}

export function createWebSocketServer(httpServer: HttpServer, redisClient: ReturnType<typeof createClient>): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  const interval = setInterval(() => {
    wss.clients.forEach((ws) => {
      const socket = ws as AuthenticatedSocket;
      if ((socket as any).isAlive === false) {
        socket.terminate();
        return;
      }
      (socket as any).isAlive = false;
      socket.ping();
    });
  }, 30000);

  wss.on('close', () => {
    clearInterval(interval);
  });

  wss.on('connection', (ws: AuthenticatedSocket, _req) => {
    (ws as any).isAlive = true;
    ws.on('pong', heartbeat);

    ws.subscribedChannels = new Set();

    let authenticated = false;
    let redisSub: ReturnType<typeof createClient> | null = null;
    let payload: JwtPayload | null = null;

    const authTimeout = setTimeout(() => {
      if (!authenticated) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 5000);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());

        if (!authenticated) {
          if (msg.type !== 'auth' || !msg.token) {
            ws.close(4001, 'Authentication required');
            return;
          }

          try {
            payload = jwt.verify(msg.token, config.jwt.secret) as JwtPayload;
          } catch {
            ws.close(4001, 'Invalid token');
            return;
          }

          authenticated = true;
          clearTimeout(authTimeout);
          ws.userId = payload.userId;
          ws.accountId = payload.accountId;

          logger.info({ userId: payload.userId }, 'WebSocket client authenticated');

          redisSub = redisClient.duplicate();
          redisSub.connect().then(() => {
            redisSub!.subscribe(
              `account:${payload!.accountId}:updates`,
              (message) => {
                try {
                  const data = JSON.parse(message);
                  if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify(data));
                  }
                } catch {
                  // ignore malformed messages
                }
              },
            );

            ws.send(JSON.stringify({ type: 'authenticated', userId: payload!.userId }));
          }).catch((err) => {
            logger.error({ err }, 'Failed to connect Redis subscriber for WS');
            ws.close(1011, 'Internal error');
          });

          return;
        }

        const socket = ws;

        switch (msg.type) {
          case 'subscribe': {
            const convoIds: string[] = Array.isArray(msg.conversationIds) ? msg.conversationIds : [];
            for (const convoId of convoIds) {
              if (!socket.subscribedChannels!.has(convoId)) {
                socket.subscribedChannels!.add(convoId);
                redisSub!.subscribe(`conversation:${convoId}:messages`, (message) => {
                  if (socket.readyState === WebSocket.OPEN) {
                    socket.send(message);
                  }
                });
                redisSub!.subscribe(`conversation:${convoId}:updates`, (message) => {
                  if (socket.readyState === WebSocket.OPEN) {
                    socket.send(message);
                  }
                });
              }
            }
            break;
          }
          case 'unsubscribe': {
            const convoIds: string[] = Array.isArray(msg.conversationIds) ? msg.conversationIds : [];
            for (const convoId of convoIds) {
              if (socket.subscribedChannels!.has(convoId)) {
                socket.subscribedChannels!.delete(convoId);
                redisSub!.unsubscribe(`conversation:${convoId}:messages`);
                redisSub!.unsubscribe(`conversation:${convoId}:updates`);
              }
            }
            break;
          }
          case 'ping':
            ws.send(JSON.stringify({ type: 'pong' }));
            break;
        }
      } catch {
        // ignore malformed messages
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (redisSub) {
        redisSub.quit().catch(() => {});
      }
      logger.info({ userId: payload?.userId ?? 'unknown' }, 'WebSocket client disconnected');
    });

    ws.on('error', (err) => {
      logger.error({ err, userId: payload?.userId ?? 'unknown' }, 'WebSocket error');
    });
  });

  logger.info('WebSocket server initialized at /ws');
  return wss;
}
