import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Folder,
  FolderTree,
  HardDrive,
  Lock,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { SavedGoogleAccount } from '../services/googleAuth';
import { ANTI_AI_LEVEL_CONFIG } from '../data/presets';
import { ResizeControls } from './ResizeControls';
import {
  formatQualitySummary,
  formatResizeSummary,
} from '../utils/watermarkEngine';
import type {
  AlbumMeta,
  PhotoItem,
  ProtectionConfig,
  WatermarkConfig,
} from '../types/studio';
import type {
  DriveAlbumItem,
  DriveExportProgress,
} from '../services/googleDrive';

interface ExportViewProps {
  user: User;
  photos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  album: AlbumMeta;
  driveRootName: string;
  groupByMonth: boolean;
  uploadConcurrency: number;
  sharePublic: boolean;
  lockViewerDownload: boolean;
  driveProgress: DriveExportProgress | null;
  driveConnected: boolean;
  driveReconnecting: boolean;
  latestDriveAlbum: DriveAlbumItem | null;
  driveHistory: DriveAlbumItem[];
  historyLoading: boolean;
  historyError: string | null;
  onChangeAlbum: (patch: Partial<AlbumMeta>) => void;
  onChangeProtection: (patch: Partial<ProtectionConfig>) => void;
  onChangeDriveRootName: (value: string) => void;
  onChangeGroupByMonth: (value: boolean) => void;
  onChangeUploadConcurrency: (value: number) => void;
  onChangeSharePublic: (value: boolean) => void;
  onChangeLockViewerDownload: (value: boolean) => void;
  onExportToDrive: () => void;
  onCancelExport: () => void;
  onRefreshHistory: () => void;
  onDeleteAlbum: (album: DriveAlbumItem) => Promise<void>;
  onDeleteAllAlbums: () => Promise<void>;
  onOrganizeLegacyAlbums: () => Promise<void>;
  onReconnectDrive: () => void;
  savedAccounts?: SavedGoogleAccount[];
  onSwitchAccount?: (targetEmail?: string) => void;
  onRemoveSavedAccount?: (email: string) => void;
  onSignOut: () => void;
  onNotify: (msg: string, kind?: 'info' | 'success' | 'warn') => void;
}

type ExportConfirmModal =
  | { kind: 'single'; album: DriveAlbumItem }
  | { kind: 'all'; count: number }
  | { kind: 'organize'; count: number }
  | null;

