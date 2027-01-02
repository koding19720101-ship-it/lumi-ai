import crypto from 'crypto';
import path from 'path';
import type {
  Attachment,
  AttachmentKind,
  ChatMessage,
  ConversationForAi,
  ConversationPublic,
  OnlineAiInfo,
  StatusStep,
  UserRole,
} from '../types.js';
import {
  isRedisConfigured,
  loadPresence,
  loadStore,
  saveFileBinary,
  savePresence,
  saveStore,
  type PersistedStore,
  type StoredConversation,
  type StoredFileMeta,
} from './storage.js';

export const AI_MODE_PASSWORD = process.env.AI_MODE_PASSWORD || 'lumi1234';
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5MB
export const HTTP_ONLINE_TTL_MS = 12_000; // Fresh HTTP presence (polling runs every 1.4s)
export const AI_CLAIM_PROTECT_MS = 45_000; // Protect an assigned AI from takeover during background throttling
export const PRESENCE_TTL_MS = 45_000; // Retention window before pruning presence records
export const AI_REASSIGN_GRACE_MS = 120_000; // 2m grace before releasing an assigned chat on network drop
export const WAITING_STATUS_TEXT = '대기 중...';

function deriveSigningKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(`lumi-ai-token-v1:${secret}`).digest();
}

function signAiToken(clientId: string): string {
  const payload = Buffer.from(clientId, 'utf-8').toString('base64url');
  const issuedAt = String(Date.now());
  const data = `${payload}.${issuedAt}`;
  const sig = crypto
    .createHmac('sha256', deriveSigningKey(AI_MODE_PASSWORD))
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

function verifySignedAiToken(token: string, expectedClientId: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [payload, issuedAt, sig] = parts;
  if (!payload || !issuedAt || !sig) return false;

  const data = `${payload}.${issuedAt}`;
  const expectedSig = crypto
    .createHmac('sha256', deriveSigningKey(AI_MODE_PASSWORD))
    .update(data)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return false;

  try {
    const decodedClientId = Buffer.from(payload, 'base64url').toString('utf-8');
    return decodedClientId === expectedClientId;
  } catch {
    return false;
  }
}

function isTokenValidForClient(
  store: PersistedStore,
  clientId: string,
  aiToken?: string | null
): boolean {
  if (!aiToken || !clientId) return false;
  if (verifySignedAiToken(aiToken, clientId)) return true;
  const legacyOwner = store.aiTokenHashes[hashSecret(aiToken)] ?? null;
  return legacyOwner === clientId;
}

export function hashSecret(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function safeComparePassword(input: string, expected: string): boolean {
  const a = Buffer.from(hashSecret(input), 'hex');
  const b = Buffer.from(hashSecret(expected), 'hex');
  return crypto.timingSafeEqual(a, b);
}

export function sanitizeNickname(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, 20);
}

export function sanitizeText(raw: unknown, maxLen = 8000): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

export function sanitizeStatusText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, 60);
}

export function decodeOriginalFilename(rawName: string): string {
  try {
    const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
    if (!decoded.includes('\uFFFD') && decoded !== rawName) {
      return decoded;
    }
  } catch {
    // ignore
  }
  return rawName;
}

export function isSafeInlineImageMime(mime: string): boolean {
  return (
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp' ||
    mime === 'image/gif'
  );
}

export function isTextPreviewable(filename: string, mimeType: string): boolean {
  if (mimeType.startsWith('text/')) return true;
  if (mimeType === 'application/json' || mimeType === 'application/javascript') return true;
  const lower = filename.toLowerCase();
  const exts = [
    '.py',
    '.js',
    '.ts',
    '.tsx',
    '.jsx',
    '.html',
    '.css',
    '.json',
    '.txt',
    '.md',
    '.c',
    '.cpp',
    '.h',
    '.java',
    '.sql',
    '.xml',
    '.yaml',
    '.yml',
    '.csv',
    '.sh',
  ];
  return exts.some((ext) => lower.endsWith(ext));
}

function makeConversationTitle(text: string, attachments: Attachment[]): string {
  if (text.length > 0) {
    const singleLine = text.replace(/\s+/g, ' ').trim();
    return singleLine.length > 34 ? `${singleLine.slice(0, 34)}…` : singleLine;
  }
  if (attachments.length > 0) {
    return attachments[0].filename;
  }
  return '새 대화';
}

export function toPublicConversation(conv: StoredConversation): ConversationPublic {
  return {
    id: conv.id,
    title: conv.title,
    userClientId: conv.userClientId,
    userNickname: conv.userNickname,
    status: conv.status,
    pendingStartedAt: conv.pendingStartedAt,
    currentStatusText: conv.currentStatusText,
    statusHistory: conv.statusHistory,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
    messages: conv.messages,
  };
}

export function toAiConversation(
  conv: StoredConversation,
  viewerAiClientId: string
): ConversationForAi {
  return {
    ...toPublicConversation(conv),
    assignedAiClientId: conv.assignedAiClientId,
    isAssignedToMe: conv.assignedAiClientId === viewerAiClientId,
  };
}

