import { useState } from 'react';
import { Download, Eye, FileCode2, FileText, Image as ImageIcon, X } from 'lucide-react';
import type { Attachment } from '../types';
import { formatFileSize, isInlineImage, isPreviewableTextFile } from '../utils/format';

interface AttachmentListProps {
  attachments: Attachment[];
  align?: 'left' | 'right';
}

export function AttachmentList({ attachments, align = 'left' }: AttachmentListProps) {
  const [lightboxImage, setLightboxImage] = useState<Attachment | null>(null);
  const [previewFile, setPreviewFile] = useState<{
    filename: string;
    content: string;
    truncated: boolean;
    downloadUrl: string;
  } | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  if (!attachments || attachments.length === 0) return null;

  const images = attachments.filter((a) => isInlineImage(a.mimeType));
  const files = attachments.filter((a) => !isInlineImage(a.mimeType));

  const openCodePreview = async (att: Attachment) => {
    setLoadingId(att.id);
    try {
      const res = await fetch(`/api/files/${att.id}/text`);
      const data = await res.json();
      if (data.ok) {
        setPreviewFile({
          filename: data.filename,
          content: data.content,
          truncated: data.truncated,
          downloadUrl: `${att.url}?download=1`,
        });
      }
    } catch {
      // ignore
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <>
      <div className={`flex flex-col gap-2.5 ${align === 'right' ? 'items-end' : 'items-start'}`}>
        {images.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {images.map((img) => (
              <button
                key={img.id}
                type="button"
                onClick={() => setLightboxImage(img)}
                className="group relative overflow-hidden rounded-xl border border-[#EBD5C7] bg-white transition-transform hover:scale-[1.01] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
              >
                <img
                  src={img.url}
                  alt={img.filename}
                  referrerPolicy="no-referrer"
                  className="max-h-72 max-w-[320px] object-contain bg-white"
                />
                <div className="flex items-center justify-between gap-2 border-t border-[#F4E6DC] bg-[#FFFCFA] px-2.5 py-1.5 text-left text-[11px] text-[#6E5A4F]">
                  <span className="flex items-center gap-1 truncate max-w-[200px]">
                    <ImageIcon className="h-3 w-3 shrink-0 text-[#EA580C]" />
                    <span className="truncate">{img.kind === 'drawing' ? '생성된 이미지' : img.filename}</span>
                  </span>
                  <span className="shrink-0 font-mono tabular-nums">{formatFileSize(img.size)}</span>
                </div>
              </button>
            ))}
          </div>
        )}

        {files.length > 0 && (
          <div className="flex flex-col gap-2 w-full max-w-sm">
            {files.map((file) => {
              const canPreview = isPreviewableTextFile(file.filename, file.mimeType);
              return (
                <div
                  key={file.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#ECD6C8] bg-white px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#FFF1E6] text-[#EA580C]">
                      {canPreview ? (
                        <FileCode2 className="h-4.5 w-4.5" />
                      ) : (
                        <FileText className="h-4.5 w-4.5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#261912]">{file.filename}</p>
                      <p className="font-mono text-[11px] text-[#856E61] tabular-nums">
                        {formatFileSize(file.size)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {canPreview && (
                      <button
                        type="button"
                        onClick={() => openCodePreview(file)}
                        disabled={loadingId === file.id}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6E5A4F] transition-colors hover:bg-[#FFF5ED] hover:text-[#EA580C] cursor-pointer"
                        title="내용 미리보기"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                    )}
                    <a
                      href={`${file.url}?download=1`}
                      download={file.filename}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6E5A4F] transition-colors hover:bg-[#FFF5ED] hover:text-[#EA580C]"
                      title="파일 다운로드"
                    >
                      <Download className="h-4 w-4" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Image Lightbox Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-[#F0DCD0] px-4 py-3">
              <span className="truncate text-sm font-medium text-[#261912]">
                {lightboxImage.kind === 'drawing' ? '루미AI 이미지' : lightboxImage.filename}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={`${lightboxImage.url}?download=1`}
                  download={lightboxImage.filename}
                  className="flex items-center gap-1.5 rounded-lg bg-[#FFF5ED] px-3 py-1.5 text-xs font-medium text-[#C2410C] transition-colors hover:bg-[#FFEDD5] whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>저장</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6E5A4F] hover:bg-[#FFF5ED] cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex items-center justify-center bg-[#FFF9F5] p-4">
              <img
                src={lightboxImage.url}
                alt={lightboxImage.filename}
                referrerPolicy="no-referrer"
                className="max-h-[75vh] max-w-full rounded-lg object-contain bg-white"
              />
            </div>
          </div>
        </div>
      )}

      {/* Code / Text File Preview Modal */}
      {previewFile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setPreviewFile(null)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#3B2A20] bg-[#1F1612] text-[#FBF4EE] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-[#34251C] bg-[#281C16] px-4 py-3">
              <span className="truncate font-mono text-sm text-[#F5DEC9]">
                {previewFile.filename}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewFile.downloadUrl}
                  download={previewFile.filename}
                  className="flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#C2410C] whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>다운로드</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewFile(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#D6B8A6] hover:bg-[#3A281F] hover:text-white cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto p-4 font-mono text-[13px] leading-relaxed">
              <code>{previewFile.content}</code>
            </pre>
            {previewFile.truncated && (
              <div className="border-t border-[#34251C] bg-[#281C16] px-4 py-2 text-xs text-[#D6B8A6]">
                파일이 커서 앞부분(100KB)만 표시했습니다. 전체 내용은 다운로드해 확인하세요.
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
