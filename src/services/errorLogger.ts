import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { ErrorLog, ErrorLogSeverity, ErrorLogSource, Role } from '../types';

const AUTH_STORAGE_KEY = 'tartil_auth_user_v2';
const DEDUPE_WINDOW_MS = 60 * 1000; // 60 seconds per error fingerprint
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const MAX_WRITES_PER_WINDOW = 20;

const recentFingerprints = new Map<string, number>();
const writeTimestamps: number[] = [];
const listeners = new Set<(log: ErrorLog) => void>();

let isReporting = false;
let globalHandlersInstalled = false;

export interface ReportAppErrorInput {
  source: ErrorLogSource;
  severity?: ErrorLogSeverity;
  message?: string;
  error?: unknown;
  code?: string;
  stack?: string;
  componentStack?: string;
  context?: string;
}

function clampString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

const CHUNK_LOAD_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'error loading dynamically imported module',
  'chunkloaderror',
  'unable to preload css',
];

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const parts: string[] = [];
  if (typeof error === 'string') {
    parts.push(error);
  } else if (typeof error === 'object') {
    const errObj = error as { name?: unknown; message?: unknown };
    if (typeof errObj.name === 'string') parts.push(errObj.name);
    if (typeof errObj.message === 'string') parts.push(errObj.message);
  }
  const text = parts.join(' ').toLowerCase();
  return CHUNK_LOAD_ERROR_PATTERNS.some((pattern) => text.includes(pattern));
}

function isIgnoredNoise(message: string, stack?: string, filename?: string): boolean {
  const combined = `${message} ${stack || ''} ${filename || ''}`.toLowerCase();
  if (
    combined.includes('resizeobserver loop') ||
    combined.includes('websocket') ||
    combined.includes('@vite/client') ||
    combined.includes('hmr') ||
    combined.includes('chrome-extension://') ||
    combined.includes('moz-extension://') ||
    combined.includes('safari-extension://') ||
    combined.includes('aborterror') ||
    combined.includes('the operation was aborted')
  ) {
    return true;
  }
  // Cross-origin opaque browser script error with no useful info
  if (message.trim() === 'Script error.' && !stack) {
    return true;
  }
  return false;
}

function readCachedUserContext(): { id?: string; name?: string; role?: Role | 'guest' } {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return {
      id: typeof parsed?.id === 'string' ? parsed.id : undefined,
      name: typeof parsed?.name === 'string' ? parsed.name : undefined,
      role:
        parsed?.role === 'student' ||
        parsed?.role === 'teacher' ||
        parsed?.role === 'supervisor' ||
        parsed?.role === 'admin'
          ? parsed.role
          : undefined,
    };
  } catch {
    return {};
  }
}

function canWriteNow(fingerprint: string): boolean {
  const now = Date.now();

  // Prune old fingerprints
  for (const [key, ts] of recentFingerprints.entries()) {
    if (now - ts > DEDUPE_WINDOW_MS) {
      recentFingerprints.delete(key);
    }
  }
  const prev = recentFingerprints.get(fingerprint);
  if (prev && now - prev < DEDUPE_WINDOW_MS) {
    return false;
  }

  // Rolling rate-limit window
  while (writeTimestamps.length > 0 && now - writeTimestamps[0] > RATE_LIMIT_WINDOW_MS) {
    writeTimestamps.shift();
  }
  if (writeTimestamps.length >= MAX_WRITES_PER_WINDOW) {
    return false;
  }

  recentFingerprints.set(fingerprint, now);
  writeTimestamps.push(now);
  return true;
}

