import { useState } from 'react';
import { ChevronDown, ChevronRight, Clock, Loader2 } from 'lucide-react';
import type { StatusStep } from '../types';
import { ElapsedTimer } from './ElapsedTimer';
import { formatElapsed } from '../utils/format';

interface ThinkingStatusBlockProps {
  mode: 'live' | 'done';
  currentStatusText?: string;
  startedAt: number;
  elapsedMs?: number;
  statusHistory?: StatusStep[];
}

export function ThinkingStatusBlock({
  mode,
  currentStatusText,
  startedAt,
  elapsedMs,
  statusHistory = [],
}: ThinkingStatusBlockProps) {
  const [expanded, setExpanded] = useState(false);
  const hasSteps = statusHistory.length > 0;

  if (mode === 'live') {
    const label = currentStatusText || '생각하는 중...';
    return (
      <div className="mb-2">
        <button
          type="button"
          onClick={() => hasSteps && setExpanded((prev) => !prev)}
          className={`inline-flex max-w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors ${
            hasSteps ? 'hover:bg-[#FFF5ED] cursor-pointer' : 'cursor-default'
          }`}
        >
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#EA580C]" />
          <span className="lumi-thinking-shimmer truncate font-medium">{label}</span>
          <span className="text-[#C8B1A2]" aria-hidden="true">·</span>
          <ElapsedTimer startedAt={startedAt} className="shrink-0 text-xs text-[#9A3412]" />
          {hasSteps && (
            <span className="shrink-0 text-[#B89B88]">
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </span>
          )}
        </button>

        {expanded && hasSteps && (
          <div className="mt-1.5 ml-2 space-y-1.5 border-b border-t border-[#F3E2D6] py-2.5 pl-1 pr-3 text-xs text-[#6E5A4F]">
            {statusHistory.map((step, i) => (
              <div key={`${step.at}-${i}`} className="flex items-center justify-between gap-4">
                <span className="truncate">{step.text}</span>
                <span className="shrink-0 font-mono text-[11px] text-[#968176] tabular-nums">
                  +{formatElapsed(step.at - startedAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Completed reply summary (like ChatGPT "Thought for 14.2 seconds")
  const totalLabel = elapsedMs !== undefined ? formatElapsed(elapsedMs) : '0.1초';
  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => hasSteps && setExpanded((prev) => !prev)}
        className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[#856E61] transition-colors ${
          hasSteps ? 'hover:bg-[#FFF5ED] hover:text-[#6E5A4F] cursor-pointer' : 'cursor-default'
        }`}
      >
        <Clock className="h-3.5 w-3.5 text-[#D97736]" />
        <span className="tabular-nums">{totalLabel} 동안 생각함</span>
        {hasSteps && (
          expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#B09788]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-[#B09788]" />
          )
        )}
      </button>

      {expanded && hasSteps && (
        <div className="mt-1.5 mb-2 space-y-1.5 rounded-xl border border-[#F0DCD0] bg-[#FFF9F4] px-3.5 py-2.5 text-xs text-[#6E5A4F]">
          {statusHistory.map((step, i) => (
            <div key={`${step.at}-${i}`} className="flex items-center justify-between gap-4">
              <span className="truncate">{step.text}</span>
              <span className="shrink-0 font-mono text-[11px] text-[#968176] tabular-nums">
                +{formatElapsed(step.at - startedAt)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
