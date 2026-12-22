/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import type { User } from 'firebase/auth';
import {
  Check,
  ClipboardCopy,
  ClipboardPaste,
  Loader2,
  Maximize2,
  Minus,
  Plus,
} from 'lucide-react';
import { CanvasStage } from './components/CanvasStage';
import { DriveManagerView } from './components/DriveManagerView';
import { ExportView } from './components/ExportView';
import { Filmstrip, type IncomingPhotoFile } from './components/Filmstrip';
import { GoogleSignInScreen } from './components/GoogleSignInScreen';
import { InspectorPanel } from './components/InspectorPanel';
import { PreviewView } from './components/PreviewView';
import {
  BUILTIN_PRESETS,
  DEFAULT_ALBUM,
  DEFAULT_PROTECTION,
  DEFAULT_WATERMARK,
} from './data/presets';
import {
  clearCachedAccessToken,
  ensureDriveAccessToken,
  formatGoogleAuthError,
  getSavedGoogleAccounts,
  googleSignIn,
  hasGrantedDriveBefore,
  initAuth,
  logout,
  removeSavedGoogleAccount,
  saveGoogleAccount,
  trySilentDriveToken,
  type AuthNotice,
  type SavedGoogleAccount,
} from './services/googleAuth';
import {
  DEFAULT_DRIVE_ROOT_FOLDER,
  deleteDriveFolder,
  DriveApiError,
  DriveAuthError,
  exportAlbumToDrive,
  listExportedAlbums,
  organizeExistingAlbums,
  type DriveAlbumItem,
  type DriveExportProgress,
} from './services/googleDrive';
import type {
  ActiveView,
  AlbumMeta,
  PhotoItem,
  ProtectionConfig,
  WatermarkConfig,
  WatermarkPreset,
} from './types/studio';
import {
  clearImageCaches,
  renderProtectedCanvas,
} from './utils/watermarkEngine';

const STORAGE_PRESETS_KEY = 'anban_custom_presets_v1';
const STORAGE_ALBUM_KEY = 'anban_album_meta_v1';
const STORAGE_DRIVE_ORG_KEY = 'anban_drive_org_v1';

type FileSystemEntryLike = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      cb: (entries: FileSystemEntryLike[]) => void,
      err?: (e: unknown) => void
    ) => void;
  };
};

async function readDirectoryEntriesAll(
  entry: FileSystemEntryLike
): Promise<FileSystemEntryLike[]> {
  const reader = entry.createReader?.();
  if (!reader) return [];
  const all: FileSystemEntryLike[] = [];
  while (true) {
    const chunk = await new Promise<FileSystemEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!chunk || chunk.length === 0) break;
    all.push(...chunk);
  }
  return all;
}

async function traverseEntry(
  entry: FileSystemEntryLike,
  rootFolderName?: string,
  currentSubPath = ''
): Promise<IncomingPhotoFile[]> {
  if (entry.isFile && entry.file) {
    try {
      const file = await new Promise<File>((resolve, reject) => {
        entry.file!(resolve, reject);
      });
      return [{ file, relativeFolder: currentSubPath, rootFolderName }];
    } catch {
      return [];
    }
  }
  if (entry.isDirectory) {
    const isTopDir = !rootFolderName;
    const nextRoot = isTopDir ? entry.name : rootFolderName;
    const nextSub = isTopDir
      ? ''
      : currentSubPath
        ? `${currentSubPath}/${entry.name}`
        : entry.name;
    const children = await readDirectoryEntriesAll(entry);
    const out: IncomingPhotoFile[] = [];
    for (const child of children) {
      const subItems = await traverseEntry(child, nextRoot, nextSub);
      out.push(...subItems);
    }
    return out;
  }
  return [];
}

async function collectDroppedFiles(
  dataTransfer: DataTransfer
): Promise<IncomingPhotoFile[]> {
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((item) => {
      const fn = (
        item as DataTransferItem & {
          webkitGetAsEntry?: () => FileSystemEntryLike | null;
        }
      ).webkitGetAsEntry;
      return typeof fn === 'function' ? fn.call(item) : null;
    })
    .filter((e): e is FileSystemEntryLike => Boolean(e));

  if (entries.length > 0) {
    const collected: IncomingPhotoFile[] = [];
    for (const entry of entries) {
      const res = await traverseEntry(entry);
      collected.push(...res);
    }
    return collected;
  }

  return Array.from(dataTransfer.files || []).map((file) => ({ file }));
}