export function registerErrorLogListener(listener: (log: ErrorLog) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function reportAppError(input: ReportAppErrorInput): void {
  if (isReporting) return;

  try {
    const errObj = input.error as any;
    const rawMessage =
      input.message ||
      (input.error instanceof Error
        ? input.error.message
        : typeof errObj?.message === 'string'
        ? errObj.message
        : typeof input.error === 'string'
        ? input.error
        : 'حدث خطأ غير معروف في التطبيق');

    const rawCode =
      input.code ||
      (typeof errObj?.code === 'string' ? errObj.code : undefined) ||
      (input.error instanceof Error && input.error.name && input.error.name !== 'Error'
        ? input.error.name
        : undefined);

    const rawStackParts: string[] = [];
    if (input.stack) {
      rawStackParts.push(input.stack);
    } else if (input.error instanceof Error && input.error.stack) {
      rawStackParts.push(input.error.stack);
    }
    if (input.componentStack) {
      rawStackParts.push(`Component Stack:\n${input.componentStack}`);
    }
    const combinedStack = rawStackParts.join('\n\n');

    if (isChunkLoadError(input.error) || isChunkLoadError(rawMessage)) {
      return;
    }

    if (isIgnoredNoise(rawMessage, combinedStack)) {
      return;
    }

    const message = clampString(rawMessage, 500) || 'خطأ غير معروف';
    const code = clampString(rawCode, 100);
    const fingerprint = `${input.source}|${code || ''}|${message.slice(0, 120)}`;
    if (!canWriteNow(fingerprint)) {
      return;
    }

    const cachedUser = readCachedUserContext();
    const firebaseUser = auth.currentUser;
    const isRealAuth = Boolean(firebaseUser && !firebaseUser.isAnonymous);

    const safeUrl =
      typeof window !== 'undefined'
        ? clampString(`${window.location.pathname}${window.location.search}`, 500)
        : undefined;
    const safeUserAgent =
      typeof navigator !== 'undefined' ? clampString(navigator.userAgent, 300) : undefined;

    const id = `err_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const resolvedName =
      cachedUser.role === 'admin'
        ? 'الدعم الفني'
        : cachedUser.name || firebaseUser?.displayName || firebaseUser?.email || 'مستخدم';

    const logEntry: ErrorLog = {
      id,
      source: input.source,
      severity: input.severity || 'error',
      message,
      ...(code ? { code } : {}),
      ...(clampString(combinedStack, 2500) ? { stack: clampString(combinedStack, 2500) } : {}),
      ...(clampString(input.context, 1000) ? { context: clampString(input.context, 1000) } : {}),
      ...(safeUrl ? { url: safeUrl } : {}),
      ...(isRealAuth && firebaseUser?.uid ? { userId: clampString(firebaseUser.uid, 128) } : {}),
      ...(clampString(resolvedName, 200) ? { userName: clampString(resolvedName, 200) } : {}),
      userRole: cachedUser.role || 'guest',
      ...(safeUserAgent ? { userAgent: safeUserAgent } : {}),
      status: 'open',
      seen: false,
      timestamp: new Date().toISOString(),
    };

    // Notify local subscribers (e.g. storageService updates admin cache immediately)
    listeners.forEach((cb) => {
      try {
        cb(logEntry);
      } catch {
        // Ignore subscriber failure
      }
    });

    // Persist to Firestore only when authenticated (non-anonymous) and online
    if (!isRealAuth) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    isReporting = true;
    void setDoc(doc(db, 'error_logs', logEntry.id), logEntry)
      .catch((err: any) => {
        if (err?.code === 'permission-denied') {
          const { seen: _omitSeen, ...legacyEntry } = logEntry;
          return setDoc(doc(db, 'error_logs', logEntry.id), legacyEntry).catch(() => {
            // Silently ignore secondary failure to prevent cascading errors
          });
        }
        // Silently ignore error_logs write failures to prevent cascading errors
      })
      .finally(() => {
        isReporting = false;
      });
  } catch {
    isReporting = false;
  }
}

export function installGlobalErrorHandlers(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('error', (event: ErrorEvent) => {
    const filename = event.filename || '';
    const message = event.message || (event.error instanceof Error ? event.error.message : '');
    if (isChunkLoadError(event.error) || isChunkLoadError(message)) return;
    if (isIgnoredNoise(message, event.error?.stack, filename)) return;

    const locationInfo = filename
      ? `${filename}${event.lineno ? `:${event.lineno}` : ''}${event.colno ? `:${event.colno}` : ''}`
      : undefined;

    reportAppError({
      source: 'runtime',
      severity: 'error',
      message: message || 'خطأ برمجي غير معالج في الصفحة',
      error: event.error,
      context: locationInfo ? `window.onerror @ ${locationInfo}` : 'window.onerror',
    });
  });

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
        ? reason
        : typeof reason?.message === 'string'
        ? reason.message
        : 'وعد برمجي غير معالج (Unhandled Promise Rejection)';

    if (isChunkLoadError(reason) || isChunkLoadError(message)) return;
    if (isIgnoredNoise(message, reason instanceof Error ? reason.stack : undefined)) return;

    reportAppError({
      source: 'promise',
      severity: 'error',
      message,
      error: reason,
      context: 'window.unhandledrejection',
    });
  });
}
