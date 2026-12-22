import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  ClipboardPaste,
  Columns2,
  Download,
  Folder,
  HardDrive,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { ANTI_AI_LEVEL_CONFIG } from '../data/presets';
import type {
  PhotoItem,
  ProtectionConfig,
  WatermarkConfig,
} from '../types/studio';
import {
  buildExportFileName,
  exportPhotoBlob,
  formatBytes,
  formatResizeSummary,
  renderProtectedCanvas,
} from '../utils/watermarkEngine';

interface PreviewViewProps {
  photos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  onAddFiles: (files: FileList | File[]) => void;
  onPasteClick: () => void;
  onBackToStudio: () => void;
  onOpenExport: () => void;
  onSelectPhoto: (id: string) => void;
  onNotify: (msg: string, kind?: 'info' | 'success' | 'warn') => void;
}

const INITIAL_PREVIEW_LIMIT = 48;
const LOAD_MORE_STEP = 48;

export function PreviewView({
  photos,
  watermark,
  protection,
  onAddFiles,
  onPasteClick,
  onBackToStudio,
  onOpenExport,
  onSelectPhoto,
  onNotify,
}: PreviewViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_PREVIEW_LIMIT);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);

  const visiblePhotos = photos.slice(0, visibleLimit);
  const hasMore = photos.length > visibleLimit;
  const activePhoto = lightboxIdx !== null ? photos[lightboxIdx] ?? null : null;

  useEffect(() => {
    if (photos.length <= INITIAL_PREVIEW_LIMIT) {
      setVisibleLimit(INITIAL_PREVIEW_LIMIT);
    }
  }, [photos.length]);

  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIdx(null);
      } else if (e.key === 'ArrowRight') {
        setLightboxIdx((prev) =>
          prev === null ? null : (prev + 1) % photos.length
        );
      } else if (e.key === 'ArrowLeft') {
        setLightboxIdx((prev) =>
          prev === null ? null : (prev - 1 + photos.length) % photos.length
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIdx, photos.length]);

  const handleCopyPhoto = async (photo: PhotoItem) => {
    try {
      const canvas = document.createElement('canvas');
      await renderProtectedCanvas(canvas, photo.src, {
        watermark,
        protection,
        photoCode: photo.code,
        targetMaxEdge:
          protection.resizeMode === 'exact'
            ? undefined
            : protection.maxEdge > 0
              ? Math.min(protection.maxEdge, 1400)
              : 1400,
      });
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png')
      );
      if (!blob) throw new Error('no blob');
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        onNotify('Trình duyệt không hỗ trợ chép ảnh trực tiếp.', 'warn');
        return;
      }
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob }),
      ]);
      onNotify(`Đã chép ${photo.code} có dấu chéo để dán gửi khách.`, 'success');
    } catch {
      onNotify('Không thể sao chép ảnh tự động, vui lòng tải xuống.', 'warn');
    }
  };

  const handleDownloadPhoto = async (photo: PhotoItem) => {
    try {
      const { blob, ext } = await exportPhotoBlob(photo, watermark, protection);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = buildExportFileName(photo, ext);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify(`Đã tải ${photo.code} (${formatBytes(blob.size)}).`, 'success');
    } catch {
      onNotify('Không thể tải ảnh này, vui lòng thử lại.', 'warn');
    }
  };

  const formatLabel =
    protection.format === 'image/webp'
      ? 'WebP'
      : protection.format === 'image/png'
        ? 'PNG'
        : `JPEG ${Math.round(protection.quality * 100)}%`;

  if (photos.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-[#0B0B0C] overflow-y-auto">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAddFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <div className="max-w-md text-center space-y-4">
          <h2 className="text-xl font-semibold text-[#F4F3EF]">
            Chưa có ảnh để xem trước (Preview)
          </h2>
          <p className="text-sm text-[#A1A1AA] leading-relaxed">
            Dán ảnh (<strong className="text-[#F4F3EF]">Ctrl+V</strong>), tải ảnh hoặc kéo thả cả thư mục vào để xem trước toàn bộ ảnh đã đóng dấu chéo, resize và Anti-AI.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onPasteClick}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-sm font-semibold transition-colors cursor-pointer"
            >
              <ClipboardPaste className="w-4 h-4" />
              <span>Dán ảnh (Ctrl+V)</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1C1C20] hover:bg-[#26262C] border border-white/[0.14] text-[#F4F3EF] text-sm font-medium transition-colors cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Tải ảnh lên</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto studio-scroll bg-[#0B0B0C]">
      <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Header toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onBackToStudio}
                className="inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] hover:text-[#F4F3EF] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Chỉnh sửa</span>
              </button>
              <span className="text-white/20">/</span>
              <h1 className="text-lg font-semibold text-[#F4F3EF]">
                Preview ({photos.length} ảnh)
              </h1>
            </div>
            <p className="text-xs font-mono text-[#A1A1AA] tabular-nums">
              {formatResizeSummary(protection)} · {formatLabel} · Anti-AI:{' '}
              {ANTI_AI_LEVEL_CONFIG[protection.antiAiLevel].label}
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenExport}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold transition-colors cursor-pointer"
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Xuất Link Drive</span>
          </button>
        </div>

        {/* Progressive grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {visiblePhotos.map((photo, index) => (
            <div
              key={photo.id}
              className="group rounded-xl overflow-hidden bg-[#141416] border border-white/[0.08] hover:border-[#E5A93B]/50 transition-colors flex flex-col"
            >
              <button
                type="button"
                onClick={() => {
                  setShowOriginal(false);
                  setLightboxIdx(index);
                }}
                className="relative aspect-[4/3] bg-[#0E0E10] overflow-hidden cursor-pointer"
              >
                <PreviewCanvasImage
                  photo={photo}
                  watermark={watermark}
                  protection={protection}
                  maxEdge={protection.resizeMode === 'exact' ? undefined : 640}
                  className="w-full h-full object-contain"
                />
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#0B0B0C]/85 border border-white/15 text-[11px] font-medium text-[#F4F3EF]">
                    <ZoomIn className="w-3.5 h-3.5 text-[#E5A93B]" />
                    <span>Phóng to</span>
                  </span>
                </div>
                <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-[#E5A93B] tabular-nums">
                  {photo.code}
                </span>
              </button>

              <div className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="text-[#E4E4E7] truncate" title={photo.name}>
                    {photo.name}
                  </div>
                  {photo.relativeFolder && (
                    <div className="flex items-center gap-1 text-[10px] text-[#71717A] truncate mt-0.5">
                      <Folder className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">{photo.relativeFolder}</span>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    title="Chỉnh ảnh này"
                    onClick={() => {
                      onSelectPhoto(photo.id);
                      onBackToStudio();
                    }}
                    className="p-1.5 rounded hover:bg-white/10 text-[#A1A1AA] hover:text-[#F4F3EF] cursor-pointer text-[10px]"
                  >
                    Sửa
                  </button>
                  <button
                    type="button"
                    title="Chép ảnh đã đóng dấu"
                    onClick={() => void handleCopyPhoto(photo)}
                    className="p-1.5 rounded hover:bg-white/10 text-[#A1A1AA] hover:text-[#E5A93B] cursor-pointer"
                  >
                    <ClipboardCopy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Tải ảnh này"
                    onClick={() => void handleDownloadPhoto(photo)}
                    className="p-1.5 rounded hover:bg-white/10 text-[#A1A1AA] hover:text-[#F4F3EF] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        {hasMore && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() =>
                setVisibleLimit((prev) =>
                  Math.min(photos.length, prev + LOAD_MORE_STEP)
                )
              }
              className="px-5 py-2.5 rounded-lg bg-[#1C1C20] hover:bg-[#26262C] border border-white/[0.12] text-xs font-medium text-[#F4F3EF] cursor-pointer"
            >
              Xem thêm {Math.min(LOAD_MORE_STEP, photos.length - visibleLimit)}{' '}
              ảnh (còn {photos.length - visibleLimit})
            </button>
          </div>
        )}
      </div>

      {/* Lightbox Preview */}
      {activePhoto && lightboxIdx !== null && (
        <div
          className="fixed inset-0 z-50 bg-[#050506]/95 backdrop-blur-sm flex flex-col"
          onClick={() => setLightboxIdx(null)}
        >
          <div
            className="h-[58px] shrink-0 px-4 sm:px-6 border-b border-white/[0.08] flex items-center justify-between gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 min-w-0 text-xs">
              <span className="font-mono font-semibold text-[#E5A93B] shrink-0">
                {activePhoto.code}
              </span>
              <span className="text-[#F4F3EF] truncate">{activePhoto.name}</span>
              <span className="text-[#71717A] font-mono shrink-0 hidden sm:inline">
                ({lightboxIdx + 1}/{photos.length})
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowOriginal((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  showOriginal
                    ? 'bg-[#E5A93B] text-[#0B0B0C]'
                    : 'bg-[#1C1C20] text-[#E4E4E7] hover:bg-[#26262C]'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>{showOriginal ? 'Đang xem gốc' : 'Xem ảnh gốc'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyPhoto(activePhoto)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1C1C20] hover:bg-[#26262C] text-xs font-medium text-[#F4F3EF] cursor-pointer"
              >
                <ClipboardCopy className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Chép ảnh</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadPhoto(activePhoto)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#E5A93B] hover:bg-[#F0B84F] text-xs font-semibold text-[#0B0B0C] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Tải về</span>
              </button>
              <button
                type="button"
                onClick={() => setLightboxIdx(null)}
                className="p-2 rounded-md hover:bg-white/10 text-[#A1A1AA] hover:text-[#F4F3EF] cursor-pointer"
                aria-label="Đóng preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 min-h-0 flex items-center justify-center relative p-4 sm:p-8"
            onClick={(e) => e.stopPropagation()}
          >
            {photos.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightboxIdx(
                    (lightboxIdx - 1 + photos.length) % photos.length
                  )
                }
                className="absolute left-3 sm:left-5 p-2.5 rounded-full bg-[#18181B]/85 hover:bg-[#27272A] border border-white/15 text-[#F4F3EF] cursor-pointer z-10"
                aria-label="Ảnh trước"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <PreviewCanvasImage
              photo={activePhoto}
              watermark={watermark}
              protection={protection}
              maxEdge={protection.resizeMode === 'exact' ? undefined : 1600}
              skipWatermark={showOriginal}
              className="max-w-full max-h-full object-contain rounded shadow-2xl"
            />

            {photos.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightboxIdx((lightboxIdx + 1) % photos.length)
                }
                className="absolute right-3 sm:right-5 p-2.5 rounded-full bg-[#18181B]/85 hover:bg-[#27272A] border border-white/15 text-[#F4F3EF] cursor-pointer z-10"
                aria-label="Ảnh tiếp theo"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PreviewCanvasImage({
  photo,
  watermark,
  protection,
  maxEdge,
  skipWatermark = false,
  className,
}: {
  photo: PhotoItem;
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  maxEdge?: number;
  skipWatermark?: boolean;
  className: string;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    renderProtectedCanvas(ref.current, photo.src, {
      watermark,
      protection,
      photoCode: photo.code,
      targetMaxEdge: maxEdge,
      skipWatermark,
    }).catch(() => {});
  }, [photo.src, photo.code, watermark, protection, maxEdge, skipWatermark]);

  return <canvas ref={ref} className={className} />;
}