export default function App() {
  // Firebase Google Auth state (token strictly in-memory via googleAuth.ts)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveReconnecting, setDriveReconnecting] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<AuthNotice | null>(null);
  const [savedAccounts, setSavedAccounts] = useState<SavedGoogleAccount[]>(() =>
    getSavedGoogleAccounts()
  );
  const skipNextAutoRefreshRef = useRef(false);

  // Workspace state
  const isDesktop =
    typeof window !== 'undefined' && Boolean(window.antiAiDesktop?.isElectron);
  const [desktopZoomPct, setDesktopZoomPct] = useState(100);
  const [activeView, setActiveView] = useState<ActiveView>('studio');
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [nextCodeNum, setNextCodeNum] = useState<number>(1);

  const [watermark, setWatermark] =
    useState<WatermarkConfig>(DEFAULT_WATERMARK);
  const [protection, setProtection] =
    useState<ProtectionConfig>(DEFAULT_PROTECTION);

  const [album, setAlbum] = useState<AlbumMeta>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_ALBUM_KEY);
      if (saved) return { ...DEFAULT_ALBUM, ...JSON.parse(saved) };
    } catch {
      // ignore storage errors
    }
    return DEFAULT_ALBUM;
  });

  const [customPresets, setCustomPresets] = useState<WatermarkPreset[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_PRESETS_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore storage errors
    }
    return [];
  });

  // Google Drive export & neat folder organization state
  const [driveRootName, setDriveRootName] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_DRIVE_ORG_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { rootName?: string };
        if (parsed.rootName?.trim()) return parsed.rootName;
      }
    } catch {
      // ignore
    }
    return DEFAULT_DRIVE_ROOT_FOLDER;
  });
  const [groupByMonth, setGroupByMonth] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_DRIVE_ORG_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { groupByMonth?: boolean };
        if (typeof parsed.groupByMonth === 'boolean') return parsed.groupByMonth;
      }
    } catch {
      // ignore
    }
    return true;
  });
  const [uploadConcurrency, setUploadConcurrency] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_DRIVE_ORG_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { concurrency?: number };
        if (parsed.concurrency && [2, 4, 6].includes(parsed.concurrency)) {
          return parsed.concurrency;
        }
      }
    } catch {
      // ignore
    }
    return 4;
  });
  const exportAbortRef = useRef<AbortController | null>(null);
  const [sharePublic, setSharePublic] = useState(true);
  const [lockViewerDownload, setLockViewerDownload] = useState(true);
  const [driveProgress, setDriveProgress] =
    useState<DriveExportProgress | null>(null);
  const [latestDriveAlbum, setLatestDriveAlbum] =
    useState<DriveAlbumItem | null>(null);
  const [driveHistory, setDriveHistory] = useState<DriveAlbumItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [showFaceGuide, setShowFaceGuide] = useState(true);
  const [globalDragging, setGlobalDragging] = useState(false);

  const [toast, setToast] = useState<{
    message: string;
    kind: 'info' | 'success' | 'warn';
  } | null>(null);

  const notify = useCallback(
    (message: string, kind: 'info' | 'success' | 'warn' = 'info') => {
      setToast({ message, kind });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Listen to Firebase Auth state — keep returning users signed in across reloads!
  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser) => {
        setUser(signedInUser);
        setSavedAccounts(saveGoogleAccount(signedInUser));
        setNeedsAuth(false);
        setDriveConnected(true);
        setDriveReconnecting(false);
        setIsCheckingAuth(false);
      },
      (rememberedUser) => {
        setUser(rememberedUser);
        setSavedAccounts(saveGoogleAccount(rememberedUser));
        setNeedsAuth(false);
        setIsCheckingAuth(false);

        if (hasGrantedDriveBefore(rememberedUser.email)) {
          setDriveReconnecting(true);
          void trySilentDriveToken(rememberedUser.email)
            .then((token) => {
              if (token) {
                setDriveConnected(true);
                setHistoryError(null);
              } else {
                setDriveConnected(false);
              }
            })
            .finally(() => {
              setDriveReconnecting(false);
            });
        } else {
          setDriveConnected(false);
        }
      },
      () => {
        setUser(null);
        setDriveConnected(false);
        setDriveReconnecting(false);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  const refreshDriveHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const token = await ensureDriveAccessToken(user?.email);
      if (!token) {
        setDriveConnected(false);
        return;
      }
      setDriveConnected(true);
      const items = await listExportedAlbums(token);
      setDriveHistory(items);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setHistoryError(err.message);
      } else {
        setHistoryError(
          err instanceof Error
            ? err.message
            : 'Không thể tải danh sách thư mục Google Drive.'
        );
      }
    } finally {
      setHistoryLoading(false);
    }
  }, [user?.email]);

  // Load Drive history once Drive is connected (skip duplicate fetch right after handleLogin)
  useEffect(() => {
    if (!needsAuth && user && driveConnected) {
      if (skipNextAutoRefreshRef.current) {
        skipNextAutoRefreshRef.current = false;
        return;
      }
      void refreshDriveHistory();
    }
  }, [needsAuth, user, driveConnected, refreshDriveHistory]);

  const handleLogin = async (options?: {
    forceConsent?: boolean;
    forceAccountPicker?: boolean;
    loginHint?: string;
  }) => {
    const targetEmail = options?.loginHint;
    const forceAccountPicker =
      options?.forceAccountPicker ?? (!targetEmail && !user?.email);
    const useForceConsent =
      options?.forceConsent ??
      (targetEmail ? !hasGrantedDriveBefore(targetEmail) : true);
    setIsSigningIn(true);
    setDriveReconnecting(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn({
        forceConsent: useForceConsent,
        forceAccountPicker,
        loginHint: forceAccountPicker ? undefined : (targetEmail ?? user?.email ?? undefined),
      });
      if (!result) return;

      const switchedAccount =
        user?.email &&
        result.user.email &&
        user.email.toLowerCase() !== result.user.email.toLowerCase();

      // Immediately verify the token can reach Google Drive API
      const initialAlbums = await listExportedAlbums(result.accessToken);
      skipNextAutoRefreshRef.current = true;
      setDriveHistory(initialAlbums);
      if (switchedAccount) {
        setLatestDriveAlbum(null);
      }
      setHistoryError(null);
      setUser(result.user);
      setSavedAccounts(getSavedGoogleAccounts());
      setDriveConnected(true);
      setNeedsAuth(false);
      notify(
        switchedAccount
          ? `Đã chuyển sang tài khoản ${result.user.email}!`
          : `Đã kết nối Google Drive (${result.user.email || 'Google'}) thành công!`,
        'success'
      );
    } catch (err) {
      console.error('Google Drive connection failed:', err);
      clearCachedAccessToken();
      setDriveConnected(false);
      if (!user) {
        setNeedsAuth(true);
      }
      if (err instanceof DriveAuthError) {
        setAuthNotice({
          message: err.message,
          code: 'drive/insufficient-permissions',
        });
        setHistoryError(err.message);
      } else if (err instanceof DriveApiError) {
        setAuthNotice({
          message: err.message,
          code: err.reason ? `drive/${err.reason}` : `drive/http-${err.status}`,
          actionUrl: err.actionUrl,
          actionLabel: err.actionLabel,
        });
        setHistoryError(err.message);
      } else {
        const formatted = formatGoogleAuthError(err);
        setAuthNotice(formatted);
        if (user) {
          notify(formatted.message, 'warn');
        }
      }
    } finally {
      setIsSigningIn(false);
      setDriveReconnecting(false);
    }
  };

  const handleSwitchAccount = (targetEmail?: string) => {
    void handleLogin({
      forceAccountPicker: !targetEmail,
      loginHint: targetEmail,
      forceConsent: targetEmail ? !hasGrantedDriveBefore(targetEmail) : true,
    });
  };

  const handleRemoveSavedAccount = (email: string) => {
    setSavedAccounts(removeSavedGoogleAccount(email));
    notify(`Đã xoá ${email} khỏi danh sách tài khoản nhanh.`, 'info');
  };

  const handleSignOut = async () => {
    await logout();
    setUser(null);
    setDriveConnected(false);
    setDriveReconnecting(false);
    setDriveHistory([]);
    setLatestDriveAlbum(null);
    setHistoryError(null);
    setAuthNotice(null);
    setNeedsAuth(true);
  };

  // Persist album meta & custom presets locally
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ALBUM_KEY, JSON.stringify(album));
    } catch {
      // ignore
    }
  }, [album]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(customPresets));
    } catch {
      // ignore
    }
  }, [customPresets]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_DRIVE_ORG_KEY,
        JSON.stringify({
          rootName: driveRootName,
          groupByMonth,
          concurrency: uploadConcurrency,
        })
      );
    } catch {
      // ignore
    }
  }, [driveRootName, groupByMonth, uploadConcurrency]);

  const activePhoto = photos.find((p) => p.id === activePhotoId) ?? null;
  const allPresets = [...BUILTIN_PRESETS, ...customPresets];

  const handleAddFiles = useCallback(
    async (inputList: FileList | File[] | IncomingPhotoFile[]) => {
      const rawItems: IncomingPhotoFile[] = Array.from(
        inputList as ArrayLike<File | IncomingPhotoFile>
      ).map((item) =>
        item instanceof File ? { file: item } : item
      );

      const expandedItems: IncomingPhotoFile[] = [];
      let detectedRootFolder: string | undefined;

      for (const item of rawItems) {
        const file = item.file;
        if (item.rootFolderName && !detectedRootFolder) {
          detectedRootFolder = item.rootFolderName;
        }
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.zip') || file.type === 'application/zip') {
          try {
            const zip = await JSZip.loadAsync(file);
            const entries = Object.values(zip.files).filter(
              (entry) =>
                !entry.dir &&
                /\.(jpe?g|png|webp)$/i.test(entry.name) &&
                !entry.name.startsWith('__MACOSX/')
            );
            for (const entry of entries) {
              const blob = await entry.async('blob');
              const ext = entry.name.split('.').pop()?.toLowerCase() || 'jpg';
              const mime =
                ext === 'png'
                  ? 'image/png'
                  : ext === 'webp'
                    ? 'image/webp'
                    : 'image/jpeg';
              const segs = entry.name.split('/').filter(Boolean);
              const baseName = segs[segs.length - 1] || entry.name;
              const relDir = segs.length > 1 ? segs.slice(0, -1).join('/') : '';
              expandedItems.push({
                file: new File([blob], baseName, { type: mime }),
                relativeFolder: relDir,
              });
            }
          } catch {
            notify(`Không thể giải nén file ${file.name}.`, 'warn');
          }
        } else if (
          file.type.startsWith('image/') ||
          /\.(jpe?g|png|webp)$/i.test(file.name)
        ) {
          expandedItems.push(item);
        }
      }

      if (expandedItems.length === 0) {
        notify(
          'Không tìm thấy ảnh hợp lệ (JPG, PNG, WebP) trong mục đã tải.',
          'warn'
        );
        return;
      }

      // Instant import for 500-1200 photos: avoid decoding all full-res images on load!
      const added: PhotoItem[] = [];
      let counter = nextCodeNum;
      const batchStamp = Date.now();

      for (let i = 0; i < expandedItems.length; i++) {
        const { file, relativeFolder } = expandedItems[i];
        const objectUrl = URL.createObjectURL(file);
        const code = `AB-${String(counter).padStart(3, '0')}`;
        counter += 1;
        const fallbackName =
          file.name && file.name !== 'image.png'
            ? file.name
            : `anh-dan-${code.toLowerCase()}.png`;
        added.push({
          id: `u-${batchStamp}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          code,
          name: fallbackName,
          relativeFolder: relativeFolder?.trim() || '',
          src: objectUrl,
          width: 0,
          height: 0,
          originalSizeBytes: file.size,
          selectedForExport: true,
          clientPicked: false,
          clientNote: '',
        });
      }

      if (added.length > 0) {
        setNextCodeNum(counter);
        setPhotos((prev) => [...prev, ...added]);
        setActivePhotoId(added[0].id);
        setActiveView('studio');
        if (detectedRootFolder) {
          setAlbum((prev) => ({ ...prev, title: detectedRootFolder! }));
        }
        const subCount = new Set(
          added.map((a) => a.relativeFolder).filter(Boolean)
        ).size;
        notify(
          subCount > 0
            ? `Đã nạp nhanh ${added.length} ảnh từ ${subCount} thư mục con (giữ nguyên cấu trúc)!`
            : added.length === 1
              ? `Đã nạp ${added[0].code} và áp dụng dấu chéo + Anti-AI!`
              : `Đã nạp nhanh ${added.length} ảnh sẵn sàng xử lý ${uploadConcurrency} luồng song song!`,
          'success'
        );
      }
    },
    [nextCodeNum, notify, uploadConcurrency]
  );

  const handleCopyActiveImage = useCallback(async () => {
    if (!activePhoto) {
      notify(
        'Chưa có ảnh nào để sao chép. Hãy dán (Ctrl+V) hoặc tải ảnh lên.',
        'warn'
      );
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      await renderProtectedCanvas(canvas, activePhoto.src, {
        watermark,
        protection,
        photoCode: activePhoto.code,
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
        notify(
          'Trình duyệt không hỗ trợ chép ảnh trực tiếp. Hãy xuất ra link Drive.',
          'warn'
        );
        return;
      }
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob }),
      ]);
      setCopiedFeedback(true);
      window.setTimeout(() => setCopiedFeedback(false), 2000);
      notify(
        `Đã chép ${activePhoto.code} có dấu chéo! Dán thẳng (Ctrl+V) vào Zalo / Messenger.`,
        'success'
      );
    } catch {
      notify(
        'Trình duyệt chặn chép ảnh tự động. Bạn hãy bấm "Xuất Link Drive".',
        'warn'
      );
    }
  }, [activePhoto, watermark, protection, notify]);

  const handlePasteFromClipboardButton = useCallback(async () => {
    if (!navigator.clipboard?.read) {
      notify(
        'Hãy nhấn trực tiếp Ctrl+V (hoặc Cmd+V) để dán ảnh vào đây.',
        'info'
      );
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      const imageFiles: File[] = [];
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const ext = imgType.split('/')[1] || 'png';
          imageFiles.push(new File([blob], `anh-dan.${ext}`, { type: imgType }));
        }
      }
      if (imageFiles.length > 0) {
        await handleAddFiles(imageFiles);
      } else {
        notify('Trong clipboard chưa có ảnh. Hãy copy ảnh rồi thử lại.', 'warn');
      }
    } catch {
      notify(
        'Hãy nhấn Ctrl+V (hoặc Cmd+V) trực tiếp trên bàn phím để dán ảnh.',
        'info'
      );
    }
  }, [handleAddFiles, notify]);

  // Global Ctrl+V / Cmd+V paste and Ctrl+C quick copy
  useEffect(() => {
    if (needsAuth) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void handleAddFiles(imageFiles);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isEditable) return;
      const hasSelection = Boolean(window.getSelection()?.toString());
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'c' &&
        !hasSelection &&
        activeView === 'studio' &&
        activePhoto
      ) {
        e.preventDefault();
        void handleCopyActiveImage();
      }
    };

    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    needsAuth,
    activeView,
    activePhoto,
    handleAddFiles,
    handleCopyActiveImage,
  ]);

  const handleRemovePhoto = (id: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target && target.src.startsWith('blob:')) {
        URL.revokeObjectURL(target.src);
      }
      const next = prev.filter((p) => p.id !== id);
      if (activePhotoId === id) {
        setActivePhotoId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleRemoveSelectedPhotos = () => {
    setPhotos((prev) => {
      const toRemove = prev.filter((p) => p.selectedForExport);
      for (const p of toRemove) {
        if (p.src.startsWith('blob:')) {
          URL.revokeObjectURL(p.src);
        }
      }
      const next = prev.filter((p) => !p.selectedForExport);
      if (activePhotoId && !next.some((p) => p.id === activePhotoId)) {
        setActivePhotoId(next[0]?.id ?? null);
      }
      if (toRemove.length >= 20) {
        clearImageCaches();
      }
      if (toRemove.length > 0) {
        notify(`Đã xoá ${toRemove.length} ảnh khỏi danh sách chờ.`, 'info');
      }
      return next;
    });
  };

  const handleToggleExport = (id: string) => {
    setPhotos((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, selectedForExport: !p.selectedForExport } : p
      )
    );
  };

  const handleSelectAllExport = (selected: boolean) => {
    setPhotos((prev) =>
      prev.map((p) => ({ ...p, selectedForExport: selected }))
    );
  };

  const handleApplyPreset = (preset: WatermarkPreset) => {
    setWatermark((prev) => ({
      ...preset.watermark,
      logoDataUrl: preset.watermark.logoDataUrl ?? prev.logoDataUrl,
    }));
    if (preset.protection) {
      setProtection((prev) => ({ ...prev, ...preset.protection }));
    }
    notify(`Đã áp dụng mẫu "${preset.name}".`, 'success');
  };

  const handleSavePreset = (name: string) => {
    const newPreset: WatermarkPreset = {
      id: `custom-${Date.now()}`,
      name,
      description: 'Mẫu đóng dấu tuỳ chỉnh',
      isCustom: true,
      watermark: { ...watermark },
      protection: {
        maxEdge: protection.maxEdge,
        quality: protection.quality,
        antiInpaintGrid: protection.antiInpaintGrid,
        antiInpaintIntensity: protection.antiInpaintIntensity,
      },
    };
    setCustomPresets((prev) => [...prev, newPreset]);
    notify(`Đã lưu mẫu "${name}".`, 'success');
  };

  const handleDeletePreset = (id: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== id));
    notify('Đã xoá mẫu tuỳ chỉnh.', 'info');
  };

  const handleExportToDrive = async () => {
    const targets = photos.filter((p) => p.selectedForExport);
    if (targets.length === 0) {
      notify('Vui lòng chọn ít nhất 1 ảnh ở danh sách để tải lên Drive.', 'warn');
      return;
    }
    setActiveView('export');
    let token = await ensureDriveAccessToken(user?.email);
    if (!token) {
      await handleLogin({ forceConsent: false });
      return;
    }
    setDriveConnected(true);

    const controller = new AbortController();
    exportAbortRef.current = controller;

    try {
      window.antiAiDesktop?.setExportActive?.(true);
      const created = await exportAlbumToDrive({
        accessToken: token,
        getToken: () => ensureDriveAccessToken(user?.email),
        albumTitle: album.title,
        rootFolderName: driveRootName,
        groupByMonth,
        photos: targets,
        watermark,
        protection,
        sharePublic,
        lockViewerDownload,
        concurrency: uploadConcurrency,
        abortSignal: controller.signal,
        onProgress: (p) => setDriveProgress(p),
      });
      setLatestDriveAlbum(created);
      setDriveHistory((prev) => [
        created,
        ...prev.filter((item) => item.id !== created.id),
      ]);

      // Automatically copy the generated Google Drive link for instant paste!
      try {
        await navigator.clipboard.writeText(created.webViewLink);
        notify(
          created.cancelled
            ? `Đã dừng tải ở ${created.fileCount ?? 0}/${targets.length} ảnh — link đã được copy.`
            : created.failedCount
              ? `Đã tải ${created.fileCount ?? 0}/${targets.length} ảnh (${created.failedCount} ảnh lỗi) và copy link!`
              : `Đã xếp gọn ${created.fileCount ?? targets.length} ảnh vào "${created.locationPath || driveRootName}" và copy link!`,
          created.failedCount || created.cancelled ? 'warn' : 'success'
        );
      } catch {
        notify(
          `Đã tạo link Google Drive chứa ${created.fileCount ?? targets.length} ảnh bảo vệ.`,
          'success'
        );
      }
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setHistoryError(err.message);
        notify(err.message, 'warn');
      } else {
        notify(
          err instanceof Error
            ? err.message
            : 'Không thể tải ảnh lên Google Drive.',
          'warn'
        );
      }
    } finally {
      window.antiAiDesktop?.setExportActive?.(false);
      exportAbortRef.current = null;
      setDriveProgress(null);
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
    notify('Đang dừng xuất ảnh sau khi hoàn tất các ảnh hiện tại...', 'info');
  };

  const handleDeleteDriveAlbum = async (targetAlbum: DriveAlbumItem) => {
    const token = await ensureDriveAccessToken(user?.email);
    if (!token) {
      setDriveConnected(false);
      notify('Vui lòng bấm Kết nối lại Drive (1 chạm) rồi thử xoá lại.', 'warn');
      return;
    }
    setDriveConnected(true);
    try {
      await deleteDriveFolder(token, targetAlbum.id);
      setDriveHistory((prev) => prev.filter((item) => item.id !== targetAlbum.id));
      if (latestDriveAlbum?.id === targetAlbum.id) {
        setLatestDriveAlbum(null);
      }
      notify(
        `Đã xoá vĩnh viễn "${targetAlbum.name}" khỏi Google Drive và lịch sử tạo.`,
        'info'
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setHistoryError(err.message);
        notify(err.message, 'warn');
      } else {
        notify(
          err instanceof Error
            ? err.message
            : 'Không thể xoá vĩnh viễn thư mục Google Drive này.',
          'warn'
        );
      }
    }
  };

  const handleDeleteAllDriveAlbums = async () => {
    const token = await ensureDriveAccessToken(user?.email);
    if (!token) {
      setDriveConnected(false);
      notify('Vui lòng bấm Kết nối lại Drive (1 chạm) rồi thử lại.', 'warn');
      return;
    }
    setDriveConnected(true);
    const targets = [...driveHistory];
    if (targets.length === 0) return;

    try {
      for (let i = 0; i < targets.length; i++) {
        setDriveProgress({
          current: i + 1,
          total: targets.length,
          label: `Đang xoá vĩnh viễn "${targets[i].name}"...`,
        });
        await deleteDriveFolder(token, targets[i].id);
      }
      setDriveHistory([]);
      setLatestDriveAlbum(null);
      notify(
        `Đã xoá vĩnh viễn toàn bộ ${targets.length} thư mục và dọn sạch lịch sử tạo.`,
        'info'
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setHistoryError(err.message);
        notify(err.message, 'warn');
      } else {
        notify(
          err instanceof Error
            ? err.message
            : 'Không thể xoá hết lịch sử Google Drive.',
          'warn'
        );
        void refreshDriveHistory();
      }
    } finally {
      setDriveProgress(null);
    }
  };

  const handleOrganizeLegacyAlbums = async () => {
    const token = await ensureDriveAccessToken(user?.email);
    if (!token) {
      setDriveConnected(false);
      notify('Vui lòng bấm Kết nối lại Drive (1 chạm) rồi thử lại.', 'warn');
      return;
    }
    setDriveConnected(true);
    try {
      const movedCount = await organizeExistingAlbums({
        accessToken: token,
        albums: driveHistory,
        rootFolderName: driveRootName,
        groupByMonth,
        onProgress: (current, total) =>
          setDriveProgress({
            current,
            total,
            label: `Đang gom gọn bộ ảnh cũ (${current}/${total})...`,
          }),
      });
      await refreshDriveHistory();
      if (movedCount > 0) {
        notify(
          `Đã gom gọn ${movedCount} bộ ảnh cũ vào "${driveRootName}".`,
          'success'
        );
      }
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setHistoryError(err.message);
        notify(err.message, 'warn');
      } else {
        notify(
          err instanceof Error
            ? err.message
            : 'Không thể sắp xếp lại các thư mục cũ.',
          'warn'
        );
      }
    } finally {
      setDriveProgress(null);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#0B0B0C] text-[#F4F3EF] flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-[#A1A1AA]">
          <Loader2 className="w-4 h-4 animate-spin text-[#E5A93B]" />
          <span>Đang kiểm tra kết nối Google Drive...</span>
        </div>
      </div>
    );
  }

  if (needsAuth || !user) {
    return (
      <GoogleSignInScreen
        onSignIn={() => void handleLogin({ forceAccountPicker: true, forceConsent: true })}
        onSelectAccount={(email) => handleSwitchAccount(email)}
        onRemoveAccount={handleRemoveSavedAccount}
        savedAccounts={savedAccounts}
        isSigningIn={isSigningIn}
        notice={authNotice}
      />
    );
  }

  return (
    <div
      className="min-h-screen lg:h-screen flex flex-col bg-[#0B0B0C] text-[#F4F3EF] relative"
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setGlobalDragging(true);
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setGlobalDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setGlobalDragging(false);
        void collectDroppedFiles(e.dataTransfer).then((items) => {
          if (items.length > 0) {
            void handleAddFiles(items);
          }
        });
      }}
    >
      {/* Fullscreen drag-and-drop overlay */}
      {globalDragging && (
        <div
          onDragLeave={() => setGlobalDragging(false)}
          className="fixed inset-0 z-50 bg-[#0B0B0C]/85 backdrop-blur-sm border-2 border-dashed border-[#E5A93B] flex flex-col items-center justify-center gap-3 pointer-events-none"
        >
          <ClipboardPaste className="w-10 h-10 text-[#E5A93B]" />
          <div className="text-xl font-semibold text-[#F4F3EF]">
            Thả thư mục (gồm cả thư mục con) hoặc ảnh vào đây
          </div>
          <div className="text-sm text-[#A1A1AA]">
            Không cần nén ZIP — tự giữ nguyên cây thư mục khi tải lên Google Drive
          </div>
        </div>
      )}

      {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
      <header className="h-[60px] shrink-0 flex items-center justify-between gap-4 sm:gap-8 px-4 lg:px-6 border-b border-white/[0.08] bg-[#0E0E10]">
        {/* Zone 1: Single wordmark */}
        <button
          type="button"
          onClick={() => setActiveView('studio')}
          className="text-lg font-bold tracking-tight text-[#F4F3EF] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Anti AI Photo
        </button>

        {/* Zone 2: Concise single-line navigation links */}
        <nav className="flex items-center gap-4 sm:gap-7 text-[13px] font-medium overflow-x-auto">
          {(
            [
              { id: 'studio', label: 'Đóng dấu nhanh' },
              { id: 'preview', label: 'Preview' },
              { id: 'export', label: 'Xuất Link Drive' },
              { id: 'manager', label: 'Quản lý thư mục' },
            ] as Array<{ id: ActiveView; label: string }>
          ).map((nav) => {
            const isActive = activeView === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => setActiveView(nav.id)}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#F4F3EF]'
                    : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                }`}
              >
                {nav.label}
                {isActive && (
                  <span className="absolute inset-x-0 -bottom-[17px] h-[2px] bg-[#E5A93B]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action — instant copy watermarked photo */}
        <button
          type="button"
          disabled={!activePhoto}
          onClick={handleCopyActiveImage}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
            copiedFeedback
              ? 'bg-[#22C55E] text-[#052E16]'
              : 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
          }`}
        >
          {copiedFeedback ? (
            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
          ) : (
            <ClipboardCopy className="w-3.5 h-3.5" />
          )}
          <span className="hidden sm:inline">
            {copiedFeedback ? 'Đã chép! Dán vào Zalo' : 'Chép gửi khách'}
          </span>
          <span className="sm:hidden">
            {copiedFeedback ? 'Đã chép!' : 'Chép ảnh'}
          </span>
        </button>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {activeView === 'studio' && (
          <>
            <Filmstrip
              photos={photos}
              activeId={activePhotoId}
              zipBusy={Boolean(driveProgress)}
              onSelect={setActivePhotoId}
              onAddFiles={handleAddFiles}
              onPasteClick={handlePasteFromClipboardButton}
              onToggleExport={handleToggleExport}
              onRemove={handleRemovePhoto}
              onRemoveSelected={handleRemoveSelectedPhotos}
              onSelectAllExport={handleSelectAllExport}
              onQuickBatchExport={handleExportToDrive}
            />
            <CanvasStage
              photo={activePhoto}
              watermark={watermark}
              protection={protection}
              copiedFeedback={copiedFeedback}
              showFaceGuide={showFaceGuide}
              onChangeWatermark={(patch) =>
                setWatermark((prev) => ({ ...prev, ...patch }))
              }
              onAddFiles={handleAddFiles}
              onPasteClick={handlePasteFromClipboardButton}
              onCopyImage={handleCopyActiveImage}
              onNotify={notify}
            />
            <InspectorPanel
              watermark={watermark}
              protection={protection}
              presets={allPresets}
              showFaceGuide={showFaceGuide}
              onToggleFaceGuide={setShowFaceGuide}
              onChangeWatermark={(patch) =>
                setWatermark((prev) => ({ ...prev, ...patch }))
              }
              onChangeProtection={(patch) =>
                setProtection((prev) => ({ ...prev, ...patch }))
              }
              onApplyPreset={handleApplyPreset}
              onSavePreset={handleSavePreset}
              onDeletePreset={handleDeletePreset}
              onOpenExportView={() => setActiveView('export')}
              onNotify={notify}
            />
          </>
        )}

        {activeView === 'preview' && (
          <PreviewView
            photos={photos}
            watermark={watermark}
            protection={protection}
            onAddFiles={handleAddFiles}
            onPasteClick={handlePasteFromClipboardButton}
            onBackToStudio={() => setActiveView('studio')}
            onOpenExport={() => setActiveView('export')}
            onSelectPhoto={setActivePhotoId}
            onNotify={notify}
          />
        )}

        {activeView === 'export' && (
          <ExportView
            user={user}
            photos={photos}
            watermark={watermark}
            protection={protection}
            album={album}
            driveRootName={driveRootName}
            groupByMonth={groupByMonth}
            uploadConcurrency={uploadConcurrency}
            sharePublic={sharePublic}
            lockViewerDownload={lockViewerDownload}
            driveProgress={driveProgress}
            driveConnected={driveConnected}
            driveReconnecting={driveReconnecting}
            latestDriveAlbum={latestDriveAlbum}
            driveHistory={driveHistory}
            historyLoading={historyLoading}
            historyError={historyError}
            onChangeAlbum={(patch) =>
              setAlbum((prev) => ({ ...prev, ...patch }))
            }
            onChangeProtection={(patch) =>
              setProtection((prev) => ({ ...prev, ...patch }))
            }
            onChangeDriveRootName={setDriveRootName}
            onChangeGroupByMonth={setGroupByMonth}
            onChangeUploadConcurrency={setUploadConcurrency}
            onChangeSharePublic={setSharePublic}
            onChangeLockViewerDownload={setLockViewerDownload}
            onExportToDrive={handleExportToDrive}
            onCancelExport={handleCancelExport}
            onRefreshHistory={refreshDriveHistory}
            onDeleteAlbum={handleDeleteDriveAlbum}
            onDeleteAllAlbums={handleDeleteAllDriveAlbums}
            onOrganizeLegacyAlbums={handleOrganizeLegacyAlbums}
            onReconnectDrive={() =>
              void handleLogin({
                forceConsent: false,
                forceAccountPicker: false,
                loginHint: user.email ?? undefined,
              })
            }
            savedAccounts={savedAccounts}
            onSwitchAccount={handleSwitchAccount}
            onRemoveSavedAccount={handleRemoveSavedAccount}
            onSignOut={handleSignOut}
            onNotify={notify}
          />
        )}

        {activeView === 'manager' && (
          <DriveManagerView
            folders={driveHistory}
            foldersLoading={historyLoading}
            foldersError={historyError}
            driveConnected={driveConnected}
            driveReconnecting={driveReconnecting}
            studioPhotos={photos}
            watermark={watermark}
            protection={protection}
            lockViewerDownload={lockViewerDownload}
            onRefreshFolders={refreshDriveHistory}
            onDeleteFolder={handleDeleteDriveAlbum}
            onReconnectDrive={() => void handleLogin({ forceConsent: false })}
            onAuthExpired={(msg) => {
              clearCachedAccessToken();
              setDriveConnected(false);
              setHistoryError(msg);
            }}
            onNotify={notify}
          />
        )}
      </div>

      {/* Software copyright bar */}
      <footer className="h-[26px] shrink-0 px-4 lg:px-6 border-t border-white/[0.06] bg-[#0B0B0C] flex items-center justify-between text-[11px] text-[#71717A]">
        <span className="truncate">
          Anti AI Photo — Bản quyền phần mềm thuộc về{' '}
          <strong className="text-[#A1A1AA] font-semibold">Chinh</strong>
        </span>
        <div className="flex items-center gap-3 shrink-0">
          {isDesktop && (
            <div className="flex items-center gap-1 text-[#A1A1AA]">
              <button
                type="button"
                onClick={async () => {
                  const factor = await window.antiAiDesktop?.zoomOut?.();
                  if (typeof factor === 'number')
                    setDesktopZoomPct(Math.round(factor * 100));
                }}
                title="Thu nhỏ giao diện (Ctrl -)"
                className="w-5 h-5 rounded hover:bg-white/10 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  const factor = await window.antiAiDesktop?.resetZoom?.();
                  if (typeof factor === 'number')
                    setDesktopZoomPct(Math.round(factor * 100));
                }}
                title="Đưa tỷ lệ về 100% (Ctrl 0)"
                className="px-1.5 h-5 rounded hover:bg-white/10 hover:text-white font-mono text-[10px] leading-none flex items-center justify-center transition-colors cursor-pointer"
              >
                {desktopZoomPct}%
              </button>
              <button
                type="button"
                onClick={async () => {
                  const factor = await window.antiAiDesktop?.zoomIn?.();
                  if (typeof factor === 'number')
                    setDesktopZoomPct(Math.round(factor * 100));
                }}
                title="Phóng to giao diện (Ctrl +)"
                className="w-5 h-5 rounded hover:bg-white/10 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => void window.antiAiDesktop?.toggleFullscreen?.()}
                title="Toàn màn hình (F11)"
                className="w-5 h-5 rounded hover:bg-white/10 hover:text-white flex items-center justify-center transition-colors cursor-pointer ml-0.5"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            </div>
          )}
          <span className="font-mono shrink-0 hidden sm:inline">
            © 2026 Chinh
          </span>
        </div>
      </footer>

      {/* Toast notifications */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg text-xs font-medium shadow-2xl border max-w-[90vw] text-center ${
            toast.kind === 'warn'
              ? 'bg-[#211612] border-[#E5A93B]/60 text-[#F5E6C4]'
              : toast.kind === 'success'
                ? 'bg-[#141A15] border-[#4ADE80]/40 text-[#E4F7EA]'
                : 'bg-[#1C1C20] border-white/[0.16] text-[#F4F3EF]'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
