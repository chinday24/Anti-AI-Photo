import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;
const DRIVE_GRANTED_FLAG_KEY = 'anban_drive_granted_once';
const DRIVE_GRANTED_EMAILS_KEY = 'antiai_drive_granted_emails';
const SAVED_ACCOUNTS_KEY = 'antiai_saved_google_accounts';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const TOKEN_REFRESH_BUFFER_MS = 2 * 60 * 1000;

export interface SavedGoogleAccount {
  email: string;
  displayName: string;
  photoURL: string | null;
  lastUsedAt: number;
}

export interface AuthNotice {
  message: string;
  code?: string;
  actionUrl?: string;
  actionLabel?: string;
  showOpenInNewTab?: boolean;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: {
    prompt?: string;
    hint?: string;
  }) => void;
}

interface GoogleIdentityGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        hint?: string;
        callback: (response: GisTokenResponse) => void;
        error_callback?: (error: { type?: string; message?: string }) => void;
      }) => GisTokenClient;
    };
  };
}

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
auth.useDeviceLanguage();

// Persist Firebase Auth account across page reloads & browser restarts
void setPersistence(auth, browserLocalPersistence).catch(() => {
  // Fallback to Firebase default persistence if storage is restricted
});

let isSigningIn = false;
// Strictly in-memory OAuth access token cache (never stored in localStorage / sessionStorage)
let cachedAccessToken: string | null = null;
let tokenExpiresAtMs = 0;
let refreshTimerId: number | null = null;
let gisLoadPromise: Promise<boolean> | null = null;
let activeSilentPromise: Promise<string | null> | null = null;

function normalizeEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}

