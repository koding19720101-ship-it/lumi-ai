import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { AttachmentKind, ChatMessage, ConversationStatus, StatusStep, UserRole } from '../types.js';

export interface StoredConversation {
  id: string;
  title: string;
  userClientId: string;
  userNickname: string;
  assignedAiClientId: string | null;
  status: ConversationStatus;
  pendingStartedAt: number | null;
  currentStatusText: string;
  statusHistory: StatusStep[];
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface StoredFileMeta {
  id: string;
  storedName: string;
  filename: string;
  mimeType: string;
  size: number;
  kind: AttachmentKind;
  createdAt: number;
  inlineDataBase64?: string;
}

export interface PresenceRecord {
  clientId: string;
  nickname: string;
  role: UserRole;
  aiAuthorized: boolean;
  lastSeenAt: number;
  viaWs?: boolean;
}

export interface PersistedStore {
  conversations: StoredConversation[];
  files: Record<string, StoredFileMeta>;
  aiTokenHashes: Record<string, string>; // sha256(token) -> clientId
  presence: Record<string, PresenceRecord>;
}

export function createEmptyStore(): PersistedStore {
  return {
    conversations: [],
    files: {},
    aiTokenHashes: {},
    presence: {},
  };
}

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const USE_REDIS = Boolean(REDIS_URL && REDIS_TOKEN);

const REDIS_STORE_KEY = 'lumi:store:v1';
const REDIS_PRESENCE_KEY = 'lumi:presence:v1';
const REDIS_FILE_PREFIX = 'lumi:file:v1:';

const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = IS_VERCEL
  ? path.join('/tmp', 'lumi-ai-data')
  : path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

function ensureDirs(): void {
  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  } catch {
    // ignore
  }
}

async function redisCommand<T = unknown>(command: unknown[]): Promise<T | null> {
  if (!USE_REDIS) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(REDIS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${REDIS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(command),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Redis REST error: ${res.status}`);
    }
    const json = (await res.json()) as { result?: T; error?: string };
    if (json.error) {
      throw new Error(json.error);
    }
    return json.result ?? null;
  } finally {
    clearTimeout(timeout);
  }
}

export function isRedisConfigured(): boolean {
  return USE_REDIS;
}

export function isVercelRuntime(): boolean {
  return IS_VERCEL;
}

export async function loadStore(): Promise<PersistedStore> {
  if (USE_REDIS) {
    // Let errors propagate so caller never overwrites Redis with an empty store on transient failures
    const raw = await redisCommand<string>(['GET', REDIS_STORE_KEY]);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedStore>;
      return {
        conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
        files: parsed.files && typeof parsed.files === 'object' ? parsed.files : {},
        aiTokenHashes:
          parsed.aiTokenHashes && typeof parsed.aiTokenHashes === 'object'
            ? parsed.aiTokenHashes
            : {},
        presence:
          parsed.presence && typeof parsed.presence === 'object' ? parsed.presence : {},
      };
    }
    return createEmptyStore();
  }

  ensureDirs();
  if (fs.existsSync(STORE_PATH)) {
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedStore>;
    return {
      conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
      files: parsed.files && typeof parsed.files === 'object' ? parsed.files : {},
      aiTokenHashes:
        parsed.aiTokenHashes && typeof parsed.aiTokenHashes === 'object'
          ? parsed.aiTokenHashes
          : {},
      presence:
        parsed.presence && typeof parsed.presence === 'object' ? parsed.presence : {},
    };
  }
  return createEmptyStore();
}

let saveQueue: Promise<void> = Promise.resolve();

export async function saveStore(store: PersistedStore): Promise<void> {
  // Deep-snapshot JSON immediately so subsequent in-memory mutations don't mutate payload mid-write
  const serialized = JSON.stringify(store, null, USE_REDIS ? 0 : 2);

  const runWrite = async (): Promise<void> => {
    if (USE_REDIS) {
      await redisCommand(['SET', REDIS_STORE_KEY, serialized]);
      return;
    }

    ensureDirs();
    const uniqueSuffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
    const tmpPath = `${STORE_PATH}.${uniqueSuffix}.tmp`;
    try {
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      fs.renameSync(tmpPath, STORE_PATH);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
  };

  const next = saveQueue.then(runWrite, runWrite);
  saveQueue = next.catch(() => undefined);
  return next;
}

let presenceSaveQueue: Promise<void> = Promise.resolve();

export async function loadPresence(): Promise<Record<string, PresenceRecord>> {
  if (!USE_REDIS) return {};
  try {
    const raw = await redisCommand<string>(['GET', REDIS_PRESENCE_KEY]);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PresenceRecord>) : {};
  } catch (err) {
    console.error('[LumiAI] Failed to load Redis presence:', err);
    return {};
  }
}

export async function savePresence(presence: Record<string, PresenceRecord>): Promise<void> {
  if (!USE_REDIS) return;
  const serialized = JSON.stringify(presence);
  const runWrite = async (): Promise<void> => {
    await redisCommand(['SET', REDIS_PRESENCE_KEY, serialized]);
  };
  const next = presenceSaveQueue.then(runWrite, runWrite);
  presenceSaveQueue = next.catch(() => undefined);
  return next;
}

export async function saveFileBinary(
  meta: StoredFileMeta,
  buffer: Buffer
): Promise<void> {
  if (USE_REDIS) {
    await redisCommand([
      'SET',
      `${REDIS_FILE_PREFIX}${meta.id}`,
      buffer.toString('base64'),
    ]);
    return;
  }

  ensureDirs();
  const safeName = path.basename(meta.storedName);
  fs.writeFileSync(path.join(UPLOADS_DIR, safeName), buffer);
}

export async function readFileBinary(meta: StoredFileMeta): Promise<Buffer | null> {
  if (USE_REDIS) {
    try {
      const b64 = await redisCommand<string>(['GET', `${REDIS_FILE_PREFIX}${meta.id}`]);
      if (b64) {
        return Buffer.from(b64, 'base64');
      }
    } catch (err) {
      console.error('[LumiAI] Redis file read failed:', err);
    }
  }

  ensureDirs();
  const filePath = path.resolve(UPLOADS_DIR, path.basename(meta.storedName));
  if (fs.existsSync(filePath)) {
    return fs.readFileSync(filePath);
  }

  if (meta.inlineDataBase64) {
    return Buffer.from(meta.inlineDataBase64, 'base64');
  }
  return null;
}
