export function formatElapsed(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalSeconds = safeMs / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(1)}초`;
  }
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  if (mins < 60) {
    return `${mins}분 ${String(secs).padStart(2, '0')}초`;
  }
  const hours = Math.floor(mins / 60);
  const remainMins = mins % 60;
  return `${hours}시간 ${String(remainMins).padStart(2, '0')}분`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatClockTime(timestamp: number): string {
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatRelativeDate(timestamp: number): string {
  const now = new Date();
  const target = new Date(timestamp);
  const isToday =
    now.getFullYear() === target.getFullYear() &&
    now.getMonth() === target.getMonth() &&
    now.getDate() === target.getDate();

  if (isToday) {
    return formatClockTime(timestamp);
  }
  const month = target.getMonth() + 1;
  const day = target.getDate();
  return `${month}월 ${day}일`;
}

export function isPreviewableTextFile(filename: string, mimeType: string): boolean {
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

export function isInlineImage(mimeType: string): boolean {
  return (
    mimeType === 'image/png' ||
    mimeType === 'image/jpeg' ||
    mimeType === 'image/webp' ||
    mimeType === 'image/gif'
  );
}

export function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `lumi-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
