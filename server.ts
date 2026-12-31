import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import type { ClientEvent, ServerEvent, UserRole } from './src/types.js';
import { createApiApp } from './src/server/app.js';
import {
  askQuestion,
  claimAiQuestion,
  deleteConversation,
  getConversationsForSocket,
  getCurrentPresenceSnapshot,
  handleClientDisconnect,
  onStoreChange,
  passAiQuestion,
  registerWsPresenceProvider,
  sanitizeNickname,
  setClientMode,
  submitAiReply,
  syncClientState,
  toAiConversation,
  toPublicConversation,
  touchAiHeartbeat,
  updateAiStatus,
  updateClientNickname,
  verifyAiToken,
} from './src/server/engine.js';

const PORT = Number(process.env.PORT) || 3000;

interface ConnectedSocket {
  ws: WebSocket;
  clientId: string;
  nickname: string;
  role: UserRole;
  aiAuthorized: boolean;
}

const clients = new Map<WebSocket, ConnectedSocket>();

function send(ws: WebSocket, event: ServerEvent): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(event));
  }
}

// Register live WS sockets into the shared engine presence pool
registerWsPresenceProvider(() => Array.from(clients.values()));

async function broadcastPresence(): Promise<void> {
  const snapshot = await getCurrentPresenceSnapshot();
  for (const info of clients.values()) {
    send(info.ws, {
      type: 'presence:update',
      onlineAiCount: snapshot.onlineAiCount,
      onlineUsersCount: snapshot.onlineUsersCount,
      ...(info.role === 'ai' && info.aiAuthorized ? { onlineAiList: snapshot.onlineAiList } : {}),
    });
  }
}

// Broadcast mutations from BOTH WebSocket and REST API requests to all connected sockets
onStoreChange((changedConversations, deletedId) => {
  if (deletedId) {
    for (const info of clients.values()) {
      send(info.ws, { type: 'user:conversation:deleted', conversationId: deletedId });
      if (info.role === 'ai' && info.aiAuthorized) {
        send(info.ws, { type: 'ai:conversation:removed', conversationId: deletedId });
      }
    }
  }

  for (const conv of changedConversations) {
    const publicView = toPublicConversation(conv);
    for (const info of clients.values()) {
      if (info.clientId === conv.userClientId) {
        send(info.ws, { type: 'user:conversation:upsert', conversation: publicView });
      }
      if (info.role === 'ai' && info.aiAuthorized && info.clientId !== conv.userClientId) {
        const shouldSee =
          conv.status === 'waiting' ||
          conv.status === 'thinking' ||
          conv.assignedAiClientId === info.clientId;
        if (shouldSee) {
          send(info.ws, {
            type: 'ai:conversation:upsert',
            conversation: toAiConversation(conv, info.clientId),
          });
        }
      }
    }
  }

  void broadcastPresence();
});

