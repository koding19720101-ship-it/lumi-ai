import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type {
  Attachment,
  ClientEvent,
  ConversationForAi,
  ConversationPublic,
  OnlineAiInfo,
  ServerEvent,
  UserRole,
} from './types';
import { createClientId, formatRelativeDate } from './utils/format';
import { LumiLogo } from './components/LumiLogo';
import { NicknameScreen } from './components/NicknameScreen';
import { SettingsModal } from './components/SettingsModal';
import { UserChatView } from './components/UserChatView';
import { AiWorkbenchView } from './components/AiWorkbenchView';

const LS_CLIENT_ID = 'lumi_client_id_v1';
const LS_NICKNAME = 'lumi_nickname_v1';
const LS_AI_TOKEN = 'lumi_ai_token_v1';
const LS_ROLE = 'lumi_role_v1';
const LS_ACTIVE_CONV = 'lumi_active_conv_v1';
const LS_USER_CONVS = 'lumi_user_convs_v1';
const LS_AI_CONVS = 'lumi_ai_convs_v1';
const LS_DELETED_CONVS = 'lumi_deleted_convs_v1';

interface ToastMessage {
  id: number;
  tone: 'info' | 'success' | 'error';
  message: string;
}

function loadCachedUserConvs(clientId: string): ConversationPublic[] {
  try {
    const raw = localStorage.getItem(LS_USER_CONVS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is ConversationPublic =>
        Boolean(c && typeof c === 'object' && (c as ConversationPublic).userClientId === clientId)
    );
  } catch {
    return [];
  }
}

function loadCachedAiConvs(clientId: string): ConversationForAi[] {
  try {
    const raw = localStorage.getItem(LS_AI_CONVS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is ConversationForAi =>
        Boolean(c && typeof c === 'object' && (c as ConversationForAi).userClientId !== clientId)
    );
  } catch {
    return [];
  }
}