// Optional live WebSocket presence hook (registered only by server.ts)
type LiveSocketPresenceProvider = () => Array<{
  clientId: string;
  nickname: string;
  role: UserRole;
  aiAuthorized: boolean;
}>;

type StateChangeListener = (changedConversations: StoredConversation[], deletedId?: string) => void;

let wsPresenceProvider: LiveSocketPresenceProvider | null = null;
const changeListeners = new Set<StateChangeListener>();

export function registerWsPresenceProvider(provider: LiveSocketPresenceProvider | null): void {
  wsPresenceProvider = provider;
}

export function onStoreChange(listener: StateChangeListener): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function emitChange(changed: StoredConversation[], deletedId?: string): void {
  for (const listener of changeListeners) {
    listener(changed, deletedId);
  }
}

let cachedStore: PersistedStore | null = null;

async function getStore(forceReload = false): Promise<PersistedStore> {
  const useRedis = isRedisConfigured();
  if (!cachedStore || forceReload || useRedis) {
    try {
      cachedStore = await loadStore();
      if (useRedis) {
        const redisPresence = await loadPresence();
        if (Object.keys(redisPresence).length > 0) {
          cachedStore.presence = redisPresence;
        }
      }
    } catch (err) {
      console.error('[LumiAI] Failed to load store, keeping last known snapshot:', err);
      if (!cachedStore) {
        throw err;
      }
    }
  }
  return cachedStore;
}

async function persistPresence(store: PersistedStore): Promise<void> {
  if (isRedisConfigured()) {
    await savePresence(store.presence);
  }
}

function pruneStalePresence(store: PersistedStore, now: number): boolean {
  let pruned = false;
  for (const [id, rec] of Object.entries(store.presence)) {
    if (now - rec.lastSeenAt > PRESENCE_TTL_MS * 3) {
      delete store.presence[id];
      pruned = true;
    }
  }
  return pruned;
}

function ensureAiPresence(
  store: PersistedStore,
  clientId: string,
  nickname?: string,
  now = Date.now(),
  viaWs?: boolean
): boolean {
  const prev = store.presence[clientId];
  const nextNick = nickname ? sanitizeNickname(nickname) : prev?.nickname || '';
  const nextViaWs = viaWs !== undefined ? viaWs : prev?.viaWs ?? hasLiveAiSocket(clientId);
  const shouldWrite =
    !prev ||
    prev.role !== 'ai' ||
    !prev.aiAuthorized ||
    prev.viaWs !== nextViaWs ||
    (nextNick && prev.nickname !== nextNick) ||
    now - prev.lastSeenAt > 3000;

  store.presence[clientId] = {
    clientId,
    nickname: nextNick,
    role: 'ai',
    aiAuthorized: true,
    lastSeenAt: now,
    viaWs: nextViaWs,
  };
  return shouldWrite;
}

export function getOnlineAiListFromStore(store: PersistedStore, now = Date.now()): OnlineAiInfo[] {
  const unique = new Map<string, string>();

  // 1) Fresh HTTP-polled AI clients only (closed WS sockets must NOT linger as ghost AIs)
  for (const rec of Object.values(store.presence)) {
    if (
      !rec.viaWs &&
      rec.role === 'ai' &&
      rec.aiAuthorized &&
      now - rec.lastSeenAt <= HTTP_ONLINE_TTL_MS
    ) {
      unique.set(rec.clientId, rec.nickname);
    }
  }

  // 2) Live WebSocket AI clients (Node server — authoritative when connected via WS)
  if (wsPresenceProvider) {
    for (const sock of wsPresenceProvider()) {
      if (sock.role === 'ai' && sock.aiAuthorized) {
        unique.set(sock.clientId, sock.nickname);
      }
    }
  }

  return Array.from(unique.entries()).map(([clientId, nickname]) => ({ clientId, nickname }));
}

export function getOnlineUsersCountFromStore(store: PersistedStore, now = Date.now()): number {
  const unique = new Set<string>();
  for (const rec of Object.values(store.presence)) {
    if (!rec.viaWs && now - rec.lastSeenAt <= HTTP_ONLINE_TTL_MS) {
      unique.add(rec.clientId);
    }
  }
  if (wsPresenceProvider) {
    for (const sock of wsPresenceProvider()) {
      unique.add(sock.clientId);
    }
  }
  return unique.size;
}

export function isAiBusy(store: PersistedStore, aiClientId: string): boolean {
  return store.conversations.some(
    (c) => c.status === 'thinking' && c.assignedAiClientId === aiClientId
  );
}

/**
 * Picks randomly ONLY among online AI responders who are NOT currently busy
 * working on another question (and excludes specified clientIds).
 */
