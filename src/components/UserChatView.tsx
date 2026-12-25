import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { ArrowUp, Paperclip, X } from 'lucide-react';
import { MAX_UPLOAD_BYTES, type Attachment, type ConversationPublic } from '../types';
import { formatClockTime, formatFileSize } from '../utils/format';
import { LumiLogo } from './LumiLogo';
import { MarkdownContent } from './MarkdownContent';
import { AttachmentList } from './AttachmentList';
import { ThinkingStatusBlock } from './ThinkingStatusBlock';

interface UserChatViewProps {
  conversation: ConversationPublic | null;
  onlineAiCount: number;
  onSendMessage: (text: string, attachments: Attachment[]) => void;
  onUploadFile: (file: File, kind?: 'drawing' | 'file') => Promise<Attachment | null>;
  onError: (msg: string) => void;
}

const STARTER_PROMPTS = [
  {
    title: '파이썬 반복문 쉽게 설명해줘',
    desc: '초보자도 바로 이해할 수 있는 예제 코드 포함',
  },
  {
    title: '귀여운 고양이 그림 하나 그려줘',
    desc: '직접 그린 그림으로 답변을 받아볼 수 있어요',
  },
  {
    title: '간단한 HTML 버튼 코드 짜줘',
    desc: '마우스를 올리면 색이 바뀌는 주황색 버튼',
  },
  {
    title: '오늘 쉬는 시간에 뭐 하고 놀까?',
    desc: '코딩학원 친구들과 5분 만에 즐길 아이디어',
  },
];