function loadDeletedConvIds(): Set<string> {
  try {
    const raw = localStorage.getItem(LS_DELETED_CONVS);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? new Set(parsed.filter((id) => typeof id === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function mergeConversation(
  existing: ConversationPublic,
  incoming: ConversationPublic
): ConversationPublic {
  // Always keep every unique message (protects against stale reads dropping just-sent messages)
  const msgMap = new Map<string, ConversationPublic['messages'][number]>();
  for (const m of existing.messages) msgMap.set(m.id, m);
  for (const m of incoming.messages) msgMap.set(m.id, m);
  const mergedMessages = Array.from(msgMap.values()).sort((a, b) => a.createdAt - b.createdAt);

  const incomingIsNewer = incoming.updatedAt >= existing.updatedAt;
  const base = incomingIsNewer ? incoming : existing;
  return {
    ...base,
    messages: mergedMessages,
  };
}

function mergeServerUserConvs(
  serverList: ConversationPublic[],
  localList: ConversationPublic[],
  deletedIds: Set<string>,
  now: number
): ConversationPublic[] {
  const byId = new Map<string, ConversationPublic>();

  for (const c of serverList) {
    if (!deletedIds.has(c.id)) {
      byId.set(c.id, c);
    }
  }

  for (const local of localList) {
    if (deletedIds.has(local.id)) continue;
    const serverItem = byId.get(local.id);
    if (serverItem) {
      byId.set(local.id, mergeConversation(local, serverItem));
    } else if (serverList.length === 0 || now - local.updatedAt < 60_000) {
      // Keep locally saved conversations if server restarted empty OR message was sent moments ago
      byId.set(local.id, local);
    }
  }

  return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

function upsertByUpdated<T extends { id: string; updatedAt: number }>(list: T[], item: T): T[] {
  const idx = list.findIndex((c) => c.id === item.id);
  const next = idx >= 0 ? list.map((c) => (c.id === item.id ? item : c)) : [item, ...list];
  return next.sort((a, b) => b.updatedAt - a.updatedAt);
}

function sortAiQueue(list: ConversationForAi[]): ConversationForAi[] {
  return [...list].sort((a, b) => {
    const aPending = a.status === 'waiting' || a.status === 'thinking';
    const bPending = b.status === 'waiting' || b.status === 'thinking';
    if (aPending && !bPending) return -1;
    if (!aPending && bPending) return 1;
    if (aPending && bPending) {
      return (a.pendingStartedAt ?? a.updatedAt) - (b.pendingStartedAt ?? b.updatedAt);
    }
    return b.updatedAt - a.updatedAt;
  });
}

function mergeAiConversation(
  existing: ConversationForAi,
  incoming: ConversationForAi
): ConversationForAi {
  const msgMap = new Map<string, ConversationForAi['messages'][number]>();
  for (const m of existing.messages) msgMap.set(m.id, m);
  for (const m of incoming.messages) msgMap.set(m.id, m);
  const mergedMessages = Array.from(msgMap.values()).sort((a, b) => a.createdAt - b.createdAt);

  const incomingIsNewer = incoming.updatedAt >= existing.updatedAt;
  const base = incomingIsNewer ? incoming : existing;
  return {
    ...base,
    messages: mergedMessages,
  };
}

function mergeServerAiConvs(
  serverList: ConversationForAi[],
  localList: ConversationForAi[],
  deletedIds: Set<string>,
  clientId: string,
  now: number
): ConversationForAi[] {
  const byId = new Map<string, ConversationForAi>();

  for (const c of serverList) {
    if (c.userClientId !== clientId && !deletedIds.has(c.id)) {
      byId.set(c.id, c);
    }
  }

  for (const local of localList) {
    if (local.userClientId === clientId || deletedIds.has(local.id)) continue;
    const serverItem = byId.get(local.id);
    if (serverItem) {
      byId.set(local.id, mergeAiConversation(local, serverItem));
    } else if (
      // Keep an active question assigned to me if the server momentarily returned an empty/stale snapshot
      local.isAssignedToMe &&
      local.status === 'thinking' &&
      (serverList.length === 0 || now - local.updatedAt < 180_000)
    ) {
      byId.set(local.id, local);
    }
  }

  return sortAiQueue(Array.from(byId.values()));
}

export default function App() {
  const [clientId] = useState<string>(() => {
    const existing = localStorage.getItem(LS_CLIENT_ID);
    if (existing) return existing;
    const fresh = createClientId();
    localStorage.setItem(LS_CLIENT_ID, fresh);
    return fresh;
  });

  const [nickname, setNickname] = useState<string>(() => localStorage.getItem(LS_NICKNAME) || '');
  const [aiToken, setAiToken] = useState<string | null>(() => localStorage.getItem(LS_AI_TOKEN));
  const [role, setRole] = useState<UserRole>(() => {
    const stored = localStorage.getItem(LS_ROLE);
    return stored === 'ai' && localStorage.getItem(LS_AI_TOKEN) ? 'ai' : 'user';
  });
  const [aiAuthorized, setAiAuthorized] = useState<boolean>(false);

  const [userConversations, setUserConversations] = useState<ConversationPublic[]>(() => {
    const id = localStorage.getItem(LS_CLIENT_ID);
    return id ? loadCachedUserConvs(id) : [];
  });
  const [aiConversations, setAiConversations] = useState<ConversationForAi[]>(() => {
    const id = localStorage.getItem(LS_CLIENT_ID);
    return id ? loadCachedAiConvs(id) : [];
  });
  const [onlineAiCount, setOnlineAiCount] = useState<number>(0);
  const [onlineAiList, setOnlineAiList] = useState<OnlineAiInfo[]>([]);
  const [connected, setConnected] = useState<boolean>(false);

  const [activeConvId, setActiveConvId] = useState<string | null>(() =>
    localStorage.getItem(LS_ACTIVE_CONV)
  );
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [settingsModalOpen, setSettingsModalOpen] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const transportRef = useRef<'ws' | 'http'>('ws');
  const syncSeqRef = useRef(0);
  const latestAppliedSeqRef = useRef(0);
  const deletedConvIdsRef = useRef<Set<string>>(loadDeletedConvIds());
  const toastCounterRef = useRef(0);
  const roleRef = useRef(role);
  const aiTokenRef = useRef(aiToken);
  const nicknameRef = useRef(nickname);

  roleRef.current = role;
  aiTokenRef.current = aiToken;
  nicknameRef.current = nickname;

  useEffect(() => {
    try {
      localStorage.setItem(LS_USER_CONVS, JSON.stringify(userConversations.slice(0, 60)));
    } catch {
      // ignore quota errors
    }
  }, [userConversations]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_AI_CONVS, JSON.stringify(aiConversations.slice(0, 40)));
    } catch {
      // ignore quota errors
    }
  }, [aiConversations]);

  const pushToast = useCallback((tone: 'info' | 'success' | 'error', message: string) => {
    const id = ++toastCounterRef.current;
    setToasts((prev) => [...prev.slice(-2), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const syncViaHttp = useCallback(async () => {
    if (!nicknameRef.current) return;
    const reqSeq = ++syncSeqRef.current;
    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId,
          nickname: nicknameRef.current,
          preferredRole: roleRef.current,
          aiToken: aiTokenRef.current,
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.ok) return;
      // Ignore stale out-of-order responses
      if (reqSeq < latestAppliedSeqRef.current) return;
      latestAppliedSeqRef.current = reqSeq;

      setConnected(true);
      setRole(data.role);
      setAiAuthorized(data.aiAuthorized);
      setOnlineAiCount(data.onlineAiCount);
      if (Array.isArray(data.userConversations)) {
        setUserConversations((prev) =>
          mergeServerUserConvs(
            data.userConversations,
            prev,
            deletedConvIdsRef.current,
            Date.now()
          )
        );
      }
      if (Array.isArray(data.aiConversations)) {
        setAiConversations((prev) =>
          mergeServerAiConvs(
            data.aiConversations,
            prev,
            deletedConvIdsRef.current,
            clientId,
            Date.now()
          )
        );
      }
      if (Array.isArray(data.onlineAiList)) {
        setOnlineAiList(data.onlineAiList);
      }
    } catch {
      setConnected(false);
    }
  }, [clientId]);

  const sendEvent = useCallback(
    (event: ClientEvent) => {
      const ws = wsRef.current;
      if (transportRef.current === 'ws' && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(event));
        return;
      }

      // HTTP REST transport (Vercel serverless / WebSocket fallback)
      void (async () => {
        try {
          switch (event.type) {
            case 'client:nickname':
              await fetch('/api/nickname', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clientId, nickname: event.nickname }),
              });
              break;
            case 'client:mode': {
              const res = await fetch('/api/mode', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  clientId,
                  nickname: nicknameRef.current,
                  role: event.role,
                  aiToken: event.aiToken ?? aiTokenRef.current,
                  keepAiAssigned: event.keepAiAssigned,
                }),
              });
              if (res.status === 403) {
                localStorage.removeItem(LS_AI_TOKEN);
                setAiToken(null);
                setAiAuthorized(false);
                setRole('user');
                pushToast('error', '코드 인증이 필요합니다.');
                return;
              }
              break;
            }
            case 'user:ask': {
              const res = await fetch('/api/ask', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  clientId,
                  nickname: nicknameRef.current,
                  conversationId: event.conversationId,
                  messageId: event.messageId,
                  text: event.text,
                  attachments: event.attachments,
                }),
              });
              const data = await res.json().catch(() => null);
              if (data?.ok && data.conversation) {
                setUserConversations((prev) => upsertByUpdated(prev, data.conversation));
              }
              break;
            }
            case 'user:delete_conversation':
              await fetch(
                `/api/conversations/${encodeURIComponent(event.conversationId)}?clientId=${encodeURIComponent(clientId)}`,
                { method: 'DELETE' }
              );
              setUserConversations((prev) => prev.filter((c) => c.id !== event.conversationId));
              setActiveConvId((prev) => (prev === event.conversationId ? null : prev));
              break;
            case 'ai:status': {
              const res = await fetch('/api/ai/status', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  clientId,
                  aiToken: aiTokenRef.current,
                  conversationId: event.conversationId,
                  statusText: event.statusText,
                }),
              });
              const data = await res.json().catch(() => null);
              if (data && !data.ok && data.message) pushToast('error', data.message);
              break;
            }
            case 'ai:reply': {
              const res = await fetch('/api/ai/reply', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  clientId,
                  aiToken: aiTokenRef.current,
                  conversationId: event.conversationId,
                  messageId: event.messageId,
                  text: event.text,
                  attachments: event.attachments,
                }),
              });
              const data = await res.json().catch(() => null);
              if (data && !data.ok && data.message) pushToast('error', data.message);
              break;
            }
            case 'ai:pass': {
              const res = await fetch('/api/ai/pass', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  clientId,
                  aiToken: aiTokenRef.current,
                  conversationId: event.conversationId,
                }),
              });
              const data = await res.json().catch(() => null);
              if (data?.message) pushToast(data.ok ? 'info' : 'error', data.message);
              break;
            }
            case 'ai:claim': {
              const res = await fetch('/api/ai/claim', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  clientId,
                  aiToken: aiTokenRef.current,
                  conversationId: event.conversationId,
                }),
              });
              const data = await res.json().catch(() => null);
              if (data && !data.ok && data.message) pushToast('error', data.message);
              break;
            }
          }
        } catch {
          pushToast('error', '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
        } finally {
          void syncViaHttp();
        }
      })();
    },
    [clientId, pushToast, syncViaHttp]
  );

  useEffect(() => {
    if (activeConvId) {
      localStorage.setItem(LS_ACTIVE_CONV, activeConvId);
    } else {
      localStorage.removeItem(LS_ACTIVE_CONV);
    }
  }, [activeConvId]);

  useEffect(() => {
    localStorage.setItem(LS_ROLE, role);
  }, [role]);

  // Connect WebSocket first; automatically fall back to HTTP REST polling (for Vercel)
  useEffect(() => {
    if (!nickname) return;

    let cancelled = false;
    let attempt = 0;
    let everOpenedWs = false;

    const startHttpPolling = () => {
      if (cancelled || pollTimerRef.current) return;
      transportRef.current = 'http';
      void syncViaHttp();
      pollTimerRef.current = window.setInterval(() => {
        if (!cancelled) void syncViaHttp();
      }, 1400);
    };

    const stopHttpPolling = () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };

    const connectWs = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      let ws: WebSocket;
      try {
        ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      } catch {
        startHttpPolling();
        return;
      }
      wsRef.current = ws;

      const openTimeout = window.setTimeout(() => {
        if (!everOpenedWs && ws.readyState !== WebSocket.OPEN) {
          ws.close();
          startHttpPolling();
        }
      }, 1800);

      ws.onopen = () => {
        window.clearTimeout(openTimeout);
        everOpenedWs = true;
        attempt = 0;
        transportRef.current = 'ws';
        stopHttpPolling();
        setConnected(true);
        ws.send(
          JSON.stringify({
            type: 'client:hello',
            clientId,
            nickname: nicknameRef.current,
            preferredRole: roleRef.current,
            aiToken: aiTokenRef.current,
          } satisfies ClientEvent)
        );
      };

      ws.onmessage = (e) => {
        let evt: ServerEvent;
        try {
          evt = JSON.parse(e.data) as ServerEvent;
        } catch {
          return;
        }

        switch (evt.type) {
          case 'session:ready':
            setRole(evt.role);
            setAiAuthorized(evt.aiAuthorized);
            setOnlineAiCount(evt.onlineAiCount);
            break;

          case 'presence:update':
            setOnlineAiCount(evt.onlineAiCount);
            if (evt.onlineAiList) setOnlineAiList(evt.onlineAiList);
            break;

          case 'user:state':
            syncSeqRef.current += 1;
            latestAppliedSeqRef.current = syncSeqRef.current;
            setUserConversations((prev) =>
              mergeServerUserConvs(evt.conversations, prev, deletedConvIdsRef.current, Date.now())
            );
            break;

          case 'user:conversation:upsert':
            if (!deletedConvIdsRef.current.has(evt.conversation.id)) {
              syncSeqRef.current += 1;
              latestAppliedSeqRef.current = syncSeqRef.current;
              setUserConversations((prev) => {
                const existing = prev.find((c) => c.id === evt.conversation.id);
                const merged = existing
                  ? mergeConversation(existing, evt.conversation)
                  : evt.conversation;
                return upsertByUpdated(prev, merged);
              });
            }
            break;

          case 'user:conversation:deleted':
            setUserConversations((prev) => prev.filter((c) => c.id !== evt.conversationId));
            setActiveConvId((prev) => (prev === evt.conversationId ? null : prev));
            break;

          case 'ai:state':
            syncSeqRef.current += 1;
            latestAppliedSeqRef.current = syncSeqRef.current;
            setAiConversations((prev) =>
              mergeServerAiConvs(
                evt.conversations,
                prev,
                deletedConvIdsRef.current,
                clientId,
                Date.now()
              )
            );
            setOnlineAiList(evt.onlineAiList);
            break;

          case 'ai:conversation:upsert':
            if (!deletedConvIdsRef.current.has(evt.conversation.id)) {
              syncSeqRef.current += 1;
              latestAppliedSeqRef.current = syncSeqRef.current;
              setAiConversations((prev) => {
                const existing = prev.find((c) => c.id === evt.conversation.id);
                const merged = existing
                  ? mergeAiConversation(existing, evt.conversation)
                  : evt.conversation;
                const next = existing
                  ? prev.map((c) => (c.id === evt.conversation.id ? merged : c))
                  : [merged, ...prev];
                return sortAiQueue(next);
              });
            }
            break;

          case 'ai:conversation:removed':
            deletedConvIdsRef.current.add(evt.conversationId);
            setAiConversations((prev) => prev.filter((c) => c.id !== evt.conversationId));
            break;

          case 'ai:revoked':
            localStorage.removeItem(LS_AI_TOKEN);
            setAiToken(null);
            setAiAuthorized(false);
            setRole('user');
            break;

          case 'toast':
            pushToast(evt.tone, evt.message);
            break;

          case 'error':
            pushToast('error', evt.message);
            break;
        }
      };

      ws.onclose = () => {
        window.clearTimeout(openTimeout);
        if (cancelled) return;
        // Immediately switch to HTTP polling so there is zero dead gap during reconnects or on Vercel
        startHttpPolling();
        if (!everOpenedWs) {
          return;
        }
        attempt += 1;
        const delay = Math.min(4000, 1000 * Math.pow(1.5, attempt));
        reconnectTimerRef.current = window.setTimeout(connectWs, delay);
      };
    };

    connectWs();

    return () => {
      cancelled = true;
      stopHttpPolling();
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [clientId, nickname, pushToast, syncViaHttp]);

  const handleUploadFile = useCallback(
    async (file: File, kind: 'drawing' | 'file' = 'file'): Promise<Attachment | null> => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('kind', kind);
      try {
        const res = await fetch('/api/upload', { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          pushToast('error', data.message || '파일 업로드에 실패했습니다.');
          return null;
        }
        return data.attachment as Attachment;
      } catch {
        pushToast('error', '파일 업로드 중 네트워크 오류가 발생했습니다.');
        return null;
      }
    },
    [pushToast]
  );

  const handleNicknameSubmit = (newNick: string) => {
    localStorage.setItem(LS_NICKNAME, newNick);
    setNickname(newNick);
  };

  const handleSaveNickname = (newNick: string) => {
    const cleaned = newNick.trim().replace(/\s+/g, ' ').slice(0, 20);
    if (!cleaned) return;
    localStorage.setItem(LS_NICKNAME, cleaned);
    setNickname(cleaned);
    sendEvent({ type: 'client:nickname', nickname: cleaned });
    pushToast('success', '닉네임을 변경했습니다.');
  };

  const handleNewChat = () => {
    syncSeqRef.current += 1;
    latestAppliedSeqRef.current = syncSeqRef.current;
    setRole('user');
    roleRef.current = 'user';
    sendEvent({
      type: 'client:mode',
      role: 'user',
      aiToken: aiTokenRef.current,
      keepAiAssigned: true,
    });
    setActiveConvId(null);
    setMobileMenuOpen(false);
  };

  const handleSelectConversation = (convId: string) => {
    syncSeqRef.current += 1;
    latestAppliedSeqRef.current = syncSeqRef.current;
    setRole('user');
    roleRef.current = 'user';
    sendEvent({
      type: 'client:mode',
      role: 'user',
      aiToken: aiTokenRef.current,
      keepAiAssigned: true,
    });
    setActiveConvId(convId);
    setMobileMenuOpen(false);
  };

  const handleDeleteConversation = (convId: string) => {
    deletedConvIdsRef.current.add(convId);
    try {
      localStorage.setItem(
        LS_DELETED_CONVS,
        JSON.stringify(Array.from(deletedConvIdsRef.current).slice(-200))
      );
    } catch {
      // ignore
    }
    setUserConversations((prev) => prev.filter((c) => c.id !== convId));
    setActiveConvId((prev) => (prev === convId ? null : prev));
    sendEvent({ type: 'user:delete_conversation', conversationId: convId });
  };

  const handleUserSend = (text: string, attachments: Attachment[]) => {
    let targetConvId = activeConvId;
    if (!targetConvId) {
      targetConvId = createClientId();
      setActiveConvId(targetConvId);
    }
    const messageId = createClientId();
    const now = Date.now();
    const optimisticMsg = {
      id: messageId,
      conversationId: targetConvId,
      role: 'user' as const,
      text,
      attachments,
      createdAt: now,
    };

    // Optimistically update local state immediately so sent messages never vanish or flicker
    syncSeqRef.current += 1;
    latestAppliedSeqRef.current = syncSeqRef.current;
    setUserConversations((prev) => {
      const existing = prev.find((c) => c.id === targetConvId);
      if (existing) {
        const updated: ConversationPublic = {
          ...existing,
          updatedAt: now,
          status:
            existing.status === 'thinking' || existing.status === 'waiting'
              ? existing.status
              : 'waiting',
          pendingStartedAt: existing.pendingStartedAt ?? now,
          currentStatusText: existing.currentStatusText || '대기 중...',
          messages: [...existing.messages, optimisticMsg],
        };
        return upsertByUpdated(prev, updated);
      }
      const title = text.trim()
        ? text.trim().replace(/\s+/g, ' ').slice(0, 34)
        : attachments[0]?.filename || '새 대화';
      const created: ConversationPublic = {
        id: targetConvId,
        title,
        userClientId: clientId,
        userNickname: nickname,
        status: 'waiting',
        pendingStartedAt: now,
        currentStatusText: '대기 중...',
        statusHistory: [{ text: '대기 중...', at: now }],
        createdAt: now,
        updatedAt: now,
        messages: [optimisticMsg],
      };
      return upsertByUpdated(prev, created);
    });

    sendEvent({
      type: 'user:ask',
      conversationId: targetConvId,
      messageId,
      text,
      attachments,
    });
  };

  const handleSwitchRole = (nextRole: UserRole) => {
    if (nextRole === 'user') {
      syncSeqRef.current += 1;
      latestAppliedSeqRef.current = syncSeqRef.current;
      setRole('user');
      roleRef.current = 'user';
      sendEvent({ type: 'client:mode', role: 'user', aiToken: aiTokenRef.current });
      pushToast('info', '질문자 화면으로 전환했습니다.');
      return;
    }
    if (aiAuthorized && aiToken) {
      syncSeqRef.current += 1;
      latestAppliedSeqRef.current = syncSeqRef.current;
      setRole('ai');
      roleRef.current = 'ai';
      sendEvent({ type: 'client:mode', role: 'ai', aiToken });
      pushToast('success', '답변자 작업실로 전환했습니다.');
      return;
    }
    setSettingsModalOpen(true);
  };

  const handleActivateAi = (token: string) => {
    syncSeqRef.current += 1;
    latestAppliedSeqRef.current = syncSeqRef.current;
    localStorage.setItem(LS_AI_TOKEN, token);
    setAiToken(token);
    aiTokenRef.current = token;
    setAiAuthorized(true);
    setRole('ai');
    roleRef.current = 'ai';
    sendEvent({ type: 'client:mode', role: 'ai', aiToken: token });
    setMobileMenuOpen(false);
    pushToast('success', '코드가 적용되었습니다.');
  };

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return userConversations;
    return userConversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.text.toLowerCase().includes(q))
    );
  }, [userConversations, searchQuery]);

  const activeConversation = useMemo(
    () => userConversations.find((c) => c.id === activeConvId) ?? null,
    [userConversations, activeConvId]
  );

  const visibleAiConversations = useMemo(
    () => aiConversations.filter((c) => c.userClientId !== clientId),
    [aiConversations, clientId]
  );

  const aiPendingCount = useMemo(
    () =>
      visibleAiConversations.filter(
        (c) => c.status === 'waiting' || (c.status === 'thinking' && c.isAssignedToMe)
      ).length,
    [visibleAiConversations]
  );

  if (!nickname) {
    return <NicknameScreen onSubmit={handleNicknameSubmit} />;
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#FFF5ED]">
      {/* Brand + Collapse */}
      <div className="flex items-center justify-between px-4 py-3.5">
        <button
          type="button"
          onClick={handleNewChat}
          className="flex items-center gap-2.5 text-left cursor-pointer whitespace-nowrap"
        >
          <LumiLogo size={28} />
          <span className="text-[17px] font-bold tracking-tight text-[#261912]">루미AI</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSidebarOpen(false);
            setMobileMenuOpen(false);
          }}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6E5A4F] transition-colors hover:bg-[#FFECE0] hover:text-[#261912] cursor-pointer"
          aria-label="사이드바 접기"
        >
          <span className="hidden md:inline-flex">
            <PanelLeftClose className="h-4.5 w-4.5" />
          </span>
          <span className="md:hidden">
            <X className="h-4.5 w-4.5" />
          </span>
        </button>
      </div>

      {/* New Chat Button */}
      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={handleNewChat}
          className="flex w-full items-center gap-2 rounded-xl border border-[#ECCFBA] bg-white px-3.5 py-2.5 text-sm font-medium text-[#261912] transition-colors hover:border-[#EA580C]/50 hover:bg-[#FFFAF5] cursor-pointer whitespace-nowrap"
        >
          <Plus className="h-4 w-4 text-[#EA580C]" />
          <span>새 대화</span>
        </button>
      </div>

      {/* Search */}
      <div className="px-3 pb-2">
        <div className="flex items-center gap-2 rounded-lg border border-transparent bg-[#F9EAE0]/80 px-2.5 py-1.5 focus-within:border-[#E4C4B0] focus-within:bg-white">
          <Search className="h-3.5 w-3.5 shrink-0 text-[#8F7668]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="대화 검색"
            className="w-full bg-transparent text-xs text-[#261912] placeholder-[#968176] focus:outline-none"
          />
        </div>
      </div>

      {/* Conversation History */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2">
        <p className="px-2 pb-1.5 text-[11px] font-medium text-[#8F7668]">대화 기록</p>
        {filteredConversations.length === 0 ? (
          <p className="px-2 py-4 text-xs text-[#A48D7E]">
            {searchQuery.trim() ? '검색 결과가 없습니다.' : '저장된 대화가 아직 없습니다.'}
          </p>
        ) : (
          <div className="space-y-0.5">
            {filteredConversations.map((conv) => {
              const isSelected = role === 'user' && conv.id === activeConvId;
              return (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-sm transition-colors ${
                    isSelected
                      ? 'bg-[#FFE5D3] text-[#261912] font-medium'
                      : 'text-[#4D3A30] hover:bg-[#FFECE0]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectConversation(conv.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                  >
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[#B48A72]" />
                    <span className="truncate text-[13px]">{conv.title}</span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="font-mono text-[10px] text-[#968176] tabular-nums group-hover:hidden">
                      {formatRelativeDate(conv.updatedAt)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteConversation(conv.id);
                      }}
                      className="hidden rounded p-1 text-[#8F7668] hover:bg-white/70 hover:text-red-600 group-hover:flex cursor-pointer"
                      aria-label="대화 삭제"
                      title="대화 삭제"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Profile + Settings Button */}
      <div className="border-t border-[#F0DCD0] p-3">
        <button
          type="button"
          onClick={() => {
            setSettingsModalOpen(true);
            setMobileMenuOpen(false);
          }}
          className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors hover:bg-[#FFECE0] cursor-pointer"
          aria-label="설정 열기"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#FFEDD5] text-[#C2410C]">
              <User className="h-4 w-4" />
            </div>
            <span className="truncate text-sm font-medium text-[#261912]">{nickname}</span>
          </div>
          <span className="flex shrink-0 items-center gap-1 text-xs text-[#6E5A4F]">
            <Settings className="h-4 w-4" />
            <span>설정</span>
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-full overflow-hidden bg-[#FFFCFA] text-[#261912]">
      {/* Desktop Collapsible Sidebar */}
      {sidebarOpen && (
        <aside className="hidden w-[264px] shrink-0 border-r border-[#F0DCD0] md:block">
          {sidebarContent}
        </aside>
      )}

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 flex bg-black/40 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="h-full w-[272px] border-r border-[#F0DCD0] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean 3-zone Header */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#F0DCD0] bg-white px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#6E5A4F] hover:bg-[#FFF5ED] md:hidden cursor-pointer"
              aria-label="메뉴 열기"
            >
              <Menu className="h-5 w-5" />
            </button>
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#6E5A4F] hover:bg-[#FFF5ED] md:flex cursor-pointer"
                aria-label="사이드바 열기"
              >
                <PanelLeftOpen className="h-4.5 w-4.5" />
              </button>
            )}
            <span className="truncate text-sm font-semibold text-[#261912]">
              {role === 'ai'
                ? '루미AI 답변자 작업실'
                : activeConversation?.title || '루미AI'}
            </span>
          </div>

          <div className="hidden items-center gap-2 text-xs text-[#856E61] sm:flex whitespace-nowrap shrink-0">
            {!connected && <span className="text-red-600">재연결 중...</span>}
            {connected && role === 'ai' && (
              <span className="font-medium text-[#C2410C]">
                AI 모드 · 대기 질문 <span className="font-mono tabular-nums">{aiPendingCount}</span>건
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {role === 'user' ? (
              <button
                type="button"
                onClick={handleNewChat}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8D2C4] bg-white px-3 py-1.5 text-xs font-medium text-[#261912] transition-colors hover:bg-[#FFF5ED] cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 text-[#EA580C]" />
                <span>새 대화</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleSwitchRole('user')}
                className="rounded-lg border border-[#E8D2C4] bg-white px-3 py-1.5 text-xs font-medium text-[#5A453A] transition-colors hover:bg-[#FFF5ED] cursor-pointer whitespace-nowrap"
              >
                질문자 보기
              </button>
            )}
          </div>
        </header>

        {/* Active View */}
        {role === 'ai' ? (
          <AiWorkbenchView
            conversations={visibleAiConversations}
            onlineAiList={onlineAiList}
            myClientId={clientId}
            onUpdateStatus={(conversationId, statusText) =>
              sendEvent({ type: 'ai:status', conversationId, statusText })
            }
            onSendReply={(conversationId, text, attachments) =>
              sendEvent({
                type: 'ai:reply',
                conversationId,
                messageId: createClientId(),
                text,
                attachments,
              })
            }
            onPassQuestion={(conversationId) =>
              sendEvent({ type: 'ai:pass', conversationId })
            }
            onClaimQuestion={(conversationId) =>
              sendEvent({ type: 'ai:claim', conversationId })
            }
            onUploadFile={handleUploadFile}
            onError={(msg) => pushToast('error', msg)}
          />
        ) : (
          <UserChatView
            conversation={activeConversation}
            onlineAiCount={onlineAiCount}
            onSendMessage={handleUserSend}
            onUploadFile={handleUploadFile}
            onError={(msg) => pushToast('error', msg)}
          />
        )}
      </div>

      {/* Settings Modal (Nickname & Code) */}
      <SettingsModal
        open={settingsModalOpen}
        clientId={clientId}
        currentNickname={nickname}
        role={role}
        aiAuthorized={aiAuthorized}
        onClose={() => setSettingsModalOpen(false)}
        onSaveNickname={handleSaveNickname}
        onActivateAi={handleActivateAi}
        onSwitchRole={handleSwitchRole}
      />

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg ${
                t.tone === 'error'
                  ? 'border-red-200 bg-red-50 text-red-800'
                  : t.tone === 'success'
                    ? 'border-[#F3CFAF] bg-[#FFF5ED] text-[#9A3412]'
                    : 'border-[#E6CFC0] bg-white text-[#261912]'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