export function pickRandomIdleOnlineAi(
  store: PersistedStore,
  excludeClientIds: string[] = [],
  now = Date.now()
): string | null {
  const online = getOnlineAiListFromStore(store, now);
  const idlePool = online.filter(
    (ai) => !excludeClientIds.includes(ai.clientId) && !isAiBusy(store, ai.clientId)
  );
  if (idlePool.length === 0) return null;
  const idx = Math.floor(Math.random() * idlePool.length);
  return idlePool[idx].clientId;
}

function hasLiveAiSocket(clientId: string | null): boolean {
  if (!clientId || !wsPresenceProvider) return false;
  return wsPresenceProvider().some(
    (sock) => sock.clientId === clientId && sock.role === 'ai' && sock.aiAuthorized
  );
}

export function isClientOnlineAsAi(
  store: PersistedStore,
  clientId: string | null,
  now = Date.now()
): boolean {
  if (!clientId) return false;
  return getOnlineAiListFromStore(store, now).some((a) => a.clientId === clientId);
}

function isOwnerProtected(
  store: PersistedStore,
  conv: StoredConversation,
  now = Date.now()
): boolean {
  const ownerId = conv.assignedAiClientId;
  if (!ownerId) return false;
  if (hasLiveAiSocket(ownerId)) return true;
  const rec = store.presence[ownerId];
  if (rec && rec.role === 'ai' && rec.aiAuthorized && now - rec.lastSeenAt <= AI_CLAIM_PROTECT_MS) {
    return true;
  }
  const lastConvActivity = conv.updatedAt ?? conv.pendingStartedAt ?? 0;
  return now - lastConvActivity <= HTTP_ONLINE_TTL_MS;
}

function releaseOfflineAiConversations(
  store: PersistedStore,
  now: number,
  explicitlyExitedAiIds: Set<string> = new Set()
): StoredConversation[] {
  const changed: StoredConversation[] = [];
  const onlineSet = new Set(getOnlineAiListFromStore(store, now).map((a) => a.clientId));

  for (const conv of store.conversations) {
    if (conv.status !== 'thinking' || !conv.assignedAiClientId) continue;

    const ownerId = conv.assignedAiClientId;
    const explicitlyLeft = explicitlyExitedAiIds.has(ownerId);
    const isOnlineNow = onlineSet.has(ownerId);
    if (isOnlineNow && !explicitlyLeft) continue;

    // On unexpected disconnect/blip, wait a full grace period AND never steal from a solo AI
    if (!explicitlyLeft) {
      const lastSeen = store.presence[ownerId]?.lastSeenAt ?? 0;
      const lastConvActivity = conv.updatedAt ?? conv.pendingStartedAt ?? 0;
      const referenceTime = Math.max(lastSeen, lastConvActivity);
      if (now - referenceTime < AI_REASSIGN_GRACE_MS) {
        continue;
      }
      const hasOtherOnlineAi = Array.from(onlineSet).some(
        (id) => id !== ownerId && id !== conv.userClientId
      );
      if (!hasOtherOnlineAi) {
        // Keep the question attached to the solo AI so brief network blips never kick them off
        continue;
      }
    }

    const nextAi = pickRandomIdleOnlineAi(store, [conv.userClientId, ownerId], now);
    if (nextAi) {
      conv.assignedAiClientId = nextAi;
      conv.status = 'thinking';
      const step: StatusStep = { text: '생각하는 중...', at: now };
      conv.currentStatusText = step.text;
      conv.statusHistory = [...conv.statusHistory.slice(-39), step];
    } else {
      conv.assignedAiClientId = null;
      conv.status = 'waiting';
      conv.currentStatusText = WAITING_STATUS_TEXT;
      conv.statusHistory = [
        ...conv.statusHistory.slice(-39),
        { text: WAITING_STATUS_TEXT, at: now },
      ];
    }
    conv.updatedAt = now;
    changed.push(conv);
  }
  return changed;
}

function assignWaitingConversationsInStore(
  store: PersistedStore,
  now: number
): StoredConversation[] {
  const changed: StoredConversation[] = [];
  const waiting = store.conversations
    .filter((c) => c.status === 'waiting')
    .sort((a, b) => (a.pendingStartedAt ?? a.createdAt) - (b.pendingStartedAt ?? b.createdAt));

  for (const conv of waiting) {
    const picked = pickRandomIdleOnlineAi(store, [conv.userClientId], now);
    if (!picked) break; // No idle AI left — keep remaining conversations waiting!
    conv.assignedAiClientId = picked;
    conv.status = 'thinking';
    conv.currentStatusText = '생각하는 중...';
    const step: StatusStep = { text: '생각하는 중...', at: now };
    conv.statusHistory = [...conv.statusHistory.slice(-39), step];
    conv.updatedAt = now;
    changed.push(conv);
  }
  return changed;
}