export function UserChatView({
  conversation,
  onlineAiCount,
  onSendMessage,
  onUploadFile,
  onError,
}: UserChatViewProps) {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const messages = conversation?.messages ?? [];
  const isPending = conversation?.status === 'thinking' || conversation?.status === 'waiting';

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isPending, conversation?.currentStatusText]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  const handleSend = (overrideText?: string) => {
    const textToSend = (overrideText ?? input).trim();
    if (!textToSend && attachments.length === 0) return;
    onSendMessage(textToSend, attachments);
    if (!overrideText) setInput('');
    setAttachments([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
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

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#FFFCFA]">
      {/* Scrollable Message Canvas */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6">
        {!conversation || messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-3xl flex-col items-center justify-center py-12 text-center">
            <LumiLogo size={48} className="mb-5" />
            <h2
              className="text-2xl font-bold tracking-tight text-[#261912] sm:text-3xl"
              style={{ textWrap: 'balance' }}
            >
              무엇을 도와드릴까요?
            </h2>
            <p className="mt-2.5 max-w-md text-sm leading-relaxed text-[#6E5A4F]">
              질문, 코드 요청, 그림 부탁까지 자유롭게 입력해 보세요.
              {onlineAiCount === 0 && (
                <span className="mt-1 block text-xs text-[#9A3412]">
                  현재 요청이 많아 답변 시작까지 잠시 시간이 걸릴 수 있어요.
                </span>
              )}
            </p>

            <div className="mt-8 grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt.title}
                  type="button"
                  onClick={() => handleSend(prompt.title)}
                  className="rounded-xl border border-[#F0DCD0] bg-white px-4 py-3.5 text-left transition-colors hover:border-[#EA580C]/50 hover:bg-[#FFF9F4] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
                >
                  <p className="text-sm font-semibold text-[#261912]">{prompt.title}</p>
                  <p className="mt-1 text-xs text-[#856E61]">{prompt.desc}</p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-6 py-8">
            {messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="lumi-message-enter flex flex-col items-end gap-1.5">
                    {msg.attachments.length > 0 && (
                      <AttachmentList attachments={msg.attachments} align="right" />
                    )}
                    {msg.text && (
                      <div className="max-w-[85%] rounded-2xl bg-[#FFEDD5] px-4 py-3 text-[#261912] sm:max-w-[75%]">
                        <MarkdownContent text={msg.text} inverted />
                      </div>
                    )}
                    <span className="px-1 font-mono text-[11px] text-[#A48D7E] tabular-nums">
                      {formatClockTime(msg.createdAt)}
                    </span>
                  </div>
                );
              }

              // AI response styled like ChatGPT
              return (
                <div key={msg.id} className="lumi-message-enter flex items-start gap-3.5">
                  <LumiLogo size={30} className="mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center gap-2 text-xs">
                      <span className="font-semibold text-[#261912]">루미AI</span>
                      <span className="text-[#D4B8A8]" aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] text-[#A48D7E] tabular-nums">
                        {formatClockTime(msg.createdAt)}
                      </span>
                    </div>

                    {msg.startedAt !== undefined && (
                      <ThinkingStatusBlock
                        mode="done"
                        startedAt={msg.startedAt}
                        elapsedMs={msg.elapsedMs}
                        statusHistory={msg.statusHistory}
                      />
                    )}

                    {msg.text && (
                      <div className="mt-1">
                        <MarkdownContent text={msg.text} />
                      </div>
                    )}

                    {msg.attachments.length > 0 && (
                      <div className="mt-3">
                        <AttachmentList attachments={msg.attachments} align="left" />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Live pending AI thinking indicator + unlimited elapsed timer */}
            {isPending && conversation?.pendingStartedAt && (
              <div className="lumi-message-enter flex items-start gap-3.5">
                <LumiLogo size={30} className="mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center gap-2 text-xs">
                    <span className="font-semibold text-[#261912]">루미AI</span>
                  </div>
                  <ThinkingStatusBlock
                    mode="live"
                    currentStatusText={conversation.currentStatusText}
                    startedAt={conversation.pendingStartedAt}
                    statusHistory={conversation.statusHistory}
                  />
                </div>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* Bottom ChatGPT-style Composer */}
      <div className="border-t border-[#F4E6DC] bg-[#FFFCFA] px-4 pb-5 pt-3 sm:px-6">
        <div className="mx-auto max-w-3xl">
          {attachments.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#EBD5C7] bg-white px-2.5 py-1.5 text-xs text-[#261912]"
                >
                  <span className="max-w-[160px] truncate font-medium">{att.filename}</span>
                  <span className="font-mono text-[11px] text-[#856E61] tabular-nums">
                    {formatFileSize(att.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(att.id)}
                    className="rounded p-0.5 text-[#856E61] hover:bg-[#FFF5ED] hover:text-[#261912] cursor-pointer"
                    aria-label="첨부 제거"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2 rounded-2xl border border-[#E6CFC0] bg-white px-3 py-2 shadow-xs transition-shadow focus-within:border-[#EA580C] focus-within:ring-2 focus-within:ring-[#EA580C]/15">
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleFileChange}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#6E5A4F] transition-colors hover:bg-[#FFF5ED] hover:text-[#EA580C] disabled:opacity-50 cursor-pointer"
              title="파일 첨부 (최대 5MB)"
              aria-label="파일 첨부"
            >
              <Paperclip className="h-4.5 w-4.5" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="루미AI에게 무엇이든 물어보세요..."
              className="max-h-[180px] flex-1 resize-none bg-transparent py-2 text-[15px] leading-relaxed text-[#261912] placeholder-[#A48D7E] focus:outline-none"
            />

            <button
              type="button"
              onClick={() => handleSend()}
              disabled={(!input.trim() && attachments.length === 0) || uploading}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EA580C] text-white transition-colors hover:bg-[#C2410C] disabled:bg-[#F3DDD0] disabled:text-[#A48D7E] cursor-pointer disabled:cursor-not-allowed"
              aria-label="전송"
            >
              <ArrowUp className="h-4.5 w-4.5" />
            </button>
          </div>

          <p className="mt-2 text-center text-[11px] text-[#968176]">
            Enter로 전송 · Shift + Enter로 줄바꿈
          </p>
        </div>
      </div>
    </div>
  );
}