export function ExportView({
  user,
  photos,
  watermark,
  protection,
  album,
  driveRootName,
  groupByMonth,
  uploadConcurrency,
  sharePublic,
  lockViewerDownload,
  driveProgress,
  driveConnected,
  driveReconnecting,
  latestDriveAlbum,
  driveHistory,
  historyLoading,
  historyError,
  onChangeAlbum,
  onChangeProtection,
  onChangeDriveRootName,
  onChangeGroupByMonth,
  onChangeUploadConcurrency,
  onChangeSharePublic,
  onChangeLockViewerDownload,
  onExportToDrive,
  onCancelExport,
  onRefreshHistory,
  onDeleteAlbum,
  onDeleteAllAlbums,
  onOrganizeLegacyAlbums,
  onReconnectDrive,
  savedAccounts = [],
  onSwitchAccount,
  onRemoveSavedAccount,
  onSignOut,
  onNotify,
}: ExportViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmModal, setConfirmModal] = useState<ExportConfirmModal>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [collapsedHistoryGroups, setCollapsedHistoryGroups] = useState<
    Record<string, boolean>
  >({});

  const selectedPhotos = photos.filter((p) => p.selectedForExport);
  const selectedSubfolderCount = new Set(
    selectedPhotos
      .map((p) => p.relativeFolder?.trim())
      .filter((s): s is string => Boolean(s))
  ).size;
  const isBusy = Boolean(driveProgress);

  const unorganizedCount = driveHistory.filter((item) => !item.isOrganized).length;

  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const monthKey = `${yyyy}-${mm}`;
  const previewRoot = driveRootName.trim() || 'Anti AI Photo - Ảnh Gửi Khách';
  const previewAlbum = `${yyyy}-${mm}-${dd} · ${album.title.trim() || 'Bộ ảnh xem trước'}`;
  const previewPath = groupByMonth
    ? `${previewRoot} / ${monthKey} / ${previewAlbum}`
    : `${previewRoot} / ${previewAlbum}`;

  const groupedHistory = useMemo(() => {
    const groups = new Map<string, DriveAlbumItem[]>();
    for (const item of driveHistory) {
      const key = item.isOrganized
        ? item.monthKey || 'Khác'
        : 'Chưa phân nhóm (gốc Drive)';
      const bucket = groups.get(key) ?? [];
      bucket.push(item);
      groups.set(key, bucket);
    }
    return Array.from(groups.entries());
  }, [driveHistory]);

  const patternLabels: Record<WatermarkConfig['pattern'], string> = {
    tile: 'Chéo lặp đều',
    stagger: 'Xen kẽ gạch',
    crosshatch: 'Chéo kép chữ X',
    center_tile: 'Trung tâm + Chéo phụ',
  };

  const antiAiActiveLayers = [
    protection.antiAiNoise &&
      `Nhiễu đối kháng RGB (${protection.antiAiNoiseIntensity})`,
    protection.antiInpaintGrid && 'Lưới sóng chéo',
    protection.antiAiMicroDots && 'Chấm tần số cao',
    protection.antiAiDualPolarity && 'Chữ 2 cực sáng/tối',
  ].filter(Boolean) as string[];

  const checks = [
    {
      label: `Sắp xếp gọn trong "${previewRoot}"${groupByMonth ? ` → theo tháng (${monthKey})` : ''}`,
      active: true,
    },
    {
      label: `Watermark chéo (${patternLabels[watermark.pattern]}, góc ${watermark.angle}°, độ mờ ${Math.round(watermark.opacity * 100)}%)`,
      active: true,
    },
    {
      label:
        antiAiActiveLayers.length > 0
          ? `Anti-AI mức ${ANTI_AI_LEVEL_CONFIG[protection.antiAiLevel].label}: ${antiAiActiveLayers.join(', ')}`
          : 'Bảo vệ Anti-AI đang tắt',
      active: antiAiActiveLayers.length > 0,
    },
    {
      label:
        selectedSubfolderCount > 0
          ? `Giữ nguyên cấu trúc ${selectedSubfolderCount} thư mục con bên trong album`
          : 'Đặt tên ảnh đánh số gọn gàng trong thư mục album',
      active: true,
    },
    {
      label:
        protection.resizeEnabled === false ||
        (protection.resizeMode === 'maxEdge' && protection.maxEdge === 0)
          ? `Giữ nguyên kích thước gốc · ${formatQualitySummary(protection)}`
          : `Resize: ${formatResizeSummary(protection)} · ${formatQualitySummary(protection)}`,
      active: true,
    },
    {
      label: 'Loại bỏ toàn bộ metadata EXIF / GPS gốc qua Canvas',
      active: true,
    },
    {
      label: lockViewerDownload
        ? 'Khoá nút tải xuống / in / sao chép trên trình xem Google Drive'
        : 'Cho phép tải xuống trên Google Drive',
      active: lockViewerDownload,
    },
  ];

  const handleCopyLink = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2000);
      onNotify('Đã sao chép link Google Drive! Dán gửi khách ngay.', 'success');
    } catch {
      onNotify('Không thể sao chép tự động, vui lòng bôi đen copy link.', 'warn');
    }
  };

  const handleExecuteModal = async () => {
    if (!confirmModal) return;
    setModalBusy(true);
    try {
      if (confirmModal.kind === 'single') {
        await onDeleteAlbum(confirmModal.album);
      } else if (confirmModal.kind === 'all') {
        await onDeleteAllAlbums();
      } else if (confirmModal.kind === 'organize') {
        await onOrganizeLegacyAlbums();
      }
      setConfirmModal(null);
    } finally {
      setModalBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto studio-scroll bg-[#0B0B0C]">
      <div className="max-w-[1060px] mx-auto px-5 lg:px-8 py-9 pb-20 space-y-9">
        {/* Heading + Connected Google account */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F4F3EF]">
              Xuất ra Link Google Drive
            </h1>
            <p className="text-sm text-[#A1A1AA] max-w-xl leading-relaxed">
              Tự động gom gọn toàn bộ ảnh đã đóng dấu vào một thư mục gốc trên Drive, phân theo tháng và đặt tên theo ngày để bạn dễ quản lý.
            </p>
          </div>

          <div className="relative flex items-center gap-3 text-xs">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Google'}
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-full object-cover border border-white/15"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-[#E5A93B]/20 text-[#E5A93B] flex items-center justify-center font-semibold">
                {(user.displayName || user.email || 'G')[0].toUpperCase()}
              </div>
            )}
            <div className="text-left">
              <div className="font-medium text-[#F4F3EF] leading-tight">
                {user.displayName || 'Tài khoản Google'}
              </div>
              <div className="text-[11px] text-[#71717A]">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={() => setAccountMenuOpen((open) => !open)}
              className="ml-1 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#19191D] hover:bg-[#24242B] text-[#D4D4D8] hover:text-[#F4F3EF] transition-colors cursor-pointer"
            >
              <span>Đổi tài khoản</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            {accountMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setAccountMenuOpen(false)}
                />
                <div className="absolute right-0 top-full mt-2 z-40 w-[290px] rounded-xl bg-[#141418] border border-white/[0.12] shadow-2xl p-2 space-y-1">
                  <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-[#71717A]">
                    Tài khoản Google
                  </div>

                  {savedAccounts.map((acc) => {
                    const isCurrent =
                      acc.email.toLowerCase() ===
                      (user.email || '').toLowerCase();
                    return (
                      <div
                        key={acc.email}
                        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg transition-colors ${
                          isCurrent
                            ? 'bg-[#E5A93B]/10 border border-[#E5A93B]/25'
                            : 'hover:bg-white/[0.06]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            if (!isCurrent) onSwitchAccount?.(acc.email);
                          }}
                          className="flex-1 flex items-center gap-2 min-w-0 text-left cursor-pointer"
                        >
                          {acc.photoURL ? (
                            <img
                              src={acc.photoURL}
                              alt={acc.displayName}
                              referrerPolicy="no-referrer"
                              className="w-6 h-6 rounded-full object-cover border border-white/15 shrink-0"
                            />
                          ) : (
                            <div className="w-6 h-6 rounded-full bg-[#E5A93B]/20 text-[#E5A93B] flex items-center justify-center font-semibold text-[11px] shrink-0">
                              {(acc.displayName || acc.email)[0].toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[#F4F3EF] truncate">
                              {acc.displayName}
                            </div>
                            <div className="text-[10px] text-[#A1A1AA] truncate">
                              {acc.email}
                            </div>
                          </div>
                          {isCurrent && (
                            <Check className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
                          )}
                        </button>
                        {!isCurrent && onRemoveSavedAccount && (
                          <button
                            type="button"
                            onClick={() => onRemoveSavedAccount(acc.email)}
                            title="Xoá khỏi danh sách nhanh"
                            className="p-1 rounded text-[#71717A] hover:text-red-300 hover:bg-red-500/10 cursor-pointer shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}

                  <div className="my-1 border-t border-white/[0.08]" />

                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onSwitchAccount?.(undefined);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-[#E5A93B] hover:bg-[#E5A93B]/10 transition-colors cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5 shrink-0" />
                    <span>Thêm / đăng nhập tài khoản khác</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onSignOut();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-[#A1A1AA] hover:text-red-300 hover:bg-red-500/10 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 shrink-0" />
                    <span>Đăng xuất tài khoản hiện tại</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Main 2-column Drive Export Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Folder Options & Checklist */}
          <div className="lg:col-span-7 space-y-7">
            <section className="space-y-4">
              <h2 className="text-base font-semibold text-[#F4F3EF]">
                Sắp xếp thư mục trên Google Drive
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1.5">
                  <label className="block text-xs text-[#A1A1AA]">
                    Thư mục gốc trên Drive
                  </label>
                  <input
                    type="text"
                    value={driveRootName}
                    onChange={(e) => onChangeDriveRootName(e.target.value)}
                    placeholder="Anti AI Photo - Ảnh Gửi Khách"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#141416] border border-white/[0.12] text-sm text-[#F4F3EF]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs text-[#A1A1AA]">
                    Tên bộ ảnh (album)
                  </label>
                  <input
                    type="text"
                    value={album.title}
                    onChange={(e) => onChangeAlbum({ title: e.target.value })}
                    placeholder="Ví dụ: Bộ ảnh cưới Minh - Lan"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#141416] border border-white/[0.12] text-sm text-[#F4F3EF]"
                  />
                </div>
              </div>

              {/* Clean path preview */}
              <div className="p-3 rounded-lg bg-[#111114] border border-white/[0.08] flex items-start gap-2.5">
                <FolderTree className="w-4 h-4 text-[#E5A93B] mt-0.5 shrink-0" />
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[11px] text-[#71717A]">
                    Vị trí lưu gọn trên Google Drive của bạn
                  </div>
                  <div className="font-mono text-xs text-[#E4E4E7] break-all">
                    {previewPath}
                    {selectedSubfolderCount > 0
                      ? ` / [${selectedSubfolderCount} thư mục con]`
                      : ''}
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-1">
                <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#141416] border border-white/[0.08] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={groupByMonth}
                    onChange={(e) => onChangeGroupByMonth(e.target.checked)}
                    className="mt-0.5 accent-[#E5A93B]"
                  />
                  <div className="space-y-0.5 text-xs">
                    <div className="font-semibold text-[#F4F3EF]">
                      Tự động phân nhóm theo tháng ({monthKey})
                    </div>
                    <div className="text-[#A1A1AA]">
                      Gom các bộ ảnh cùng tháng vào chung một thư mục con, tránh rối khi xuất nhiều khách.
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#141416] border border-white/[0.08] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sharePublic}
                    onChange={(e) => onChangeSharePublic(e.target.checked)}
                    className="mt-0.5 accent-[#E5A93B]"
                  />
                  <div className="space-y-0.5 text-xs">
                    <div className="font-semibold text-[#F4F3EF]">
                      Mở quyền xem cho bất kỳ ai có đường liên kết
                    </div>
                    <div className="text-[#A1A1AA]">
                      Khách hàng bấm vào link là xem được ngay mà không cần bạn duyệt thủ công.
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#141416] border border-white/[0.08] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lockViewerDownload}
                    onChange={(e) =>
                      onChangeLockViewerDownload(e.target.checked)
                    }
                    className="mt-0.5 accent-[#E5A93B]"
                  />
                  <div className="space-y-0.5 text-xs">
                    <div className="font-semibold text-[#F4F3EF] flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-[#E5A93B]" />
                      <span>Khoá tải xuống, in ấn và sao chép trên Drive</span>
                    </div>
                    <div className="text-[#A1A1AA]">
                      Tắt nút Tải xuống / In / Sao chép trong giao diện xem ảnh mặc định của Google Drive đối với người xem.
                    </div>
                  </div>
                </label>
              </div>
            </section>

            {/* Quick Resize controls directly before batch export */}
            <section className="space-y-3 pt-4 border-t border-white/[0.08]">
              <ResizeControls
                protection={protection}
                onChangeProtection={onChangeProtection}
              />
            </section>

            {/* Protection summary checklist */}
            <section className="space-y-3 pt-4 border-t border-white/[0.08]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#E5A93B]" />
                <h2 className="text-base font-semibold text-[#F4F3EF]">
                  Bảo vệ được gắn vào ảnh trước khi tải lên
                </h2>
              </div>
              <ul className="space-y-2.5">
                {checks.map((item, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2.5 text-sm text-[#D4D4D8]"
                  >
                    <Check
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        item.active ? 'text-[#E5A93B]' : 'text-[#52525B]'
                      }`}
                    />
                    <span
                      className={
                        item.active ? 'text-[#E4E4E7]' : 'text-[#71717A]'
                      }
                    >
                      {item.label}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          {/* Right: Export Action & Generated Link Result */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-xl bg-[#141416] border border-[#E5A93B]/45 p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-lg font-semibold text-[#F4F3EF]">
                    Tải lên &amp; lấy link Drive
                  </h3>
                  <p className="text-xs font-mono text-[#A1A1AA] tabular-nums">
                    {selectedPhotos.length} ảnh ·{' '}
                    {formatResizeSummary(protection)} ·{' '}
                    {formatQualitySummary(protection)}
                  </p>
                </div>
                <HardDrive className="w-6 h-6 text-[#E5A93B] shrink-0" />
              </div>

              <p className="text-xs text-[#A1A1AA] leading-relaxed">
                Hệ thống sẽ đóng dấu watermark chéo + Anti-AI ngay trên trình duyệt, xoá EXIF rồi xếp gọn vào thư mục tháng trong Google Drive của bạn.
              </p>

              <div className="space-y-2 pt-0.5">
                <div className="flex items-center justify-between text-xs text-[#A1A1AA]">
                  <span>Tốc độ xử lý song song (tối ưu 500–1200 ảnh)</span>
                  <span className="font-mono text-[#E5A93B]">{uploadConcurrency} luồng</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { value: 2, label: '2 luồng (Nhẹ)' },
                    { value: 4, label: '4 luồng (Chuẩn)' },
                    { value: 6, label: '6 luồng (Tối đa)' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={isBusy}
                      onClick={() => onChangeUploadConcurrency(opt.value)}
                      className={`py-1.5 px-2 rounded-md text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                        uploadConcurrency === opt.value
                          ? 'bg-[#E5A93B]/20 border-[#E5A93B]/60 text-[#F5E6C4]'
                          : 'bg-[#0E0E10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {driveProgress && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between gap-2 text-xs text-[#D4D4D8]">
                    <span className="truncate">{driveProgress.label}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      {driveProgress.current}/{driveProgress.total}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#E5A93B] transition-all duration-150"
                      style={{
                        width: `${Math.round(
                          (driveProgress.current /
                            Math.max(1, driveProgress.total)) *
                            100
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-[#A1A1AA] tabular-nums">
                    <span>
                      {driveProgress.speedPerMin
                        ? `${driveProgress.speedPerMin} ảnh/phút`
                        : 'Đang khởi động...'}
                      {driveProgress.failedCount
                        ? ` · ${driveProgress.failedCount} lỗi`
                        : ''}
                    </span>
                    <span>
                      {driveProgress.etaSeconds !== undefined && driveProgress.etaSeconds > 0
                        ? driveProgress.etaSeconds >= 60
                          ? `~${Math.ceil(driveProgress.etaSeconds / 60)} phút nữa`
                          : `~${driveProgress.etaSeconds} giây nữa`
                        : ''}
                    </span>
                  </div>
                </div>
              )}

              {!driveConnected && (
                <div className="p-3 rounded-lg bg-[#211C10] border border-[#E5A93B]/35 text-xs text-[#F5E6C4] space-y-2">
                  <p className="leading-relaxed">
                    {driveReconnecting
                      ? 'Đang tự động khôi phục kết nối Google Drive...'
                      : 'Tài khoản Google vẫn được ghi nhớ. Bấm nút bên dưới để khôi phục kết nối Drive (không cần nhập lại mật khẩu).'}
                  </p>
                  {!driveReconnecting && (
                    <button
                      type="button"
                      onClick={onReconnectDrive}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] font-semibold cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Kết nối lại Drive (1 chạm)</span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy || driveReconnecting || selectedPhotos.length === 0}
                  onClick={onExportToDrive}
                  className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] disabled:opacity-50 text-[#0B0B0C] text-sm font-semibold transition-colors cursor-pointer"
                >
                  <HardDrive className="w-4 h-4" />
                  <span>
                    {isBusy
                      ? 'Đang xuất song song...'
                      : driveReconnecting
                        ? 'Đang khôi phục Drive...'
                        : driveConnected
                          ? `Xuất ra Link Drive (${selectedPhotos.length} ảnh)`
                          : `Kết nối Drive & Xuất (${selectedPhotos.length} ảnh)`}
                  </span>
                </button>
                {isBusy && (
                  <button
                    type="button"
                    onClick={onCancelExport}
                    className="py-3 px-3.5 rounded-lg bg-red-600/20 hover:bg-red-600/35 border border-red-500/40 text-xs font-semibold text-red-200 cursor-pointer whitespace-nowrap"
                  >
                    Dừng
                  </button>
                )}
              </div>
            </div>

            {/* Latest created Drive Link Card */}
            {latestDriveAlbum && (
              <div className="rounded-xl bg-[#111914] border border-[#22C55E]/40 p-5 space-y-3">
                <div className="text-xs font-semibold text-[#4ADE80]">
                  {latestDriveAlbum.cancelled
                    ? `Đã dừng sớm — đã tải ${latestDriveAlbum.fileCount ?? 0} ảnh`
                    : latestDriveAlbum.failedCount
                      ? `Đã tải ${latestDriveAlbum.fileCount ?? 0} ảnh (${latestDriveAlbum.failedCount} ảnh lỗi)`
                      : 'Đã tạo link Google Drive thành công'}
                </div>
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-[#F4F3EF] truncate">
                    {latestDriveAlbum.name}
                  </div>
                  {latestDriveAlbum.locationPath && (
                    <div className="text-[11px] font-mono text-[#86EFAC]/80 truncate">
                      {latestDriveAlbum.locationPath}
                    </div>
                  )}
                </div>
                <div className="p-2.5 rounded-lg bg-[#0B0B0C] border border-white/[0.1] font-mono text-[11px] text-[#D4D4D8] break-all select-all">
                  {latestDriveAlbum.webViewLink}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyLink(
                        latestDriveAlbum.id,
                        latestDriveAlbum.webViewLink
                      )
                    }
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      copiedId === latestDriveAlbum.id
                        ? 'bg-[#22C55E] text-[#052E16]'
                        : 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
                    }`}
                  >
                    {copiedId === latestDriveAlbum.id ? (
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedId === latestDriveAlbum.id
                        ? 'Đã chép link!'
                        : 'Copy link gửi khách'}
                    </span>
                  </button>
                  <a
                    href={latestDriveAlbum.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#1E1E24] hover:bg-[#2A2A32] text-xs font-medium text-[#F4F3EF] transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Mở Drive</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Live Google Drive Exported History */}
        <section className="space-y-4 pt-6 border-t border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#F4F3EF]">
                Lịch sử bộ ảnh đã tạo trên Drive ({driveHistory.length})
              </h2>
              <p className="text-xs text-[#71717A] mt-0.5">
                Khi xoá, thư mục sẽ bị xoá vĩnh viễn khỏi Google Drive (không đưa vào Thùng rác) và biến mất khỏi lịch sử tạo.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {unorganizedCount > 0 && (
                <button
                  type="button"
                  disabled={historyLoading || isBusy}
                  onClick={() =>
                    setConfirmModal({ kind: 'organize', count: unorganizedCount })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#211C10] hover:bg-[#2E2614] border border-[#E5A93B]/40 text-xs font-medium text-[#E5A93B] cursor-pointer disabled:opacity-50"
                >
                  <FolderTree className="w-3.5 h-3.5" />
                  <span>Gom gọn {unorganizedCount} bộ cũ</span>
                </button>
              )}

              {driveHistory.length > 0 && (
                <button
                  type="button"
                  disabled={historyLoading || isBusy}
                  onClick={() =>
                    setConfirmModal({ kind: 'all', count: driveHistory.length })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#231414] hover:bg-[#311A1A] border border-red-500/35 text-xs font-medium text-red-300 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xoá vĩnh viễn tất cả</span>
                </button>
              )}

              <button
                type="button"
                onClick={onRefreshHistory}
                disabled={historyLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#19191D] hover:bg-[#24242B] text-xs font-medium text-[#D4D4D8] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${historyLoading ? 'animate-spin' : ''}`}
                />
                <span>Làm mới</span>
              </button>
            </div>
          </div>

          {historyError && (
            <div className="p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex flex-wrap items-center justify-between gap-3">
              <span className="flex-1 min-w-[200px]">{historyError}</span>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={onReconnectDrive}
                  className="text-[#E5A93B] hover:underline font-medium cursor-pointer whitespace-nowrap"
                >
                  Cấp lại quyền Drive
                </button>
                <button
                  type="button"
                  onClick={onRefreshHistory}
                  className="underline font-medium cursor-pointer whitespace-nowrap"
                >
                  Thử lại
                </button>
              </div>
            </div>
          )}

          {historyLoading ? (
            <div className="space-y-2.5">
              {[1, 2, 3].map((k) => (
                <div
                  key={k}
                  className="h-14 rounded-lg bg-[#141416] border border-white/[0.06] animate-pulse"
                />
              ))}
            </div>
          ) : driveHistory.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-xl bg-[#141416] border border-white/[0.06] text-sm text-[#71717A]">
              Chưa có bộ ảnh nào trong lịch sử Google Drive. Bấm{' '}
              <strong className="text-[#D4D4D8]">Xuất ra Link Drive</strong> ở trên để tạo liên kết đầu tiên.
            </div>
          ) : (
            <div className="space-y-3">
              {groupedHistory.map(([groupLabel, items], idx) => {
                const isOpen =
                  collapsedHistoryGroups[groupLabel] !== undefined
                    ? !collapsedHistoryGroups[groupLabel]
                    : idx === 0;
                return (
                  <div
                    key={groupLabel}
                    className="border border-white/[0.08] rounded-xl bg-[#141416] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedHistoryGroups((prev) => ({
                          ...prev,
                          [groupLabel]: isOpen,
                        }))
                      }
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChevronRight
                          className={`w-4 h-4 text-[#A1A1AA] shrink-0 transition-transform duration-150 ${
                            isOpen ? 'rotate-90 text-[#E5A93B]' : ''
                          }`}
                        />
                        <Folder className="w-4 h-4 text-[#E5A93B] shrink-0" />
                        <span className="font-mono text-xs font-semibold text-[#F4F3EF] truncate">
                          {groupLabel}
                        </span>
                      </div>
                      <span className="text-xs font-mono text-[#A1A1AA] tabular-nums shrink-0">
                        {items.length} bộ
                      </span>
                    </button>
                    {isOpen && (
                      <div className="divide-y divide-white/[0.07] border-t border-white/[0.07]">
                        {items.map((item) => (
                          <div
                            key={item.id}
                            className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-[#19191E] transition-colors"
                          >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-[#F4F3EF] truncate">
                            {item.name}
                          </div>
                          <div className="text-xs text-[#71717A] mt-0.5 tabular-nums truncate">
                            {item.locationPath
                              ? `${item.locationPath} · `
                              : 'Ngoài thư mục gốc · '}
                            {item.createdTime
                              ? new Date(item.createdTime).toLocaleString('vi-VN')
                              : 'Vừa tạo'}{' '}
                            · {item.shared ? 'Ai có link đều xem được' : 'Riêng tư'}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyLink(item.id, item.webViewLink)
                            }
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                              copiedId === item.id
                                ? 'bg-[#22C55E] text-[#052E16]'
                                : 'bg-[#24242C] hover:bg-[#2F2F38] text-[#F4F3EF]'
                            }`}
                          >
                            {copiedId === item.id ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {copiedId === item.id ? 'Đã chép' : 'Copy link'}
                            </span>
                          </button>
                          <a
                            href={item.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#1C1C22] hover:bg-[#26262E] text-xs text-[#D4D4D8]"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Mở</span>
                          </a>
                          <button
                            type="button"
                            aria-label={`Xoá vĩnh viễn ${item.name}`}
                            title="Xoá vĩnh viễn khỏi Drive và lịch sử"
                            onClick={() =>
                              setConfirmModal({ kind: 'single', album: item })
                            }
                            className="p-1.5 rounded-md text-[#71717A] hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Explicit Confirmation Dialog for Destructive / Mutating Drive Operations */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-[#161619] border border-white/[0.12] p-6 space-y-4">
            <h3 className="text-lg font-semibold text-[#F4F3EF]">
              {confirmModal.kind === 'single'
                ? 'Xoá vĩnh viễn thư mục & lịch sử tạo?'
                : confirmModal.kind === 'all'
                  ? `Xoá vĩnh viễn toàn bộ ${confirmModal.count} bộ ảnh?`
                  : `Gom gọn ${confirmModal.count} bộ ảnh cũ vào thư mục gốc?`}
            </h3>
            <p className="text-sm text-[#A1A1AA] leading-relaxed">
              {confirmModal.kind === 'single' && (
                <>
                  Thư mục{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmModal.album.name}
                  </strong>{' '}
                  cùng toàn bộ ảnh bên trong sẽ bị{' '}
                  <strong className="text-red-300">
                    xoá vĩnh viễn khỏi Google Drive (không đưa vào Thùng rác)
                  </strong>{' '}
                  và xoá khỏi lịch sử tạo. Thao tác này không thể hoàn tác.
                </>
              )}
              {confirmModal.kind === 'all' && (
                <>
                  Toàn bộ{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmModal.count} thư mục bộ ảnh
                  </strong>{' '}
                  do Anti AI Photo tạo và tất cả ảnh bên trong sẽ bị{' '}
                  <strong className="text-red-300">
                    xoá vĩnh viễn khỏi Google Drive (không đưa vào Thùng rác)
                  </strong>{' '}
                  và dọn sạch lịch sử tạo. Thao tác này không thể hoàn tác.
                </>
              )}
              {confirmModal.kind === 'organize' && (
                <>
                  Hệ thống sẽ di chuyển{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmModal.count} bộ ảnh cũ
                  </strong>{' '}
                  vào trong thư mục{' '}
                  <strong className="text-[#F4F3EF]">{previewRoot}</strong>
                  {groupByMonth ? ' (tự phân nhóm theo tháng)' : ''}. Đường link chia sẻ cũ của khách hàng vẫn hoạt động bình thường.
                </>
              )}
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 rounded-lg bg-[#24242B] hover:bg-[#2F2F38] text-xs font-medium text-[#F4F3EF] cursor-pointer"
              >
                Huỷ bỏ
              </button>
              <button
                type="button"
                disabled={modalBusy}
                onClick={handleExecuteModal}
                className={`px-4 py-2 rounded-lg disabled:opacity-60 text-xs font-semibold cursor-pointer ${
                  confirmModal.kind === 'organize'
                    ? 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
                    : 'bg-red-600 hover:bg-red-500 text-white'
                }`}
              >
                {modalBusy
                  ? 'Đang xử lý...'
                  : confirmModal.kind === 'organize'
                    ? 'Xác nhận gom gọn'
                    : 'Xoá vĩnh viễn'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