function validateAttachments(store: PersistedStore, raw: unknown): Attachment[] {
  if (!Array.isArray(raw)) return [];
  const valid: Attachment[] = [];
  for (const item of raw.slice(0, 6)) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof (item as { id?: unknown }).id === 'string' ? (item as { id: string }).id : '';
    const meta = store.files[id];
    if (!meta) continue;
    valid.push({
      id: meta.id,
      kind: meta.kind,
      filename: meta.filename,
      mimeType: meta.mimeType,
      size: meta.size,
      url: `/api/files/${meta.id}`,
    });
  }
  return valid;
}

export function getUserConversations(store: PersistedStore, clientId: string): ConversationPublic[] {
  return store.conversations
    .filter((c) => c.userClientId === clientId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(toPublicConversation);
}

export function getAiConversations(store: PersistedStore, aiClientId: string): ConversationForAi[] {
  return store.conversations
    .filter(
      (c) =>
        c.userClientId !== aiClientId &&
        (c.status === 'waiting' ||
          c.status === 'thinking' ||
          c.assignedAiClientId === aiClientId)
    )
    .sort((a, b) => {
      const aPending = a.status === 'waiting' || a.status === 'thinking';
      const bPending = b.status === 'waiting' || b.status === 'thinking';
      if (aPending && !bPending) return -1;
      if (!aPending && bPending) return 1;
      if (aPending && bPending) {
        return (a.pendingStartedAt ?? a.updatedAt) - (b.pendingStartedAt ?? b.updatedAt);
      }
      return b.updatedAt - a.updatedAt;
    })
    .map((c) => toAiConversation(c, aiClientId));
}

export function getBusyAiIds(store: PersistedStore): Set<string> {
  const busy = new Set<string>();
  for (const c of store.conversations) {
    if (c.status === 'thinking' && c.assignedAiClientId) {
      busy.add(c.assignedAiClientId);
    }
  }
  return busy;
}

export async function verifyAiPassword(
  password: string,
  clientId: string
): Promise<{ ok: true; aiToken: string } | { ok: false; status: number; message: string }> {
  if (!clientId || clientId.length > 100) {
    return { ok: false, status: 400, message: '잘못된 사용자 식별자입니다.' };
  }
  if (!safeComparePassword(password, AI_MODE_PASSWORD)) {
    return { ok: false, status: 401, message: '유효하지 않은 코드입니다.' };
  }
  const store = await getStore();
  const token = signAiToken(clientId);
  store.aiTokenHashes[hashSecret(token)] = clientId;
  await saveStore(store);
  return { ok: true, aiToken: token };
}

export async function syncClientState(params: {
  clientId: string;
  nickname: string;
  preferredRole?: UserRole;
  aiToken?: string | null;
  touchHttpPresence?: boolean;
}): Promise<{
  ok: true;
  clientId: string;
  nickname: string;
  role: UserRole;
  aiAuthorized: boolean;
  onlineAiCount: number;
  onlineUsersCount: number;
  onlineAiList?: OnlineAiInfo[];
  userConversations: ConversationPublic[];
  aiConversations?: ConversationForAi[];
}> {
  const store = await getStore();
  const now = Date.now();
  const nickname = sanitizeNickname(params.nickname);
  const aiAuthorized = isTokenValidForClient(store, params.clientId, params.aiToken);
  const role: UserRole = params.preferredRole === 'ai' && aiAuthorized ? 'ai' : 'user';

  let presenceDirty = pruneStalePresence(store, now);
  let storeDirty = false;

  if (params.touchHttpPresence || (role === 'ai' && aiAuthorized)) {
    const prev = store.presence[params.clientId];
    // Never let a second user-mode tab downgrade a client that still has a live AI socket
    const keepAiRole = role === 'user' && hasLiveAiSocket(params.clientId);
    const effectiveRole: UserRole = keepAiRole ? 'ai' : role;
    const effectiveAuthorized = keepAiRole ? true : aiAuthorized;
    const viaWs = !params.touchHttpPresence || keepAiRole;
    const shouldUpdate =
      !prev ||
      prev.nickname !== nickname ||
      prev.role !== effectiveRole ||
      prev.aiAuthorized !== effectiveAuthorized ||
      prev.viaWs !== viaWs ||
      now - prev.lastSeenAt > 3000;
    store.presence[params.clientId] = {
      clientId: params.clientId,
      nickname,
      role: effectiveRole,
      aiAuthorized: effectiveAuthorized,
      lastSeenAt: now,
      viaWs,
    };
    if (shouldUpdate) presenceDirty = true;
  }

  for (const conv of store.conversations) {
    if (conv.userClientId === params.clientId && nickname && conv.userNickname !== nickname) {
      conv.userNickname = nickname;
      storeDirty = true;
    }
  }

  const released = releaseOfflineAiConversations(store, now);
  const assigned = assignWaitingConversationsInStore(store, now);
  const changed = [...released, ...assigned];
  if (changed.length > 0) storeDirty = true;

  if (presenceDirty) {
    if (isRedisConfigured()) {
      await persistPresence(store);
    } else {
      storeDirty = true;
    }
  }

  if (storeDirty) {
    await saveStore(store);
    if (changed.length > 0) emitChange(changed);
  }

  const aiList = getOnlineAiListFromStore(store, now);
  const busySet = getBusyAiIds(store);
  const enrichedAiList: OnlineAiInfo[] = aiList.map((a) => ({
    clientId: a.clientId,
    nickname: a.nickname,
    busy: busySet.has(a.clientId),
  }));

  return {
    ok: true,
    clientId: params.clientId,
    nickname,
    role,
    aiAuthorized,
    onlineAiCount: aiList.length,
    onlineUsersCount: getOnlineUsersCountFromStore(store, now),
    ...(role === 'ai' && aiAuthorized ? { onlineAiList: enrichedAiList } : {}),
    userConversations: getUserConversations(store, params.clientId),
    ...(role === 'ai' && aiAuthorized
      ? { aiConversations: getAiConversations(store, params.clientId) }
      : {}),
  };
}

export async function updateClientNickname(
  clientId: string,
  rawNickname: unknown
): Promise<boolean> {
  const nextNick = sanitizeNickname(rawNickname);
  if (!nextNick) return false;
  const store = await getStore();
  const changed: StoredConversation[] = [];
  if (store.presence[clientId]) {
    store.presence[clientId].nickname = nextNick;
    store.presence[clientId].lastSeenAt = Date.now();
  }
  for (const conv of store.conversations) {
    if (conv.userClientId === clientId && conv.userNickname !== nextNick) {
      conv.userNickname = nextNick;
      changed.push(conv);
    }
  }
  await saveStore(store);
  if (changed.length > 0) emitChange(changed);
  return true;
}

export async function setClientMode(params: {
  clientId: string;
  nickname: string;
  role: UserRole;
  aiToken?: string | null;
  touchHttpPresence?: boolean;
  keepAiAssigned?: boolean;
}): Promise<{ ok: true; role: UserRole; aiAuthorized: boolean } | { ok: false; revoked: true }> {
  const store = await getStore();
  const now = Date.now();
  const aiAuthorized =
    isTokenValidForClient(store, params.clientId, params.aiToken) ||
    (params.role === 'user' && Boolean(store.presence[params.clientId]?.aiAuthorized));

  if (params.role === 'ai' && !aiAuthorized) {
    return { ok: false, revoked: true };
  }

  const prevRole = store.presence[params.clientId]?.role;
  const nextRole: UserRole = params.role === 'ai' && aiAuthorized ? 'ai' : 'user';
  const liveAiSocketExists = hasLiveAiSocket(params.clientId);
  const storedRole: UserRole =
    nextRole === 'user' && (params.keepAiAssigned || liveAiSocketExists) ? 'ai' : nextRole;
  store.presence[params.clientId] = {
    clientId: params.clientId,
    nickname: sanitizeNickname(params.nickname) || store.presence[params.clientId]?.nickname || '',
    role: storedRole,
    aiAuthorized: aiAuthorized || storedRole === 'ai',
    lastSeenAt: now,
    viaWs: !params.touchHttpPresence || liveAiSocketExists,
  };

  // Only immediately release when the AI intentionally exits AI mode (and no other live AI socket remains)
  const explicitExit = new Set<string>();
  if (
    nextRole === 'user' &&
    !params.keepAiAssigned &&
    !liveAiSocketExists &&
    (prevRole === 'ai' || !params.touchHttpPresence)
  ) {
    explicitExit.add(params.clientId);
  }

  const released = releaseOfflineAiConversations(store, now, explicitExit);
  const assigned = assignWaitingConversationsInStore(store, now);
  await persistPresence(store);
  const changed = [...released, ...assigned];
  if (!isRedisConfigured() || changed.length > 0) {
    await saveStore(store);
  }
  if (changed.length > 0) emitChange(changed);

  return { ok: true, role: nextRole, aiAuthorized };
}

export async function removeHttpPresence(clientId: string): Promise<void> {
  const store = await getStore();
  const now = Date.now();
  if (store.presence[clientId]) {
    delete store.presence[clientId];
  }
  const released = releaseOfflineAiConversations(store, now, new Set([clientId]));
  const assigned = assignWaitingConversationsInStore(store, now);
  await persistPresence(store);
  const changed = [...released, ...assigned];
  if (!isRedisConfigured() || changed.length > 0) {
    await saveStore(store);
  }
  if (changed.length > 0) emitChange(changed);
}

export async function touchAiHeartbeat(clientId: string, nickname: string): Promise<void> {
  const store = await getStore();
  const shouldWrite = ensureAiPresence(store, clientId, nickname, Date.now(), true);
  if (shouldWrite) {
    await persistPresence(store);
  }
}

export async function handleClientDisconnect(): Promise<void> {
  const store = await getStore();
  const now = Date.now();
  const released = releaseOfflineAiConversations(store, now);
  const assigned = assignWaitingConversationsInStore(store, now);
  if (released.length > 0 || assigned.length > 0) {
    await saveStore(store);
    emitChange([...released, ...assigned]);
  }
}

export async function askQuestion(params: {
  clientId: string;
  nickname: string;
  conversationId: string | null;
  messageId: string;
  text: string;
  attachments?: unknown;
}): Promise<ConversationPublic | null> {
  const store = await getStore();
  const text = sanitizeText(params.text);
  const attachments = validateAttachments(store, params.attachments);
  if (!text && attachments.length === 0) return null;

  const nickname = sanitizeNickname(params.nickname) || '익명';
  const messageId =
    typeof params.messageId === 'string' && params.messageId.trim()
      ? params.messageId.trim().slice(0, 100)
      : crypto.randomUUID();

  const now = Date.now();
  let conv = params.conversationId
    ? store.conversations.find(
        (c) => c.id === params.conversationId && c.userClientId === params.clientId
      )
    : undefined;

  if (conv) {
    if (conv.messages.some((m) => m.id === messageId)) {
      return toPublicConversation(conv);
    }
  } else {
    conv = {
      id:
        params.conversationId && !store.conversations.some((c) => c.id === params.conversationId)
          ? params.conversationId
          : crypto.randomUUID(),
      title: makeConversationTitle(text, attachments),
      userClientId: params.clientId,
      userNickname: nickname,
      assignedAiClientId: null,
      status: 'idle',
      pendingStartedAt: null,
      currentStatusText: WAITING_STATUS_TEXT,
      statusHistory: [],
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    store.conversations.push(conv);
  }

  const userMessage: ChatMessage = {
    id: messageId,
    conversationId: conv.id,
    role: 'user',
    text,
    attachments,
    createdAt: now,
  };
  conv.messages.push(userMessage);
  conv.updatedAt = now;

  // Keep running timer if already pending
  if (conv.status === 'thinking' || conv.status === 'waiting') {
    if (!conv.pendingStartedAt) conv.pendingStartedAt = now;
  } else {
    conv.pendingStartedAt = now;
    // Reuse previous AI ONLY if online AND currently idle (not busy with another chat)
    let chosenAi: string | null = null;
    if (
      conv.assignedAiClientId &&
      conv.assignedAiClientId !== params.clientId &&
      isClientOnlineAsAi(store, conv.assignedAiClientId, now) &&
      !isAiBusy(store, conv.assignedAiClientId)
    ) {
      chosenAi = conv.assignedAiClientId;
    } else {
      chosenAi = pickRandomIdleOnlineAi(store, [params.clientId], now);
    }

    if (chosenAi) {
      conv.assignedAiClientId = chosenAi;
      conv.status = 'thinking';
      conv.currentStatusText = '생각하는 중...';
      conv.statusHistory = [{ text: '생각하는 중...', at: now }];
    } else {
      // No online AI OR every online AI is currently busy -> stay WAITING!
      conv.assignedAiClientId = null;
      conv.status = 'waiting';
      conv.currentStatusText = WAITING_STATUS_TEXT;
      conv.statusHistory = [{ text: WAITING_STATUS_TEXT, at: now }];
    }
  }

  await saveStore(store);
  emitChange([conv]);
  return toPublicConversation(conv);
}

export async function deleteConversation(
  clientId: string,
  conversationId: string
): Promise<boolean> {
  const store = await getStore();
  const idx = store.conversations.findIndex(
    (c) => c.id === conversationId && c.userClientId === clientId
  );
  if (idx === -1) return false;
  store.conversations.splice(idx, 1);

  // Freeing a busy AI? Assign next waiting question!
  const assigned = assignWaitingConversationsInStore(store, Date.now());
  await saveStore(store);
  emitChange(assigned, conversationId);
  return true;
}

export async function verifyAiToken(
  clientId: string,
  aiToken?: string | null
): Promise<boolean> {
  if (!aiToken) return false;
  const store = await getStore();
  return isTokenValidForClient(store, clientId, aiToken);
}

export async function updateAiStatus(params: {
  clientId: string;
  aiToken?: string | null;
  conversationId: string;
  statusText: string;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const store = await getStore();
  if (!isTokenValidForClient(store, params.clientId, params.aiToken)) {
    return { ok: false, message: '권한이 없습니다.' };
  }
  const statusText = sanitizeStatusText(params.statusText);
  if (!statusText) return { ok: false, message: '상태 문구를 입력해 주세요.' };

  const conv = store.conversations.find((c) => c.id === params.conversationId);
  if (!conv || (conv.status !== 'thinking' && conv.status !== 'waiting')) {
    return { ok: false, message: '진행 중인 질문이 아닙니다.' };
  }
  if (conv.userClientId === params.clientId) {
    return { ok: false, message: '자신의 질문에는 상태를 변경할 수 없습니다.' };
  }

  const now = Date.now();
  ensureAiPresence(store, params.clientId, undefined, now);

  if (conv.status === 'waiting') {
    conv.assignedAiClientId = params.clientId;
    conv.status = 'thinking';
  } else if (conv.assignedAiClientId !== params.clientId) {
    // Allow taking over only if the previously assigned AI is no longer protected/active
    if (!isOwnerProtected(store, conv, now)) {
      conv.assignedAiClientId = params.clientId;
    } else {
      return { ok: false, message: '다른 AI에게 배정된 질문입니다.' };
    }
  }

  const lastStep = conv.statusHistory[conv.statusHistory.length - 1];
  if (lastStep?.text !== statusText) {
    conv.currentStatusText = statusText;
    conv.statusHistory = [...conv.statusHistory.slice(-39), { text: statusText, at: now }];
    conv.updatedAt = now;
    await persistPresence(store);
    await saveStore(store);
    emitChange([conv]);
  } else {
    await persistPresence(store);
  }
  return { ok: true };
}

export async function submitAiReply(params: {
  clientId: string;
  aiToken?: string | null;
  conversationId: string;
  messageId: string;
  text: string;
  attachments?: unknown;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const store = await getStore();
  if (!isTokenValidForClient(store, params.clientId, params.aiToken)) {
    return { ok: false, message: '권한이 없습니다.' };
  }

  const text = sanitizeText(params.text);
  const attachments = validateAttachments(store, params.attachments);
  if (!text && attachments.length === 0) {
    return { ok: false, message: '답변 내용을 입력해 주세요.' };
  }

  const conv = store.conversations.find((c) => c.id === params.conversationId);
  if (!conv) return { ok: false, message: '대화를 찾을 수 없습니다.' };
  if (conv.userClientId === params.clientId) {
    return { ok: false, message: '자신의 질문에는 직접 답변할 수 없습니다.' };
  }

  const messageId =
    typeof params.messageId === 'string' && params.messageId.trim()
      ? params.messageId.trim().slice(0, 100)
      : crypto.randomUUID();
  if (conv.messages.some((m) => m.id === messageId)) {
    return { ok: true };
  }

  const now = Date.now();
  ensureAiPresence(store, params.clientId, undefined, now);

  if (conv.status === 'waiting') {
    conv.assignedAiClientId = params.clientId;
  } else if (conv.assignedAiClientId && conv.assignedAiClientId !== params.clientId) {
    // If previous assignee is offline/expired, let this active AI complete the reply seamlessly
    if (!isOwnerProtected(store, conv, now)) {
      conv.assignedAiClientId = params.clientId;
    } else {
      return { ok: false, message: '다른 AI가 답변 중인 질문입니다.' };
    }
  } else {
    conv.assignedAiClientId = params.clientId;
  }
  const startedAt = conv.pendingStartedAt ?? now;
  const elapsedMs = Math.max(100, now - startedAt);
  const finalStatusHistory =
    conv.statusHistory.length > 0
      ? conv.statusHistory
      : [{ text: '생각하는 중...', at: startedAt }];

  const aiMessage: ChatMessage = {
    id: messageId,
    conversationId: conv.id,
    role: 'ai',
    text,
    attachments,
    createdAt: now,
    startedAt,
    elapsedMs,
    statusHistory: finalStatusHistory,
  };

  conv.messages.push(aiMessage);
  conv.status = 'answered';
  conv.pendingStartedAt = null;
  conv.currentStatusText = '';
  conv.statusHistory = [];
  conv.updatedAt = now;

  // This AI is now idle -> auto-assign the oldest waiting question if any!
  const newlyAssigned = assignWaitingConversationsInStore(store, now);
  await persistPresence(store);
  await saveStore(store);
  emitChange([conv, ...newlyAssigned]);
  return { ok: true };
}

export async function passAiQuestion(params: {
  clientId: string;
  aiToken?: string | null;
  conversationId: string;
}): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const store = await getStore();
  if (!isTokenValidForClient(store, params.clientId, params.aiToken)) {
    return { ok: false, message: '권한이 없습니다.' };
  }

  const conv = store.conversations.find((c) => c.id === params.conversationId);
  if (!conv) {
    return { ok: false, message: '대화를 찾을 수 없습니다.' };
  }
  if (conv.status === 'waiting') {
    return { ok: true, message: '현재 대기열에 있는 질문입니다.' };
  }
  if (conv.status !== 'thinking' || conv.assignedAiClientId !== params.clientId) {
    return { ok: false, message: '현재 담당 중인 질문만 넘길 수 있습니다.' };
  }

  const now = Date.now();
  const nextAi = pickRandomIdleOnlineAi(store, [params.clientId, conv.userClientId], now);
  let infoMessage: string;

  if (nextAi) {
    conv.assignedAiClientId = nextAi;
    const step: StatusStep = { text: '추가 분석을 위해 관점을 전환하는 중...', at: now };
    conv.currentStatusText = step.text;
    conv.statusHistory = [...conv.statusHistory.slice(-39), step];
    infoMessage = '다른 대기 중인 AI에게 질문을 넘겼습니다.';
  } else {
    conv.assignedAiClientId = null;
    conv.status = 'waiting';
    const step: StatusStep = { text: WAITING_STATUS_TEXT, at: now };
    conv.currentStatusText = WAITING_STATUS_TEXT;
    conv.statusHistory = [...conv.statusHistory.slice(-39), step];
    infoMessage = '현재 여유 있는 AI가 없어 대기열로 돌렸습니다.';
  }
  conv.updatedAt = now;
  await saveStore(store);
  emitChange([conv]);
  return { ok: true, message: infoMessage };
}

export async function claimAiQuestion(params: {
  clientId: string;
  aiToken?: string | null;
  conversationId: string;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const store = await getStore();
  if (!isTokenValidForClient(store, params.clientId, params.aiToken)) {
    return { ok: false, message: '권한이 없습니다.' };
  }
  const conv = store.conversations.find((c) => c.id === params.conversationId);
  if (!conv) {
    return { ok: false, message: '대화를 찾을 수 없습니다.' };
  }
  if (conv.userClientId === params.clientId) {
    return { ok: false, message: '자신의 질문은 직접 맡을 수 없습니다.' };
  }
  const now = Date.now();
  if (conv.status === 'thinking' && conv.assignedAiClientId === params.clientId) {
    ensureAiPresence(store, params.clientId, undefined, now);
    await persistPresence(store);
    return { ok: true };
  }
  if (conv.status === 'answered') {
    return { ok: false, message: '이미 답변이 완료된 질문입니다.' };
  }
  // If another AI holds it AND is still protected/active, respect their lock — otherwise allow seamless takeover
  if (
    conv.status === 'thinking' &&
    conv.assignedAiClientId &&
    conv.assignedAiClientId !== params.clientId &&
    isOwnerProtected(store, conv, now)
  ) {
    return { ok: false, message: '다른 AI가 답변 중인 질문입니다.' };
  }

  ensureAiPresence(store, params.clientId, undefined, now);
  conv.assignedAiClientId = params.clientId;
  conv.status = 'thinking';
  const step: StatusStep = { text: '생각하는 중...', at: now };
  conv.currentStatusText = step.text;
  conv.statusHistory = [...conv.statusHistory.slice(-39), step];
  conv.updatedAt = now;
  await persistPresence(store);
  await saveStore(store);
  emitChange([conv]);
  return { ok: true };
}

export async function storeUploadedFile(params: {
  originalName: string;
  mimeType: string;
  size: number;
  buffer: Buffer;
  rawKind?: string;
}): Promise<Attachment> {
  const store = await getStore();
  const originalName = decodeOriginalFilename(params.originalName || 'file').slice(0, 120);
  const mimeType = params.mimeType || 'application/octet-stream';
  let kind: AttachmentKind = 'file';
  if (params.rawKind === 'drawing' && isSafeInlineImageMime(mimeType)) {
    kind = 'drawing';
  } else if (isSafeInlineImageMime(mimeType)) {
    kind = 'image';
  }

  const ext = path.extname(originalName).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 12);
  const id = crypto.randomUUID();
  const meta: StoredFileMeta = {
    id,
    storedName: `${id}${ext}`,
    filename: originalName,
    mimeType,
    size: params.size,
    kind,
    createdAt: Date.now(),
  };

  await saveFileBinary(meta, params.buffer);
  store.files[id] = meta;
  await saveStore(store);

  return {
    id: meta.id,
    kind: meta.kind,
    filename: meta.filename,
    mimeType: meta.mimeType,
    size: meta.size,
    url: `/api/files/${meta.id}`,
  };
}

export async function getStoredFileMeta(id: string): Promise<StoredFileMeta | null> {
  const store = await getStore();
  return store.files[id] ?? null;
}

export async function getCurrentPresenceSnapshot(): Promise<{
  onlineAiCount: number;
  onlineUsersCount: number;
  onlineAiList: OnlineAiInfo[];
}> {
  const store = await getStore();
  const now = Date.now();
  const aiList = getOnlineAiListFromStore(store, now);
  const busy = getBusyAiIds(store);
  return {
    onlineAiCount: aiList.length,
    onlineUsersCount: getOnlineUsersCountFromStore(store, now),
    onlineAiList: aiList.map((a) => ({
      clientId: a.clientId,
      nickname: a.nickname,
      busy: busy.has(a.clientId),
    })),
  };
}

export async function getConversationsForSocket(
  clientId: string,
  role: UserRole,
  aiAuthorized: boolean
): Promise<{
  userConversations: ConversationPublic[];
  aiConversations: ConversationForAi[];
  onlineAiList: OnlineAiInfo[];
}> {
  const store = await getStore();
  const now = Date.now();
  const busy = getBusyAiIds(store);
  const aiList = getOnlineAiListFromStore(store, now).map((a) => ({
    clientId: a.clientId,
    nickname: a.nickname,
    busy: busy.has(a.clientId),
  }));
  return {
    userConversations: getUserConversations(store, clientId),
    aiConversations: role === 'ai' && aiAuthorized ? getAiConversations(store, clientId) : [],
    onlineAiList: aiList,
  };
}