function readGrantedEmails(): string[] {
  try {
    const raw = localStorage.getItem(DRIVE_GRANTED_EMAILS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((e): e is string => typeof e === 'string')
      : [];
  } catch {
    return [];
  }
}

function markEmailDriveGranted(email: string | null | undefined, granted: boolean): void {
  const norm = normalizeEmail(email);
  if (!norm) return;
  try {
    const current = new Set(readGrantedEmails());
    if (granted) {
      current.add(norm);
    } else {
      current.delete(norm);
    }
    localStorage.setItem(DRIVE_GRANTED_EMAILS_KEY, JSON.stringify(Array.from(current)));
  } catch {
    // Ignore storage errors
  }
}

function setDriveGrantedFlag(granted: boolean, email?: string | null): void {
  try {
    if (granted) {
      localStorage.setItem(DRIVE_GRANTED_FLAG_KEY, '1');
      if (email) markEmailDriveGranted(email, true);
    } else {
      localStorage.removeItem(DRIVE_GRANTED_FLAG_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function hasGrantedDriveBefore(email?: string | null): boolean {
  try {
    if (email) {
      const norm = normalizeEmail(email);
      const list = readGrantedEmails();
      if (list.length > 0) {
        return list.includes(norm);
      }
      return localStorage.getItem(DRIVE_GRANTED_FLAG_KEY) === '1';
    }
    return (
      localStorage.getItem(DRIVE_GRANTED_FLAG_KEY) === '1' ||
      readGrantedEmails().length > 0
    );
  } catch {
    return false;
  }
}

export function getSavedGoogleAccounts(): SavedGoogleAccount[] {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedGoogleAccount =>
          Boolean(item) &&
          typeof item.email === 'string' &&
          item.email.includes('@')
      )
      .sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
  } catch {
    return [];
  }
}

export function saveGoogleAccount(user: User): SavedGoogleAccount[] {
  const email = user.email?.trim();
  if (!email) return getSavedGoogleAccounts();
  const norm = normalizeEmail(email);
  const entry: SavedGoogleAccount = {
    email,
    displayName: user.displayName?.trim() || email.split('@')[0],
    photoURL: user.photoURL || null,
    lastUsedAt: Date.now(),
  };
  const next = [
    entry,
    ...getSavedGoogleAccounts().filter((a) => normalizeEmail(a.email) !== norm),
  ].slice(0, 12);
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function removeSavedGoogleAccount(email: string): SavedGoogleAccount[] {
  const norm = normalizeEmail(email);
  const next = getSavedGoogleAccounts().filter(
    (a) => normalizeEmail(a.email) !== norm
  );
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
    markEmailDriveGranted(email, false);
  } catch {
    // Ignore storage errors
  }
  return next;
}

function clearRefreshTimer(): void {
  if (refreshTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(refreshTimerId);
    refreshTimerId = null;
  }
}

function setInMemoryToken(token: string, expiresInSeconds = 3500): void {
  cachedAccessToken = token;
  tokenExpiresAtMs = Date.now() + expiresInSeconds * 1000;
  clearRefreshTimer();

  if (typeof window !== 'undefined') {
    const delay = Math.max(
      60 * 1000,
      expiresInSeconds * 1000 - TOKEN_REFRESH_BUFFER_MS
    );
    refreshTimerId = window.setTimeout(() => {
      const email = auth.currentUser?.email;
      if (email && hasGrantedDriveBefore()) {
        void trySilentDriveToken(email);
      }
    }, delay);
  }
}

function loadGisScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  const win = window as unknown as { google?: GoogleIdentityGlobal };
  if (win.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve(true);
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_URL}"]`
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      window.setTimeout(() => resolve(Boolean(win.google?.accounts?.oauth2)), 4000);
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () =>
      resolve(Boolean(win.google?.accounts?.oauth2?.initTokenClient));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export async function trySilentDriveToken(
  email?: string | null
): Promise<string | null> {
  const clientId = (
    firebaseConfig as { oAuthClientId?: string }
  ).oAuthClientId;
  if (!clientId || !hasGrantedDriveBefore()) {
    return null;
  }
  if (activeSilentPromise) {
    return activeSilentPromise;
  }

  activeSilentPromise = (async () => {
    const loaded = await loadGisScript();
    if (!loaded || typeof window === 'undefined') return null;

    const oauth2 = (window as unknown as { google?: GoogleIdentityGlobal })
      .google?.accounts?.oauth2;
    if (!oauth2?.initTokenClient) return null;

    return new Promise<string | null>((resolve) => {
      let settled = false;
      const finish = (token: string | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(token);
      };

      const timer = window.setTimeout(() => finish(null), 5000);

      try {
        const client = oauth2.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPES.join(' '),
          hint: email || undefined,
          callback: (resp) => {
            if (resp.access_token && !resp.error) {
              setInMemoryToken(resp.access_token, resp.expires_in ?? 3500);
              finish(resp.access_token);
            } else {
              finish(null);
            }
          },
          error_callback: () => finish(null),
        });
        client.requestAccessToken({
          prompt: '',
          hint: email || undefined,
        });
      } catch {
        finish(null);
      }
    });
  })().finally(() => {
    activeSilentPromise = null;
  });

  return activeSilentPromise;
}

export async function ensureDriveAccessToken(
  email?: string | null
): Promise<string | null> {
  if (cachedAccessToken && Date.now() < tokenExpiresAtMs - 60_000) {
    return cachedAccessToken;
  }
  const renewed = await trySilentDriveToken(email ?? auth.currentUser?.email);
  return renewed ?? cachedAccessToken;
}

function buildGoogleProvider(options: {
  forceConsent: boolean;
  forceAccountPicker?: boolean;
  loginHint?: string;
}): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {};
  if (options.forceConsent && (options.forceAccountPicker || !options.loginHint)) {
    params.prompt = 'consent select_account';
  } else if (options.forceConsent) {
    params.prompt = 'consent';
    if (options.loginHint) params.login_hint = options.loginHint;
  } else if (options.forceAccountPicker) {
    params.prompt = 'select_account';
  } else if (options.loginHint) {
    params.login_hint = options.loginHint;
  } else {
    params.prompt = 'select_account';
  }
  provider.setCustomParameters(params);
  return provider;
}

export function initAuth(
  onSignedInWithToken?: (user: User, token: string) => void,
  onSignedInNeedsToken?: (user: User) => void,
  onSignedOut?: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken && Date.now() < tokenExpiresAtMs - 60_000) {
        onSignedInWithToken?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        onSignedInNeedsToken?.(user);
      }
    } else {
      clearCachedAccessToken();
      onSignedOut?.();
    }
  });
}

