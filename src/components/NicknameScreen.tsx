import { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { LumiLogo } from './LumiLogo';

interface NicknameScreenProps {
  initialNickname?: string;
  onSubmit: (nickname: string) => void;
}

export function NicknameScreen({ initialNickname = '', onSubmit }: NicknameScreenProps) {
  const [nickname, setNickname] = useState(initialNickname);
  const [error, setError] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = nickname.trim().replace(/\s+/g, ' ');
    if (!trimmed) {
      setError('닉네임을 입력해 주세요.');
      return;
    }
    if (trimmed.length > 20) {
      setError('닉네임은 20자 이내로 입력해 주세요.');
      return;
    }
    setError('');
    onSubmit(trimmed);
  };

  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-[#FFFCFA] px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-[#F0DCD0] bg-white p-8 shadow-xs">
        <div className="flex flex-col items-center text-center">
          <LumiLogo size={48} className="mb-4" />
          <h1 className="text-2xl font-bold tracking-tight text-[#261912]">루미AI</h1>
          <p className="mt-2 text-sm leading-relaxed text-[#6E5A4F]">
            질문하고, 그림을 받아보고, 코드를 함께 만들어 보세요.
            <br />
            로그인 없이 닉네임만으로 바로 시작합니다.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-7 space-y-4">
          <div>
            <label
              htmlFor="lumi-nickname"
              className="mb-1.5 block text-sm font-medium text-[#261912]"
            >
              닉네임
            </label>
            <input
              id="lumi-nickname"
              type="text"
              value={nickname}
              onChange={(e) => {
                setNickname(e.target.value);
                if (error) setError('');
              }}
              placeholder="닉네임 입력"
              maxLength={20}
              autoFocus
              className="w-full rounded-xl border border-[#E6CFC0] bg-[#FFFCFA] px-4 py-3 text-[15px] text-[#261912] placeholder-[#A48D7E] transition-colors focus:border-[#EA580C] focus:outline-none focus:ring-2 focus:ring-[#EA580C]/20"
            />
            {error && <p className="mt-1.5 text-xs font-medium text-red-600">{error}</p>}
          </div>

          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#EA580C] px-4 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-[#C2410C] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] focus-visible:ring-offset-2"
          >
            <span>시작하기</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-[#968176]">
          대화 기록과 파일은 이 브라우저에서 다시 열어도 계속 저장됩니다.
        </p>
      </div>
    </div>
  );
}