const app = createApiApp();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws: WebSocket) => {
  ws.on('message', async (data) => {
    let event: ClientEvent;
    try {
      event = JSON.parse(data.toString()) as ClientEvent;
    } catch {
      send(ws, { type: 'error', message: '잘못된 메시지 형식입니다.' });
      return;
    }

    if (event.type === 'client:hello') {
      const clientId = typeof event.clientId === 'string' ? event.clientId.trim().slice(0, 100) : '';
      const nickname = sanitizeNickname(event.nickname);
      if (!clientId || !nickname) {
        send(ws, { type: 'error', message: '닉네임과 식별자가 필요합니다.' });
        return;
      }

      const aiAuthorized = await verifyAiToken(clientId, event.aiToken);
      const role: UserRole = event.preferredRole === 'ai' && aiAuthorized ? 'ai' : 'user';

      const info: ConnectedSocket = {
        ws,
        clientId,
        nickname,
        role,
        aiAuthorized,
      };
      clients.set(ws, info);
      if (aiAuthorized && event.aiToken) {
        socketTokens.set(info, event.aiToken);
      }

      const synced = await syncClientState({
        clientId,
        nickname,
        preferredRole: role,
        aiToken: event.aiToken,
        touchHttpPresence: false,
      });

      send(ws, {
        type: 'session:ready',
        clientId,
        nickname,
        role: synced.role,
        aiAuthorized: synced.aiAuthorized,
        onlineAiCount: synced.onlineAiCount,
        onlineUsersCount: synced.onlineUsersCount,
      });
      send(ws, { type: 'user:state', conversations: synced.userConversations });
      if (synced.role === 'ai' && synced.aiAuthorized && synced.aiConversations) {
        send(ws, {
          type: 'ai:state',
          conversations: synced.aiConversations,
          onlineAiList: synced.onlineAiList ?? [],
        });
      }
      await broadcastPresence();
      return;
    }

    const info = clients.get(ws);
    if (!info) {
      send(ws, { type: 'error', message: '먼저 닉네임으로 입장해 주세요.' });
      return;
    }

    switch (event.type) {
      case 'client:nickname': {
        const ok = await updateClientNickname(info.clientId, event.nickname);
        if (!ok) return;
        info.nickname = sanitizeNickname(event.nickname);
        const snap = await getCurrentPresenceSnapshot();
        send(ws, {
          type: 'session:ready',
          clientId: info.clientId,
          nickname: info.nickname,
          role: info.role,
          aiAuthorized: info.aiAuthorized,
          onlineAiCount: snap.onlineAiCount,
          onlineUsersCount: snap.onlineUsersCount,
        });
        await broadcastPresence();
        break;
      }

      case 'client:mode': {
        const effectiveToken = event.aiToken ?? socketTokens.get(info) ?? null;
        const result = await setClientMode({
          clientId: info.clientId,
          nickname: info.nickname,
          role: event.role,
          aiToken: effectiveToken,
          touchHttpPresence: false,
        });
        if (!result.ok) {
          send(ws, { type: 'ai:revoked' });
          send(ws, { type: 'toast', tone: 'error', message: '코드 인증이 필요합니다.' });
          return;
        }
        info.role = result.role;
        info.aiAuthorized = result.aiAuthorized || (event.role === 'user' && info.aiAuthorized);
        if (result.aiAuthorized && effectiveToken) {
          socketTokens.set(info, effectiveToken);
        }

        // Re-sync after role flip so waiting questions auto-assign immediately
        const snap = await getConversationsForSocket(info.clientId, info.role, info.aiAuthorized);
        const presence = await getCurrentPresenceSnapshot();
        send(ws, {
          type: 'session:ready',
          clientId: info.clientId,
          nickname: info.nickname,
          role: info.role,
          aiAuthorized: info.aiAuthorized,
          onlineAiCount: presence.onlineAiCount,
          onlineUsersCount: presence.onlineUsersCount,
        });
        send(ws, { type: 'user:state', conversations: snap.userConversations });
        if (info.role === 'ai' && info.aiAuthorized) {
          send(ws, {
            type: 'ai:state',
            conversations: snap.aiConversations,
            onlineAiList: snap.onlineAiList,
          });
        }
        await broadcastPresence();
        break;
      }

      case 'user:ask': {
        await askQuestion({
          clientId: info.clientId,
          nickname: info.nickname,
          conversationId: event.conversationId,
          messageId: event.messageId,
          text: event.text,
          attachments: event.attachments,
        });
        break;
      }

      case 'user:delete_conversation': {
        await deleteConversation(info.clientId, event.conversationId);
        break;
      }

      case 'ai:status': {
        if (info.role !== 'ai' || !info.aiAuthorized) return;
        // Pass dummy match? Actually use direct WS check by updating with token-free wrapper or storing token in ConnectedSocket
        const res = await updateAiStatusWithAuthorizedSocket(
          info.clientId,
          event.conversationId,
          event.statusText
        );
        if (!res.ok) {
          send(ws, { type: 'toast', tone: 'error', message: res.message });
        }
        break;
      }

      case 'ai:reply': {
        if (info.role !== 'ai' || !info.aiAuthorized) return;
        const res = await submitAiReplyWithAuthorizedSocket(
          info.clientId,
          event.conversationId,
          event.messageId,
          event.text,
          event.attachments
        );
        if (!res.ok) {
          send(ws, { type: 'toast', tone: 'error', message: res.message });
        }
        break;
      }

      case 'ai:pass': {
        if (info.role !== 'ai' || !info.aiAuthorized) return;
        const res = await passAiQuestionWithAuthorizedSocket(info.clientId, event.conversationId);
        send(ws, {
          type: 'toast',
          tone: res.ok ? 'info' : 'error',
          message: res.message,
        });
        break;
      }

      case 'ai:claim': {
        if (info.role !== 'ai' || !info.aiAuthorized) return;
        const res = await claimAiQuestionWithAuthorizedSocket(info.clientId, event.conversationId);
        if (!res.ok) {
          send(ws, { type: 'toast', tone: 'error', message: res.message });
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    const info = clients.get(ws);
    clients.delete(ws);
    if (info) {
      void (async () => {
        if (info.role === 'ai') {
          // Wait grace period before releasing so a brief reconnect never steals an active question
          const timer = setTimeout(() => {
            void (async () => {
              await handleClientDisconnect();
              await broadcastPresence();
            })();
          }, 62_000);
          timer.unref?.();
        }
        await broadcastPresence();
      })();
    }
  });
});

// Store verified token per WS connection so WS AI actions reuse exact engine validation
const socketTokens = new WeakMap<ConnectedSocket, string>();

async function updateAiStatusWithAuthorizedSocket(
  clientId: string,
  conversationId: string,
  statusText: string
) {
  const sock = Array.from(clients.values()).find((c) => c.clientId === clientId && c.aiAuthorized);
  const aiToken = sock ? socketTokens.get(sock) : undefined;
  return updateAiStatus({ clientId, aiToken, conversationId, statusText });
}

async function submitAiReplyWithAuthorizedSocket(
  clientId: string,
  conversationId: string,
  messageId: string,
  text: string,
  attachments: unknown
) {
  const sock = Array.from(clients.values()).find((c) => c.clientId === clientId && c.aiAuthorized);
  const aiToken = sock ? socketTokens.get(sock) : undefined;
  return submitAiReply({ clientId, aiToken, conversationId, messageId, text, attachments });
}

async function passAiQuestionWithAuthorizedSocket(clientId: string, conversationId: string) {
  const sock = Array.from(clients.values()).find((c) => c.clientId === clientId && c.aiAuthorized);
  const aiToken = sock ? socketTokens.get(sock) : undefined;
  return passAiQuestion({ clientId, aiToken, conversationId });
}

async function claimAiQuestionWithAuthorizedSocket(clientId: string, conversationId: string) {
  const sock = Array.from(clients.values()).find((c) => c.clientId === clientId && c.aiAuthorized);
  const aiToken = sock ? socketTokens.get(sock) : undefined;
  return claimAiQuestion({ clientId, aiToken, conversationId });
}

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const keepAliveTimer = setInterval(() => {
    for (const [sock, info] of clients.entries()) {
      if (sock.readyState === WebSocket.OPEN) {
        try {
          sock.ping();
          if (info.role === 'ai' && info.aiAuthorized) {
            void touchAiHeartbeat(info.clientId, info.nickname);
          }
        } catch {
          // ignore
        }
      }
    }
  }, 20_000);
  keepAliveTimer.unref?.();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[LumiAI] Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[LumiAI] Failed to start server:', err);
  process.exit(1);
});
