import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowRightLeft,
  Check,
  Hand,
  Inbox,
  Palette,
  Paperclip,
  Send,
  X,
} from 'lucide-react';
import {
  MAX_UPLOAD_BYTES,
  STATUS_PRESETS,
  type Attachment,
  type ConversationForAi,
  type OnlineAiInfo,
} from '../types';
import { formatClockTime, formatElapsed, formatFileSize } from '../utils/format';
import { ElapsedTimer } from './ElapsedTimer';
import { MarkdownContent } from './MarkdownContent';
import { AttachmentList } from './AttachmentList';
import { DrawingCanvasModal } from './DrawingCanvasModal';

interface AiWorkbenchViewProps {
  conversations: ConversationForAi[];
  onlineAiList: OnlineAiInfo[];
  myClientId: string;
  onUpdateStatus: (conversationId: string, statusText: string) => void;
  onSendReply: (conversationId: string, text: string, attachments: Attachment[]) => void;
  onPassQuestion: (conversationId: string) => void;
  onClaimQuestion: (conversationId: string) => void;
  onUploadFile: (file: File, kind?: 'drawing' | 'file') => Promise<Attachment | null>;
  onError: (msg: string) => void;
}

export function AiWorkbenchView({
  conversations,
  onlineAiList,
  onUpdateStatus,
  onSendReply,
  onPassQuestion,
  onClaimQuestion,
  onUploadFile,
  onError,
}: AiWorkbenchViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [customStatus, setCustomStatus] = useState('');
  const [drawingOpen, setDrawingOpen] = useState(false);
  const [uploading, setUploading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const draftsRef = useRef<Record<string, { text: string; attachments: Attachment[] }>>({});

  // Split queue into pending (my assigned + waiting + other AI's active) and answered
  const { myQueue, waitingQueue, otherQueue, answeredList } = useMemo(() => {
    const mine: ConversationForAi[] = [];
    const waiting: ConversationForAi[] = [];
    const other: ConversationForAi[] = [];
    const answered: ConversationForAi[] = [];

    for (const c of conversations) {
      if (c.status === 'waiting') {
        waiting.push(c);
      } else if (c.status === 'thinking' && c.isAssignedToMe) {
        mine.push(c);
      } else if (c.status === 'thinking' && !c.isAssignedToMe) {
        other.push(c);
      } else if (c.status === 'answered' && c.isAssignedToMe) {
        answered.push(c);
      }
    }
    return { myQueue: mine, waitingQueue: waiting, otherQueue: other, answeredList: answered };
  }, [conversations]);

  const selectableIds = useMemo(
    () => [...myQueue, ...waitingQueue, ...otherQueue, ...answeredList].map((c) => c.id),
    [myQueue, waitingQueue, otherQueue, answeredList]
  );

  // Auto-select first active question only if the current selection truly no longer exists
  useEffect(() => {
    if (selectedId && selectableIds.includes(selectedId)) return;
    setSelectedId(selectableIds[0] ?? null);
  }, [selectableIds, selectedId]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId]
  );

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeConv?.messages.length, activeConv?.id]);

  // Continuously keep current draft saved so even a reconnect or forced transition never loses it
  useEffect(() => {
    if (!selectedId) return;
    if (replyText || attachments.length > 0) {
      draftsRef.current[selectedId] = { text: replyText, attachments };
    } else {
      delete draftsRef.current[selectedId];
    }
  }, [selectedId, replyText, attachments]);

  // Save/restore draft per conversation so switching or status transitions never wipe user input
  const handleSelectConversation = (convId: string) => {
    if (convId === selectedId) return;
    if (selectedId) {
      draftsRef.current[selectedId] = { text: replyText, attachments };
    }
    const nextDraft = draftsRef.current[convId];
    setReplyText(nextDraft?.text ?? '');
    setAttachments(nextDraft?.attachments ?? []);
    setSelectedId(convId);
  };

  const canControlActive =
    activeConv &&
    (activeConv.isAssignedToMe || activeConv.status === 'waiting');

  const isPendingActive =
    activeConv?.status === 'thinking' || activeConv?.status === 'waiting';

  const handleStatusClick = (preset: string) => {
    if (!activeConv || !canControlActive || !isPendingActive) return;
    onUpdateStatus(activeConv.id, preset);
  };

  const handleCustomStatusSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = customStatus.trim();
    if (!cleaned || !activeConv || !canControlActive || !isPendingActive) return;
    onUpdateStatus(activeConv.id, cleaned);
    setCustomStatus('');
  };

  const handleSend = () => {
    if (!activeConv || !canControlActive) return;
    const text = replyText.trim();
    if (!text && attachments.length === 0) return;
    onSendReply(activeConv.id, text, attachments);
    delete draftsRef.current[activeConv.id];
    setReplyText('');
    setAttachments([]);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      onError('파일 크기는 최대 5MB까지 첨부할 수 있습니다.');
      return;
    }
    setUploading(true);
    const uploaded = await onUploadFile(file, 'file');
    setUploading(false);
    if (uploaded) {
      setAttachments((prev) => [...prev.slice(-4), uploaded]);
    }
  };

  const handleDrawingAttach = async (blob: Blob) => {
    const file = new File([blob], `lumi-image-${Date.now()}.png`, { type: 'image/png' });
    setUploading(true);
    const uploaded = await onUploadFile(file, 'drawing');
    setUploading(false);
    if (uploaded) {
      setAttachments((prev) => [...prev.slice(-4), uploaded]);
    }
  };

  const renderQueueItem = (
    conv: ConversationForAi,
    kind: 'mine' | 'waiting' | 'other' | 'answered'
  ) => {
    const active = conv.id === selectedId;
    const lastUserMsg = [...conv.messages].reverse().find((m) => m.role === 'user');
    return (
      <button
        key={conv.id}
        type="button"
        onClick={() => handleSelectConversation(conv.id)}
        className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
          active
            ? 'border-[#EA580C] bg-[#FFF5ED]'
            : 'border-transparent bg-transparent hover:bg-[#FFF8F3]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-semibold text-[#261912]">
            {conv.userNickname}
          </span>
          {kind !== 'answered' && conv.pendingStartedAt ? (
            <ElapsedTimer
              startedAt={conv.pendingStartedAt}
              className="shrink-0 text-xs font-medium text-[#C2410C]"
            />
          ) : (
            <span className="shrink-0 font-mono text-[11px] text-[#968176] tabular-nums">
              {formatClockTime(conv.updatedAt)}
            </span>
          )}
        </div>
        <p className="mt-1 truncate text-xs text-[#6E5A4F]">
          {lastUserMsg?.text || (lastUserMsg?.attachments.length ? '[첨부 파일 질문]' : conv.title)}
        </p>
        {kind !== 'answered' && conv.currentStatusText && (
          <p className="mt-1 truncate text-[11px] text-[#9A3412]">
            {kind === 'waiting'
              ? '대기 중'
              : kind === 'other'
                ? `다른 AI · ${conv.currentStatusText}`
                : conv.currentStatusText}
          </p>
        )}
      </button>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#FFFCFA] lg:flex-row">
      {/* Left Queue Panel */}
      <aside className="flex max-h-[220px] shrink-0 flex-col border-b border-[#F0DCD0] bg-white lg:max-h-none lg:w-72 lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between border-b border-[#F4E6DC] px-4 py-3">
          <h2 className="text-sm font-semibold text-[#261912]">질문 대기열</h2>
          <span className="font-mono text-xs text-[#856E61] tabular-nums">
            AI {onlineAiList.length}명
            {onlineAiList.some((a) => a.busy) &&
              ` · 작업중 ${onlineAiList.filter((a) => a.busy).length}`}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
          {myQueue.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-[11px] font-semibold text-[#C2410C]">
                내게 배정됨 ({myQueue.length})
              </p>
              <div className="space-y-1">
                {myQueue.map((c) => renderQueueItem(c, 'mine'))}
              </div>
            </div>
          )}

          {waitingQueue.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-[11px] font-semibold text-[#6E5A4F]">
                배정 대기 중 ({waitingQueue.length})
              </p>
              <div className="space-y-1">
                {waitingQueue.map((c) => renderQueueItem(c, 'waiting'))}
              </div>
            </div>
          )}

          {otherQueue.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-[11px] font-semibold text-[#856E61]">
                다른 AI 답변 중 ({otherQueue.length})
              </p>
              <div className="space-y-1">
                {otherQueue.map((c) => renderQueueItem(c, 'other'))}
              </div>
            </div>
          )}

          {answeredList.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-[11px] font-semibold text-[#968176]">
                완료한 대화 ({answeredList.length})
              </p>
              <div className="space-y-1">
                {answeredList.map((c) => renderQueueItem(c, 'answered'))}
              </div>
            </div>
          )}

          {myQueue.length === 0 &&
            waitingQueue.length === 0 &&
            otherQueue.length === 0 &&
            answeredList.length === 0 && (
            <div className="flex flex-col items-center justify-center px-3 py-10 text-center">
              <Inbox className="mb-2 h-6 w-6 text-[#D8BCAE]" />
              <p className="text-xs font-medium text-[#6E5A4F]">아직 들어온 질문이 없어요</p>
              <p className="mt-1 text-[11px] text-[#968176]">
                친구가 질문을 보내면 무작위로 배정됩니다.
              </p>
            </div>
          )}
        </div>
      </aside>

      {/* Main AI Responder Area */}
      <div className="flex min-h-0 flex-1 flex-col">
        {!activeConv ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF1E6] text-[#EA580C]">
              <Inbox className="h-6 w-6" />
            </div>
            <h3 className="text-lg font-semibold text-[#261912]">질문을 기다리는 중입니다</h3>
            <p className="mt-1.5 max-w-sm text-sm text-[#6E5A4F]">
              현재 온라인 AI는 {onlineAiList.length}명입니다. 누군가 질문하면 이곳에 실시간으로 표시됩니다.
            </p>
          </div>
        ) : (
          <>
            {/* Active Conversation Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0DCD0] bg-white px-4 py-3 sm:px-6">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="truncate text-sm font-semibold text-[#261912]">
                    {activeConv.userNickname}
                  </h3>
                  <span className="text-[#D4B8A8]" aria-hidden="true">·</span>
                  <span className="truncate text-xs text-[#6E5A4F]">{activeConv.title}</span>
                </div>
                {isPendingActive && activeConv.pendingStartedAt ? (
                  <p className="mt-0.5 text-xs text-[#9A3412]">
                    경과 시간 <ElapsedTimer startedAt={activeConv.pendingStartedAt} className="font-semibold" />
                    <span className="mx-1.5 text-[#D4B8A8]">·</span>
                    현재 표시: {activeConv.currentStatusText || '생각하는 중...'}
                  </p>
                ) : (
                  <p className="mt-0.5 text-xs text-[#856E61]">답변 완료된 대화입니다.</p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {activeConv.status === 'waiting' && (
                  <button
                    type="button"
                    onClick={() => onClaimQuestion(activeConv.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#C2410C] cursor-pointer whitespace-nowrap"
                  >
                    <Hand className="h-3.5 w-3.5" />
                    <span>이 질문 맡기</span>
                  </button>
                )}
                {activeConv.status === 'thinking' && !activeConv.isAssignedToMe && (
                  <button
                    type="button"
                    onClick={() => onClaimQuestion(activeConv.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#EA580C] bg-[#FFF5ED] px-3 py-1.5 text-xs font-medium text-[#C2410C] transition-colors hover:bg-[#FFEDD5] cursor-pointer whitespace-nowrap"
                  >
                    <Hand className="h-3.5 w-3.5" />
                    <span>이 질문 이어받기</span>
                  </button>
                )}
                {activeConv.status === 'thinking' && activeConv.isAssignedToMe && (
                  <button
                    type="button"
                    onClick={() => onPassQuestion(activeConv.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6CFC0] bg-white px-3 py-1.5 text-xs font-medium text-[#5A453A] transition-colors hover:bg-[#FFF5ED] cursor-pointer whitespace-nowrap"
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" />
                    <span>다른 AI에게 넘기기</span>
                  </button>
                )}
              </div>
            </div>

            {/* Thread Messages */}
            <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
              <div className="mx-auto max-w-3xl space-y-5">
                {activeConv.messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.role === 'ai' ? 'items-end' : 'items-start'}`}
                  >
                    <div className="mb-1 flex items-center gap-2 px-1 text-xs">
                      <span className="font-semibold text-[#261912]">
                        {msg.role === 'user' ? activeConv.userNickname : '내 답변 (루미AI)'}
                      </span>
                      <span className="font-mono text-[11px] text-[#968176] tabular-nums">
                        {formatClockTime(msg.createdAt)}
                        {msg.elapsedMs !== undefined && ` · ${formatElapsed(msg.elapsedMs)}`}
                      </span>
                    </div>

                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-3 ${
                        msg.role === 'ai'
                          ? 'bg-[#FFEDD5] text-[#261912]'
                          : 'border border-[#F0DCD0] bg-white text-[#261912]'
                      }`}
                    >
                      {msg.text && <MarkdownContent text={msg.text} inverted={msg.role === 'ai'} />}
                      {msg.attachments.length > 0 && (
                        <div className={msg.text ? 'mt-2.5' : ''}>
                          <AttachmentList attachments={msg.attachments} align={msg.role === 'ai' ? 'right' : 'left'} />
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                <div ref={scrollEndRef} />
              </div>
            </div>

            {/* Status Buttons + Multimodal Reply Composer */}
            <div className="border-t border-[#F0DCD0] bg-white px-4 py-3.5 sm:px-6">
              <div className="mx-auto max-w-3xl space-y-3">
                {/* Notice if currently assigned to another AI */}
                {activeConv.status === 'thinking' && !activeConv.isAssignedToMe && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F0DCD0] bg-[#FFF8F2] px-3.5 py-2.5 text-xs text-[#6E5A4F]">
                    <span>현재 다른 AI가 이 질문을 확인 중입니다. 작성하던 내용은 그대로 유지됩니다.</span>
                    <button
                      type="button"
                      onClick={() => onClaimQuestion(activeConv.id)}
                      className="rounded-lg border border-[#EA580C] bg-white px-2.5 py-1 font-medium text-[#C2410C] hover:bg-[#FFEDD5] cursor-pointer whitespace-nowrap"
                    >
                      이 질문 이어받기
                    </button>
                  </div>
                )}

                {/* Live Fake-AI Status Controls */}
                {isPendingActive && canControlActive && (
                  <div className="rounded-xl border border-[#F0DCD0] bg-[#FFF8F2] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#261912]">
                        질문자에게 보여줄 상태 문구
                      </span>
                      <span className="truncate text-[11px] text-[#9A3412]">
                        버튼을 누르면 즉시 바뀝니다
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {STATUS_PRESETS.map((preset) => {
                        const isActive = activeConv.currentStatusText === preset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => handleStatusClick(preset)}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                              isActive
                                ? 'bg-[#EA580C] text-white'
                                : 'border border-[#E8D2C4] bg-white text-[#5A453A] hover:border-[#EA580C]/50 hover:text-[#C2410C]'
                            }`}
                          >
                            {isActive && <Check className="h-3 w-3" />}
                            <span>{preset}</span>
                          </button>
                        );
                      })}
                    </div>
                    <form onSubmit={handleCustomStatusSubmit} className="mt-2.5 flex gap-2">
                      <input
                        type="text"
                        value={customStatus}
                        onChange={(e) => setCustomStatus(e.target.value)}
                        maxLength={60}
                        placeholder="직접 입력 (예: 열심히 자료 찾는 중...)"
                        className="flex-1 rounded-lg border border-[#E6CFC0] bg-white px-3 py-1.5 text-xs text-[#261912] placeholder-[#A48D7E] focus:border-[#EA580C] focus:outline-none focus:ring-2 focus:ring-[#EA580C]/15"
                      />
                      <button
                        type="submit"
                        disabled={!customStatus.trim()}
                        className="shrink-0 rounded-lg bg-[#261912] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#3F2C22] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        적용
                      </button>
                    </form>
                  </div>
                )}

                {/* Pending Attachments Preview */}
                {attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="inline-flex items-center gap-2 rounded-lg border border-[#EBD5C7] bg-[#FFF9F4] px-2.5 py-1.5 text-xs text-[#261912]"
                      >
                        <span className="max-w-[160px] truncate font-medium">
                          {att.kind === 'drawing' ? '이미지.png' : att.filename}
                        </span>
                        <span className="font-mono text-[11px] text-[#856E61] tabular-nums">
                          {formatFileSize(att.size)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                          className="rounded p-0.5 text-[#856E61] hover:bg-[#FFEDD5] hover:text-[#261912] cursor-pointer"
                          aria-label="첨부 제거"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Textarea + Draw / File / Send */}
                <div className="rounded-2xl border border-[#E6CFC0] bg-[#FFFCFA] p-2.5 focus-within:border-[#EA580C] focus-within:ring-2 focus-within:ring-[#EA580C]/15">
                  <textarea
                    rows={3}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="루미AI로서 답변을 작성하세요... (마크다운과 ```코드 블록``` 지원)"
                    className="w-full resize-none bg-transparent px-1.5 py-1 text-sm leading-relaxed text-[#261912] placeholder-[#A48D7E] focus:outline-none"
                  />

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#F0DCD0] pt-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={handleFileChange}
                      />
                      <button
                        type="button"
                        onClick={() => setDrawingOpen(true)}
                        disabled={uploading}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8D2C4] bg-white px-3 py-1.5 text-xs font-medium text-[#5A453A] transition-colors hover:border-[#EA580C]/50 hover:text-[#C2410C] cursor-pointer whitespace-nowrap"
                      >
                        <Palette className="h-3.5 w-3.5 text-[#EA580C]" />
                        <span>그림 그리기</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploading}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8D2C4] bg-white px-3 py-1.5 text-xs font-medium text-[#5A453A] transition-colors hover:border-[#EA580C]/50 hover:text-[#C2410C] cursor-pointer whitespace-nowrap"
                      >
                        <Paperclip className="h-3.5 w-3.5" />
                        <span>{uploading ? '업로드 중...' : '파일 첨부'}</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="hidden text-[11px] text-[#968176] sm:inline">
                        {!canControlActive
                          ? '이 질문을 이어받으면 전송할 수 있어요'
                          : 'Ctrl + Enter 전송'}
                      </span>
                      <button
                        type="button"
                        onClick={handleSend}
                        disabled={
                          (!replyText.trim() && attachments.length === 0) ||
                          uploading ||
                          !canControlActive
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#C2410C] disabled:bg-[#F3DDD0] disabled:text-[#A48D7E] cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>답변 전송</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      <DrawingCanvasModal
        open={drawingOpen}
        onClose={() => setDrawingOpen(false)}
        onSendDrawing={handleDrawingAttach}
      />
    </div>
  );
}
