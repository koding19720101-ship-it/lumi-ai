import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Eraser, Pen, RotateCcw, Send, Trash2, X } from 'lucide-react';

interface DrawingCanvasModalProps {
  open: boolean;
  onClose: () => void;
  onSendDrawing: (blob: Blob) => Promise<void>;
}

const COLORS = [
  '#1F1612',
  '#EA580C',
  '#DC2626',
  '#D97706',
  '#16A34A',
  '#2563EB',
  '#7C3AED',
  '#EC4899',
];

const BRUSH_SIZES = [2, 4, 8, 14];

export function DrawingCanvasModal({ open, onClose, onSendDrawing }: DrawingCanvasModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const historyRef = useRef<string[]>([]);

  const [color, setColor] = useState('#1F1612');
  const [size, setSize] = useState(4);
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const [canUndo, setCanUndo] = useState(false);
  const [hasStroke, setHasStroke] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const fillWhite = (canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = 960;
    canvas.height = 600;
    fillWhite(canvas);
    historyRef.current = [];
    setCanUndo(false);
    setHasStroke(false);
    setTool('pen');
  }, [open]);

  if (!open) return null;

  const getPoint = (e: PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const pushSnapshot = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const data = canvas.toDataURL('image/png');
    historyRef.current = [...historyRef.current.slice(-19), data];
    setCanUndo(true);
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pushSnapshot();
    drawingRef.current = true;
    const pt = getPoint(e);
    lastPointRef.current = pt;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.beginPath();
    ctx.fillStyle = tool === 'eraser' ? '#FFFFFF' : color;
    const radius = ((tool === 'eraser' ? size * 2.6 : size) * 1.4) / 2;
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
    ctx.fill();
    setHasStroke(true);
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx || !lastPointRef.current) return;

    const pt = getPoint(e);
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.strokeStyle = tool === 'eraser' ? '#FFFFFF' : color;
    ctx.lineWidth = (tool === 'eraser' ? size * 2.6 : size) * 1.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    lastPointRef.current = pt;
    setHasStroke(true);
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPointRef.current = null;
  };

  const handleUndo = () => {
    const canvas = canvasRef.current;
    if (!canvas || historyRef.current.length === 0) return;
    const previous = historyRef.current.pop()!;
    setCanUndo(historyRef.current.length > 0);
    const img = new Image();
    img.onload = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
    };
    img.src = previous;
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    pushSnapshot();
    fillWhite(canvas);
    setHasStroke(false);
  };

  const handleSubmit = async () => {
    const canvas = canvasRef.current;
    if (!canvas || submitting) return;
    setSubmitting(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (blob) {
        await onSendDrawing(blob);
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-6 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#F0DCD0] bg-[#FFFCFA] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#F0DCD0] px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-[#261912]">손그림 그려서 답하기</h2>
            <p className="text-xs text-[#856E61]">마우스나 터치로 그림을 완성한 뒤 답변에 첨부할 수 있습니다.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#6E5A4F] transition-colors hover:bg-[#FFF5ED] cursor-pointer"
            aria-label="닫기"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0DCD0] bg-[#FFF8F2] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            {/* Tool Toggle */}
            <div className="flex items-center gap-1 rounded-lg bg-[#F5E7DD] p-1">
              <button
                type="button"
                onClick={() => setTool('pen')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  tool === 'pen' ? 'bg-white text-[#261912] shadow-xs' : 'text-[#6E5A4F] hover:text-[#261912]'
                }`}
              >
                <Pen className="h-3.5 w-3.5" />
                <span>펜</span>
              </button>
              <button
                type="button"
                onClick={() => setTool('eraser')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  tool === 'eraser' ? 'bg-white text-[#261912] shadow-xs' : 'text-[#6E5A4F] hover:text-[#261912]'
                }`}
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>지우개</span>
              </button>
            </div>

            {/* Color Swatches */}
            <div className="flex items-center gap-1.5">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setColor(c);
                    setTool('pen');
                  }}
                  className={`h-6 w-6 rounded-full border transition-transform cursor-pointer ${
                    color === c && tool === 'pen'
                      ? 'scale-110 border-[#261912] ring-2 ring-[#EA580C]/40'
                      : 'border-black/15 hover:scale-105'
                  }`}
                  style={{ backgroundColor: c }}
                  aria-label={`색상 ${c}`}
                />
              ))}
            </div>

            {/* Brush Size */}
            <div className="flex items-center gap-1.5 border-l border-[#E8D2C4] pl-3">
              {BRUSH_SIZES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSize(s)}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    size === s ? 'bg-[#FFEDD5] text-[#C2410C]' : 'hover:bg-[#F5E7DD]'
                  }`}
                  title={`굵기 ${s}`}
                >
                  <span
                    className="rounded-full bg-current"
                    style={{ width: Math.min(16, s + 3), height: Math.min(16, s + 3) }}
                  />
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={!canUndo}
              className="flex items-center gap-1 rounded-lg border border-[#E8D2C4] bg-white px-2.5 py-1.5 text-xs font-medium text-[#5A453A] transition-colors hover:bg-[#FFF5ED] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>되돌리기</span>
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="flex items-center gap-1 rounded-lg border border-[#E8D2C4] bg-white px-2.5 py-1.5 text-xs font-medium text-[#5A453A] transition-colors hover:bg-[#FFF5ED] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>지우기</span>
            </button>
          </div>
        </div>

        {/* Canvas */}
        <div className="bg-[#F6ECE4] p-3 sm:p-4">
          <div className="mx-auto overflow-hidden rounded-xl border border-[#E6CFC0] bg-white shadow-xs">
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="block aspect-[16/10] w-full touch-none cursor-crosshair bg-white"
            />
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-2 border-t border-[#F0DCD0] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm font-medium text-[#6E5A4F] transition-colors hover:bg-[#FFF5ED] cursor-pointer"
          >
            취소
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!hasStroke || submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-[#EA580C] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#C2410C] disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
          >
            <Send className="h-4 w-4" />
            <span>{submitting ? '첨부하는 중...' : '그림 첨부하기'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