export async function googleSignIn(options?: {
  forceConsent?: boolean;
  forceAccountPicker?: boolean;
  loginHint?: string;
}): Promise<{
  user: User;
  accessToken: string;
} | null> {
  const forceAccountPicker = options?.forceAccountPicker ?? !options?.loginHint;
  const forceConsent =
    options?.forceConsent ??
    (options?.loginHint ? !hasGrantedDriveBefore(options.loginHint) : true);
  try {
    isSigningIn = true;
    const provider = buildGoogleProvider({
      forceConsent,
      forceAccountPicker,
      loginHint: forceAccountPicker ? undefined : options?.loginHint,
    });
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      clearCachedAccessToken();
      const missingTokenErr = new Error(
        'Không nhận được quyền truy cập Google Drive. Vui lòng đăng nhập lại và đánh dấu đồng ý cấp quyền Drive.'
      ) as Error & { code?: string };
      missingTokenErr.code = 'drive/missing-access-token';
      throw missingTokenErr;
    }
    setInMemoryToken(credential.accessToken, 3500);
    setDriveGrantedFlag(true, result.user.email);
    saveGoogleAccount(result.user);
    return { user: result.user, accessToken: credential.accessToken };
  } catch (err) {
    clearCachedAccessToken();
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export function formatGoogleAuthError(err: unknown): AuthNotice {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = err instanceof Error ? err.message : '';
  const hostname =
    typeof window !== 'undefined' ? window.location.hostname : '';
  const inIframe =
    typeof window !== 'undefined' && window.self !== window.top;

  switch (code) {
    case 'auth/popup-blocked':
      return {
        code,
        message:
          'Trình duyệt hoặc khung xem trước đang chặn cửa sổ đăng nhập Google. Hãy cho phép cửa sổ bật lên (pop-up) hoặc mở ứng dụng ở tab mới để kết nối Google Drive.',
        showOpenInNewTab: true,
      };
    case 'auth/popup-closed-by-user':
      return {
        code,
        message: inIframe
          ? 'Cửa sổ đăng nhập Google đã bị đóng trước khi hoàn tất. Nếu cửa sổ tự đóng hoặc lỗi trong khung xem trước, hãy thử mở ứng dụng ở tab mới.'
          : 'Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất. Vui lòng bấm đăng nhập lại.',
        showOpenInNewTab: inIframe,
      };
    case 'auth/cancelled-popup-request':
      return {
        code,
        message:
          'Yêu cầu đăng nhập trước đó đã bị huỷ do mở nhiều cửa sổ cùng lúc. Vui lòng bấm đăng nhập lại một lần.',
      };
    case 'auth/unauthorized-domain':
      if (!hostname || (typeof window !== 'undefined' && window.location.protocol === 'file:')) {
        return {
          code,
          message:
            'Phiên bản .exe này đang mở trực tiếp từ tệp cục bộ (file://) nên Google chặn đăng nhập. Hãy đóng gói lại bằng bản mới (đã tích hợp máy chủ http://localhost) rồi đăng nhập lại.',
        };
      }
      return {
        code,
        message: `Tên miền "${hostname}" chưa được phép đăng nhập Google trong Firebase Authentication. Hãy thêm tên miền này vào mục Authorized domains của project ${firebaseConfig.projectId}.`,
        actionUrl: `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`,
        actionLabel: 'Mở cài đặt Firebase Auth',
      };
    case 'auth/operation-not-allowed':
      return {
        code,
        message: `Phương thức đăng nhập Google chưa được bật trong Firebase Authentication của project ${firebaseConfig.projectId}.`,
        actionUrl: `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`,
        actionLabel: 'Bật Google Sign-In',
      };
    case 'auth/network-request-failed':
      return {
        code,
        message:
          'Không thể kết nối đến máy chủ xác thực Google. Vui lòng kiểm tra mạng, tắt trình chặn quảng cáo/cookie bên thứ ba rồi thử lại.',
        showOpenInNewTab: inIframe,
      };
    case 'auth/internal-error':
    case 'auth/invalid-api-key':
    case 'auth/app-not-authorized':
      return {
        code,
        message: `Cấu hình đăng nhập Google chưa hợp lệ (${code}). Nếu đang mở trong khung nhúng, hãy thử mở ở tab mới.`,
        showOpenInNewTab: inIframe,
      };
    case 'drive/missing-access-token':
      return {
        code,
        message:
          'Google không trả về mã truy cập Drive. Khi đăng nhập lại, hãy nhớ đánh dấu vào ô cho phép ứng dụng truy cập Google Drive.',
      };
    default:
      return {
        code: code || undefined,
        message:
          rawMessage ||
          'Không thể kết nối Google Drive. Vui lòng thử lại hoặc mở ứng dụng ở tab mới.',
        showOpenInNewTab: inIframe,
      };
  }
}

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
  tokenExpiresAtMs = 0;
  clearRefreshTimer();
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export async function logout(): Promise<void> {
  try {
    await auth.signOut();
  } finally {
    clearCachedAccessToken();
    setDriveGrantedFlag(false);
  }
}
