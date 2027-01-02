export type UserRole = 'user' | 'ai';

export type ConversationStatus = 'idle' | 'waiting' | 'thinking' | 'answered';

export type AttachmentKind = 'drawing' | 'image' | 'file';

export interface Attachment {
  id: string;
  kind: AttachmentKind;
  filename: string;
  mimeType: string;
  size: number;
  url: string;
}

export interface StatusStep {
  text: string;
  at: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: UserRole;
  text: string;
  attachments: Attachment[];
  createdAt: number;
  startedAt?: number;
  elapsedMs?: number;
  statusHistory?: StatusStep[];
}

export interface ConversationPublic {
  id: string;
  title: string;
  userClientId: string;
  userNickname: string;
  status: ConversationStatus;
  pendingStartedAt: number | null;
  currentStatusText: string;
  statusHistory: StatusStep[];
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface ConversationForAi extends ConversationPublic {
  assignedAiClientId: string | null;
  isAssignedToMe: boolean;
}

export interface OnlineAiInfo {
  clientId: string;
  nickname: string;
  busy?: boolean;
}

export const STATUS_PRESETS: readonly string[] = [
  '생각하는 중...',
  '웹을 검색하는 중...',
  '초안을 만드는 중...',
  '코드를 분석하는 중...',
  '그림을 그리는 중...',
  '파일을 생성하는 중...',
  '답변을 다듬는 중...',
] as const;

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5MB

export type ServerEvent =
  | {
      type: 'session:ready';
      clientId: string;
      nickname: string;
      role: UserRole;
      aiAuthorized: boolean;
      onlineAiCount: number;
      onlineUsersCount: number;
    }
  | {
      type: 'presence:update';
      onlineAiCount: number;
      onlineUsersCount: number;
      onlineAiList?: OnlineAiInfo[];
    }
  | {
      type: 'user:state';
      conversations: ConversationPublic[];
    }
  | {
      type: 'user:conversation:upsert';
      conversation: ConversationPublic;
    }
  | {
      type: 'user:conversation:deleted';
      conversationId: string;
    }
  | {
      type: 'ai:state';
      conversations: ConversationForAi[];
      onlineAiList: OnlineAiInfo[];
    }
  | {
      type: 'ai:conversation:upsert';
      conversation: ConversationForAi;
    }
  | {
      type: 'ai:conversation:removed';
      conversationId: string;
    }
  | {
      type: 'ai:revoked';
    }
  | {
      type: 'toast';
      tone: 'info' | 'success' | 'error';
      message: string;
    }
  | {
      type: 'error';
      message: string;
    };

export type ClientEvent =
  | {
      type: 'client:hello';
      clientId: string;
      nickname: string;
      preferredRole?: UserRole;
      aiToken?: string | null;
    }
  | {
      type: 'client:nickname';
      nickname: string;
    }
  | {
      type: 'client:mode';
      role: UserRole;
      aiToken?: string | null;
      keepAiAssigned?: boolean;
    }
  | {
      type: 'user:ask';
      conversationId: string | null;
      messageId: string;
      text: string;
      attachments?: Attachment[];
    }
  | {
      type: 'user:delete_conversation';
      conversationId: string;
    }
  | {
      type: 'ai:status';
      conversationId: string;
      statusText: string;
    }
  | {
      type: 'ai:reply';
      conversationId: string;
      messageId: string;
      text: string;
      attachments: Attachment[];
    }
  | {
      type: 'ai:pass';
      conversationId: string;
    }
  | {
      type: 'ai:claim';
      conversationId: string;
    };
