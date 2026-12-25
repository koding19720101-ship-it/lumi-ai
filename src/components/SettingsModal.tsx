import { useEffect, useState, type FormEvent } from 'react';
import { Settings, X } from 'lucide-react';
import type { UserRole } from '../types';

interface SettingsModalProps {
  open: boolean;
  clientId: string;
  currentNickname: string;
  role: UserRole;
  aiAuthorized: boolean;
  onClose: () => void;
  onSaveNickname: (nickname: string) => void;
  onActivateAi: (aiToken: string) => void;
  onSwitchRole: (nextRole: UserRole) => void;
}

export function SettingsModal({
  open,
  clientId,
  currentNickname,
  role,
  aiAuthorized,
  onClose,
  onSaveNickname,
  onActivateAi,
  onSwitchRole,
}: SettingsModalProps) {
  const [nickname, setNickname] = useState(currentNickname);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setNickname(currentNickname);
      setCode('');
      setError('');
      setSubmitting(false);
    }
  }, [open, currentNickname]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const cleanedNick = nickname.trim().replace(/\s+/g, ' ').slice(0, 20);
    if (!cleanedNick) {
      setError('닉네임을 입력해 주세요.');
      return;
    }

    const cleanedCode = code.trim();
    const nicknameChanged = cleanedNick !== currentNickname;

    if (!cleanedCode) {
      if (nicknameChanged) {
        onSaveNickname(cleanedNick);
      }
      onClose();
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/ai/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: cleanedCode, clientId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError('유효하지 않은 코드입니다.');
        return;
      }
      if (nicknameChanged) {
        onSaveNickname(cleanedNick);
      }
      setCode('');
      onActivateAi(data.aiToken);
      onClose();
    } catch {
      setError('서버와 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-[#F0DCD0] bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FFF1E6] text-[#EA580C]">
              <Settings className="h-4.5 w-4.5" />
            </div>
            <h2 className="text-base font-semibold text-[#261912]">설정</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6E5A4F] hover:bg-[#FFF5ED] cursor-pointer"
            aria-label="닫기"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="settings-nickname-input"
              className="mb-1.5 block text-sm font-medium text-[#261912]"
            >
              닉네임
            </label>
            <input
              id="settings-nickname-input"
              type="text"
              value={nickname}
              onChange={(e) => {
                setNickname(e.target.value);
                if (error) setError('');
              }}
              placeholder="닉네임 입력"
              maxLength={20}
              className="w-full rounded-xl border border-[#E6CFC0] bg-[#FFFCFA] px-4 py-2.5 text-sm text-[#261912] placeholder-[#A48D7E] focus:border-[#EA580C] focus:outline-none focus:ring-2 focus:ring-[#EA580C]/20"
            />
          </div>

          <div>
            <label
              htmlFor="settings-code-input"
              className="mb-1.5 block text-sm font-medium text-[#261912]"
            >
              코드
            </label>
            <input
              id="settings-code-input"
              type="password"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                if (error) setError('');
              }}
              placeholder="코드 입력"
              autoComplete="off"
              className="w-full rounded-xl border border-[#E6CFC0] bg-[#FFFCFA] px-4 py-2.5 text-sm text-[#261912] placeholder-[#A48D7E] focus:border-[#EA580C] focus:outline-none focus:ring-2 focus:ring-[#EA580C]/20"
            />
          </div>

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          {aiAuthorized && (
            <div className="border-t border-[#F4E6DC] pt-3">
              <button
                type="button"
                onClick={() => {
                  onSwitchRole(role === 'ai' ? 'user' : 'ai');
                  onClose();
                }}
                className="w-full rounded-xl border border-[#E8D2C4] bg-[#FFF8F2] px-3.5 py-2 text-xs font-medium text-[#9A3412] transition-colors hover:bg-[#FFEDD5] cursor-pointer"
              >
                {role === 'ai' ? '질문자 화면으로 돌아가기' : '답변자 작업실 열기'}
              </button>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3.5 py-2 text-sm font-medium text-[#6E5A4F] hover:bg-[#FFF5ED] cursor-pointer"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#EA580C] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#C2410C] disabled:opacity-50 cursor-pointer"
            >
              {submitting ? '확인 중...' : '저장'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
