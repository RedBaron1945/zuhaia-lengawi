import {
  Student,
  Circle,
  Teacher,
  PointTransaction,
  Reward,
  RedemptionRequest,
  PointRules,
  AuditLog,
  Achievement,
  AttendanceRecord,
  EvaluationRecord,
  Role,
  StudentAttendanceStats,
  ExamNomination,
  ExamNominationStatus,
  ExamType,
  EXAM_TYPE_LABELS,
  SupportTicket,
  SupportTicketPriority,
  SupportTicketReply,
  SupportMessage,
  SupportMessageAudience,
  SupportMessageRead,
  User,
  ErrorLog,
  ErrorLogStatus,
} from '../types';
import { reportAppError, registerErrorLogListener } from './errorLogger';
import {
  buildErrorAlertItem,
  buildTicketAlertItem,
  emitAdminLiveAlert,
  getErrorGroupKey,
  isErrorLogUnseen,
  isTicketAdminUnread,
} from './adminNotifications';
import {
  INITIAL_STUDENTS,
  INITIAL_CIRCLES,
  INITIAL_TEACHERS,
  INITIAL_TRANSACTIONS,
  INITIAL_REWARDS,
  INITIAL_REDEMPTION_REQUESTS,
  INITIAL_POINT_RULES,
  INITIAL_ACHIEVEMENTS,
  INITIAL_AUDIT_LOGS,
  INITIAL_EVALUATIONS,
  normalizeCircleId,
} from '../data/mockData';
import {
  formatISODate,
  getArabicDayName,
  isCircleDay,
  RECORDING_START_DATE,
  isBeforeRecordingStart,
  isDateOpenForRecording,
  getRecordingDateLockReason,
} from '../utils/dateUtils';
import { groupTransactionsByDay } from '../utils/pointUtils';
import { db, auth } from '../lib/firebase';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  increment,
  onSnapshot,
  getDoc,
  getDocs,
  onSnapshotsInSync,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  runTransaction,
  writeBatch,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';

const STORAGE_KEYS = {
  STUDENTS: 'tartil_students_v5',
  CIRCLES: 'tartil_circles_v6',
  TEACHERS: 'tartil_teachers_v4',
  TRANSACTIONS: 'tartil_transactions_v4',
  REWARDS: 'tartil_rewards_v3',
  REDEMPTIONS: 'tartil_redemptions_v3',
  ATTENDANCE: 'tartil_attendance_v2',
  EVALUATIONS: 'tartil_evaluations_v2',
  RULES: 'tartil_rules_v2',
  AUDIT_LOGS: 'tartil_audit_logs_v2',
  ACHIEVEMENTS: 'tartil_achievements_v2',
  CURRENT_USER: 'tartil_current_user_v2',
  PURGED_MOCK: 'tartil_mock_purged_flag_v2',
  EXAM_NOMINATIONS: 'tartil_exam_nominations_v2',
  SUPPORT_TICKETS: 'tartil_support_tickets_v1',
  SUPPORT_MESSAGES: 'tartil_support_messages_v1',
  SUPPORT_MESSAGE_READS: 'tartil_support_message_reads_v1',
  STATIC_CACHE_META: 'tartil_static_cache_meta_v1',
  SESSION_OWNER: 'tartil_session_owner_v1',
  DELETED_STUDENTS: 'tartil_deleted_students_v1',
  ERROR_LOGS: 'tartil_error_logs_v1',
  STUDENT_SYNC_SIG: 'tartil_student_sync_sig_v1',
};

const buildStudentSyncSig = (s: Student): string =>
  `${s.id}|${s.currentPoints ?? 0}|${s.lastActivityDate || ''}|${s.attendanceRate ?? 0}|${s.consecutiveAbsences ?? 0}`;

const parsePointsFromStudentSyncSig = (sig: string | null, studentId: string): number | null => {
  if (!sig) return null;
  const parts = sig.split('|');
  if (parts.length < 2 || parts[0] !== studentId) return null;
  const pts = Number(parts[1]);
  return Number.isFinite(pts) ? pts : null;
};

const CIRCLES_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (rarely changes)
const TEACHERS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (rarely changes)
const REWARDS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (local stock updates immediately on redeem)
const STUDENTS_CACHE_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours (Supervisor / Admin roster cache)
const AUDIT_LOGS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ERROR_LOGS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const SUPPORT_INBOX_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes (keeps the inbox unread badge current)
const STUDENT_LEDGER_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes (per-student modal inspection)
const STUDENT_OWN_LEDGER_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours (smart-invalidated immediately whenever students/{id} changes)
const STUDENT_INCREMENTAL_OVERLAP_DAYS = 7; // Rolling 7-day delta when student points/activity changes
const STUDENT_REDEMPTIONS_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours when no active redemption
const STUDENT_ACTIVE_REDEMPTIONS_TTL_MS = 15 * 60 * 1000; // 15 minutes when student has pending/approved/ready request
const STAFF_LEDGER_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours (Teacher)
const TEACHER_INCREMENTAL_OVERLAP_DAYS = 5; // Rolling 5-day overlap for Teacher incremental sync
const SUPERVISOR_LEDGER_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours (Supervisor incremental evaluations sync)
const FULL_LEDGER_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (on-demand full history load)
const LEDGER_WINDOW_DAYS = 35;
const TEACHER_LEDGER_WINDOW_DAYS = 14; // 2 weeks initial window; subsequent refreshes use 5-day incremental sync
const SUPERVISOR_INCREMENTAL_OVERLAP_DAYS = 5; // Rolling 5-day overlap for incremental sync after initial full archive
const SUPERVISOR_FULL_ARCHIVE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // Re-verify full archive once every 7 days
const EXAM_NOMINATIONS_CACHE_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours
const ADMIN_SUPPORT_MESSAGES_TTL_MS = 10 * 60 * 1000; // 10 minutes
const AUDIT_LOGS_PAGE_SIZE = 40;
const ERROR_LOGS_PAGE_SIZE = 40;
const REDEMPTIONS_LIVE_LIMIT = 50;
const REDEMPTIONS_PAGE_SIZE = 200;
const REDEMPTIONS_ARCHIVE_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours (on-demand full archive for Supervisor)

const normalizeRecordDate = (dateStr?: string | null): string => {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const trimmed = dateStr.trim();
  return trimmed.includes('T') ? trimmed.split('T')[0] : trimmed.slice(0, 10);
};

const getLedgerWindowCutoffDate = (days: number = LEDGER_WINDOW_DAYS): string => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const cutoff = formatISODate(d);
  return cutoff < RECORDING_START_DATE ? RECORDING_START_DATE : cutoff;
};

const isMissingIndexError = (err: any): boolean => {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'failed-precondition' ||
    code.includes('failed-precondition') ||
    msg.includes('requires an index') ||
    msg.includes('failed-precondition')
  );
};

// Auto-purge any legacy mock data from browser localStorage once
try {
  if (!localStorage.getItem(STORAGE_KEYS.PURGED_MOCK)) {
    const oldKeys = [
      'tartil_students_v1',
      'tartil_transactions_v3',
      'tartil_rewards_v2',
      'tartil_redemptions_v2',
      'tartil_attendance_v1',
      'tartil_evaluations_v1',
      'tartil_audit_logs_v1',
      'tartil_rules_v1',
      'tartil_circles_v1',
      'tartil_teachers_v1',
    ];
    oldKeys.forEach((k) => localStorage.removeItem(k));
    localStorage.setItem(STORAGE_KEYS.PURGED_MOCK, 'true');
  }
} catch {
  // Ignore in non-browser or sandbox environments
}

// Sync status types and reactive listener for connection health
type FirestoreSyncStatus = 'connected' | 'syncing' | 'offline' | 'error';

export interface SyncStatusInfo {
  status: FirestoreSyncStatus;
  lastUpdated: Date | null;
  pendingWritesCount: number;
  isOnline: boolean;
  isCached: boolean;
  errorMessage?: string;
}

type SyncStatusListener = (info: SyncStatusInfo) => void;
const syncStatusListeners: Set<SyncStatusListener> = new Set();

interface FirestoreWriteResult {
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
}

let writeErrorActive = false;

let currentSyncStatus: SyncStatusInfo = {
  status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connected',
  lastUpdated: new Date(),
  pendingWritesCount: 0,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  isCached: true,
};

export const getSyncStatus = (): SyncStatusInfo => ({ ...currentSyncStatus });

export const subscribeToSyncStatus = (callback: SyncStatusListener) => {
  syncStatusListeners.add(callback);
  // Defer initial delivery to guarantee it does not execute synchronously inside a render cycle
  setTimeout(() => {
    if (syncStatusListeners.has(callback)) {
      try {
        callback(getSyncStatus());
      } catch (e) {
        console.error('Error in initial sync status callback:', e);
      }
    }
  }, 0);
  return () => {
    syncStatusListeners.delete(callback);
  };
};

const updateSyncState = (partial: Partial<SyncStatusInfo>) => {
  if (partial.status === 'error') {
    writeErrorActive = true;
  } else if (partial.status === 'connected' || partial.status === 'offline') {
    writeErrorActive = false;
  }
  currentSyncStatus = { ...currentSyncStatus, ...partial };
  // Defer notification with setTimeout(..., 0) so no component receives a setState while another component is rendering
  setTimeout(() => {
    syncStatusListeners.forEach((cb) => {
      try {
        cb(currentSyncStatus);
      } catch (e) {
        console.error('Error notifying sync listener:', e);
      }
    });
  }, 0);
};

// Monitor online / offline network state
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    writeErrorActive = false;
    updateSyncState({ isOnline: true, status: 'connected', errorMessage: undefined });
  });
  window.addEventListener('offline', () => {
    updateSyncState({ isOnline: false, status: 'offline' });
  });
}

// Event listener type for reactive updates across components
type StateChangeListener = () => void;
const listeners: Set<StateChangeListener> = new Set();

export const subscribeToDataChanges = (callback: StateChangeListener) => {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
};

let debounceTimer: any = null;
const debouncedNotifySubscribers = () => {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    notifySubscribers();
  }, 40);
};

const notifySubscribers = () => {
  setTimeout(() => {
    listeners.forEach((listener) => {
      try {
        listener();
      } catch (e) {
        console.error('Error in subscriber callback:', e);
      }
    });
  }, 0);
};

// In-memory cache over localStorage to avoid repeated synchronous JSON.parse on large collections
const memoryCache = new Map<string, any>();
const storageVersion = new Map<string, number>();

interface AttendanceStatsCacheEntry {
  evalVer: number;
  attVer: number;
  dayKey: string;
  map: Map<string, StudentAttendanceStats>;
}
const attendanceStatsCache = new Map<'week' | 'month' | 'all', AttendanceStatsCacheEntry>();

const EMPTY_ATTENDANCE_STATS: StudentAttendanceStats = {
  presentDays: 0,
  absentDays: 0,
  excusedDays: 0,
  totalSessions: 0,
  attendanceRate: 0,
  hasRecords: false,
  streakDays: 0,
  maxStreakDays: 0,
  consecutiveAbsences: 0,
};

const bumpStorageKey = (key: string) => {
  storageVersion.set(key, (storageVersion.get(key) || 0) + 1);
  if (key === STORAGE_KEYS.EVALUATIONS || key === STORAGE_KEYS.ATTENDANCE) {
    attendanceStatsCache.clear();
  }
};

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key) {
      memoryCache.delete(e.key);
      bumpStorageKey(e.key);
    } else {
      memoryCache.clear();
      attendanceStatsCache.clear();
    }
  });
}

// Helpers for localStorage with fast in-memory read-through cache
function loadItem<T>(key: string, defaultValue: T): T {
  try {
    if (memoryCache.has(key)) {
      const cached = memoryCache.get(key);
      return (Array.isArray(cached) ? [...cached] : cached) as T;
    }
    const raw = localStorage.getItem(key);
    if (!raw) {
      return (Array.isArray(defaultValue) ? [...defaultValue] : defaultValue) as T;
    }
    const parsed = JSON.parse(raw);
    memoryCache.set(key, parsed);
    return (Array.isArray(parsed) ? [...parsed] : parsed) as T;
  } catch (e) {
    console.error(`Failed to load ${key} from storage:`, e);
    return (Array.isArray(defaultValue) ? [...defaultValue] : defaultValue) as T;
  }
}

function saveItem<T>(key: string, data: T): void {
  memoryCache.set(key, Array.isArray(data) ? [...data] : data);
  bumpStorageKey(key);
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {
    console.error(`Failed to save ${key} to storage:`, e);
  }
}

function removeItem(key: string): void {
  try {
    localStorage.removeItem(key);
    memoryCache.delete(key);
    bumpStorageKey(key);
  } catch (e) {
    console.error(`Failed to remove ${key} from storage:`, e);
  }
}

function extractRecordISODate(
  dateValue?: string | null,
  fallbackTexts?: Array<string | undefined | null>
): string | null {
  if (dateValue && typeof dateValue === 'string') {
    const trimmed = dateValue.trim();
    const base = trimmed.includes('T') ? trimmed.split('T')[0] : trimmed;
    if (/^\d{4}-\d{2}-\d{2}$/.test(base)) {
      return base;
    }
    const match = trimmed.match(/\d{4}-\d{2}-\d{2}/);
    if (match) return match[0];
  }
  if (fallbackTexts) {
    for (const txt of fallbackTexts) {
      if (typeof txt === 'string') {
        const match = txt.match(/\d{4}-\d{2}-\d{2}/);
        if (match) return match[0];
      }
    }
  }
  return null;
}

function isEvaluationBeforeStart(ev: EvaluationRecord): boolean {
  const iso = extractRecordISODate(ev.date, [ev.id, ev.timestamp]);
  return !!iso && iso < RECORDING_START_DATE;
}

function isTransactionBeforeStart(tx: PointTransaction): boolean {
  const isNonEvalType =
    tx.type === 'admin_bonus' ||
    tx.type === 'admin_correction' ||
    tx.type === 'reward_redemption' ||
    tx.type === 'refund';

  if (!isNonEvalType) {
    const refDate = extractRecordISODate(undefined, [tx.idempotencyKey, tx.id, tx.reason]);
    if (refDate && refDate < RECORDING_START_DATE) {
      return true;
    }
  }
  const txDate = extractRecordISODate(tx.date);
  return !!txDate && txDate < RECORDING_START_DATE;
}

function getEvaluationPointsValue(e: EvaluationRecord): number {
  return typeof e.totalPoints === 'number' ? e.totalPoints : e.pointsAwarded || 0;
}

/**
 * Resolves the authoritative evaluation when multiple records exist for the same (studentId, date)
 * (e.g., after a student transfers circles and a previous circle recorded a 0-point absent entry).
 * Drops ghost 0-point evaluations from non-current circles when the student's current circle is known.
 */
function pickAuthoritativeEvaluation(
  candidates: EvaluationRecord[],
  studentCurrentCircleId?: string
): EvaluationRecord | undefined {
  if (!candidates || candidates.length === 0) return undefined;
  const normalizedStudentCircle = studentCurrentCircleId
    ? normalizeCircleId(studentCurrentCircleId)
    : null;

  const filtered = normalizedStudentCircle
    ? candidates.filter((e) => {
        const evalCircle = e.circleId ? normalizeCircleId(e.circleId) : null;
        if (!evalCircle || evalCircle === normalizedStudentCircle) return true;
        // Ignore ghost 0-point / absent evaluations written by a previous circle
        return getEvaluationPointsValue(e) > 0;
      })
    : candidates;

  if (filtered.length === 0) return undefined;
  if (filtered.length === 1) return filtered[0];

  return [...filtered].sort((a, b) => {
    if (normalizedStudentCircle) {
      const aOwn = a.circleId && normalizeCircleId(a.circleId) === normalizedStudentCircle ? 1 : 0;
      const bOwn = b.circleId && normalizeCircleId(b.circleId) === normalizedStudentCircle ? 1 : 0;
      if (bOwn !== aOwn) return bOwn - aOwn;
    }
    const ptsDiff = getEvaluationPointsValue(b) - getEvaluationPointsValue(a);
    if (ptsDiff !== 0) return ptsDiff;
    return (b.timestamp || '').localeCompare(a.timestamp || '');
  })[0];
}

function isAttendanceBeforeStart(att: AttendanceRecord): boolean {
  const iso = extractRecordISODate(att.date, [att.id, att.timestamp]);
  return !!iso && iso < RECORDING_START_DATE;
}

function computeStudentBalancesMap(transactions: PointTransaction[]): Map<string, number> {
  const byStudent = new Map<string, PointTransaction[]>();
  transactions.forEach((tx) => {
    if (isTransactionBeforeStart(tx)) return;
    if (tx.studentId && typeof tx.amount === 'number') {
      const list = byStudent.get(tx.studentId);
      if (list) list.push(tx);
      else byStudent.set(tx.studentId, [tx]);
    }
  });

  const balances = new Map<string, number>();
  byStudent.forEach((txs, studentId) => {
    const sorted = [...txs].sort((a, b) => {
      const da = (a.date || '').split('T')[0];
      const db = (b.date || '').split('T')[0];
      if (da !== db) return da.localeCompare(db);
      return (b.amount || 0) - (a.amount || 0);
    });
    let balance = 0;
    for (const tx of sorted) {
      balance = Math.max(0, balance + tx.amount);
    }
    balances.set(studentId, balance);
  });

  return balances;
}

function isStoreSpendingOrRefundTx(tx: PointTransaction): boolean {
  if (tx.type === 'reward_redemption' || tx.type === 'refund') return true;
  const reason = (tx.reason || '').trim();
  return (
    reason.startsWith('استرداد مكافأة:') ||
    reason.startsWith('استرجاع نقاط طلب مرفوض') ||
    reason.startsWith('إلغاء وحذف طلب مكافأة')
  );
}

function computeStudentCumulativeEarnedPoints(
  student: Student,
  transactions: PointTransaction[]
): number {
  const studentTxs = transactions.filter(
    (tx) =>
      tx.studentId === student.id &&
      !deletedDocIds.has(tx.id) &&
      !isTransactionBeforeStart(tx) &&
      typeof tx.amount === 'number'
  );

  // Net points spent in the store (redemptions are negative, refunds are positive so refunds cancel out)
  let storeFlowSum = 0;
  const earningTxs: PointTransaction[] = [];
  for (const tx of studentTxs) {
    if (isStoreSpendingOrRefundTx(tx)) {
      storeFlowSum += tx.amount;
    } else {
      earningTxs.push(tx);
    }
  }
  const netStoreSpent = Math.max(0, -storeFlowSum);
  const balancePlusSpent = Math.max(0, (student.currentPoints || 0) + netStoreSpent);

  // Fallback when ledger transactions are not yet synced or empty
  if (earningTxs.length === 0) {
    return balancePlusSpent;
  }

  const sorted = [...earningTxs].sort((a, b) => {
    const da = (a.date || '').split('T')[0];
    const db = (b.date || '').split('T')[0];
    if (da !== db) return da.localeCompare(db);
    return (b.amount || 0) - (a.amount || 0);
  });

  let cumulative = 0;
  for (const tx of sorted) {
    cumulative = Math.max(0, cumulative + tx.amount);
  }
  return Math.max(cumulative, balancePlusSpent);
}

// Helper to strip undefined values so Firestore setDoc never throws Unsupported field value: undefined
function sanitizeForFirestore<T>(data: T): Record<string, any> {
  return JSON.parse(JSON.stringify(data));
}

function clampStudentAge(age: unknown): number | undefined {
  if (typeof age !== 'number' || !Number.isFinite(age)) return undefined;
  return Math.max(0, Math.min(120, Math.floor(age)));
}

function buildStudentSelfProfilePatch(student: Student): Record<string, any> {
  const validIdType =
    student.idType === 'national_id' ||
    student.idType === 'visit_visa' ||
    student.idType === 'passport'
      ? student.idType
      : 'national_id';
  const clampedAge = clampStudentAge(student.age);

  return sanitizeForFirestore({
    fullNameQuad: (student.fullNameQuad || student.name || '').trim().slice(0, 240),
    idType: validIdType,
    nationalId: (student.nationalId || '').trim().slice(0, 120),
    nationality: (student.nationality || '').trim().slice(0, 80),
    birthDate: (student.birthDate || '').trim().slice(0, 40),
    birthPlace: (student.birthPlace || '').trim().slice(0, 120),
    ...(clampedAge !== undefined ? { age: clampedAge } : {}),
    schoolName: (student.schoolName || '').trim().slice(0, 200),
    educationalLevel: (student.educationalLevel || '').trim().slice(0, 80),
    address: (student.address || '').trim().slice(0, 300),
    guardianName: (student.guardianName || '').trim().slice(0, 200),
    guardianRelation: (student.guardianRelation || '').trim().slice(0, 60),
    guardianPhone: (student.guardianPhone || '').trim().slice(0, 40),
    parentPhone: (student.parentPhone || student.guardianPhone || '').trim().slice(0, 40),
    phone: (student.phone || '').trim().slice(0, 40),
    profileCompleted: Boolean(student.profileCompleted),
  });
}

// In-memory cache of synced items to eliminate redundant writes and downstream read cycles
const syncedHashes = new Map<string, string>();
const HARD_DELETED_SEED_STUDENT_IDS = [
  'umJD21AJBZfD8d4HapZdLR4izc92',
  '8g9oEJRdqsaNGJfoClzQ5ofYM8o2',
  '4ipFtSNlHdhOieigmbpJodTn2Gx2',
  'P2HiDOdD6qVQl8j7owLyZ7b0VRA2',
  'NJ41NTvoclPTPTnK0kPoDXyKQAP2',
  'qgsb2sYahucl4SmMS52uz487Wb02',
  'orS9AoCDxBN6grKkW0lvRz9C1fy1',
  'Bh2QqE4z27OffMlP7QHEnH0sKm43',
  '2D6GLrJPPCQXxAw5Ao4R2ZiBpUt2',
  'eqqlscRwHAbrK95fDrMeBB97yfo2',
  'wfn1G1thBGSBTwJoHnmr9RmnV822',
  'ZRSlMQDEnJfFRDB98zXQfyDfEEo1',
  '13BCdtkYC6cbH7j4aTpM8K2y76p1',
  'C2EWxvorywhXTJEpLle1HDp2i2J3',
  'r5cBXITYHWTCOLOOI3ZkVeLiLLh1',
  '7tYRaNNqOOelC1mYdvp1OU3sgnC3',
  'UIBS5OqSnpfhspNksObBkG39RaI3',
  'XIZl3ZMAEMZh0ytrzzE6YcpAN7Y2',
  'aD5vkvAyqMb3ExSiA5rJRR0rRUr1',
  'R2xPHml7WBOePdEVHW4DhZShFMh2',
  '0fLTSHjk5LWU3QN9Q4LGbFhUvII3',
  'Wit3I25DpGS46JmAf8LlexHPW0I2',
  'MH5ytx1Do0YrouH3RruZCJ1w1qm1',
  'f3VdNZuRLjgtJ6OXtskUvAtiHuy2',
  'acsSfLFIU6bK2gwALaan91P0Ks12',
  'gSEAzNpm5FNjwNDGGANZbSqaGV22',
  'SO2UilUVtJhUo5ZbBPyPJIYHMkF3',
  'fDa16FJLcJTa4z7i2DjLS02Yus92',
  'Yvedsm4IcMW4V3wsLch3EaO8W6d2',
  'FIQ7BfvG2Yfdp9LIcRHrw199XWv1',
];
const HARD_DELETED_SEED_STUDENT_SET = new Set<string>(HARD_DELETED_SEED_STUDENT_IDS);
const inFlightStudentDeletions = new Set<string>();
const recentLocalEvalSaves = new Map<string, number>();
const RECENT_LOCAL_EVAL_PROTECT_MS = 20 * 1000;
const deletedDocIds = new Set<string>([
  ...HARD_DELETED_SEED_STUDENT_IDS,
  ...(typeof localStorage !== 'undefined'
    ? loadItem<string[]>(STORAGE_KEYS.DELETED_STUDENTS, [])
    : []),
]);

function getPersistedDeletedStudentIds(): Set<string> {
  const saved = typeof localStorage !== 'undefined'
    ? loadItem<string[]>(STORAGE_KEYS.DELETED_STUDENTS, [])
    : [];
  const merged = new Set<string>([...HARD_DELETED_SEED_STUDENT_IDS, ...saved]);
  merged.forEach((id) => deletedDocIds.add(id));
  return merged;
}

function savePersistedDeletedStudentIds(ids: Set<string>): void {
  const previous = typeof localStorage !== 'undefined'
    ? loadItem<string[]>(STORAGE_KEYS.DELETED_STUDENTS, [])
    : [];
  previous.forEach((oldId) => {
    if (!ids.has(oldId) && !HARD_DELETED_SEED_STUDENT_SET.has(oldId)) {
      deletedDocIds.delete(oldId);
    }
  });
  const arr = Array.from(ids);
  arr.forEach((id) => deletedDocIds.add(id));
  if (typeof localStorage !== 'undefined') {
    saveItem(STORAGE_KEYS.DELETED_STUDENTS, arr);
  }
}

async function syncDeletedStudentsTombstonesToFirestore(
  ids: Set<string>,
  options?: { removeIds?: string[]; onlyWriteIfChanged?: boolean }
): Promise<void> {
  try {
    const removeSet = new Set<string>(
      (options?.removeIds || []).map((rid) => rid.trim()).filter(Boolean)
    );
    const snap = await getDoc(doc(db, 'rules', 'deleted_students')).catch(() => null);
    const remoteSet = new Set<string>();
    if (snap && snap.exists()) {
      const remoteIds = snap.data()?.ids;
      if (Array.isArray(remoteIds)) {
        remoteIds.forEach((id) => {
          if (typeof id === 'string' && id.trim()) {
            remoteSet.add(id.trim());
          }
        });
      }
    }

    // When explicitly removing restored IDs, start from authoritative remote set + local set
    // minus removeIds so stale devices never resurrect removed IDs.
    const merged = new Set<string>([...HARD_DELETED_SEED_STUDENT_IDS, ...remoteSet, ...ids]);
    let remoteContainedRemoved = false;
    removeSet.forEach((rid) => {
      if (remoteSet.has(rid)) remoteContainedRemoved = true;
      merged.delete(rid);
      deletedDocIds.delete(rid);
    });

    savePersistedDeletedStudentIds(merged);

    if (options?.onlyWriteIfChanged) {
      const hasAdded = Array.from(merged).some((id) => !remoteSet.has(id));
      if (!remoteContainedRemoved && !hasAdded) {
        return;
      }
    }

    await setDoc(doc(db, 'rules', 'deleted_students'), {
      id: 'deleted_students',
      ids: Array.from(merged),
      updatedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    console.warn('Firestore deleted_students tombstone sync notice:', err?.message || err);
  }
}

async function cascadeDeleteStudentInFirestore(studentId: string): Promise<void> {
  const studentChildCollections = [
    'transactions',
    'evaluations',
    'attendance',
    'redemptions',
    'exam_nominations',
  ];

  await Promise.all(
    studentChildCollections.map(async (colName) => {
      try {
        const snap = await getDocs(
          query(collection(db, colName), where('studentId', '==', studentId))
        );
        if (!snap.empty) {
          await Promise.all(
            snap.docs.map(async (d) => {
              deletedDocIds.add(d.id);
              await deleteDoc(doc(db, colName, d.id));
            })
          );
        }
      } catch (err: any) {
        console.warn(`Cascade delete notice (${colName} for ${studentId}):`, err?.message || err);
      }
    })
  );
}

// Asynchronous Firestore Sync Helpers
async function syncToFirestore<T extends { id: string }>(
  collectionName: string,
  item: T
): Promise<FirestoreWriteResult> {
  if (!item?.id) return { ok: true };

  if (!auth.currentUser || auth.currentUser.isAnonymous) {
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    const msg = isOffline
      ? 'لا يوجد اتصال بالإنترنت'
      : 'جلسة المصادقة غير نشطة — يرجى إعادة تسجيل الدخول لحفظ البيانات';
    updateSyncState({
      status: isOffline ? 'offline' : 'error',
      errorMessage: msg,
    });
    return { ok: false, errorCode: isOffline ? 'unavailable' : 'unauthenticated', errorMessage: msg };
  }

  let incrementedPending = false;
  try {
    const docKey = `${collectionName}_${item.id}`;
    deletedDocIds.delete(item.id);
    const sanitized = sanitizeForFirestore(item);
    const serialized = JSON.stringify(sanitized);
    if (syncedHashes.get(docKey) === serialized) {
      // Data hasn't changed; avoid duplicate write & read triggers
      return { ok: true };
    }

    updateSyncState({
      status: 'syncing',
      pendingWritesCount: currentSyncStatus.pendingWritesCount + 1,
    });
    incrementedPending = true;

    await setDoc(doc(db, collectionName, item.id), sanitized);
    syncedHashes.set(docKey, serialized);

    const nextPending = Math.max(0, currentSyncStatus.pendingWritesCount - 1);
    updateSyncState({
      status: nextPending > 0 ? 'syncing' : 'connected',
      lastUpdated: new Date(),
      pendingWritesCount: nextPending,
      errorMessage: undefined,
    });
    return { ok: true };
  } catch (err: any) {
    console.warn(`Firestore sync notice on '${collectionName}':`, err?.message || err);
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    if (!isOffline && collectionName !== 'error_logs') {
      reportAppError({
        source: 'firestore',
        severity: err?.code === 'permission-denied' ? 'error' : 'warning',
        error: err,
        code: err?.code,
        context: `Firestore write: ${collectionName}/${item.id}`,
      });
    }
    const nextPending = incrementedPending
      ? Math.max(0, currentSyncStatus.pendingWritesCount - 1)
      : currentSyncStatus.pendingWritesCount;
    updateSyncState({
      status: isOffline ? 'offline' : 'error',
      errorMessage: err?.message || 'تعذرت المزامنة مع الخادم',
      pendingWritesCount: nextPending,
    });
    return {
      ok: false,
      errorCode: err?.code,
      errorMessage: err?.message || 'تعذرت المزامنة مع الخادم',
    };
  }
}

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  if (path !== 'error_logs' && !path?.startsWith('error_logs/')) {
    reportAppError({
      source: 'firestore',
      severity: 'error',
      error,
      code: (error as any)?.code,
      context: `Firestore ${operationType}: ${path || 'unknown'}`,
    });
  }
  throw new Error(JSON.stringify(errInfo));
}

async function deleteFromFirestore(collectionName: string, id: string): Promise<FirestoreWriteResult> {
  if (!id) return { ok: true };

  if (!auth.currentUser || auth.currentUser.isAnonymous) {
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    const msg = isOffline
      ? 'لا يوجد اتصال بالإنترنت'
      : 'جلسة المصادقة غير نشطة — يرجى إعادة تسجيل الدخول لحفظ البيانات';
    updateSyncState({
      status: isOffline ? 'offline' : 'error',
      errorMessage: msg,
    });
    return { ok: false, errorCode: isOffline ? 'unavailable' : 'unauthenticated', errorMessage: msg };
  }

  let incrementedPending = false;
  try {
    deletedDocIds.add(id);
    syncedHashes.delete(`${collectionName}_${id}`);

    updateSyncState({
      status: 'syncing',
      pendingWritesCount: currentSyncStatus.pendingWritesCount + 1,
    });
    incrementedPending = true;

    await deleteDoc(doc(db, collectionName, id));

    const nextPending = Math.max(0, currentSyncStatus.pendingWritesCount - 1);
    updateSyncState({
      status: nextPending > 0 ? 'syncing' : 'connected',
      lastUpdated: new Date(),
      pendingWritesCount: nextPending,
      errorMessage: undefined,
    });
    return { ok: true };
  } catch (err: any) {
    const nextPending = incrementedPending
      ? Math.max(0, currentSyncStatus.pendingWritesCount - 1)
      : currentSyncStatus.pendingWritesCount;

    if (err?.code === 'not-found') {
      updateSyncState({
        status: nextPending > 0 ? 'syncing' : 'connected',
        lastUpdated: new Date(),
        pendingWritesCount: nextPending,
        errorMessage: undefined,
      });
      return { ok: true };
    }

    console.warn(`Firestore delete notice on '${collectionName}':`, err?.message || err);
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    if (!isOffline && collectionName !== 'error_logs') {
      reportAppError({
        source: 'firestore',
        severity: err?.code === 'permission-denied' ? 'error' : 'warning',
        error: err,
        code: err?.code,
        context: `Firestore delete: ${collectionName}/${id}`,
      });
    }
    updateSyncState({
      status: isOffline ? 'offline' : 'error',
      errorMessage: err?.message,
      pendingWritesCount: nextPending,
    });
    return {
      ok: false,
      errorCode: err?.code,
      errorMessage: err?.message || 'تعذر حذف السجل من الخادم',
    };
  }
}

export const triggerManualSync = async (): Promise<void> => {
  try {
    writeErrorActive = false;
    updateSyncState({ status: 'syncing', errorMessage: undefined });
    await getDoc(doc(db, 'rules', 'default_rules'));
    await repository.refreshStaticCaches(true);
    updateSyncState({
      status: 'connected',
      lastUpdated: new Date(),
      errorMessage: undefined,
    });
  } catch (e: any) {
    updateSyncState({
      status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error',
      errorMessage: e?.message || 'تعذر الاتصال بقاعدة البيانات',
    });
    throw e;
  }
};

export interface IRepository {
  // Students
  getStudents(): Student[];
  getStudentById(id: string): Student | undefined;
  saveStudent(student: Student, actor: { id: string; name: string; role: Role }): { success: boolean; message: string };
  saveStudentProfileAsync(
    student: Student,
    actor: { id: string; name: string; role: Role }
  ): Promise<{ success: boolean; message: string; firestoreSynced: boolean }>;
  saveStudentAsync(
    student: Student,
    actor: { id: string; name: string; role: Role },
    previousId?: string
  ): Promise<{ success: boolean; message: string; firestoreSynced: boolean }>;
  deleteStudent(id: string, actor: { id: string; name: string; role: Role }): { success: boolean; message: string };
  deleteStudentAsync(
    id: string,
    actor: { id: string; name: string; role: Role }
  ): Promise<{ success: boolean; message: string; firestoreSynced: boolean }>;
  toggleStudentActive(id: string, actor: { id: string; name: string; role: Role }): { success: boolean; active: boolean };

  // Circles & Teachers
  getCircles(): Circle[];
  getCirclesForTeacher(teacherId: string, fallbackCircleId?: string): Circle[];
  getCircleById(id: string): Circle | undefined;
  saveCircle(circle: Circle, actor: { id: string; name: string; role: Role }): void;
  getTeachers(): Teacher[];
  saveTeacher(teacher: Teacher, actor: { id: string; name: string; role: Role }): void;
  deleteTeacher(id: string, actor: { id: string; name: string; role: Role }): void;

  // Points & Transactions
  getTransactions(filter?: { studentId?: string }): PointTransaction[];
  addPointTransaction(
    params: {
      studentId: string;
      amount: number;
      type: PointTransaction['type'];
      reason: string;
      note?: string;
      actorId?: string;
      createdBy: string;
      createdByRole: Role;
      idempotencyKey?: string;
    }
  ): { success: boolean; message: string; transaction?: PointTransaction; duplicate?: boolean };
  deleteStudentAdditionalTransactionsAsync(
    studentId: string
  ): Promise<{ success: boolean; deletedCount: number; newBalance: number; message: string }>;
  resetStudentPointsAndLedgerAsync(
    studentId: string
  ): Promise<{
    success: boolean;
    deletedTransactions: number;
    deletedEvaluations: number;
    deletedRedemptions: number;
    message: string;
  }>;

  // Attendance
  recordAttendance(
    params: {
      studentId: string;
      circleId: string;
      status: 'present' | 'absent' | 'excused';
      date: string;
      session: string;
      teacherName: string;
    }
  ): { success: boolean; message: string; pointsAwarded: number; duplicate?: boolean };
  getAttendanceHistory(circleId?: string, date?: string): AttendanceRecord[];
  getStudentAttendanceStats(studentId: string, period?: 'week' | 'month' | 'all'): StudentAttendanceStats;

  // Evaluations
  recordEvaluation(
    params: {
      studentId: string;
      circleId: string;
      date: string;
      memorizationScore: 'full' | 'partial' | 'none';
      revisionScore: 'full' | 'partial' | 'none';
      behaviorScore?: 'excellent' | 'good' | 'average';
      notes?: string;
      teacherName: string;
    }
  ): { success: boolean; message: string; totalPoints: number };
  getEvaluationsHistory(studentId?: string): EvaluationRecord[];

  // Daily multi-criteria evaluation (Sunday to Wednesday rubric)
  saveDailyEvaluation(params: {
    studentId: string;
    circleId: string;
    date: string;
    dayName?: string;
    attendance?: 'early' | 'late' | 'absent' | null;
    disciplineScore?: number | null;
    uniformScore?: number | null;
    memorizationScore?: number | null;
    revisionScore?: number | null;
    familyMeetingScore?: number;
    notes?: string;
    teacherName: string;
    teacherId?: string;
  }): {
    success: boolean;
    message: string;
    record: EvaluationRecord;
    deltaPoints: number;
    syncPromise?: Promise<FirestoreWriteResult>;
  };
  deleteDailyEvaluation(params: {
    studentId: string;
    date: string;
    teacherName?: string;
  }): {
    success: boolean;
    message: string;
    deletedRecord?: EvaluationRecord;
    syncPromise?: Promise<FirestoreWriteResult>;
  };
  getEvaluationForStudentAndDate(studentId: string, date: string): EvaluationRecord | undefined;
  getEvaluationsForCircleAndDate(circleId: string | string[], date: string): EvaluationRecord[];
  getEvaluationsForCircleAndWeek(circleId: string | string[], weekDates: string[]): EvaluationRecord[];

  // Rewards & Redemptions
  getRewards(): Reward[];
  getRewardById(id: string): Reward | undefined;
  refreshRewards(force?: boolean): Promise<void>;
  saveReward(reward: Reward, actor: { id: string; name: string; role: Role }): void;
  saveRewardAsync(
    reward: Reward,
    actor: { id: string; name: string; role: Role }
  ): Promise<{ success: boolean; message: string; reward?: Reward }>;
  deleteReward(id: string, actor: { id: string; name: string; role: Role }): void;
  toggleRewardAvailable(id: string, actor: { id: string; name: string; role: Role }): void;

  getRedemptionRequests(filter?: { studentId?: string; status?: string }): RedemptionRequest[];
  isAllRedemptionsLoaded(): boolean;
  loadAllRedemptions(force?: boolean): Promise<void>;
  refreshStudentRedemptions(force?: boolean): Promise<void>;
  createRedemptionRequest(
    studentId: string,
    rewardId: string
  ): Promise<{ success: boolean; message: string; request?: RedemptionRequest }>;
  updateRedemptionStatus(
    params: {
      requestId: string;
      status: RedemptionRequest['status'];
      handledBy: string;
      rejectionReason?: string;
      refundPoints?: boolean;
    }
  ): { success: boolean; message: string };
  deleteRedemptionRequest(
    requestId: string,
    handledBy?: string,
    refundPoints?: boolean
  ): { success: boolean; message: string };

  // Rules & Settings
  getPointRules(): PointRules;
  updatePointRules(rules: PointRules, actor: { id: string; name: string; role: Role }): void;

  // Audit Logs & Achievements
  getAuditLogs(): AuditLog[];
  hasMoreAuditLogs(): boolean;
  refreshAuditLogs(force?: boolean): Promise<void>;
  loadOlderAuditLogs(): Promise<{ loadedCount: number; hasMore: boolean }>;
  addAuditLog(log: Omit<AuditLog, 'id' | 'timestamp'>): void;
  deleteAuditLog(logId: string): { success: boolean; message: string };
  clearAllAuditLogs(): { success: boolean; message: string };
  getErrorLogs(): ErrorLog[];
  hasMoreErrorLogs(): boolean;
  refreshErrorLogs(force?: boolean): Promise<void>;
  loadOlderErrorLogs(): Promise<{ loadedCount: number; hasMore: boolean }>;
  updateErrorLogStatus(
    logId: string,
    status: ErrorLogStatus,
    resolvedBy?: string
  ): Promise<{ success: boolean; message: string }>;
  updateErrorLogGroupStatus(
    sampleLog: ErrorLog,
    status: ErrorLogStatus,
    resolvedBy?: string,
    explicitIds?: string[]
  ): Promise<{ success: boolean; updatedCount: number; message: string }>;
  markErrorLogsSeen(logIds: string[]): Promise<{ success: boolean }>;
  markAllErrorLogsSeen(): Promise<{ success: boolean }>;
  deleteErrorLog(logId: string): Promise<{ success: boolean; message: string }>;
  clearErrorLogs(mode: 'resolved' | 'all'): Promise<{ success: boolean; message: string }>;
  getAchievements(studentId?: string): Achievement[];

  // Exam Nominations (ترشيح للاختبار)
  getExamNominations(filter?: { circleId?: string; status?: string; studentId?: string }): ExamNomination[];
  createExamNominations(
    nominations: Array<{
      studentId: string;
      studentName: string;
      circleId: string;
      circleName: string;
      teacherId: string;
      teacherName: string;
      partsCount: number;
      partsDescription?: string;
      examType?: ExamType;
      notes?: string;
    }>
  ): { success: boolean; message: string; count: number };
  updateExamNominationStatus(params: {
    nominationId: string;
    status: ExamNominationStatus;
    handledBy: string;
    examResult?: 'passed' | 'failed';
    examResultNote?: string;
    cancellationReason?: string;
    nominationDay?: string;
    nominationDate?: string;
    nominationTime?: string;
  }): { success: boolean; message: string };
  deleteExamNomination(nominationId: string, handledBy?: string): { success: boolean; message: string };
  refreshExamNominations(force?: boolean): Promise<void>;

  // Support Tickets (الدعم الفني)
  getSupportTickets(): SupportTicket[];
  getSupportTicketsForUser(user: User): SupportTicket[];
  createSupportTicket(ticket: Omit<SupportTicket, 'id' | 'createdAt' | 'status' | 'priority'> & { priority?: SupportTicketPriority }): { success: boolean; message: string; ticket: SupportTicket };
  updateSupportTicket(ticketId: string, updates: Partial<Pick<SupportTicket, 'priority' | 'status' | 'adminUnread' | 'lastMessageBy'>>): { success: boolean; message: string };
  replyToSupportTicket(params: {
    ticketId: string;
    message: string;
    senderName: string;
    senderRole: Role;
    markResolved?: boolean;
  }): { success: boolean; message: string; ticket?: SupportTicket };
  markSupportTicketAsRead(ticketId: string): { success: boolean };
  markSupportTicketAdminRead(ticketId: string): { success: boolean };
  markAllSupportTicketsAdminRead(): { success: boolean };
  closeSupportTicket(ticketId: string): Promise<{ success: boolean; message: string }>;
  deleteSupportTicket(ticketId: string): Promise<{ success: boolean; message: string }>;

  // Support Outbound Messages (رسائل الدعم الفني للمستخدمين)
  getSupportMessages(): SupportMessage[];
  getSupportMessagesForUser(user: User): SupportMessage[];
  getSupportMessageReads(messageId?: string): SupportMessageRead[];
  isSupportMessageReadByUser(messageId: string, user: User): boolean;
  sendSupportMessage(params: {
    title?: string;
    body: string;
    audienceType: SupportMessageAudience;
    targetUserIds?: string[];
    recipientNames?: string[];
    recipientCount: number;
    senderId: string;
    senderName: string;
  }): { success: boolean; message: string; supportMessage?: SupportMessage };
  sendSupportMessageAsync(params: {
    title?: string;
    body: string;
    audienceType: SupportMessageAudience;
    targetUserIds?: string[];
    recipientNames?: string[];
    recipientCount: number;
    senderId: string;
    senderName: string;
  }): Promise<{ success: boolean; message: string; supportMessage?: SupportMessage }>;
  markSupportMessageAsRead(messageId: string, user: User): { success: boolean };
  deleteSupportMessage(messageId: string): Promise<{ success: boolean; message: string }>;

  // Session & Cache Control
  setSessionUser(user: User | null): void;
  getActiveUser(): User | null;
  refreshStaticCaches(force?: boolean): Promise<void>;
  refreshLedgerData(force?: boolean, options?: { incremental?: boolean }): Promise<void>;
  refreshSupportInbox(force?: boolean, ttlMs?: number): Promise<void>;
  refreshAdminSupportMessages(force?: boolean): Promise<void>;
  refreshStudentLedger(studentId: string, force?: boolean): Promise<void>;
  getLedgerWindowCutoff(): string;
  isFullLedgerLoaded(): boolean;
  isStudentFullLedgerLoaded(studentId: string): boolean;
  loadFullLedgerHistory(force?: boolean): Promise<void>;
  loadEvaluationsForDateRange(startDate: string, endDate: string): Promise<void>;
  lookupUserByEmail(email: string): Promise<User | null>;

  // Reset
  resetToDefaults(): void;
}

class FirestoreConnectedRepository implements IRepository {
  private unsubscribers: (() => void)[] = [];
  private teacherTxUnsubscribers: (() => void)[] = [];
  private activeSessionKey: string | null = null;
  private activeAuthUid: string | null = null;
  private activeUser: User | null = null;
  private ledgerScope: 'none' | 'student' | 'circle' | 'all' = 'none';
  private hasEvaluationsScope = false;
  private studentsSnapshotLoaded = false;
  private redemptionsSnapshotLoaded = false;
  private allRedemptionsLoaded = false;
  private liveRedemptionsCount = 0;
  private lastLiveRedemptionDoc: QueryDocumentSnapshot | null = null;
  private evalsSnapshotLoaded = false;
  private txsSnapshotLoaded = false;
  private fullLedgerLoaded = false;
  private fullLedgerLoadedAt = 0;
  private scopedStudentId: string | null = null;
  private scopedCircleId: string | null = null;
  private scopedCircleIds: Set<string> = new Set();
  private staticInFlight = new Map<string, Promise<void>>();
  private staticWriteSeq = new Map<string, number>();
  private studentLedgerFetchedAt = new Map<string, number>();
  private studentFullLedgerFetchedAt = new Map<string, number>();
  private loadedEvalRanges = new Set<string>();
  private pendingLocalExamNominations = new Map<string, ExamNomination>();
  private examNominationsSyncedSessionKey: string | null = null;
  private examNominationsInFlight: Promise<void> | null = null;
  private auditLogsHasMore = false;
  private errorLogsHasMore = false;
  private recentRedemptionLock = new Map<string, number>();
  private inFlightRedemptionStudents = new Set<string>();

  constructor() {
    // 0 Firestore reads at module boot / LoginView — listeners and cached static fetches start only in setSessionUser()
    this.seedInitialDataIfEmpty();
    registerErrorLogListener((newLog) => {
      if (this.activeUser?.role !== 'admin') return;
      const current = this.getErrorLogs();
      if (current.some((l) => l.id === newLog.id)) return;
      saveItem(STORAGE_KEYS.ERROR_LOGS, [newLog, ...current]);
      debouncedNotifySubscribers();
    });
  }

  private async seedInitialDataIfEmpty() {
    if (typeof localStorage === 'undefined') return;
    const SEED_KEY = 'tartil_firestore_seeded_zuhaia_v4';
    if (!localStorage.getItem(SEED_KEY)) {
      localStorage.setItem(SEED_KEY, 'true');
    }
  }

  private teardownTeacherTxListeners() {
    this.teacherTxUnsubscribers.forEach((unsub) => {
      try {
        unsub();
      } catch {
        // ignore unsubscribe errors
      }
    });
    this.teacherTxUnsubscribers = [];
  }

  private teardownListeners() {
    this.unsubscribers.forEach((unsub) => {
      try {
        unsub();
      } catch {
        // ignore unsubscribe errors
      }
    });
    this.unsubscribers = [];
    this.teardownTeacherTxListeners();
    this.studentsSnapshotLoaded = false;
    this.redemptionsSnapshotLoaded = false;
    this.allRedemptionsLoaded = false;
    this.liveRedemptionsCount = 0;
    this.lastLiveRedemptionDoc = null;
    this.evalsSnapshotLoaded = false;
    this.txsSnapshotLoaded = false;
    this.fullLedgerLoaded = false;
    this.fullLedgerLoadedAt = 0;
    this.studentFullLedgerFetchedAt.clear();
    this.loadedEvalRanges.clear();
  }

  private clearScopedRuntimeCaches() {
    if (typeof localStorage === 'undefined') return;
    try {
      removeItem(STORAGE_KEYS.EVALUATIONS);
      removeItem(STORAGE_KEYS.TRANSACTIONS);
      removeItem(STORAGE_KEYS.REDEMPTIONS);
      removeItem(STORAGE_KEYS.EXAM_NOMINATIONS);
      removeItem(STORAGE_KEYS.SUPPORT_TICKETS);
      removeItem(STORAGE_KEYS.SUPPORT_MESSAGES);
      removeItem(STORAGE_KEYS.SUPPORT_MESSAGE_READS);
      removeItem(STORAGE_KEYS.AUDIT_LOGS);
      removeItem(STORAGE_KEYS.ERROR_LOGS);
      removeItem(STORAGE_KEYS.STUDENT_SYNC_SIG);
      this.studentLedgerFetchedAt.clear();
      this.studentFullLedgerFetchedAt.clear();
      this.loadedEvalRanges.clear();
      this.fullLedgerLoaded = false;
      this.fullLedgerLoadedAt = 0;
      this.allRedemptionsLoaded = false;
      this.liveRedemptionsCount = 0;
      this.lastLiveRedemptionDoc = null;
      const meta = this.getStaticCacheMeta();
      const keysToClear = [
        'students_roster',
        'audit_logs',
        'error_logs',
        'ledger_synced_at',
        'full_ledger_synced_at',
        'supervisor_full_archive_at',
        'teacher_window_seeded_at',
        'exam_nominations',
        'admin_support_messages',
        'support_inbox',
        'redemptions_archive',
        'student_redemptions',
      ];
      let metaChanged = false;
      keysToClear.forEach((k) => {
        if (meta[k]) {
          delete meta[k];
          metaChanged = true;
        }
      });
      if (metaChanged) {
        saveItem(STORAGE_KEYS.STATIC_CACHE_META, meta);
      }
    } catch {
      // ignore storage errors
    }
  }

  private getStaticCacheMeta(): Record<string, number> {
    return loadItem<Record<string, number>>(STORAGE_KEYS.STATIC_CACHE_META, {});
  }

  private markStaticCacheFresh(colName: 'circles' | 'teachers' | 'rewards') {
    const meta = this.getStaticCacheMeta();
    meta[colName] = Date.now();
    saveItem(STORAGE_KEYS.STATIC_CACHE_META, meta);
  }

  private bumpStaticWriteSeq(colName: 'circles' | 'teachers' | 'rewards'): number {
    const next = (this.staticWriteSeq.get(colName) || 0) + 1;
    this.staticWriteSeq.set(colName, next);
    return next;
  }

  private async fetchStaticCollectionCached<T extends { id: string }>(options: {
    colName: 'circles' | 'teachers' | 'rewards';
    storageKey: string;
    ttlMs: number;
    force?: boolean;
  }): Promise<void> {
    const { colName, storageKey, ttlMs, force } = options;

    try {
      const meta = this.getStaticCacheMeta();
      const lastFetchedAt = meta[colName] || 0;
      const hasCachedPayload =
        typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(storageKey));

      if (!force && hasCachedPayload && Date.now() - lastFetchedAt < ttlMs) {
        return;
      }

      const existingPromise = this.staticInFlight.get(colName);
      if (existingPromise && !force) {
        return existingPromise;
      }

      const seqAtStart = this.staticWriteSeq.get(colName) || 0;

      let fetchPromise: Promise<void> | undefined;
      fetchPromise = (async () => {
        try {
          const snapshot = await getDocs(collection(db, colName));
          // Never allow an older in-flight fetch to overwrite a newer local write
          if ((this.staticWriteSeq.get(colName) || 0) !== seqAtStart) {
            return;
          }
          if (!snapshot.empty) {
            const list: T[] = [];
            snapshot.forEach((d) => {
              const raw = d.data() as T;
              if (!raw) return;
              const resolvedId = colName === 'rewards' ? d.id : raw.id || d.id;
              if (resolvedId && !deletedDocIds.has(resolvedId)) {
                list.push({ ...raw, id: resolvedId });
              }
            });
            saveItem(storageKey, list);
            if (colName === 'circles') {
              this.recalculateCircleStudentCounts();
            }
            debouncedNotifySubscribers();
          }
          this.markStaticCacheFresh(colName);
        } catch (err: any) {
          console.warn(`Static cached fetch notice (${colName}):`, err?.message || err);
        } finally {
          if (this.staticInFlight.get(colName) === fetchPromise) {
            this.staticInFlight.delete(colName);
          }
        }
      })();

      this.staticInFlight.set(colName, fetchPromise);
      await fetchPromise;
    } catch (e) {
      console.warn(`Static fetch error (${colName}):`, e);
    }
  }

  private async syncDeletedStudentsFromFirestore(force = false): Promise<void> {
    try {
      const meta = this.getStaticCacheMeta();
      const lastFetchedAt = meta.deleted_students || 0;
      if (!force && Date.now() - lastFetchedAt < CIRCLES_CACHE_TTL_MS) {
        return;
      }

      const snap = await getDoc(doc(db, 'rules', 'deleted_students'));
      let authoritative: Set<string>;
      if (snap.exists() && Array.isArray(snap.data()?.ids)) {
        // Treat Firestore rules/deleted_students as authoritative so restored student IDs are
        // unblocked across all browsers instead of staying stuck in localStorage forever.
        authoritative = new Set<string>(HARD_DELETED_SEED_STUDENT_IDS);
        (snap.data()?.ids as unknown[]).forEach((id) => {
          if (typeof id === 'string' && id.trim()) {
            authoritative.add(id.trim());
          }
        });
      } else {
        authoritative = getPersistedDeletedStudentIds();
      }
      savePersistedDeletedStudentIds(authoritative);

      const students = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS);
      const cleaned = students.filter((s) => !authoritative.has(s.id));
      if (cleaned.length !== students.length) {
        saveItem(STORAGE_KEYS.STUDENTS, cleaned);
        this.recalculateCircleStudentCounts();
        debouncedNotifySubscribers();
      }

      const nextMeta = this.getStaticCacheMeta();
      nextMeta.deleted_students = Date.now();

      // One-time admin cleanup to guarantee previously deleted seed students have zero orphan records in Firestore
      if (
        this.activeUser?.role === 'admin' &&
        auth.currentUser &&
        !auth.currentUser.isAnonymous &&
        !nextMeta.hard_deleted_purge_v2
      ) {
        await Promise.all(
          HARD_DELETED_SEED_STUDENT_IDS.map(async (sid) => {
            await deleteFromFirestore('students', sid);
            await deleteFromFirestore('users', sid);
            await cascadeDeleteStudentInFirestore(sid);
          })
        );
        await syncDeletedStudentsTombstonesToFirestore(authoritative);
        nextMeta.hard_deleted_purge_v2 = Date.now();
      }

      saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);
    } catch (err: any) {
      console.warn('Deleted students tombstone fetch notice:', err?.message || err);
    }
  }

  private getTeacherCircleIds(user: User): string[] {
    const ordered: string[] = [];
    const seen = new Set<string>();
    const addCircleId = (raw?: string) => {
      if (!raw) return;
      const norm = normalizeCircleId(raw);
      if (!seen.has(norm)) {
        seen.add(norm);
        ordered.push(norm);
      }
    };

    const initialTeacher = INITIAL_TEACHERS.find((t) => t.id === user.id);
    initialTeacher?.circleIds.forEach(addCircleId);

    const cachedTeacher = this.getTeachers().find((t) => t.id === user.id);
    cachedTeacher?.circleIds?.forEach(addCircleId);

    INITIAL_CIRCLES.filter((c) => c.teacherId === user.id).forEach((c) => addCircleId(c.id));
    this.getCircles()
      .filter((c) => c.teacherId === user.id)
      .forEach((c) => addCircleId(c.id));

    if (user.circleId) addCircleId(user.circleId);
    if (ordered.length === 0) addCircleId('circle_othman');

    return ordered;
  }

  public async refreshStaticCaches(force = false): Promise<void> {
    const role = this.activeUser?.role;
    if (!role) return;

    const tasks: Promise<void>[] = [
      this.fetchStaticCollectionCached<Circle>({
        colName: 'circles',
        storageKey: STORAGE_KEYS.CIRCLES,
        ttlMs: CIRCLES_CACHE_TTL_MS,
        force,
      }),
    ];

    if (role !== 'student') {
      tasks.push(this.syncDeletedStudentsFromFirestore(force));
    }

    if (role === 'teacher' || role === 'supervisor' || role === 'admin') {
      tasks.push(
        this.fetchStaticCollectionCached<Teacher>({
          colName: 'teachers',
          storageKey: STORAGE_KEYS.TEACHERS,
          ttlMs: TEACHERS_CACHE_TTL_MS,
          force,
        })
      );
    }

    // Students fetch rewards lazily when opening the Store tab (RewardsCatalog);
    // only Supervisor & Admin prefetch rewards in static caches.
    if (role === 'supervisor' || role === 'admin') {
      tasks.push(
        this.fetchStaticCollectionCached<Reward>({
          colName: 'rewards',
          storageKey: STORAGE_KEYS.REWARDS,
          ttlMs: REWARDS_CACHE_TTL_MS,
          force,
        })
      );
    }

    // Manual sync (force=true) refreshes role-relevant data immediately
    if (force) {
      if (role === 'admin') {
        tasks.push(this.refreshStudentsRosterCached(true));
        tasks.push(this.refreshAdminSupportMessages(true));
        tasks.push(this.refreshAuditLogs(true));
        tasks.push(this.refreshErrorLogs(true));
      } else if (role === 'supervisor') {
        tasks.push(this.refreshStudentsRosterCached(true));
        tasks.push(this.refreshLedgerData(true));
        tasks.push(this.refreshSupportInbox(true));
        tasks.push(this.refreshExamNominations(true));
        if (this.allRedemptionsLoaded) {
          tasks.push(this.loadAllRedemptions(true));
        }
      } else {
        tasks.push(this.refreshLedgerData(true));
        tasks.push(this.refreshSupportInbox(true));
        if (role === 'teacher') {
          tasks.push(this.refreshExamNominations(true));
        }
      }
    }

    await Promise.all(tasks);
  }

  public async refreshStudentsRosterCached(force = false): Promise<void> {
    const user = this.activeUser;
    if (!user || (user.role !== 'admin' && user.role !== 'supervisor')) return;
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      try {
        await auth.authStateReady();
      } catch {
        // Ignore auth readiness check failures
      }
    }
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;

    const sessionKeyAtStart = this.activeSessionKey;
    try {
      const meta = this.getStaticCacheMeta();
      const lastFetchedAt = meta.students_roster || 0;
      const hasCached =
        typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.STUDENTS));

      if (!force && hasCached && Date.now() - lastFetchedAt < STUDENTS_CACHE_TTL_MS) {
        this.studentsSnapshotLoaded = true;
        return;
      }

      const existingPromise = this.staticInFlight.get('students_roster');
      if (existingPromise && !force) {
        return existingPromise;
      }

      let fetchPromise: Promise<void> | undefined;
      fetchPromise = (async () => {
        try {
          const snapshot = await getDocs(collection(db, 'students'));
          if (this.activeSessionKey !== sessionKeyAtStart) return;
          if (!snapshot.empty) {
            const deletedIds = getPersistedDeletedStudentIds();
            const list: Student[] = [];
            const healedIds: string[] = [];
            snapshot.forEach((d) => {
              const raw = d.data() as Student;
              const resolvedId = d.id || raw?.id;
              if (!raw || !resolvedId) return;
              if (HARD_DELETED_SEED_STUDENT_SET.has(resolvedId) || inFlightStudentDeletions.has(resolvedId)) {
                return;
              }
              if (deletedIds.has(resolvedId) || deletedDocIds.has(resolvedId)) {
                deletedIds.delete(resolvedId);
                deletedDocIds.delete(resolvedId);
                healedIds.push(resolvedId);
              }
              list.push({ ...raw, id: resolvedId });
            });
            if (healedIds.length > 0) {
              savePersistedDeletedStudentIds(deletedIds);
              void syncDeletedStudentsTombstonesToFirestore(deletedIds, {
                removeIds: healedIds,
                onlyWriteIfChanged: true,
              });
            }
            this.studentsSnapshotLoaded = true;
            saveItem(STORAGE_KEYS.STUDENTS, list);
            const nextMeta = this.getStaticCacheMeta();
            nextMeta.students_roster = Date.now();
            saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);
            this.reconcileStudentAttendance();
            this.recalculateCircleStudentCounts();
            debouncedNotifySubscribers();
          }
        } catch (err: any) {
          console.warn('Students roster cached fetch notice:', err?.message || err);
        } finally {
          if (this.staticInFlight.get('students_roster') === fetchPromise) {
            this.staticInFlight.delete('students_roster');
          }
        }
      })();

      this.staticInFlight.set('students_roster', fetchPromise);
      await fetchPromise;
    } catch (e) {
      console.warn('Students roster refresh error:', e);
    }
  }

  public getLedgerWindowCutoff(): string {
    if (this.activeUser?.role === 'supervisor') {
      return RECORDING_START_DATE;
    }
    const days =
      this.activeUser?.role === 'teacher'
        ? TEACHER_LEDGER_WINDOW_DAYS
        : LEDGER_WINDOW_DAYS;
    return getLedgerWindowCutoffDate(days);
  }

  public isFullLedgerLoaded(): boolean {
    if (this.fullLedgerLoaded) return true;
    const meta = this.getStaticCacheMeta();
    const lastFullAt = meta.full_ledger_synced_at || 0;
    const hasCachedEvals =
      typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.EVALUATIONS));
    if (
      this.activeUser?.role === 'supervisor' &&
      hasCachedEvals &&
      lastFullAt > 0 &&
      (meta.supervisor_full_archive_at || 0) > 0
    ) {
      this.fullLedgerLoaded = true;
      this.fullLedgerLoadedAt = lastFullAt;
      return true;
    }
    if (lastFullAt > 0 && hasCachedEvals && Date.now() - lastFullAt < FULL_LEDGER_TTL_MS) {
      this.fullLedgerLoaded = true;
      this.fullLedgerLoadedAt = lastFullAt;
      return true;
    }
    return false;
  }

  public isStudentFullLedgerLoaded(studentId: string): boolean {
    if (!studentId) return false;
    // Supervisor full-ledger loads evaluations-only (zero bulk transactions reads),
    // so per-student modals still fetch that student's transactions on demand.
    if (this.fullLedgerLoaded && this.activeUser?.role !== 'supervisor') return true;
    if (this.ledgerScope === 'student' && this.scopedStudentId === studentId) {
      return this.evalsSnapshotLoaded && this.txsSnapshotLoaded;
    }
    return this.studentFullLedgerFetchedAt.has(studentId);
  }

  private mergeWindowedEvaluations(
    fetched: EvaluationRecord[],
    cutoff: string,
    inScope?: (e: EvaluationRecord) => boolean
  ): void {
    const existing = loadItem<EvaluationRecord[]>(STORAGE_KEYS.EVALUATIONS, []);
    const byId = new Map<string, EvaluationRecord>();

    const nowMs = Date.now();
    existing.forEach((ev) => {
      if (!ev || !ev.id || deletedDocIds.has(ev.id) || isEvaluationBeforeStart(ev)) return;
      const belongsToScope = inScope ? inScope(ev) : true;
      const d = normalizeRecordDate(ev.date);
      const localSavedAt = recentLocalEvalSaves.get(ev.id) || 0;
      const isRecentlySavedLocally = localSavedAt > 0 && nowMs - localSavedAt < RECENT_LOCAL_EVAL_PROTECT_MS;
      // Preserve out-of-scope docs, older on-demand docs (< cutoff), and very recent local writes still syncing
      if (!belongsToScope || (d && d < cutoff) || isRecentlySavedLocally) {
        byId.set(ev.id, ev);
      }
    });

    fetched.forEach((ev) => {
      if (ev && ev.id && !deletedDocIds.has(ev.id) && !isEvaluationBeforeStart(ev)) {
        const localSavedAt = recentLocalEvalSaves.get(ev.id) || 0;
        const existingLocal = byId.get(ev.id);
        if (
          existingLocal &&
          localSavedAt > 0 &&
          nowMs - localSavedAt < RECENT_LOCAL_EVAL_PROTECT_MS &&
          (existingLocal.timestamp || '') > (ev.timestamp || '')
        ) {
          return;
        }
        byId.set(ev.id, ev);
      }
    });

    saveItem(STORAGE_KEYS.EVALUATIONS, Array.from(byId.values()));
  }

  private mergeWindowedTransactions(
    fetched: PointTransaction[],
    cutoff: string,
    inScope?: (tx: PointTransaction) => boolean
  ): void {
    const existing = loadItem<PointTransaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
    const byId = new Map<string, PointTransaction>();

    existing.forEach((tx) => {
      if (!tx || !tx.id || deletedDocIds.has(tx.id) || isTransactionBeforeStart(tx)) return;
      const belongsToScope = inScope ? inScope(tx) : true;
      const d = normalizeRecordDate(tx.date);
      // Preserve out-of-scope docs and older on-demand docs (< cutoff); drop in-window docs so server deletions are reflected
      if (!belongsToScope || (d && d < cutoff)) {
        byId.set(tx.id, tx);
      }
    });

    fetched.forEach((tx) => {
      if (tx && tx.id && !deletedDocIds.has(tx.id) && !isTransactionBeforeStart(tx)) {
        byId.set(tx.id, tx);
      }
    });

    saveItem(STORAGE_KEYS.TRANSACTIONS, Array.from(byId.values()));
  }

  private mergeRangeEvaluations(
    fetched: EvaluationRecord[],
    startDate: string,
    endDate: string,
    inScope?: (e: EvaluationRecord) => boolean
  ): void {
    const existing = loadItem<EvaluationRecord[]>(STORAGE_KEYS.EVALUATIONS, []);
    const byId = new Map<string, EvaluationRecord>();

    existing.forEach((ev) => {
      if (!ev || !ev.id || deletedDocIds.has(ev.id) || isEvaluationBeforeStart(ev)) return;
      const belongsToScope = inScope ? inScope(ev) : true;
      const d = normalizeRecordDate(ev.date);
      if (!belongsToScope || !d || d < startDate || d > endDate) {
        byId.set(ev.id, ev);
      }
    });

    fetched.forEach((ev) => {
      if (ev && ev.id && !deletedDocIds.has(ev.id) && !isEvaluationBeforeStart(ev)) {
        byId.set(ev.id, ev);
      }
    });

    saveItem(STORAGE_KEYS.EVALUATIONS, Array.from(byId.values()));
  }

  private async fetchTeacherEvaluationsWindowed(
    teacherCircleIds: string[],
    cutoff: string
  ): Promise<{ docs: EvaluationRecord[]; windowed: boolean }> {
    const baseConstraint =
      teacherCircleIds.length > 1
        ? where('circleId', 'in', teacherCircleIds)
        : where('circleId', '==', teacherCircleIds[0]);

    let snap;
    let windowed = true;
    try {
      snap = await getDocs(
        query(collection(db, 'evaluations'), baseConstraint, where('date', '>=', cutoff))
      );
    } catch (err: any) {
      if (isMissingIndexError(err)) {
        console.warn(
          'Teacher evaluations composite index not ready yet; falling back to circle-scoped query:',
          err?.message || err
        );
        windowed = false;
        snap = await getDocs(query(collection(db, 'evaluations'), baseConstraint));
      } else {
        throw err;
      }
    }

    const evalList: EvaluationRecord[] = [];
    snap.forEach((d) => {
      const raw = d.data() as EvaluationRecord;
      const resolvedId = d.id || raw?.id;
      if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
        const rec: EvaluationRecord = { ...raw, id: resolvedId };
        if (!isEvaluationBeforeStart(rec)) evalList.push(rec);
      }
    });
    return { docs: evalList, windowed };
  }

  public async refreshLedgerData(
    force = false,
    options?: { incremental?: boolean }
  ): Promise<void> {
    const user = this.activeUser;
    if (!user || !auth.currentUser || auth.currentUser.isAnonymous) return;

    // Admin dashboard relies on student documents directly; per-student ledgers load on demand via refreshStudentLedger()
    if (user.role === 'admin') {
      return;
    }

    const sessionKeyAtStart = this.activeSessionKey;
    const ttlMs =
      user.role === 'student'
        ? STUDENT_OWN_LEDGER_TTL_MS
        : user.role === 'supervisor'
        ? SUPERVISOR_LEDGER_TTL_MS
        : STAFF_LEDGER_TTL_MS;

    try {
      const meta = this.getStaticCacheMeta();
      const lastFetchedAt = meta.ledger_synced_at || 0;
      const lastFullAt = meta.full_ledger_synced_at || 0;
      const lastArchiveAt = meta.supervisor_full_archive_at || 0;
      const hasCachedEvals =
        typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.EVALUATIONS));
      const hasCachedTxs =
        typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.TRANSACTIONS));

      const supervisorHasArchive =
        hasCachedEvals &&
        lastFullAt > 0 &&
        lastArchiveAt > 0 &&
        Date.now() - lastArchiveAt < SUPERVISOR_FULL_ARCHIVE_MAX_AGE_MS;

      const hasRequiredCache =
        user.role === 'teacher'
          ? hasCachedEvals
          : user.role === 'supervisor'
          ? supervisorHasArchive
          : hasCachedEvals && hasCachedTxs;

      if (!force && hasRequiredCache && Date.now() - lastFetchedAt < ttlMs) {
        this.evalsSnapshotLoaded = true;
        this.txsSnapshotLoaded = true;
        if (
          user.role === 'supervisor' ||
          (lastFullAt > 0 && Date.now() - lastFullAt < FULL_LEDGER_TTL_MS)
        ) {
          this.fullLedgerLoaded = true;
          this.fullLedgerLoadedAt = lastFullAt;
        }
        return;
      }

      const existingPromise = this.staticInFlight.get('ledger_data');
      if (existingPromise && !force) {
        return existingPromise;
      }

      const cutoff = getLedgerWindowCutoffDate(
        user.role === 'teacher' ? TEACHER_LEDGER_WINDOW_DAYS : LEDGER_WINDOW_DAYS
      );

      let fetchPromise: Promise<void> | undefined;
      fetchPromise = (async () => {
        try {
          let supervisorDidFullArchive = false;
          let teacherSeededWindow = false;
          if (user.role === 'student') {
            const studentId = user.studentId || user.id;
            let evalWindowed = true;
            let txWindowed = true;

            const studentAtStart = this.getStudentById(studentId);
            const sigAtStart = studentAtStart ? buildStudentSyncSig(studentAtStart) : null;
            const prevSig =
              typeof localStorage !== 'undefined'
                ? localStorage.getItem(STORAGE_KEYS.STUDENT_SYNC_SIG)
                : null;
            const prevSigPoints = parsePointsFromStudentSyncSig(prevSig, studentId);

            // Allow 7-day incremental delta only when we have a verified prior baseline and this is not a manual full-window sync
            const allowIncremental = options?.incremental === true || !force;
            let studentCutoff = cutoff;
            let usedIncremental = false;
            if (
              allowIncremental &&
              hasCachedEvals &&
              hasCachedTxs &&
              lastFetchedAt > 0 &&
              prevSigPoints !== null
            ) {
              const baseRefMs = Math.min(lastFetchedAt, Date.now());
              const overlapDate = new Date(baseRefMs);
              overlapDate.setDate(overlapDate.getDate() - STUDENT_INCREMENTAL_OVERLAP_DAYS);
              const candidateCutoff = formatISODate(overlapDate);
              if (candidateCutoff > studentCutoff) {
                studentCutoff = candidateCutoff;
                usedIncremental = true;
              }
            }

            const computeWindowSignedSum = (windowStart: string): number => {
              const wEvals = loadItem<EvaluationRecord[]>(STORAGE_KEYS.EVALUATIONS, []).filter((e) => {
                if (!e || e.studentId !== studentId || isEvaluationBeforeStart(e)) return false;
                const d = normalizeRecordDate(e.date);
                return Boolean(d && d >= windowStart);
              });
              const wTxs = loadItem<PointTransaction[]>(STORAGE_KEYS.TRANSACTIONS, []).filter((tx) => {
                if (!tx || tx.studentId !== studentId || isTransactionBeforeStart(tx)) return false;
                const d = normalizeRecordDate(tx.date);
                return Boolean(d && d >= windowStart);
              });
              return groupTransactionsByDay(wTxs, wEvals).reduce((sum, g) => sum + g.totalPoints, 0);
            };

            const oldWindowSum = usedIncremental ? computeWindowSignedSum(studentCutoff) : 0;

            const [evalSnap, txSnap] = await Promise.all([
              getDocs(
                query(
                  collection(db, 'evaluations'),
                  where('studentId', '==', studentId),
                  where('date', '>=', studentCutoff)
                )
              ).catch((err: any) => {
                if (isMissingIndexError(err)) {
                  evalWindowed = false;
                  return getDocs(
                    query(collection(db, 'evaluations'), where('studentId', '==', studentId))
                  );
                }
                throw err;
              }),
              getDocs(
                query(
                  collection(db, 'transactions'),
                  where('studentId', '==', studentId),
                  where('date', '>=', studentCutoff)
                )
              ).catch((err: any) => {
                if (isMissingIndexError(err)) {
                  txWindowed = false;
                  return getDocs(
                    query(collection(db, 'transactions'), where('studentId', '==', studentId))
                  );
                }
                throw err;
              }),
            ]);
            if (
              this.activeSessionKey !== sessionKeyAtStart ||
              this.staticInFlight.get('ledger_data') !== fetchPromise
            ) {
              return;
            }

            const evalList: EvaluationRecord[] = [];
            evalSnap.forEach((d) => {
              const raw = d.data() as EvaluationRecord;
              const resolvedId = d.id || raw?.id;
              if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
                const rec: EvaluationRecord = { ...raw, id: resolvedId };
                if (!isEvaluationBeforeStart(rec)) evalList.push(rec);
              }
            });

            const txList: PointTransaction[] = [];
            txSnap.forEach((d) => {
              const raw = d.data() as PointTransaction;
              const resolvedId = d.id || raw?.id;
              if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
                const tx: PointTransaction = { ...raw, id: resolvedId };
                if (!isTransactionBeforeStart(tx)) txList.push(tx);
              }
            });

            if (evalWindowed) {
              this.mergeWindowedEvaluations(evalList, studentCutoff, (e) => e.studentId === studentId);
            } else {
              saveItem(STORAGE_KEYS.EVALUATIONS, evalList);
            }
            if (txWindowed) {
              this.mergeWindowedTransactions(txList, studentCutoff, (tx) => tx.studentId === studentId);
            } else {
              saveItem(STORAGE_KEYS.TRANSACTIONS, txList);
            }

            // Self-healing delta check: if an older record (> 7 days) was edited/deleted or points were reset,
            // the 7-day window delta won't match currentPoints change — auto-reconcile the full student ledger once.
            if (usedIncremental && evalWindowed && txWindowed && studentAtStart && prevSigPoints !== null) {
              const newWindowSum = computeWindowSignedSum(studentCutoff);
              const expectedDelta = (studentAtStart.currentPoints ?? 0) - prevSigPoints;
              const actualWindowDelta = newWindowSum - oldWindowSum;
              const hasCachedOlderLedger =
                (studentAtStart.currentPoints ?? 0) === 0 &&
                (loadItem<EvaluationRecord[]>(STORAGE_KEYS.EVALUATIONS, []).some((e) => {
                  const d = normalizeRecordDate(e?.date);
                  return e?.studentId === studentId && Boolean(d && d < studentCutoff);
                }) ||
                  loadItem<PointTransaction[]>(STORAGE_KEYS.TRANSACTIONS, []).some((tx) => {
                    const d = normalizeRecordDate(tx?.date);
                    return tx?.studentId === studentId && Boolean(d && d < studentCutoff);
                  }));

              if (expectedDelta !== actualWindowDelta || hasCachedOlderLedger) {
                const [fullEvalSnap, fullTxSnap] = await Promise.all([
                  getDocs(query(collection(db, 'evaluations'), where('studentId', '==', studentId))),
                  getDocs(query(collection(db, 'transactions'), where('studentId', '==', studentId))),
                ]);
                if (
                  this.activeSessionKey !== sessionKeyAtStart ||
                  this.staticInFlight.get('ledger_data') !== fetchPromise
                ) {
                  return;
                }
                const fullEvals: EvaluationRecord[] = [];
                fullEvalSnap.forEach((d) => {
                  const raw = d.data() as EvaluationRecord;
                  const resolvedId = d.id || raw?.id;
                  if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
                    const rec: EvaluationRecord = { ...raw, id: resolvedId };
                    if (!isEvaluationBeforeStart(rec)) fullEvals.push(rec);
                  }
                });
                const fullTxs: PointTransaction[] = [];
                fullTxSnap.forEach((d) => {
                  const raw = d.data() as PointTransaction;
                  const resolvedId = d.id || raw?.id;
                  if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
                    const tx: PointTransaction = { ...raw, id: resolvedId };
                    if (!isTransactionBeforeStart(tx)) fullTxs.push(tx);
                  }
                });
                saveItem(STORAGE_KEYS.EVALUATIONS, fullEvals);
                saveItem(STORAGE_KEYS.TRANSACTIONS, fullTxs);
                evalWindowed = false;
                txWindowed = false;
              }
            }

            this.evalsSnapshotLoaded = true;
            this.txsSnapshotLoaded = true;
            if (typeof localStorage !== 'undefined' && sigAtStart) {
              localStorage.setItem(STORAGE_KEYS.STUDENT_SYNC_SIG, sigAtStart);
            }
            if (!evalWindowed && !txWindowed) {
              this.fullLedgerLoaded = true;
              this.fullLedgerLoadedAt = Date.now();
              const fullMeta = this.getStaticCacheMeta();
              fullMeta.full_ledger_synced_at = this.fullLedgerLoadedAt;
              saveItem(STORAGE_KEYS.STATIC_CACHE_META, fullMeta);
            }
          } else if (user.role === 'teacher') {
            // Teachers: initial 14-day circle evaluations window, then 5-day incremental sync (zero transaction reads)
            const teacherCircleIds = this.getTeacherCircleIds(user).slice(0, 10);
            const teacherCircleSet = new Set(teacherCircleIds);

            const allowIncremental = options?.incremental === true || !force;
            let teacherCutoff = cutoff;
            if (
              allowIncremental &&
              hasCachedEvals &&
              (meta.teacher_window_seeded_at || 0) > 0 &&
              lastFetchedAt > 0
            ) {
              const baseRefMs = Math.min(lastFetchedAt, Date.now());
              const overlapDate = new Date(baseRefMs);
              overlapDate.setDate(overlapDate.getDate() - TEACHER_INCREMENTAL_OVERLAP_DAYS);
              const candidateCutoff = formatISODate(overlapDate);
              if (candidateCutoff > teacherCutoff) {
                teacherCutoff = candidateCutoff;
              }
            } else {
              teacherSeededWindow = true;
            }

            const evalResult = await this.fetchTeacherEvaluationsWindowed(teacherCircleIds, teacherCutoff);
            if (
              this.activeSessionKey !== sessionKeyAtStart ||
              this.staticInFlight.get('ledger_data') !== fetchPromise
            ) {
              return;
            }

            if (evalResult.windowed) {
              this.mergeWindowedEvaluations(evalResult.docs, teacherCutoff, (e) =>
                teacherCircleSet.has(normalizeCircleId(e.circleId || ''))
              );
            } else {
              saveItem(STORAGE_KEYS.EVALUATIONS, evalResult.docs);
            }
            this.evalsSnapshotLoaded = true;
            this.txsSnapshotLoaded = true;
          } else {
            // Supervisor incremental sync:
            // - First load on device (or once every 7 days): full evaluations from RECORDING_START_DATE (zero transactions reads).
            // - Subsequent refreshes: fetch only from (lastSyncedAt - 5 days) and merge into the cached full archive.
            let queryStartDate = RECORDING_START_DATE;
            let isIncremental = false;

            if (supervisorHasArchive) {
              const baseRefMs = Math.min(lastFetchedAt || lastFullAt, Date.now());
              const overlapDate = new Date(baseRefMs);
              overlapDate.setDate(overlapDate.getDate() - SUPERVISOR_INCREMENTAL_OVERLAP_DAYS);
              const candidateCutoff = formatISODate(overlapDate);
              if (candidateCutoff > RECORDING_START_DATE) {
                queryStartDate = candidateCutoff;
                isIncremental = true;
              }
            }

            const evalSnap = await getDocs(
              query(collection(db, 'evaluations'), where('date', '>=', queryStartDate))
            );
            if (this.activeSessionKey !== sessionKeyAtStart) return;

            const evalList: EvaluationRecord[] = [];
            evalSnap.forEach((d) => {
              const raw = d.data() as EvaluationRecord;
              const resolvedId = d.id || raw?.id;
              if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
                const rec: EvaluationRecord = { ...raw, id: resolvedId };
                if (!isEvaluationBeforeStart(rec)) evalList.push(rec);
              }
            });

            if (isIncremental) {
              this.mergeWindowedEvaluations(evalList, queryStartDate);
            } else {
              saveItem(STORAGE_KEYS.EVALUATIONS, evalList);
              supervisorDidFullArchive = true;
            }
            this.evalsSnapshotLoaded = true;
            this.txsSnapshotLoaded = true;
            this.fullLedgerLoaded = true;
            this.fullLedgerLoadedAt = Date.now();
          }

          const now = Date.now();
          const nextMeta = this.getStaticCacheMeta();
          nextMeta.ledger_synced_at = now;
          if (user.role === 'teacher' && teacherSeededWindow) {
            nextMeta.teacher_window_seeded_at = now;
          }
          if (user.role === 'supervisor') {
            nextMeta.full_ledger_synced_at = now;
            if (supervisorDidFullArchive) {
              nextMeta.supervisor_full_archive_at = now;
            }
          }
          saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);

          this.reconcileStudentPointsFromTransactions();
          this.reconcileStudentAttendance();
          debouncedNotifySubscribers();
        } catch (err: any) {
          console.warn('Ledger cached fetch notice:', err?.message || err);
        } finally {
          if (this.staticInFlight.get('ledger_data') === fetchPromise) {
            this.staticInFlight.delete('ledger_data');
          }
        }
      })();

      this.staticInFlight.set('ledger_data', fetchPromise);
      await fetchPromise;
    } catch (e) {
      console.warn('Ledger refresh error:', e);
    }
  }

  public async loadFullLedgerHistory(force = false): Promise<void> {
    const user = this.activeUser;
    if (!user || !auth.currentUser || auth.currentUser.isAnonymous) return;

    const meta = this.getStaticCacheMeta();
    const persistedFullAt = meta.full_ledger_synced_at || 0;
    const effectiveFullAt = Math.max(this.fullLedgerLoadedAt, persistedFullAt);
    const hasCachedEvals =
      typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.EVALUATIONS));
    const hasCachedTxs =
      typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.TRANSACTIONS));

    if (
      !force &&
      effectiveFullAt > 0 &&
      hasCachedEvals &&
      (user.role === 'teacher' || user.role === 'supervisor' || hasCachedTxs) &&
      Date.now() - effectiveFullAt < FULL_LEDGER_TTL_MS
    ) {
      this.fullLedgerLoaded = true;
      this.fullLedgerLoadedAt = effectiveFullAt;
      return;
    }

    const existingPromise = this.staticInFlight.get('full_ledger_history');
    if (existingPromise && !force) {
      return existingPromise;
    }

    const sessionKeyAtStart = this.activeSessionKey;
    let fetchPromise: Promise<void> | undefined;
    fetchPromise = (async () => {
      try {
        if (user.role === 'student') {
          const studentId = user.studentId || user.id;
          const [evalSnap, txSnap] = await Promise.all([
            getDocs(query(collection(db, 'evaluations'), where('studentId', '==', studentId))),
            getDocs(query(collection(db, 'transactions'), where('studentId', '==', studentId))),
          ]);
          if (this.activeSessionKey !== sessionKeyAtStart) return;

          const evalList: EvaluationRecord[] = [];
          evalSnap.forEach((d) => {
            const raw = d.data() as EvaluationRecord;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              const rec: EvaluationRecord = { ...raw, id: resolvedId };
              if (!isEvaluationBeforeStart(rec)) evalList.push(rec);
            }
          });

          const txList: PointTransaction[] = [];
          txSnap.forEach((d) => {
            const raw = d.data() as PointTransaction;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              const tx: PointTransaction = { ...raw, id: resolvedId };
              if (!isTransactionBeforeStart(tx)) txList.push(tx);
            }
          });

          saveItem(STORAGE_KEYS.EVALUATIONS, evalList);
          saveItem(STORAGE_KEYS.TRANSACTIONS, txList);
          this.evalsSnapshotLoaded = true;
          this.txsSnapshotLoaded = true;
          if (typeof localStorage !== 'undefined') {
            const localStudent = this.getStudentById(studentId);
            if (localStudent) {
              localStorage.setItem(STORAGE_KEYS.STUDENT_SYNC_SIG, buildStudentSyncSig(localStudent));
            }
          }
        } else if (user.role === 'teacher') {
          const teacherCircleIds = this.getTeacherCircleIds(user).slice(0, 10);
          const evalsQuery =
            teacherCircleIds.length > 1
              ? query(collection(db, 'evaluations'), where('circleId', 'in', teacherCircleIds))
              : query(collection(db, 'evaluations'), where('circleId', '==', teacherCircleIds[0]));

          const evalSnap = await getDocs(evalsQuery);
          if (this.activeSessionKey !== sessionKeyAtStart) return;

          const evalList: EvaluationRecord[] = [];
          evalSnap.forEach((d) => {
            const raw = d.data() as EvaluationRecord;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              const rec: EvaluationRecord = { ...raw, id: resolvedId };
              if (!isEvaluationBeforeStart(rec)) evalList.push(rec);
            }
          });
          saveItem(STORAGE_KEYS.EVALUATIONS, evalList);
          this.evalsSnapshotLoaded = true;
          this.txsSnapshotLoaded = true;
        } else if (user.role === 'supervisor') {
          // Supervisor stats, ranking & CSV export only require full evaluations from RECORDING_START_DATE; per-student transactions load on demand
          const evalSnap = await getDocs(
            query(collection(db, 'evaluations'), where('date', '>=', RECORDING_START_DATE))
          );
          if (this.activeSessionKey !== sessionKeyAtStart) return;

          const evalList: EvaluationRecord[] = [];
          evalSnap.forEach((d) => {
            const raw = d.data() as EvaluationRecord;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              const rec: EvaluationRecord = { ...raw, id: resolvedId };
              if (!isEvaluationBeforeStart(rec)) evalList.push(rec);
            }
          });

          saveItem(STORAGE_KEYS.EVALUATIONS, evalList);
          this.evalsSnapshotLoaded = true;
          this.txsSnapshotLoaded = true;
        } else {
          const [evalSnap, txSnap] = await Promise.all([
            getDocs(collection(db, 'evaluations')),
            getDocs(collection(db, 'transactions')),
          ]);
          if (this.activeSessionKey !== sessionKeyAtStart) return;

          const evalList: EvaluationRecord[] = [];
          evalSnap.forEach((d) => {
            const raw = d.data() as EvaluationRecord;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              const rec: EvaluationRecord = { ...raw, id: resolvedId };
              if (!isEvaluationBeforeStart(rec)) evalList.push(rec);
            }
          });

          const txList: PointTransaction[] = [];
          txSnap.forEach((d) => {
            const raw = d.data() as PointTransaction;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              const tx: PointTransaction = { ...raw, id: resolvedId };
              if (!isTransactionBeforeStart(tx)) txList.push(tx);
            }
          });

          saveItem(STORAGE_KEYS.EVALUATIONS, evalList);
          saveItem(STORAGE_KEYS.TRANSACTIONS, txList);
          this.evalsSnapshotLoaded = true;
          this.txsSnapshotLoaded = true;
        }

        const now = Date.now();
        this.fullLedgerLoaded = true;
        this.fullLedgerLoadedAt = now;
        const nextMeta = this.getStaticCacheMeta();
        nextMeta.ledger_synced_at = now;
        nextMeta.full_ledger_synced_at = now;
        if (user.role === 'supervisor') {
          nextMeta.supervisor_full_archive_at = now;
        }
        saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);

        this.reconcileStudentPointsFromTransactions();
        this.reconcileStudentAttendance();
        debouncedNotifySubscribers();
      } catch (err: any) {
        console.warn('Full ledger on-demand fetch notice:', err?.message || err);
      } finally {
        if (this.staticInFlight.get('full_ledger_history') === fetchPromise) {
          this.staticInFlight.delete('full_ledger_history');
        }
      }
    })();

    this.staticInFlight.set('full_ledger_history', fetchPromise);
    await fetchPromise;
  }

  public async loadEvaluationsForDateRange(startDate: string, endDate: string): Promise<void> {
    const user = this.activeUser;
    if (!user || !auth.currentUser || auth.currentUser.isAnonymous) return;
    if (!startDate || !endDate) return;
    if (user.role === 'student' || this.fullLedgerLoaded) return;

    const rangeKey = `${user.role}:${startDate}..${endDate}`;
    if (this.loadedEvalRanges.has(rangeKey)) return;

    const flightKey = `eval_range:${rangeKey}`;
    const existing = this.staticInFlight.get(flightKey);
    if (existing) return existing;

    const sessionKeyAtStart = this.activeSessionKey;
    let fetchPromise: Promise<void> | undefined;
    fetchPromise = (async () => {
      try {
        if (user.role === 'teacher') {
          const teacherCircleIds = this.getTeacherCircleIds(user).slice(0, 10);
          const teacherCircleSet = new Set(teacherCircleIds);
          const baseConstraint =
            teacherCircleIds.length > 1
              ? where('circleId', 'in', teacherCircleIds)
              : where('circleId', '==', teacherCircleIds[0]);

          let snap;
          let ranged = true;
          try {
            snap = await getDocs(
              query(
                collection(db, 'evaluations'),
                baseConstraint,
                where('date', '>=', startDate),
                where('date', '<=', endDate)
              )
            );
          } catch (err: any) {
            if (isMissingIndexError(err)) {
              console.warn(
                'Teacher evaluations range index not ready yet; falling back to circle-scoped query:',
                err?.message || err
              );
              ranged = false;
              snap = await getDocs(query(collection(db, 'evaluations'), baseConstraint));
            } else {
              throw err;
            }
          }
          if (this.activeSessionKey !== sessionKeyAtStart) return;

          const fetched: EvaluationRecord[] = [];
          snap.forEach((d) => {
            const raw = d.data() as EvaluationRecord;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              const rec: EvaluationRecord = { ...raw, id: resolvedId };
              if (!isEvaluationBeforeStart(rec)) fetched.push(rec);
            }
          });

          if (ranged) {
            this.mergeRangeEvaluations(fetched, startDate, endDate, (e) =>
              teacherCircleSet.has(normalizeCircleId(e.circleId || ''))
            );
          } else {
            saveItem(STORAGE_KEYS.EVALUATIONS, fetched);
          }
          this.loadedEvalRanges.add(rangeKey);
          debouncedNotifySubscribers();
          return;
        }

        // Supervisor or Admin: single-field range query on date (uses automatic Firestore index)
        const snap = await getDocs(
          query(
            collection(db, 'evaluations'),
            where('date', '>=', startDate),
            where('date', '<=', endDate)
          )
        );
        if (this.activeSessionKey !== sessionKeyAtStart) return;

        const fetched: EvaluationRecord[] = [];
        snap.forEach((d) => {
          const raw = d.data() as EvaluationRecord;
          const resolvedId = d.id || raw?.id;
          if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
            const rec: EvaluationRecord = { ...raw, id: resolvedId };
            if (!isEvaluationBeforeStart(rec)) fetched.push(rec);
          }
        });

        this.mergeRangeEvaluations(fetched, startDate, endDate);
        this.loadedEvalRanges.add(rangeKey);
        debouncedNotifySubscribers();
      } catch (err: any) {
        console.warn('Date range evaluations fetch notice:', err?.message || err);
      } finally {
        if (this.staticInFlight.get(flightKey) === fetchPromise) {
          this.staticInFlight.delete(flightKey);
        }
      }
    })();

    this.staticInFlight.set(flightKey, fetchPromise);
    await fetchPromise;
  }

  public async refreshAdminSupportMessages(force = false): Promise<void> {
    if (this.activeUser?.role !== 'admin') return;
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      try {
        await auth.authStateReady();
      } catch {
        // Ignore auth readiness check failures
      }
    }
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;

    try {
      const meta = this.getStaticCacheMeta();
      const lastFetchedAt = meta.admin_support_messages || 0;
      const hasCached =
        typeof localStorage !== 'undefined' &&
        Boolean(localStorage.getItem(STORAGE_KEYS.SUPPORT_MESSAGES));

      if (!force && hasCached && Date.now() - lastFetchedAt < ADMIN_SUPPORT_MESSAGES_TTL_MS) {
        return;
      }

      const existingPromise = this.staticInFlight.get('admin_support_messages');
      if (existingPromise && !force) {
        return existingPromise;
      }

      const sessionKeyAtStart = this.activeSessionKey;
      let fetchPromise: Promise<void> | undefined;
      fetchPromise = (async () => {
        try {
          const [msgSnap, readSnap] = await Promise.all([
            getDocs(
              query(collection(db, 'support_messages'), orderBy('createdAt', 'desc'), limit(60))
            ),
            getDocs(query(collection(db, 'support_message_reads'), limit(120))),
          ]);
          if (this.activeSessionKey !== sessionKeyAtStart) return;

          const mergedMessages = new Map<string, SupportMessage>();
          msgSnap.forEach((d) => {
            const raw = d.data() as SupportMessage;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              mergedMessages.set(resolvedId, { ...raw, id: resolvedId });
            }
          });
          const mergedReads = new Map<string, SupportMessageRead>();
          readSnap.forEach((d) => {
            const raw = d.data() as SupportMessageRead;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              mergedReads.set(resolvedId, { ...raw, id: resolvedId });
            }
          });

          saveItem(STORAGE_KEYS.SUPPORT_MESSAGES, Array.from(mergedMessages.values()));
          saveItem(STORAGE_KEYS.SUPPORT_MESSAGE_READS, Array.from(mergedReads.values()));
          const nextMeta = this.getStaticCacheMeta();
          nextMeta.admin_support_messages = Date.now();
          saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);
          debouncedNotifySubscribers();
        } catch (err: any) {
          console.warn('Admin support messages fetch notice:', err?.message || err);
        } finally {
          if (this.staticInFlight.get('admin_support_messages') === fetchPromise) {
            this.staticInFlight.delete('admin_support_messages');
          }
        }
      })();

      this.staticInFlight.set('admin_support_messages', fetchPromise);
      await fetchPromise;
    } catch (e) {
      console.warn('Admin support messages refresh error:', e);
    }
  }

  public async refreshSupportInbox(
    force = false,
    ttlMs: number = SUPPORT_INBOX_CACHE_TTL_MS
  ): Promise<void> {
    const user = this.activeUser;
    if (!user || user.role === 'admin') return;
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;

    try {
      const meta = this.getStaticCacheMeta();
      const lastFetchedAt = meta.support_inbox || 0;
      const hasCached =
        typeof localStorage !== 'undefined' &&
        Boolean(localStorage.getItem(STORAGE_KEYS.SUPPORT_MESSAGES)) &&
        Boolean(localStorage.getItem(STORAGE_KEYS.SUPPORT_TICKETS));

      if (!force && hasCached && Date.now() - lastFetchedAt < ttlMs) {
        return;
      }

      const existingPromise = this.staticInFlight.get('support_inbox');
      if (existingPromise && !force) {
        return existingPromise;
      }

      const getCanonicalMessageUserId = (u: User): string => {
        if (u.role === 'student') {
          return u.studentId || u.id.replace(/^user_/, '');
        }
        return u.id;
      };

      const fbUid = auth.currentUser.uid;
      const canonicalId = getCanonicalMessageUserId(user);

      const targetKeys = Array.from(
        new Set(
          [
            'all',
            user.role === 'student'
              ? 'role:student'
              : user.role === 'teacher'
              ? 'role:teacher'
              : user.role === 'supervisor'
              ? 'role:supervisor'
              : '',
            fbUid ? `user:${fbUid}` : '',
            canonicalId ? `user:${canonicalId}` : '',
          ].filter(Boolean)
        )
      ).slice(0, 10);

      const readUserIds = Array.from(new Set([fbUid, canonicalId].filter(Boolean)));

      const senderIds = Array.from(
        new Set(
          [
            user.id,
            user.studentId || '',
            user.studentId ? `user_${user.studentId}` : '',
          ].filter(Boolean)
        )
      ).slice(0, 10);

      const fetchPromise = (async () => {
        try {
          const mergedMessages = new Map<string, SupportMessage>();
          const mergedReads = new Map<string, SupportMessageRead>();
          const mergedTickets = new Map<string, SupportTicket>();

          const ticketsTask = (async () => {
            try {
              const ticketsQuery =
                user.role === 'supervisor'
                  ? query(
                      collection(db, 'support_tickets'),
                      where('senderRole', '==', 'supervisor'),
                      limit(40)
                    )
                  : senderIds.length > 1
                  ? query(
                      collection(db, 'support_tickets'),
                      where('senderId', 'in', senderIds),
                      limit(40)
                    )
                  : senderIds.length === 1
                  ? query(
                      collection(db, 'support_tickets'),
                      where('senderId', '==', senderIds[0]),
                      limit(40)
                    )
                  : null;
              if (!ticketsQuery) return;
              const snap = await getDocs(ticketsQuery);
              snap.forEach((d) => {
                const ticket = d.data() as SupportTicket;
                if (ticket && ticket.id && !deletedDocIds.has(ticket.id)) {
                  mergedTickets.set(ticket.id, ticket);
                }
              });
            } catch (err: any) {
              console.warn('Support tickets fetch notice:', err?.message || err);
            }
          })();

          const messagesTask = (async () => {
            if (targetKeys.length === 0) return;
            try {
              const snap = await getDocs(
                query(
                  collection(db, 'support_messages'),
                  where('targetKeys', 'array-contains-any', targetKeys),
                  limit(40)
                )
              );
              snap.forEach((d) => {
                const msg = d.data() as SupportMessage;
                if (msg && msg.id && !deletedDocIds.has(msg.id)) {
                  mergedMessages.set(msg.id, msg);
                }
              });
            } catch (err: any) {
              // Graceful fallback for any legacy account whose extra key needs per-key rule evaluation
              console.warn('Support messages consolidated query fallback:', err?.message || err);
              await Promise.all(
                targetKeys.map(async (targetKey) => {
                  try {
                    const snap = await getDocs(
                      query(
                        collection(db, 'support_messages'),
                        where('targetKeys', 'array-contains', targetKey),
                        limit(25)
                      )
                    );
                    snap.forEach((d) => {
                      const msg = d.data() as SupportMessage;
                      if (msg && msg.id && !deletedDocIds.has(msg.id)) {
                        mergedMessages.set(msg.id, msg);
                      }
                    });
                  } catch (innerErr: any) {
                    console.warn(`Support messages fetch notice (${targetKey}):`, innerErr?.message || innerErr);
                  }
                })
              );
            }
          })();

          const readsTask = (async () => {
            if (readUserIds.length === 0) return;
            try {
              const readsQuery =
                readUserIds.length > 1
                  ? query(
                      collection(db, 'support_message_reads'),
                      where('userId', 'in', readUserIds),
                      limit(60)
                    )
                  : query(
                      collection(db, 'support_message_reads'),
                      where('userId', '==', readUserIds[0]),
                      limit(60)
                    );
              const snap = await getDocs(readsQuery);
              snap.forEach((d) => {
                const rec = d.data() as SupportMessageRead;
                if (rec && rec.id && !deletedDocIds.has(rec.id)) {
                  mergedReads.set(rec.id, rec);
                }
              });
            } catch (err: any) {
              console.warn('Support reads fetch notice:', err?.message || err);
            }
          })();

          await Promise.all([ticketsTask, messagesTask, readsTask]);

          if (this.activeUser?.id === user.id) {
            saveItem(STORAGE_KEYS.SUPPORT_TICKETS, Array.from(mergedTickets.values()));
            saveItem(STORAGE_KEYS.SUPPORT_MESSAGES, Array.from(mergedMessages.values()));
            saveItem(STORAGE_KEYS.SUPPORT_MESSAGE_READS, Array.from(mergedReads.values()));
            const nextMeta = this.getStaticCacheMeta();
            nextMeta.support_inbox = Date.now();
            saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);
            debouncedNotifySubscribers();
          }
        } finally {
          this.staticInFlight.delete('support_inbox');
        }
      })();

      this.staticInFlight.set('support_inbox', fetchPromise);
      await fetchPromise;
    } catch (e) {
      console.warn('Support inbox refresh error:', e);
    }
  }

  public async refreshStudentLedger(studentId: string, force = false): Promise<void> {
    if (!studentId || !this.activeUser) return;
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;
    if (
      this.activeUser.role !== 'admin' &&
      this.activeUser.role !== 'supervisor' &&
      this.activeUser.role !== 'teacher'
    ) {
      return;
    }

    const lastStudentFullAt = this.studentFullLedgerFetchedAt.get(studentId) || 0;
    // Supervisor and teacher full-ledger loads only cover evaluations (not transactions),
    // so never skip per-student ledger fetches based on fullLedgerLoadedAt for those roles.
    const lastFullAllAt =
      this.fullLedgerLoaded &&
      this.activeUser.role !== 'supervisor' &&
      this.activeUser.role !== 'teacher'
        ? this.fullLedgerLoadedAt
        : 0;
    const lastFetched = Math.max(lastStudentFullAt, lastFullAllAt);
    if (!force && lastFetched > 0 && Date.now() - lastFetched < STUDENT_LEDGER_CACHE_TTL_MS) {
      return;
    }

    const flightKey = `student_ledger:${studentId}`;
    const existing = this.staticInFlight.get(flightKey);
    if (existing && !force) {
      return existing;
    }

    const fetchPromise = (async () => {
      try {
        const [studentDocSnap, txSnap, evalSnap] = await Promise.all([
          getDoc(doc(db, 'students', studentId)),
          getDocs(query(collection(db, 'transactions'), where('studentId', '==', studentId))),
          getDocs(query(collection(db, 'evaluations'), where('studentId', '==', studentId))),
        ]);

        // Refresh the single student doc (1 read) so authoritative currentPoints always matches the fetched ledger
        if (studentDocSnap.exists()) {
          const rawStudent = studentDocSnap.data() as Student;
          const resolvedStudentId = studentDocSnap.id || rawStudent?.id;
          if (rawStudent && resolvedStudentId && !deletedDocIds.has(resolvedStudentId)) {
            const freshStudent: Student = { ...rawStudent, id: resolvedStudentId };
            const currentStudents = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS);
            const sIdx = currentStudents.findIndex((st) => st.id === resolvedStudentId);
            if (sIdx >= 0) {
              currentStudents[sIdx] = freshStudent;
            } else {
              currentStudents.push(freshStudent);
            }
            saveItem(STORAGE_KEYS.STUDENTS, currentStudents);
          }
        }

        const fetchedTxs: PointTransaction[] = [];
        txSnap.forEach((d) => {
          const raw = d.data() as PointTransaction;
          const resolvedId = d.id || raw?.id;
          if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
            const tx: PointTransaction = { ...raw, id: resolvedId };
            if (!isTransactionBeforeStart(tx)) {
              fetchedTxs.push(tx);
            }
          }
        });
        const existingOtherTxs = loadItem<PointTransaction[]>(
          STORAGE_KEYS.TRANSACTIONS,
          INITIAL_TRANSACTIONS
        ).filter((t) => t.studentId !== studentId && !isTransactionBeforeStart(t));
        saveItem(STORAGE_KEYS.TRANSACTIONS, [...fetchedTxs, ...existingOtherTxs]);

        const fetchedEvals: EvaluationRecord[] = [];
        evalSnap.forEach((d) => {
          const raw = d.data() as EvaluationRecord;
          const resolvedId = d.id || raw?.id;
          if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
            const ev: EvaluationRecord = { ...raw, id: resolvedId };
            if (!isEvaluationBeforeStart(ev)) {
              fetchedEvals.push(ev);
            }
          }
        });
        const existingOtherEvals = loadItem<EvaluationRecord[]>(
          STORAGE_KEYS.EVALUATIONS,
          INITIAL_EVALUATIONS
        ).filter((e) => e.studentId !== studentId && !isEvaluationBeforeStart(e));
        saveItem(STORAGE_KEYS.EVALUATIONS, [...fetchedEvals, ...existingOtherEvals]);

        const now = Date.now();
        this.studentLedgerFetchedAt.set(studentId, now);
        this.studentFullLedgerFetchedAt.set(studentId, now);
        this.reconcileStudentPointsFromTransactions();
        this.reconcileStudentAttendance();
        debouncedNotifySubscribers();
      } catch (err: any) {
        console.warn('Student ledger fetch notice:', err?.message || err);
      } finally {
        this.staticInFlight.delete(flightKey);
      }
    })();

    this.staticInFlight.set(flightKey, fetchPromise);
    await fetchPromise;
  }

  public async refreshAuditLogs(force = false): Promise<void> {
    if (this.activeUser?.role !== 'admin') return;
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      try {
        await auth.authStateReady();
      } catch {
        // Ignore auth readiness check failures
      }
    }
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;
    try {
      const meta = this.getStaticCacheMeta();
      const lastFetchedAt = meta.audit_logs || 0;
      const hasCached =
        typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.AUDIT_LOGS));

      if (!force && hasCached && Date.now() - lastFetchedAt < AUDIT_LOGS_CACHE_TTL_MS) {
        this.auditLogsHasMore = this.getAuditLogs().length >= AUDIT_LOGS_PAGE_SIZE;
        return;
      }

      const existingPromise = this.staticInFlight.get('audit_logs');
      if (existingPromise && !force) {
        return existingPromise;
      }

      const fetchPromise = (async () => {
        try {
          const snap = await getDocs(
            query(collection(db, 'audit_logs'), orderBy('timestamp', 'desc'), limit(AUDIT_LOGS_PAGE_SIZE))
          );
          const mergedMap = new Map<string, AuditLog>();
          if (!snap.empty) {
            snap.forEach((d) => {
              const raw = d.data() as AuditLog;
              const resolvedId = d.id || raw?.id;
              if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
                mergedMap.set(resolvedId, { ...raw, id: resolvedId });
              }
            });
          }
          // Preserve any local logs added just moments ago before server echo
          this.getAuditLogs().forEach((localLog) => {
            if (localLog && localLog.id && !deletedDocIds.has(localLog.id) && !mergedMap.has(localLog.id)) {
              mergedMap.set(localLog.id, localLog);
            }
          });

          const sorted = Array.from(mergedMap.values()).sort((a, b) =>
            (b.timestamp || '').localeCompare(a.timestamp || '')
          );

          this.auditLogsHasMore = snap.size >= AUDIT_LOGS_PAGE_SIZE;
          saveItem(STORAGE_KEYS.AUDIT_LOGS, sorted);
          const nextMeta = this.getStaticCacheMeta();
          nextMeta.audit_logs = Date.now();
          saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);
          debouncedNotifySubscribers();
        } catch (err: any) {
          console.warn('Audit logs fetch notice:', err?.message || err);
        } finally {
          this.staticInFlight.delete('audit_logs');
        }
      })();

      this.staticInFlight.set('audit_logs', fetchPromise);
      await fetchPromise;
    } catch (e) {
      console.warn('Audit logs refresh error:', e);
    }
  }

  public hasMoreAuditLogs(): boolean {
    return this.auditLogsHasMore && this.getAuditLogs().length >= AUDIT_LOGS_PAGE_SIZE;
  }

  public async loadOlderAuditLogs(): Promise<{ loadedCount: number; hasMore: boolean }> {
    if (this.activeUser?.role !== 'admin') {
      return { loadedCount: 0, hasMore: false };
    }
    try {
      const existingLogs = this.getAuditLogs();
      const timestamps = existingLogs
        .map((l) => l.timestamp)
        .filter((ts): ts is string => Boolean(ts && typeof ts === 'string'))
        .sort();
      const oldestTimestamp = timestamps[0];

      const q = oldestTimestamp
        ? query(
            collection(db, 'audit_logs'),
            where('timestamp', '<', oldestTimestamp),
            orderBy('timestamp', 'desc'),
            limit(AUDIT_LOGS_PAGE_SIZE)
          )
        : query(collection(db, 'audit_logs'), orderBy('timestamp', 'desc'), limit(AUDIT_LOGS_PAGE_SIZE));

      const snap = await getDocs(q);
      const mergedMap = new Map<string, AuditLog>();
      existingLogs.forEach((l) => {
        if (l && l.id && !deletedDocIds.has(l.id)) {
          mergedMap.set(l.id, l);
        }
      });

      let newlyAdded = 0;
      snap.forEach((d) => {
        const raw = d.data() as AuditLog;
        const resolvedId = d.id || raw?.id;
        if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
          if (!mergedMap.has(resolvedId)) {
            newlyAdded++;
          }
          mergedMap.set(resolvedId, { ...raw, id: resolvedId });
        }
      });

      const sorted = Array.from(mergedMap.values()).sort((a, b) =>
        (b.timestamp || '').localeCompare(a.timestamp || '')
      );
      this.auditLogsHasMore = snap.size >= AUDIT_LOGS_PAGE_SIZE;
      saveItem(STORAGE_KEYS.AUDIT_LOGS, sorted);
      debouncedNotifySubscribers();
      return { loadedCount: newlyAdded, hasMore: this.auditLogsHasMore };
    } catch (err: any) {
      console.warn('Load older audit logs notice:', err?.message || err);
      return { loadedCount: 0, hasMore: this.auditLogsHasMore };
    }
  }

  public async refreshErrorLogs(force = false): Promise<void> {
    if (this.activeUser?.role !== 'admin') return;
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      try {
        await auth.authStateReady();
      } catch {
        // Ignore auth readiness check failures
      }
    }
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;
    try {
      const meta = this.getStaticCacheMeta();
      const lastFetchedAt = meta.error_logs || 0;
      const hasCached =
        typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.ERROR_LOGS));

      if (!force && hasCached && Date.now() - lastFetchedAt < ERROR_LOGS_CACHE_TTL_MS) {
        this.errorLogsHasMore = this.getErrorLogs().length >= ERROR_LOGS_PAGE_SIZE;
        return;
      }

      const existingPromise = this.staticInFlight.get('error_logs');
      if (existingPromise && !force) {
        return existingPromise;
      }

      const fetchPromise = (async () => {
        try {
          const snap = await getDocs(
            query(collection(db, 'error_logs'), orderBy('timestamp', 'desc'), limit(ERROR_LOGS_PAGE_SIZE))
          );
          const mergedMap = new Map<string, ErrorLog>();
          if (!snap.empty) {
            snap.forEach((d) => {
              const raw = d.data() as ErrorLog;
              const resolvedId = d.id || raw?.id;
              if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
                mergedMap.set(resolvedId, { ...raw, id: resolvedId });
              }
            });
          }
          // Preserve any local errors captured just moments ago before server echo
          this.getErrorLogs().forEach((localLog) => {
            if (localLog && localLog.id && !deletedDocIds.has(localLog.id) && !mergedMap.has(localLog.id)) {
              mergedMap.set(localLog.id, localLog);
            }
          });

          const sorted = Array.from(mergedMap.values()).sort((a, b) =>
            (b.timestamp || '').localeCompare(a.timestamp || '')
          );

          this.errorLogsHasMore = snap.size >= ERROR_LOGS_PAGE_SIZE;
          saveItem(STORAGE_KEYS.ERROR_LOGS, sorted);
          const nextMeta = this.getStaticCacheMeta();
          nextMeta.error_logs = Date.now();
          saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);
          debouncedNotifySubscribers();
        } catch (err: any) {
          console.warn('Error logs fetch notice:', err?.message || err);
        } finally {
          this.staticInFlight.delete('error_logs');
        }
      })();

      this.staticInFlight.set('error_logs', fetchPromise);
      await fetchPromise;
    } catch (e) {
      console.warn('Error logs refresh error:', e);
    }
  }

  public hasMoreErrorLogs(): boolean {
    return this.errorLogsHasMore && this.getErrorLogs().length >= ERROR_LOGS_PAGE_SIZE;
  }

  public async loadOlderErrorLogs(): Promise<{ loadedCount: number; hasMore: boolean }> {
    if (this.activeUser?.role !== 'admin') {
      return { loadedCount: 0, hasMore: false };
    }
    if (!auth.currentUser || auth.currentUser.isAnonymous) {
      return { loadedCount: 0, hasMore: this.errorLogsHasMore };
    }
    try {
      const existingLogs = this.getErrorLogs();
      const timestamps = existingLogs
        .map((l) => l.timestamp)
        .filter((ts): ts is string => Boolean(ts && typeof ts === 'string'))
        .sort();
      const oldestTimestamp = timestamps[0];

      const q = oldestTimestamp
        ? query(
            collection(db, 'error_logs'),
            where('timestamp', '<', oldestTimestamp),
            orderBy('timestamp', 'desc'),
            limit(ERROR_LOGS_PAGE_SIZE)
          )
        : query(collection(db, 'error_logs'), orderBy('timestamp', 'desc'), limit(ERROR_LOGS_PAGE_SIZE));

      const snap = await getDocs(q);
      const mergedMap = new Map<string, ErrorLog>();
      existingLogs.forEach((l) => {
        if (l && l.id && !deletedDocIds.has(l.id)) {
          mergedMap.set(l.id, l);
        }
      });

      let newlyAdded = 0;
      snap.forEach((d) => {
        const raw = d.data() as ErrorLog;
        const resolvedId = d.id || raw?.id;
        if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
          if (!mergedMap.has(resolvedId)) {
            newlyAdded++;
          }
          mergedMap.set(resolvedId, { ...raw, id: resolvedId });
        }
      });

      const sorted = Array.from(mergedMap.values()).sort((a, b) =>
        (b.timestamp || '').localeCompare(a.timestamp || '')
      );
      this.errorLogsHasMore = snap.size >= ERROR_LOGS_PAGE_SIZE;
      saveItem(STORAGE_KEYS.ERROR_LOGS, sorted);
      debouncedNotifySubscribers();
      return { loadedCount: newlyAdded, hasMore: this.errorLogsHasMore };
    } catch (err: any) {
      console.warn('Load older error logs notice:', err?.message || err);
      return { loadedCount: 0, hasMore: this.errorLogsHasMore };
    }
  }

  public async lookupUserByEmail(email: string): Promise<User | null> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return null;

    // 1. Check local cache first (0 Firestore reads)
    const localTeacher = this.getTeachers().find(
      (t) => t.email && t.email.trim().toLowerCase() === cleanEmail
    );
    if (localTeacher) {
      return {
        id: `user_${localTeacher.id}`,
        email: localTeacher.email || `${localTeacher.id}@zuhaia.com`,
        name: localTeacher.name,
        role: 'teacher',
        circleId: localTeacher.circleIds?.[0] || 'circle_othman',
        createdAt: new Date().toISOString(),
      };
    }

    const localStudent = this.getStudents().find(
      (s) => s.email && s.email.trim().toLowerCase() === cleanEmail
    );
    if (localStudent) {
      return {
        id: `user_${localStudent.id}`,
        email: localStudent.email,
        name: localStudent.name,
        role: 'student',
        studentId: localStudent.id,
        circleId: localStudent.circleId,
        createdAt: new Date().toISOString(),
      };
    }

    // 2. Targeted limit(1) query fallback ONLY when not found locally
    try {
      const teacherSnap = await getDocs(
        query(collection(db, 'teachers'), where('email', '==', cleanEmail), limit(1))
      );
      if (!teacherSnap.empty) {
        const t = teacherSnap.docs[0].data() as Teacher;
        if (t && t.id) {
          return {
            id: `user_${t.id}`,
            email: t.email || cleanEmail,
            name: t.name,
            role: 'teacher',
            circleId: t.circleIds?.[0] || 'circle_othman',
            createdAt: new Date().toISOString(),
          };
        }
      }

      const studentSnap = await getDocs(
        query(collection(db, 'students'), where('email', '==', cleanEmail), limit(1))
      );
      if (!studentSnap.empty) {
        const s = studentSnap.docs[0].data() as Student;
        const deletedIds = getPersistedDeletedStudentIds();
        if (s && s.id && !deletedIds.has(s.id)) {
          return {
            id: `user_${s.id}`,
            email: s.email || cleanEmail,
            name: s.name,
            role: 'student',
            studentId: s.id,
            circleId: s.circleId,
            createdAt: new Date().toISOString(),
          };
        }
      }
    } catch (err) {
      console.warn('Email lookup fallback notice:', err);
    }

    return null;
  }

  private getSessionKeyForUser(user: User | null): string | null {
    if (!user) return null;
    if (user.role === 'student') {
      const sId = user.studentId || user.id;
      return `student:${sId}:${(user.email || '').toLowerCase()}`;
    }
    if (user.role === 'teacher') {
      // Listeners and cached ledger already span all of the teacher's circles,
      // so omit active circleId here to avoid wiping local cache on circle switches.
      return `teacher:${user.id}:${(user.email || '').toLowerCase()}`;
    }
    return `${user.role}:${user.id}`;
  }

  public getActiveUser(): User | null {
    return this.activeUser;
  }

  public setSessionUser(user: User | null): void {
    const nextKey = this.getSessionKeyForUser(user);
    const currentAuthUid =
      auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser.uid : null;
    if (nextKey === this.activeSessionKey && currentAuthUid === this.activeAuthUid) {
      return;
    }

    const prevUserId = this.activeUser?.id;
    this.teardownListeners();
    this.activeSessionKey = nextKey;
    this.activeAuthUid = user ? currentAuthUid : null;
    this.activeUser = user;
    this.examNominationsSyncedSessionKey = null;
    this.examNominationsInFlight = null;

    if (!user || !nextKey) {
      this.ledgerScope = 'none';
      this.hasEvaluationsScope = false;
      this.scopedStudentId = null;
      this.scopedCircleId = null;
      this.scopedCircleIds = new Set();
      this.pendingLocalExamNominations.clear();
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEYS.SESSION_OWNER);
      }
      this.clearScopedRuntimeCaches();
      updateSyncState({
        status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connected',
        errorMessage: undefined,
      });
      return;
    }

    if (prevUserId && prevUserId !== user.id) {
      this.pendingLocalExamNominations.clear();
    }

    // Clear stale scoped data only if switching to a DIFFERENT account on this device
    if (typeof localStorage !== 'undefined') {
      const prevOwner = localStorage.getItem(STORAGE_KEYS.SESSION_OWNER);
      if (prevOwner && prevOwner !== nextKey) {
        this.clearScopedRuntimeCaches();
      }
      localStorage.setItem(STORAGE_KEYS.SESSION_OWNER, nextKey);
    }

    if (user.role === 'student') {
      this.ledgerScope = 'student';
      this.hasEvaluationsScope = true;
      this.scopedStudentId = user.studentId || user.id;
      this.scopedCircleId = user.circleId ? normalizeCircleId(user.circleId) : null;
      this.scopedCircleIds = this.scopedCircleId ? new Set([this.scopedCircleId]) : new Set();
    } else if (user.role === 'teacher') {
      const teacherCircleIds = this.getTeacherCircleIds(user);
      this.ledgerScope = 'circle';
      this.hasEvaluationsScope = true;
      this.scopedStudentId = null;
      this.scopedCircleId = teacherCircleIds[0] || normalizeCircleId(user.circleId || 'circle_othman');
      this.scopedCircleIds = new Set(teacherCircleIds);
    } else if (user.role === 'supervisor') {
      this.ledgerScope = 'all';
      this.hasEvaluationsScope = true;
      this.scopedStudentId = null;
      this.scopedCircleId = null;
      this.scopedCircleIds = new Set();
    } else {
      // admin: subscribes to evaluations & transactions live so displayed points equal the exact ledger total
      this.ledgerScope = 'all';
      this.hasEvaluationsScope = true;
      this.scopedStudentId = null;
      this.scopedCircleId = null;
      this.scopedCircleIds = new Set();
    }

    // Run local-only reconciliation appropriate for the active role
    this.reconcileStudentPointsFromTransactions();
    this.reconcileStudentAttendance();
    this.recalculateCircleStudentCounts();

    // Wait until Firebase Auth has restored a real session before attaching Firestore listeners,
    // preventing premature permission-denied errors from killing onSnapshot listeners on page reload.
    if (currentAuthUid) {
      // Load static collections via TTL-cached getDocs
      void this.refreshStaticCaches(false);

      // Start role-scoped real-time Firestore listeners
      this.initScopedFirestoreListeners(user);
    }

    debouncedNotifySubscribers();
  }

  /**
   * Reconciles currentPoints against transactions ledger strictly within the active role's scope.
   * Strictly ignores all evaluations and transactions dated before RECORDING_START_DATE (2026-11-15).
   */
  public reconcileStudentPointsFromTransactions(): void {
    try {
      // 1. Filter out any pre-start evaluations and correct dayName mismatches
      const rawEvals = loadItem<EvaluationRecord[]>(STORAGE_KEYS.EVALUATIONS, INITIAL_EVALUATIONS);
      const evals = rawEvals.filter((e) => !isEvaluationBeforeStart(e));
      let evalsModified = evals.length !== rawEvals.length;
      evals.forEach((e) => {
        if (e.date) {
          const accurateDay = getArabicDayName(e.date);
          if (e.dayName !== accurateDay) {
            e.dayName = accurateDay;
            evalsModified = true;
          }
        }
      });
      if (evalsModified) {
        saveItem(STORAGE_KEYS.EVALUATIONS, evals);
      }

      // Teacher sessions do not subscribe to transactions — preserve Firestore student.currentPoints untouched
      if (this.ledgerScope === 'none') {
        return;
      }

      const loadedTransactions = loadItem<PointTransaction[]>(STORAGE_KEYS.TRANSACTIONS, INITIAL_TRANSACTIONS);
      const rawTransactions = loadedTransactions.filter((tx) => !isTransactionBeforeStart(tx));
      let txModified = rawTransactions.length !== loadedTransactions.length;
      let finalTxs = rawTransactions;

      // Cross-check evaluation transactions against evaluations ONLY after BOTH Firestore snapshots have loaded
      // so an earlier transactions snapshot never wipes daily eval transactions while evaluations are still empty.
      if (this.hasEvaluationsScope && this.evalsSnapshotLoaded && this.txsSnapshotLoaded) {
        const scopedId = this.ledgerScope === 'student' ? this.scopedStudentId : null;
        const evalMap = new Map<string, { studentId: string; date: string; txs: PointTransaction[] }>();
        const otherTxs: PointTransaction[] = [];

        rawTransactions.forEach((tx) => {
          if (scopedId && tx.studentId !== scopedId) {
            otherTxs.push(tx);
            return;
          }

          if (tx.reason?.includes('تقييم يوم الأحد (2026-10-29)')) {
            tx.reason = tx.reason.replace('تقييم يوم الأحد (2026-10-29)', 'تقييم يوم الخميس (2026-10-29)');
            txModified = true;
          }

          const isNonEvalType =
            tx.type === 'admin_bonus' ||
            tx.type === 'admin_correction' ||
            tx.type === 'reward_redemption' ||
            tx.type === 'refund' ||
            tx.type === 'attendance';

          const isEval =
            !isNonEvalType &&
            (tx.idempotencyKey?.includes('daily_eval') ||
              tx.id?.includes('eval') ||
              tx.reason?.startsWith('تقييم يوم') ||
              tx.reason?.startsWith('إلغاء وحذف تقييم يوم'));

          if (isEval && tx.studentId) {
            let dateStr = tx.date;
            if (!dateStr && tx.idempotencyKey) {
              const m = tx.idempotencyKey.match(/\d{4}-\d{2}-\d{2}/);
              if (m) dateStr = m[0];
            }
            if (!dateStr && tx.id) {
              const m = tx.id.match(/\d{4}-\d{2}-\d{2}/);
              if (m) dateStr = m[0];
            }
            if (!dateStr && tx.reason) {
              const m = tx.reason.match(/\d{4}-\d{2}-\d{2}/);
              if (m) dateStr = m[0];
            }
            if (dateStr) {
              if (dateStr.includes('T')) dateStr = dateStr.split('T')[0];
              const key = `${tx.studentId}::${dateStr}`;
              const entry = evalMap.get(key) || { studentId: tx.studentId, date: dateStr, txs: [] };
              entry.txs.push(tx);
              evalMap.set(key, entry);
            } else {
              otherTxs.push(tx);
            }
          } else {
            otherTxs.push(tx);
          }
        });

        const consolidatedTxs: PointTransaction[] = [...otherTxs];

        const currentStudentsForCircleLookup = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS);
        const studentCircleById = new Map<string, string>();
        currentStudentsForCircleLookup.forEach((st) => {
          if (st?.id && st.circleId) {
            studentCircleById.set(st.id, normalizeCircleId(st.circleId));
          }
        });

        evalMap.forEach(({ studentId: sId, date: dKey, txs: list }) => {
          const dayCandidates = evals.filter((e) => {
            const eDate = e.date?.includes('T') ? e.date.split('T')[0] : e.date;
            return e.studentId === sId && eDate === dKey;
          });
          const matchingEval = pickAuthoritativeEvaluation(dayCandidates, studentCircleById.get(sId));

          // Never destructively drop real Firestore evaluation transactions if the matching evaluation doc is absent
          if (!matchingEval) {
            const kept = list.filter((t) => !t.reason?.startsWith('إلغاء وحذف تقييم يوم'));
            if (kept.length !== list.length) {
              txModified = true;
            }
            consolidatedTxs.push(...kept);
            return;
          }

          const evalScore = getEvaluationPointsValue(matchingEval);

          if (evalScore <= 0) {
            txModified = true;
            return;
          }

          const accurateDay = matchingEval.dayName || getArabicDayName(dKey);
          const att =
            matchingEval.attendance === 'early'
              ? 'مبكر (2ن)'
              : matchingEval.attendance === 'late'
              ? 'متأخر (1ن)'
              : 'غائب (0ن)';
          const cleanReason = `تقييم يوم ${accurateDay} (${dKey}): حضور ${att}، حفظ ${matchingEval.memorizationScore || 0}ن، مراجعة ${matchingEval.revisionScore || 0}ن، انضباط ${matchingEval.disciplineScore || 0}ن، زي ${matchingEval.uniformScore || 0}ن`;

          const primaryTx = list[0];
          if (list.length > 1) {
            txModified = true;
          }

          const consolidatedTx: PointTransaction = {
            id: primaryTx.id || `tx_eval_${sId}_${dKey}`,
            studentId: sId,
            studentName: matchingEval.studentName || primaryTx.studentName,
            amount: evalScore,
            type: 'memorization',
            reason: cleanReason,
            date: dKey,
            createdBy: matchingEval.recordedBy || primaryTx.createdBy || 'المعلم',
            createdByRole: 'teacher',
            idempotencyKey: `daily_eval_${sId}_${dKey}`,
          };

          if (primaryTx.amount !== evalScore || primaryTx.reason !== cleanReason || list.length > 1) {
            txModified = true;
          }

          consolidatedTxs.push(consolidatedTx);
        });

        const addedEvalKeys = new Set<string>();
        evals.forEach((e) => {
          if (!e.studentId || !e.date) return;
          if (scopedId && e.studentId !== scopedId) return;
          const eDate = e.date.includes('T') ? e.date.split('T')[0] : e.date;
          const pts = typeof e.totalPoints === 'number' ? e.totalPoints : e.pointsAwarded || 0;
          if (pts <= 0) return;
          const key = `${e.studentId}::${eDate}`;
          if (!evalMap.has(key) && !addedEvalKeys.has(key)) {
            addedEvalKeys.add(key);
            const accurateDay = e.dayName || getArabicDayName(eDate);
            const att =
              e.attendance === 'early' ? 'مبكر (2ن)' : e.attendance === 'late' ? 'متأخر (1ن)' : 'غائب (0ن)';
            const cleanReason = `تقييم يوم ${accurateDay} (${eDate}): حضور ${att}، حفظ ${e.memorizationScore || 0}ن، مراجعة ${e.revisionScore || 0}ن، انضباط ${e.disciplineScore || 0}ن، زي ${e.uniformScore || 0}ن`;
            const newTx: PointTransaction = {
              id: `tx_eval_${e.studentId}_${eDate}`,
              studentId: e.studentId,
              studentName: e.studentName,
              amount: pts,
              type: 'memorization',
              reason: cleanReason,
              date: eDate,
              createdBy: e.recordedBy || 'المعلم',
              createdByRole: 'teacher',
              idempotencyKey: `daily_eval_${e.studentId}_${eDate}`,
            };
            consolidatedTxs.push(newTx);
            txModified = true;
          }
        });

        if (txModified) {
          saveItem(STORAGE_KEYS.TRANSACTIONS, consolidatedTxs);
        }
        finalTxs = txModified ? consolidatedTxs : rawTransactions;
      } else if (txModified) {
        saveItem(STORAGE_KEYS.TRANSACTIONS, finalTxs);
      }

      // Preserve Firestore students/{id}.currentPoints as the single source of truth across
      // Admin, Teacher, Supervisor, and Student views so a student's balance never drifts
      // below their official Firestore balance due to missing or pre-start ledger rows.
    } catch (e) {
      console.warn('Reconciliation notice:', e);
    }
  }

  private initScopedFirestoreListeners(user: User) {
    try {
      const unsubSync = onSnapshotsInSync(db, () => {
        if (writeErrorActive || currentSyncStatus.status === 'error') {
          return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          return;
        }
        updateSyncState({
          status: currentSyncStatus.pendingWritesCount > 0 ? 'syncing' : 'connected',
          lastUpdated: new Date(),
          isCached: false,
          errorMessage: undefined,
        });
      });
      this.unsubscribers.push(unsubSync);

      const handleSnapshotError = (col: string) => (error: any) => {
        if (error?.code === 'permission-denied') {
          updateSyncState({ status: 'error', errorMessage: 'قواعد فاير ستور تمنع القراءة' });
          return;
        }
        console.warn(`Firestore onSnapshot (${col}):`, error?.message || error);
        updateSyncState({
          status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error',
          errorMessage: error?.message,
        });
      };

      const recordSnapshotReceived = (fromCache: boolean) => {
        if (writeErrorActive || currentSyncStatus.status === 'error') {
          return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          return;
        }
        updateSyncState({
          status: currentSyncStatus.pendingWritesCount > 0 ? 'syncing' : 'connected',
          lastUpdated: new Date(),
          isCached: fromCache,
          errorMessage: undefined,
        });
      };

      if (user.role === 'student') {
        const studentId = user.studentId || user.id;

        // 1. Single student document listener (1 doc — delivers live currentPoints immediately
        //    and smart-invalidates evaluations/transactions ONLY when points/activity actually change).
        //    Rewards, redemptions, and support inbox load lazily when the student opens those tabs.
        const unsubStudent = onSnapshot(
          doc(db, 'students', studentId),
          { includeMetadataChanges: false },
          (docSnap) => {
            if (docSnap.metadata.hasPendingWrites) return;
            recordSnapshotReceived(docSnap.metadata.fromCache);
            if (docSnap.exists()) {
              const raw = docSnap.data() as Student;
              const resolvedId = docSnap.id || raw?.id;
              if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
                const s: Student = { ...raw, id: resolvedId };
                const existing = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS);
                const idx = existing.findIndex((item) => item.id === resolvedId);
                if (idx >= 0) {
                  existing[idx] = s;
                } else {
                  existing.push(s);
                }
                saveItem(STORAGE_KEYS.STUDENTS, existing);
                this.studentsSnapshotLoaded = true;
                this.reconcileStudentPointsFromTransactions();
                debouncedNotifySubscribers();

                // Smart Cache Invalidation: skip reading evaluations & transactions completely
                // when cached ledger exists and the student's points/activity signature has not changed.
                const hasCachedLedger =
                  typeof localStorage !== 'undefined' &&
                  Boolean(localStorage.getItem(STORAGE_KEYS.EVALUATIONS)) &&
                  Boolean(localStorage.getItem(STORAGE_KEYS.TRANSACTIONS));
                const nextSig = buildStudentSyncSig(s);
                const prevSig =
                  typeof localStorage !== 'undefined'
                    ? localStorage.getItem(STORAGE_KEYS.STUDENT_SYNC_SIG)
                    : null;

                if (!hasCachedLedger) {
                  void this.refreshLedgerData(false);
                } else if (prevSig !== nextSig) {
                  // Points or attendance changed — pull a lightweight 7-day incremental delta with delta self-healing
                  void this.refreshLedgerData(true, { incremental: true });
                } else {
                  this.evalsSnapshotLoaded = true;
                  this.txsSnapshotLoaded = true;
                }
              }
            }
          },
          handleSnapshotError('students')
        );
        this.unsubscribers.push(unsubStudent);

        // 2. Support tickets & messages (TTL-cached) so the inbox unread badge shows new replies
        void this.refreshSupportInbox(false);
        return;
      }

      if (user.role === 'teacher') {
        const teacherCircleIds = this.getTeacherCircleIds(user).slice(0, 10);
        const teacherCircleSet = new Set(teacherCircleIds);

        const studentsQuery =
          teacherCircleIds.length > 1
            ? query(collection(db, 'students'), where('circleId', 'in', teacherCircleIds))
            : query(collection(db, 'students'), where('circleId', '==', teacherCircleIds[0]));

        // 1. Teacher's circle(s) students only (small real-time stream)
        const unsubStudents = onSnapshot(
          studentsQuery,
          { includeMetadataChanges: false },
          (snapshot) => {
            if (snapshot.metadata.hasPendingWrites) return;
            recordSnapshotReceived(snapshot.metadata.fromCache);
            const deletedIds = getPersistedDeletedStudentIds();
            const remoteCircleStudents: Student[] = [];
            const remoteIds = new Set<string>();
            const healedIds: string[] = [];
            if (!snapshot.empty) {
              snapshot.forEach((d) => {
                const raw = d.data() as Student;
                const resolvedId = d.id || raw?.id;
                if (!raw || !resolvedId) return;
                if (HARD_DELETED_SEED_STUDENT_SET.has(resolvedId) || inFlightStudentDeletions.has(resolvedId)) {
                  return;
                }
                if (deletedIds.has(resolvedId) || deletedDocIds.has(resolvedId)) {
                  if (snapshot.metadata.fromCache) return;
                  deletedIds.delete(resolvedId);
                  deletedDocIds.delete(resolvedId);
                  healedIds.push(resolvedId);
                }
                remoteCircleStudents.push({ ...raw, id: resolvedId });
                remoteIds.add(resolvedId);
              });
            }
            if (healedIds.length > 0) {
              savePersistedDeletedStudentIds(deletedIds);
            }
            const existing = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS);
            const otherCircleStudents = existing.filter(
              (s) =>
                !deletedIds.has(s.id) &&
                !deletedDocIds.has(s.id) &&
                !teacherCircleSet.has(normalizeCircleId(s.circleId)) &&
                !remoteIds.has(s.id)
            );
            this.studentsSnapshotLoaded = true;
            saveItem(STORAGE_KEYS.STUDENTS, [...otherCircleStudents, ...remoteCircleStudents]);
            this.reconcileStudentAttendance();
            this.recalculateCircleStudentCounts();
            debouncedNotifySubscribers();
          },
          handleSnapshotError('students')
        );
        this.unsubscribers.push(unsubStudents);

        // 2. Circle evaluations via TTL-cached 14-day fetch (60-min TTL, zero transaction reads)
        void this.refreshLedgerData(false);

        // 3. Support tickets, messages & read receipts via TTL-cached query (30-min TTL)
        void this.refreshSupportInbox(false);
        return;
      }

      if (user.role === 'supervisor') {
        // 1. All Students via TTL-cached fetch (15-min TTL — avoids 200 reads on every refresh)
        void this.refreshStudentsRosterCached(false);

        // 2. Redemptions: latest 50 live + every pending request (so an older pending order never
        //    drops out of the queue); older archived requests loaded on demand are preserved.
        const recentRedemptions = new Map<string, RedemptionRequest>();
        const pendingRedemptions = new Map<string, RedemptionRequest>();
        let pendingSnapshotLoaded = false;
        const publishRedemptions = () => {
          const merged = new Map<string, RedemptionRequest>(recentRedemptions);
          pendingRedemptions.forEach((req, id) => {
            if (!merged.has(id)) merged.set(id, req);
          });
          if (this.liveRedemptionsCount >= REDEMPTIONS_LIVE_LIMIT) {
            // Keep older cached/archived requests that fall below the live top-50
            const recentList = Array.from(recentRedemptions.values());
            const oldestLiveDate = recentList.reduce(
              (min, r) => (!min || (r.requestDate || '') < min ? r.requestDate || '' : min),
              ''
            );
            loadItem<RedemptionRequest[]>(STORAGE_KEYS.REDEMPTIONS, []).forEach((r) => {
              if (!r || !r.id || merged.has(r.id) || deletedDocIds.has(r.id)) return;
              if (oldestLiveDate && (r.requestDate || '') > oldestLiveDate) return;
              // A cached "pending" request missing from the live pending set is no longer pending
              if (pendingSnapshotLoaded && r.status === 'pending') return;
              merged.set(r.id, r);
            });
          }
          const list = Array.from(merged.values()).sort((a, b) =>
            (b.requestDate || '').localeCompare(a.requestDate || '')
          );
          saveItem(STORAGE_KEYS.REDEMPTIONS, list);
          debouncedNotifySubscribers();
        };
        const subscribeRedemptions = (
          q: ReturnType<typeof query>,
          target: Map<string, RedemptionRequest>,
          onSnapshotMeta: (snapshot: QuerySnapshot) => void
        ) =>
          onSnapshot(
            q,
            { includeMetadataChanges: false },
            (snapshot) => {
              if (snapshot.metadata.hasPendingWrites) return;
              recordSnapshotReceived(snapshot.metadata.fromCache);
              target.clear();
              snapshot.forEach((d) => {
                const raw = d.data() as RedemptionRequest;
                const resolvedId = d.id || raw?.id;
                if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
                  target.set(resolvedId, { ...raw, id: resolvedId });
                }
              });
              onSnapshotMeta(snapshot as QuerySnapshot);
              publishRedemptions();
            },
            handleSnapshotError('redemptions')
          );
        this.unsubscribers.push(
          subscribeRedemptions(
            query(
              collection(db, 'redemptions'),
              orderBy('requestDate', 'desc'),
              limit(REDEMPTIONS_LIVE_LIMIT)
            ),
            recentRedemptions,
            (snapshot) => {
              this.redemptionsSnapshotLoaded = true;
              this.liveRedemptionsCount = snapshot.size;
              this.lastLiveRedemptionDoc = snapshot.docs[snapshot.docs.length - 1] ?? null;
              if (snapshot.size < REDEMPTIONS_LIVE_LIMIT) {
                this.allRedemptionsLoaded = true;
              }
            }
          )
        );
        this.unsubscribers.push(
          subscribeRedemptions(
            query(collection(db, 'redemptions'), where('status', '==', 'pending')),
            pendingRedemptions,
            () => {
              pendingSnapshotLoaded = true;
            }
          )
        );

        // 3. Evaluations & transactions via TTL-cached 35-day fetch (60-min TTL)
        void this.refreshLedgerData(false);

        // 4. Exam nominations via TTL-cached fetch (30-min TTL)
        void this.refreshExamNominations(false);

        // 5. Support tickets, messages & read receipts via TTL-cached query (30-min TTL)
        void this.refreshSupportInbox(false);
        return;
      }

      // Admin (Tech Support): TTL-cached Students roster (15-min TTL) + single consolidated tickets listener + unseen errors
      // Zero bulk evaluations/transactions reads; individual student logs & admin tabs load lazily on demand.
      void this.refreshStudentsRosterCached(false);

      // Single consolidated live support tickets listener (latest 60 + live unread alerts)
      let initialAdminTicketsSnapshot = true;
      const unsubAdminTickets = onSnapshot(
        query(collection(db, 'support_tickets'), orderBy('createdAt', 'desc'), limit(60)),
        { includeMetadataChanges: false },
        (snapshot) => {
          if (snapshot.metadata.hasPendingWrites) return;
          recordSnapshotReceived(snapshot.metadata.fromCache);

          const list: SupportTicket[] = [];
          if (!snapshot.empty) {
            snapshot.forEach((d) => {
              const raw = d.data() as SupportTicket;
              const resolvedId = d.id || raw?.id;
              if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
                list.push({ ...raw, id: resolvedId });
              }
            });
          }

          if (!initialAdminTicketsSnapshot) {
            snapshot.docChanges().forEach((change) => {
              if (change.type === 'added' || change.type === 'modified') {
                const raw = change.doc.data() as SupportTicket;
                const resolvedId = change.doc.id || raw?.id;
                if (
                  raw &&
                  resolvedId &&
                  !deletedDocIds.has(resolvedId) &&
                  raw.adminUnread === true
                ) {
                  emitAdminLiveAlert(buildTicketAlertItem({ ...raw, id: resolvedId }));
                }
              }
            });
          }
          initialAdminTicketsSnapshot = false;

          saveItem(STORAGE_KEYS.SUPPORT_TICKETS, list);
          debouncedNotifySubscribers();
        },
        handleSnapshotError('support_tickets')
      );
      this.unsubscribers.push(unsubAdminTickets);

      // Bounded real-time admin alert listener: Unseen error logs (seen == false, max 40)
      let initialUnseenErrorsSnapshot = true;
      const unsubUnseenErrors = onSnapshot(
        query(collection(db, 'error_logs'), where('seen', '==', false), limit(40)),
        { includeMetadataChanges: false },
        (snapshot) => {
          if (snapshot.metadata.hasPendingWrites) return;
          recordSnapshotReceived(snapshot.metadata.fromCache);

          const existing = loadItem<ErrorLog[]>(STORAGE_KEYS.ERROR_LOGS, []);
          const mergedMap = new Map<string, ErrorLog>();
          existing.forEach((l) => {
            if (l && l.id && !deletedDocIds.has(l.id)) {
              mergedMap.set(l.id, l);
            }
          });

          snapshot.forEach((d) => {
            const raw = d.data() as ErrorLog;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              mergedMap.set(resolvedId, { ...raw, id: resolvedId });
            }
          });

          if (!initialUnseenErrorsSnapshot) {
            snapshot.docChanges().forEach((change) => {
              if (change.type === 'added') {
                const raw = change.doc.data() as ErrorLog;
                const resolvedId = change.doc.id || raw?.id;
                if (
                  raw &&
                  resolvedId &&
                  !deletedDocIds.has(resolvedId) &&
                  raw.seen === false
                ) {
                  emitAdminLiveAlert(buildErrorAlertItem({ ...raw, id: resolvedId }));
                }
              }
            });
          }
          initialUnseenErrorsSnapshot = false;

          const sorted = Array.from(mergedMap.values()).sort((a, b) =>
            (b.timestamp || '').localeCompare(a.timestamp || '')
          );
          saveItem(STORAGE_KEYS.ERROR_LOGS, sorted);
          debouncedNotifySubscribers();
        },
        handleSnapshotError('error_logs')
      );
      this.unsubscribers.push(unsubUnseenErrors);
    } catch (e) {
      console.warn('Firestore real-time listeners initialization skipped:', e);
    }
  }

  // Students
  getStudents(): Student[] {
    const deletedStudentIds = getPersistedDeletedStudentIds();
    const rawLoaded = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS);
    const loaded = rawLoaded.filter((s) => !deletedStudentIds.has(s.id));
    // Remove student level if any legacy field remains and normalize circleId
    let modified = loaded.length !== rawLoaded.length;
    loaded.forEach((s) => {
      if (s.level) {
        delete s.level;
        modified = true;
      }
      if (s.circleId) {
        const normalized = normalizeCircleId(s.circleId);
        if (normalized !== s.circleId) {
          s.circleId = normalized;
          modified = true;
        }
      }
    });

    // Only seed missing INITIAL_STUDENTS before Firestore has delivered live students (never resurrect
    // transferred or removed students back into a teacher's circle after Firestore sync!).
    if (!this.studentsSnapshotLoaded && loaded.length === 0) {
      const loadedIds = new Set(loaded.map((s) => s.id));
      INITIAL_STUDENTS.forEach((initialStudent) => {
        if (
          !loadedIds.has(initialStudent.id) &&
          !deletedDocIds.has(initialStudent.id) &&
          !deletedStudentIds.has(initialStudent.id)
        ) {
          loaded.push(initialStudent);
          modified = true;
        }
      });
    }

    // Keep students/{id}.currentPoints from Firestore authoritative across all roles
    // (Admin, Teacher, Supervisor, and Student) without overwriting locally from filtered ledger rows.

    // Reconcile attendance and streaks ONLY when full evaluation history is loaded for the student
    // (never overwrite authoritative Firestore student doc fields from a 35-day partial cache).
    if (this.hasEvaluationsScope) {
      loaded.forEach((s) => {
        const inEvalScope =
          (this.ledgerScope === 'all' && !this.scopedCircleId && !this.scopedStudentId) ||
          (this.scopedStudentId && s.id === this.scopedStudentId) ||
          (this.scopedCircleIds.size > 0 && this.scopedCircleIds.has(normalizeCircleId(s.circleId))) ||
          (this.scopedCircleId && normalizeCircleId(s.circleId) === this.scopedCircleId);

        if (!inEvalScope) return;

        const hasFullHistoryForStudent =
          this.ledgerScope === 'student' ||
          this.fullLedgerLoaded ||
          this.studentFullLedgerFetchedAt.has(s.id) ||
          typeof s.attendanceRate !== 'number';
        if (!hasFullHistoryForStudent) return;

        const stats = this.getStudentAttendanceStats(s.id);
        if (
          s.attendanceRate !== stats.attendanceRate ||
          s.streakDays !== stats.streakDays ||
          s.consecutiveAbsences !== stats.consecutiveAbsences
        ) {
          s.attendanceRate = stats.attendanceRate;
          s.streakDays = stats.streakDays;
          s.consecutiveAbsences = stats.consecutiveAbsences;
          modified = true;
        }
      });
    }

    if (modified) {
      saveItem(STORAGE_KEYS.STUDENTS, loaded);
    }

    // students/{id}.currentPoints from Firestore is the single authoritative source of truth for balance.
    return loaded;
  }

  getStudentById(id: string): Student | undefined {
    return this.getStudents().find((s) => s.id === id);
  }

  saveStudent(student: Student, actor: { id: string; name: string; role: Role }): { success: boolean; message: string } {
    // Ensure circleId is normalized to official ID
    student.circleId = normalizeCircleId(student.circleId);

    const students = this.getStudents();
    const existingIndex = students.findIndex((s) => s.id === student.id);
    const isNew = existingIndex === -1;

    // Always clear deleted tombstone locally & in Firestore when a student ID is saved by staff
    inFlightStudentDeletions.delete(student.id);
    deletedDocIds.delete(student.id);
    const deletedIds = getPersistedDeletedStudentIds();
    if (deletedIds.has(student.id)) {
      deletedIds.delete(student.id);
      savePersistedDeletedStudentIds(deletedIds);
    }
    if (actor.role === 'admin' || actor.role === 'supervisor') {
      void syncDeletedStudentsTombstonesToFirestore(deletedIds, {
        removeIds: [student.id],
        onlyWriteIfChanged: true,
      });
    }

    if (isNew) {
      students.push(student);
    } else {
      // Preserve live currentPoints so editing profile/circle info never clobbers recent teacher/admin points
      student = { ...student, currentPoints: students[existingIndex].currentPoints };
      students[existingIndex] = student;
    }

    saveItem(STORAGE_KEYS.STUDENTS, students);
    if (actor.role === 'student') {
      const profilePatch = buildStudentSelfProfilePatch(student);
      void updateDoc(doc(db, 'students', student.id), profilePatch).catch((err: any) => {
        console.warn("Firestore sync notice on 'students':", err?.message || err);
      });
    } else {
      syncToFirestore('students', student);
    }

    // Sync users/{uid} document so UID-linked students can log in immediately without code deploys
    if (
      !student.id.startsWith('student_') &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(student.id) &&
      (actor.role === 'admin' || actor.role === 'supervisor')
    ) {
      const cleanEmail = (student.email || '').trim().slice(0, 200);
      const userDocPayload = sanitizeForFirestore({
        id: student.id,
        uid: student.id,
        name: student.name.slice(0, 200),
        ...(cleanEmail ? { email: cleanEmail } : {}),
        role: 'student' as const,
        studentId: student.id,
        circleId: student.circleId,
        createdAt: new Date().toISOString(),
      });
      void setDoc(doc(db, 'users', student.id), userDocPayload, { merge: true }).catch((err: any) => {
        console.warn('Firestore student user doc sync notice:', err?.message || err);
      });
    }

    // Update Circle student count
    this.recalculateCircleStudentCounts();

    // Audit log
    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: isNew ? 'إضافة طالب جديد' : 'تحديث بيانات طالب',
      details: `${isNew ? 'تمت إضافة' : 'تم تعديل'} الطالب ${student.name} في ${this.getCircleById(student.circleId)?.name || 'الحلقة'}${!student.id.startsWith('student_') ? ` (UID: ${student.id})` : ''}`,
      targetType: 'student',
      targetId: student.id,
    });

    notifySubscribers();
    return { success: true, message: isNew ? 'تمت إضافة الطالب وربط حسابه بنجاح' : 'تم تحديث بيانات الطالب' };
  }

  async saveStudentProfileAsync(
    student: Student,
    actor: { id: string; name: string; role: Role }
  ): Promise<{ success: boolean; message: string; firestoreSynced: boolean }> {
    if (!auth.currentUser || auth.currentUser.isAnonymous) {
      return {
        success: false,
        firestoreSynced: false,
        message: 'جلسة المصادقة غير نشطة — يرجى إعادة تسجيل الدخول والمحاولة مرة أخرى.',
      };
    }

    const profilePatch = buildStudentSelfProfilePatch(student);

    try {
      await updateDoc(doc(db, 'students', student.id), profilePatch);

      const students = this.getStudents();
      const existingIndex = students.findIndex((s) => s.id === student.id);
      const mergedStudent: Student =
        existingIndex >= 0
          ? { ...students[existingIndex], ...profilePatch }
          : { ...student, ...profilePatch };

      if (existingIndex >= 0) {
        students[existingIndex] = mergedStudent;
      } else {
        students.push(mergedStudent);
      }

      saveItem(STORAGE_KEYS.STUDENTS, students);
      syncedHashes.set(`students_${student.id}`, JSON.stringify(sanitizeForFirestore(mergedStudent)));

      updateSyncState({
        status: 'connected',
        lastUpdated: new Date(),
        errorMessage: undefined,
      });

      this.addAuditLog({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'تحديث بيانات طالب',
        details: `تم تحديث واستكمال البيانات الرسمية للطالب ${mergedStudent.name} في ${this.getCircleById(mergedStudent.circleId)?.name || 'الحلقة'}`,
        targetType: 'student',
        targetId: mergedStudent.id,
      });

      notifySubscribers();
      return {
        success: true,
        firestoreSynced: true,
        message: 'تم حفظ بياناتك الرسمية بنجاح واكتمال التسجيل',
      };
    } catch (err: any) {
      console.warn("Firestore sync notice on 'students':", err?.message || err);
      const isPermissionError = err?.code === 'permission-denied';
      const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      return {
        success: false,
        firestoreSynced: false,
        message: isOffline
          ? 'لا يوجد اتصال بالإنترنت — يرجى التحقق من الشبكة والمحاولة مرة أخرى.'
          : isPermissionError
          ? 'تعذر حفظ البيانات بسبب صلاحيات الحساب، يرجى تسجيل الخروج وإعادة الدخول أو التواصل مع الدعم الفني.'
          : 'تعذر حفظ البيانات في الخادم حالياً، يرجى المحاولة مرة أخرى.',
      };
    }
  }

  async saveStudentAsync(
    student: Student,
    actor: { id: string; name: string; role: Role },
    previousId?: string
  ): Promise<{ success: boolean; message: string; firestoreSynced: boolean }> {
    student.circleId = normalizeCircleId(student.circleId);
    const isRelink = Boolean(previousId && previousId !== student.id);
    const students = this.getStudents();
    const existingIndex = students.findIndex((s) => s.id === (isRelink ? previousId : student.id));
    const isNew = existingIndex === -1 && !isRelink;

    // Always clear deleted tombstone for target UID locally and in Firestore
    inFlightStudentDeletions.delete(student.id);
    deletedDocIds.delete(student.id);
    const deletedIds = getPersistedDeletedStudentIds();
    let deletedChanged = false;
    if (deletedIds.has(student.id)) {
      deletedIds.delete(student.id);
      deletedChanged = true;
    }

    if (isRelink && previousId) {
      const cleaned = students.filter((s) => s.id !== previousId && s.id !== student.id);
      cleaned.push(student);
      saveItem(STORAGE_KEYS.STUDENTS, cleaned);

      // Migrate local child records from previousId -> student.id
      const migrateLocalStudentId = <T extends { studentId?: string }>(key: string) => {
        const items = loadItem<T[]>(key, []);
        let changed = false;
        const updated = items.map((item) => {
          if (item.studentId === previousId) {
            changed = true;
            return { ...item, studentId: student.id };
          }
          return item;
        });
        if (changed) {
          saveItem(key, updated);
        }
      };
      migrateLocalStudentId<EvaluationRecord>(STORAGE_KEYS.EVALUATIONS);
      migrateLocalStudentId<PointTransaction>(STORAGE_KEYS.TRANSACTIONS);
      migrateLocalStudentId<AttendanceRecord>(STORAGE_KEYS.ATTENDANCE);
      migrateLocalStudentId<RedemptionRequest>(STORAGE_KEYS.REDEMPTIONS);
      migrateLocalStudentId<ExamNomination>(STORAGE_KEYS.EXAM_NOMINATIONS);

      deletedIds.add(previousId);
      deletedDocIds.add(previousId);
      deletedChanged = true;
    } else if (existingIndex >= 0) {
      // Preserve live currentPoints so editing student profile/circle never overwrites concurrent points
      student = { ...student, currentPoints: students[existingIndex].currentPoints };
      students[existingIndex] = student;
      saveItem(STORAGE_KEYS.STUDENTS, students);
    } else {
      students.push(student);
      saveItem(STORAGE_KEYS.STUDENTS, students);
    }

    if (deletedChanged) {
      savePersistedDeletedStudentIds(deletedIds);
    }

    const isUidLinked = !student.id.startsWith('student_') && /^[a-zA-Z0-9_-]{1,128}$/.test(student.id);
    let firestoreSynced = false;

    try {
      if (!auth.currentUser) {
        throw new Error('NO_FIREBASE_AUTH_SESSION');
      }

      // Always purge target student.id from Firestore rules/deleted_students BEFORE writing
      // students/{id} so no stale remote tombstone can hide the restored student on any device.
      if (actor.role === 'admin' || actor.role === 'supervisor') {
        await syncDeletedStudentsTombstonesToFirestore(deletedIds, {
          removeIds: [student.id],
          onlyWriteIfChanged: !deletedChanged,
        });
      }

      const sanitizedStudent = sanitizeForFirestore(student);
      await setDoc(doc(db, 'students', student.id), sanitizedStudent);
      syncedHashes.set(`students_${student.id}`, JSON.stringify(sanitizedStudent));

      if (isUidLinked && (actor.role === 'admin' || actor.role === 'supervisor')) {
        const cleanEmail = (student.email || '').trim().slice(0, 200);
        const userDocPayload = sanitizeForFirestore({
          id: student.id,
          uid: student.id,
          name: student.name.slice(0, 200),
          ...(cleanEmail ? { email: cleanEmail } : {}),
          role: 'student' as const,
          studentId: student.id,
          circleId: student.circleId,
          createdAt: new Date().toISOString(),
        });
        await setDoc(doc(db, 'users', student.id), userDocPayload, { merge: true });
      }

      if (isRelink && previousId && (actor.role === 'admin' || actor.role === 'supervisor')) {
        const childCollections = [
          'evaluations',
          'transactions',
          'attendance',
          'redemptions',
          'exam_nominations',
        ];
        await Promise.all(
          childCollections.map(async (colName) => {
            const snap = await getDocs(
              query(collection(db, colName), where('studentId', '==', previousId))
            );
            if (!snap.empty) {
              await Promise.all(
                snap.docs.map((d) =>
                  setDoc(doc(db, colName, d.id), { studentId: student.id }, { merge: true })
                )
              );
            }
          })
        );

        await deleteDoc(doc(db, 'students', previousId)).catch(() => {});
        await deleteDoc(doc(db, 'users', previousId)).catch(() => {});
      }

      firestoreSynced = true;
      updateSyncState({
        status: 'connected',
        lastUpdated: new Date(),
        errorMessage: undefined,
      });
    } catch (err: any) {
      console.warn('Firestore student save/link notice:', err?.message || err);
      firestoreSynced = false;
    }

    this.recalculateCircleStudentCounts();

    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: isRelink ? 'ربط معرّف طالب' : isNew ? 'إضافة طالب جديد' : 'تحديث بيانات طالب',
      details: `${isRelink ? 'تم ربط المعرّف لـ' : isNew ? 'تمت إضافة' : 'تم تعديل'} الطالب ${student.name} في ${this.getCircleById(student.circleId)?.name || 'الحلقة'}${isUidLinked ? ` (UID: ${student.id})` : ''}${firestoreSynced ? '' : ' [لم يكتمل الحفظ السحابي]'}`,
      targetType: 'student',
      targetId: student.id,
    });

    notifySubscribers();

    if (!firestoreSynced) {
      return {
        success: false,
        firestoreSynced: false,
        message: 'تم الحفظ محلياً فقط، لكن تعذر ربط الحساب في قاعدة البيانات السحابية. تأكد من تسجيل الدخول بحساب الدعم الفني وتوفر الاتصال بالإنترنت.',
      };
    }

    return {
      success: true,
      firestoreSynced: true,
      message: isRelink
        ? 'تم ربط معرّف الطالب وحسابه في النظام بنجاح'
        : isNew
        ? isUidLinked
          ? 'تمت إضافة الطالب وربط حسابه في النظام بنجاح'
          : 'تمت إضافة الطالب في السجل بنجاح (بدون UID للدخول)'
        : isUidLinked
        ? 'تم تحديث بيانات الطالب وتأكيد ربط حسابه في النظام'
        : 'تم تحديث بيانات الطالب بنجاح',
    };
  }

  deleteStudent(id: string, actor: { id: string; name: string; role: Role }): { success: boolean; message: string } {
    const students = this.getStudents();
    const student = students.find((s) => s.id === id);
    if (!student) return { success: false, message: 'الطالب غير موجود' };

    const deletedIds = getPersistedDeletedStudentIds();
    deletedIds.add(id);
    savePersistedDeletedStudentIds(deletedIds);
    void syncDeletedStudentsTombstonesToFirestore(deletedIds);

    const filtered = students.filter((s) => s.id !== id);
    saveItem(STORAGE_KEYS.STUDENTS, filtered);
    deleteFromFirestore('students', id);
    if (actor.role === 'admin') {
      deleteFromFirestore('users', id);
    }

    // Purge student's related records locally and in Firestore
    const filterByStudent = <T extends { id: string; studentId?: string }>(key: string) => {
      const items = loadItem<T[]>(key, []);
      const kept = items.filter((item) => {
        if (item.studentId === id) {
          deletedDocIds.add(item.id);
          return false;
        }
        return true;
      });
      if (kept.length !== items.length) {
        saveItem(key, kept);
      }
    };
    filterByStudent<PointTransaction>(STORAGE_KEYS.TRANSACTIONS);
    filterByStudent<EvaluationRecord>(STORAGE_KEYS.EVALUATIONS);
    filterByStudent<AttendanceRecord>(STORAGE_KEYS.ATTENDANCE);
    filterByStudent<RedemptionRequest>(STORAGE_KEYS.REDEMPTIONS);
    filterByStudent<ExamNomination>(STORAGE_KEYS.EXAM_NOMINATIONS);
    void cascadeDeleteStudentInFirestore(id);

    this.recalculateCircleStudentCounts();

    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'حذف طالب',
      details: `تم حذف الطالب ${student.name} وجميع سجلاته المرتبطة نهائياً`,
      targetType: 'student',
      targetId: id,
    });

    notifySubscribers();
    return { success: true, message: 'تم حذف الطالب وسجلاته نهائياً بنجاح' };
  }

  async deleteStudentAsync(
    id: string,
    actor: { id: string; name: string; role: Role }
  ): Promise<{ success: boolean; message: string; firestoreSynced: boolean }> {
    const students = this.getStudents();
    const student = students.find((s) => s.id === id);
    if (!student) {
      return { success: false, firestoreSynced: false, message: 'الطالب غير موجود' };
    }

    if (!auth.currentUser || auth.currentUser.isAnonymous) {
      return {
        success: false,
        firestoreSynced: false,
        message: 'جلسة المصادقة السحابية غير نشطة. يرجى تسجيل الخروج ثم إعادة الدخول بحساب الدعم الفني لإتمام الحذف في قاعدة البيانات.',
      };
    }

    inFlightStudentDeletions.add(id);
    try {
      updateSyncState({
        status: 'syncing',
        pendingWritesCount: currentSyncStatus.pendingWritesCount + 1,
      });

      const deletedIds = getPersistedDeletedStudentIds();
      deletedIds.add(id);
      deletedDocIds.add(id);
      syncedHashes.delete(`students_${id}`);

      // Delete primary student document, any legacy mismatched-ID docs, and tombstone in Firestore first
      await deleteDoc(doc(db, 'students', id));
      try {
        const legacyDocs = await getDocs(query(collection(db, 'students'), where('id', '==', id)));
        if (!legacyDocs.empty) {
          await Promise.all(legacyDocs.docs.map((d) => deleteDoc(doc(db, 'students', d.id))));
        }
      } catch {
        // Ignore query cleanup notice
      }
      if (actor.role === 'admin') {
        await deleteDoc(doc(db, 'users', id)).catch(() => {});
      }
      await syncDeletedStudentsTombstonesToFirestore(deletedIds);
      await cascadeDeleteStudentInFirestore(id);

      savePersistedDeletedStudentIds(deletedIds);

      const filtered = students.filter((s) => s.id !== id);
      saveItem(STORAGE_KEYS.STUDENTS, filtered);

      const filterByStudent = <T extends { id: string; studentId?: string }>(key: string) => {
        const items = loadItem<T[]>(key, []);
        const kept = items.filter((item) => {
          if (item.studentId === id) {
            deletedDocIds.add(item.id);
            return false;
          }
          return true;
        });
        if (kept.length !== items.length) {
          saveItem(key, kept);
        }
      };
      filterByStudent<PointTransaction>(STORAGE_KEYS.TRANSACTIONS);
      filterByStudent<EvaluationRecord>(STORAGE_KEYS.EVALUATIONS);
      filterByStudent<AttendanceRecord>(STORAGE_KEYS.ATTENDANCE);
      filterByStudent<RedemptionRequest>(STORAGE_KEYS.REDEMPTIONS);
      filterByStudent<ExamNomination>(STORAGE_KEYS.EXAM_NOMINATIONS);

      this.recalculateCircleStudentCounts();

      this.addAuditLog({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'حذف طالب',
        details: `تم حذف الطالب ${student.name} (${id}) وجميع سجلاته المرتبطة نهائياً من قاعدة البيانات`,
        targetType: 'student',
        targetId: id,
      });

      updateSyncState({
        status: 'connected',
        lastUpdated: new Date(),
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
        errorMessage: undefined,
      });

      notifySubscribers();
      return {
        success: true,
        firestoreSynced: true,
        message: 'تم حذف الطالب وسجلاته نهائياً من قاعدة البيانات بنجاح',
      };
    } catch (err: any) {
      deletedDocIds.delete(id);
      console.error('Firestore student delete failed:', err);
      updateSyncState({
        status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error',
        errorMessage: err?.message || 'تعذر حذف الطالب من قاعدة البيانات',
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
      });
      const isPerm = err?.code === 'permission-denied';
      return {
        success: false,
        firestoreSynced: false,
        message: isPerm
          ? 'رفض الخادم حذف الطالب (صلاحيات غير كافية). تأكد من تسجيل الدخول بحساب الدعم الفني الرسمي.'
          : 'تعذر حذف الطالب من قاعدة البيانات السحابية. تحقق من الاتصال بالإنترنت وحاول مرة أخرى.',
      };
    } finally {
      inFlightStudentDeletions.delete(id);
    }
  }

  toggleStudentActive(id: string, actor: { id: string; name: string; role: Role }): { success: boolean; active: boolean } {
    const students = this.getStudents();
    const student = students.find((s) => s.id === id);
    if (!student) return { success: false, active: false };

    student.active = !student.active;
    saveItem(STORAGE_KEYS.STUDENTS, students);
    syncToFirestore('students', student);
    this.recalculateCircleStudentCounts();

    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: student.active ? 'تفعيل حساب طالب' : 'تعطيل حساب طالب',
      details: `تم ${student.active ? 'تفعيل' : 'تعطيل'} حساب الطالب ${student.name}`,
      targetType: 'student',
      targetId: id,
    });

    notifySubscribers();
    return { success: true, active: student.active };
  }

  // Circles & Teachers
  getCircles(): Circle[] {
    const circles = loadItem<Circle[]>(STORAGE_KEYS.CIRCLES, INITIAL_CIRCLES);
    let modified = false;
    INITIAL_CIRCLES.forEach((initC) => {
      const existing = circles.find((c) => c.id === initC.id);
      if (existing) {
        if (existing.teacherId !== initC.teacherId || existing.teacherName !== initC.teacherName) {
          existing.teacherId = initC.teacherId;
          existing.teacherName = initC.teacherName;
          modified = true;
        }
      } else {
        circles.push(initC);
        modified = true;
      }
    });
    if (modified) {
      saveItem(STORAGE_KEYS.CIRCLES, circles);
    }
    return circles;
  }

  getCirclesForTeacher(teacherId: string, fallbackCircleId?: string): Circle[] {
    const allCircles = this.getCircles();
    const matchedTeacher = this.getTeachers().find((t) => t.id === teacherId);
    const orderedIds: string[] = [];
    const seen = new Set<string>();

    const addId = (raw?: string) => {
      if (!raw) return;
      const norm = normalizeCircleId(raw);
      if (!seen.has(norm)) {
        seen.add(norm);
        orderedIds.push(norm);
      }
    };

    matchedTeacher?.circleIds?.forEach(addId);
    allCircles.filter((c) => c.teacherId === teacherId).forEach((c) => addId(c.id));

    if (orderedIds.length === 0 && fallbackCircleId) {
      addId(fallbackCircleId);
    }

    const result = orderedIds
      .map((cid) => allCircles.find((c) => c.id === cid))
      .filter((c): c is Circle => Boolean(c));

    if (result.length > 0) return result;
    return allCircles[0] ? [allCircles[0]] : [];
  }

  getCircleById(id: string): Circle | undefined {
    return this.getCircles().find((c) => c.id === id);
  }

  saveCircle(circle: Circle, actor: { id: string; name: string; role: Role }): void {
    const circles = this.getCircles();
    const idx = circles.findIndex((c) => c.id === circle.id);
    if (idx >= 0) {
      circles[idx] = circle;
    } else {
      circles.push(circle);
    }
    saveItem(STORAGE_KEYS.CIRCLES, circles);
    this.markStaticCacheFresh('circles');
    syncToFirestore('circles', circle);

    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: idx >= 0 ? 'تحديث حلقة' : 'إضافة حلقة جديدة',
      details: `${circle.name} بإشراف ${circle.teacherName}`,
      targetType: 'circle',
      targetId: circle.id,
    });

    notifySubscribers();
  }

  private recalculateCircleStudentCounts(): void {
    const students = this.getStudents();
    const circles = this.getCircles();
    circles.forEach((c) => {
      c.studentCount = students.filter((s) => s.circleId === c.id && s.active).length;
    });
    saveItem(STORAGE_KEYS.CIRCLES, circles);
  }

  getTeachers(): Teacher[] {
    const teachers = loadItem<Teacher[]>(STORAGE_KEYS.TEACHERS, INITIAL_TEACHERS);
    let modified = false;
    INITIAL_TEACHERS.forEach((initT) => {
      const existing = teachers.find((t) => t.name === initT.name || t.id === initT.id);
      if (existing) {
        if (existing.id !== initT.id) {
          existing.id = initT.id;
          modified = true;
        }
        const currentIds = Array.isArray(existing.circleIds) ? existing.circleIds : [];
        const mergedIds = [...initT.circleIds];
        currentIds.forEach((cid) => {
          if (!mergedIds.includes(cid)) mergedIds.push(cid);
        });
        if (
          mergedIds.length !== currentIds.length ||
          mergedIds.some((cid, idx) => currentIds[idx] !== cid)
        ) {
          existing.circleIds = mergedIds;
          modified = true;
        }
      } else {
        teachers.push(initT);
        modified = true;
      }
    });
    if (modified) {
      saveItem(STORAGE_KEYS.TEACHERS, teachers);
    }
    return teachers;
  }

  saveTeacher(teacher: Teacher, actor: { id: string; name: string; role: Role }): void {
    const teachers = this.getTeachers();
    const idx = teachers.findIndex((t) => t.id === teacher.id);
    if (idx >= 0) {
      teachers[idx] = teacher;
    } else {
      teachers.push(teacher);
    }
    saveItem(STORAGE_KEYS.TEACHERS, teachers);
    this.markStaticCacheFresh('teachers');
    syncToFirestore('teachers', teacher);

    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: idx >= 0 ? 'تعديل بيانات معلم' : 'إضافة معلم جديد',
      details: `المعلم ${teacher.name} (${teacher.email})`,
      targetType: 'teacher',
      targetId: teacher.id,
    });

    notifySubscribers();
  }

  deleteTeacher(id: string, actor: { id: string; name: string; role: Role }): void {
    const teachers = this.getTeachers();
    const teacher = teachers.find((t) => t.id === id);
    const filtered = teachers.filter((t) => t.id !== id);
    saveItem(STORAGE_KEYS.TEACHERS, filtered);
    this.markStaticCacheFresh('teachers');
    deleteFromFirestore('teachers', id);

    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'حذف معلم',
      details: `تم حذف المعلم ${teacher?.name || id}`,
      targetType: 'teacher',
      targetId: id,
    });

    notifySubscribers();
  }

  // Transactions & Points
  getTransactions(filter?: { studentId?: string }): PointTransaction[] {
    const all = loadItem<PointTransaction[]>(STORAGE_KEYS.TRANSACTIONS, INITIAL_TRANSACTIONS).filter(
      (t) => !isTransactionBeforeStart(t)
    );
    if (filter?.studentId) {
      return all.filter((t) => t.studentId === filter.studentId);
    }
    return all;
  }

  addPointTransaction(params: {
    studentId: string;
    amount: number;
    type: PointTransaction['type'];
    reason: string;
    note?: string;
    actorId?: string;
    createdBy: string;
    createdByRole: Role;
    idempotencyKey?: string;
  }): { success: boolean; message: string; transaction?: PointTransaction; duplicate?: boolean } {
    const students = this.getStudents();
    const studentIndex = students.findIndex((s) => s.id === params.studentId);

    if (studentIndex === -1) {
      return { success: false, message: 'الطالب غير موجود' };
    }

    const student = students[studentIndex];
    const balanceBefore = student.currentPoints;
    const transactions = this.getTransactions();

    if (params.idempotencyKey) {
      const existing = transactions.find((t) => t.idempotencyKey === params.idempotencyKey);
      if (existing) {
        return {
          success: false,
          duplicate: true,
          message: `تم تسجيل هذه العملية مسبقاً اليوم (${params.reason}) ولم يتم تكرار النقاط.`,
          transaction: existing,
        };
      }
    }

    if (params.amount < 0 && balanceBefore + params.amount < 0) {
      return {
        success: false,
        message: `رصيد الطالب لا يكفي (${balanceBefore} نقطة متاحة فقط).`,
      };
    }

    const officialCreatedBy =
      params.createdByRole === 'admin' || (params.createdBy || '').includes('بسيل')
        ? 'الدعم الفني'
        : params.createdBy;

    const newTx: PointTransaction = {
      id: `tx_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      studentId: student.id,
      studentName: student.name,
      amount: params.amount,
      type: params.type,
      reason: params.reason,
      date: new Date().toISOString().split('T')[0],
      createdBy: officialCreatedBy,
      createdByRole: params.createdByRole,
      idempotencyKey: params.idempotencyKey,
    };

    transactions.unshift(newTx);
    saveItem(STORAGE_KEYS.TRANSACTIONS, transactions);
    syncToFirestore('transactions', newTx);

    // Compute balanceAfter directly from authoritative balanceBefore + delta
    const balanceAfter = Math.max(0, balanceBefore + params.amount);

    // Update student denormalized current points immediately
    student.currentPoints = balanceAfter;
    student.lastActivityDate = newTx.date;
    students[studentIndex] = student;
    saveItem(STORAGE_KEYS.STUDENTS, students);
    if (params.createdByRole === 'student') {
      void updateDoc(doc(db, 'students', student.id), {
        currentPoints: balanceAfter,
        lastActivityDate: newTx.date,
      }).catch((err: any) => {
        console.warn("Firestore sync notice on 'students':", err?.message || err);
      });
    } else if (params.type === 'refund' && params.amount > 0) {
      void updateDoc(doc(db, 'students', student.id), {
        currentPoints: increment(params.amount),
        lastActivityDate: newTx.date,
      }).catch(() => {
        syncToFirestore('students', student);
      });
    } else {
      syncToFirestore('students', student);
    }

    if (params.type === 'admin_bonus' || params.type === 'admin_correction' || params.createdByRole === 'admin') {
      const cleanNote = params.note?.trim();
      const signedAmountText = `${params.amount >= 0 ? `+${params.amount}` : params.amount}`;
      const isReversal = params.reason.startsWith('تصحيح عكسي');
      const actionTitle = isReversal
        ? 'تصحيح عكسي للنقاط'
        : params.amount >= 0
        ? 'إضافة نقاط إدارية'
        : 'خصم نقاط إداري';

      const detailParts = [
        `الطالب: ${student.name}`,
        `التعديل: ${signedAmountText}`,
        `الرصيد: ${balanceBefore} ← ${balanceAfter}`,
        `السبب: ${params.reason}`,
        ...(cleanNote ? [`ملاحظة: ${cleanNote}`] : []),
        `المسؤول: ${officialCreatedBy}`,
      ];

      this.addAuditLog({
        actorId: params.actorId || officialCreatedBy,
        actorName: officialCreatedBy,
        actorRole: params.createdByRole,
        action: actionTitle,
        details: detailParts.join(' | '),
        targetType: 'point',
        targetId: student.id,
      });
    }

    notifySubscribers();
    return {
      success: true,
      message: `تم تسجيل العملية بنجاح (${params.amount >= 0 ? '+' : ''}${params.amount} نقطة).`,
      transaction: newTx,
    };
  }

  /**
   * Admin-only: Deletes all additional (non-daily-evaluation) point transactions
   * for a specific student from Firestore and local cache (e.g. redemptions, refunds,
   * admin bonuses/corrections), keeping daily teacher evaluations intact.
   */
  async deleteStudentAdditionalTransactionsAsync(
    studentId: string
  ): Promise<{ success: boolean; deletedCount: number; newBalance: number; message: string }> {
    const actor = this.activeUser;
    if (!actor || actor.role !== 'admin') {
      return {
        success: false,
        deletedCount: 0,
        newBalance: 0,
        message: 'هذه العملية متاحة للدعم الفني فقط.',
      };
    }

    if (!auth.currentUser || auth.currentUser.isAnonymous) {
      return {
        success: false,
        deletedCount: 0,
        newBalance: 0,
        message: 'جلسة المصادقة السحابية غير نشطة. يرجى إعادة تسجيل الدخول بحساب الدعم الفني.',
      };
    }

    const students = this.getStudents();
    const studentIndex = students.findIndex((s) => s.id === studentId);
    if (studentIndex === -1) {
      return {
        success: false,
        deletedCount: 0,
        newBalance: 0,
        message: 'الطالب غير موجود.',
      };
    }
    const student = students[studentIndex];

    const isDailyEvalTransaction = (tx: PointTransaction): boolean =>
      tx.type !== 'admin_bonus' &&
      tx.type !== 'admin_correction' &&
      tx.type !== 'reward_redemption' &&
      tx.type !== 'refund' &&
      tx.type !== 'attendance' &&
      Boolean(
        tx.idempotencyKey?.includes('daily_eval') ||
          tx.id?.includes('eval') ||
          tx.reason?.startsWith('تقييم يوم')
      );

    try {
      updateSyncState({
        status: 'syncing',
        pendingWritesCount: currentSyncStatus.pendingWritesCount + 1,
      });

      const txIdsToDelete = new Set<string>();
      const txSnap = await getDocs(
        query(collection(db, 'transactions'), where('studentId', '==', studentId))
      );
      txSnap.docs.forEach((d) => {
        const tx = d.data() as PointTransaction;
        if (!isDailyEvalTransaction(tx)) {
          txIdsToDelete.add(d.id);
          if (tx.id) txIdsToDelete.add(tx.id);
        }
      });

      const localTxs = loadItem<PointTransaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
      localTxs.forEach((tx) => {
        if (tx.studentId === studentId && !isDailyEvalTransaction(tx) && tx.id) {
          txIdsToDelete.add(tx.id);
        }
      });

      txIdsToDelete.forEach((id) => {
        deletedDocIds.add(id);
        syncedHashes.delete(`transactions_${id}`);
      });

      const docIdsFromServer = txSnap.docs
        .filter((d) => !isDailyEvalTransaction(d.data() as PointTransaction))
        .map((d) => d.id);
      const uniqueServerDeletes = Array.from(new Set([...docIdsFromServer, ...txIdsToDelete]));

      await Promise.all(
        uniqueServerDeletes.map((docId) =>
          deleteDoc(doc(db, 'transactions', docId)).catch((err) => {
            console.warn('Transaction delete notice:', docId, err?.message || err);
          })
        )
      );

      const remainingTxs = localTxs.filter(
        (tx) => !(tx.studentId === studentId && (!isDailyEvalTransaction(tx) || txIdsToDelete.has(tx.id)))
      );
      saveItem(STORAGE_KEYS.TRANSACTIONS, remainingTxs);

      const remainingServerTxs = txSnap.docs
        .map((d) => d.data() as PointTransaction)
        .filter((tx) => isDailyEvalTransaction(tx));
      const recomputedMap = computeStudentBalancesMap(remainingServerTxs);
      const newBalance = recomputedMap.get(studentId) ?? 0;
      const updatedStudent: Student = { ...student, currentPoints: newBalance };
      students[studentIndex] = updatedStudent;
      saveItem(STORAGE_KEYS.STUDENTS, students);
      await syncToFirestore('students', updatedStudent);

      this.addAuditLog({
        actorId: actor.id,
        actorName: 'الدعم الفني',
        actorRole: 'admin',
        action: 'حذف العمليات الإضافية للطالب',
        details: `تم حذف ${txIdsToDelete.size} عملية إضافية للطالب ${student.name}، الرصيد المتبقي من التقييمات: ${newBalance} نقطة`,
        targetType: 'point',
        targetId: studentId,
      });

      updateSyncState({
        status: 'connected',
        lastUpdated: new Date(),
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
        errorMessage: undefined,
      });

      notifySubscribers();
      return {
        success: true,
        deletedCount: txIdsToDelete.size,
        newBalance,
        message:
          txIdsToDelete.size > 0
            ? `تم حذف ${txIdsToDelete.size} من العمليات الإضافية بنجاح (الرصيد الحالي: ${newBalance} نقطة).`
            : 'لا توجد عمليات إضافية مسجلة لهذا الطالب.',
      };
    } catch (err: any) {
      updateSyncState({
        status: 'error',
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
        errorMessage: err?.message || 'تعذر حذف العمليات الإضافية.',
      });
      return {
        success: false,
        deletedCount: 0,
        newBalance: student.currentPoints,
        message: err?.message || 'تعذر حذف العمليات الإضافية من قاعدة البيانات.',
      };
    }
  }

  /**
   * Admin-only: Completely resets a student's points balance to 0 by deleting all of
   * their transactions, daily point evaluations, and store redemptions from Firestore
   * and local cache while keeping their profile, circle, credentials, and attendance intact.
   */
  async resetStudentPointsAndLedgerAsync(studentId: string): Promise<{
    success: boolean;
    deletedTransactions: number;
    deletedEvaluations: number;
    deletedRedemptions: number;
    message: string;
  }> {
    const actor = this.activeUser;
    if (!actor || actor.role !== 'admin') {
      return {
        success: false,
        deletedTransactions: 0,
        deletedEvaluations: 0,
        deletedRedemptions: 0,
        message: 'هذه العملية متاحة للدعم الفني فقط.',
      };
    }

    if (!auth.currentUser || auth.currentUser.isAnonymous) {
      return {
        success: false,
        deletedTransactions: 0,
        deletedEvaluations: 0,
        deletedRedemptions: 0,
        message: 'جلسة المصادقة السحابية غير نشطة. يرجى إعادة تسجيل الدخول بحساب الدعم الفني.',
      };
    }

    const students = this.getStudents();
    const studentIndex = students.findIndex((s) => s.id === studentId);
    if (studentIndex === -1) {
      return {
        success: false,
        deletedTransactions: 0,
        deletedEvaluations: 0,
        deletedRedemptions: 0,
        message: 'الطالب غير موجود.',
      };
    }
    const student = students[studentIndex];

    try {
      updateSyncState({
        status: 'syncing',
        pendingWritesCount: currentSyncStatus.pendingWritesCount + 1,
      });

      const [txSnap, evalSnap, redSnap] = await Promise.all([
        getDocs(query(collection(db, 'transactions'), where('studentId', '==', studentId))),
        getDocs(query(collection(db, 'evaluations'), where('studentId', '==', studentId))),
        getDocs(query(collection(db, 'redemptions'), where('studentId', '==', studentId))),
      ]);

      const localTxs = loadItem<PointTransaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
      const localEvals = loadItem<EvaluationRecord[]>(STORAGE_KEYS.EVALUATIONS, []);
      const localReds = loadItem<RedemptionRequest[]>(STORAGE_KEYS.REDEMPTIONS, []);

      const txIds = new Set<string>(txSnap.docs.map((d) => d.id));
      localTxs.forEach((t) => {
        if (t.studentId === studentId && t.id) txIds.add(t.id);
      });

      const evalIds = new Set<string>(evalSnap.docs.map((d) => d.id));
      localEvals.forEach((e) => {
        if (e.studentId === studentId && e.id) evalIds.add(e.id);
      });

      const redIds = new Set<string>(redSnap.docs.map((d) => d.id));
      localReds.forEach((r) => {
        if (r.studentId === studentId && r.id) redIds.add(r.id);
      });

      txIds.forEach((id) => {
        deletedDocIds.add(id);
        syncedHashes.delete(`transactions_${id}`);
      });
      evalIds.forEach((id) => {
        deletedDocIds.add(id);
        syncedHashes.delete(`evaluations_${id}`);
      });
      redIds.forEach((id) => {
        deletedDocIds.add(id);
        syncedHashes.delete(`redemptions_${id}`);
      });

      await Promise.all([
        ...Array.from(txIds).map((docId) =>
          deleteDoc(doc(db, 'transactions', docId)).catch((err) => {
            console.warn('Reset tx delete notice:', docId, err?.message || err);
          })
        ),
        ...Array.from(evalIds).map((docId) =>
          deleteDoc(doc(db, 'evaluations', docId)).catch((err) => {
            console.warn('Reset eval delete notice:', docId, err?.message || err);
          })
        ),
        ...Array.from(redIds).map((docId) =>
          deleteDoc(doc(db, 'redemptions', docId)).catch((err) => {
            console.warn('Reset redemption delete notice:', docId, err?.message || err);
          })
        ),
      ]);

      saveItem(
        STORAGE_KEYS.TRANSACTIONS,
        localTxs.filter((t) => t.studentId !== studentId && !txIds.has(t.id))
      );
      saveItem(
        STORAGE_KEYS.EVALUATIONS,
        localEvals.filter((e) => e.studentId !== studentId && !evalIds.has(e.id))
      );
      saveItem(
        STORAGE_KEYS.REDEMPTIONS,
        localReds.filter((r) => r.studentId !== studentId && !redIds.has(r.id))
      );

      const resetStudent: Student = { ...student, currentPoints: 0 };
      students[studentIndex] = resetStudent;
      saveItem(STORAGE_KEYS.STUDENTS, students);
      await syncToFirestore('students', resetStudent);

      this.addAuditLog({
        actorId: actor.id,
        actorName: 'الدعم الفني',
        actorRole: 'admin',
        action: 'تصفير سجل ورصيد الطالب',
        details: `تم تصفير رصيد الطالب ${student.name} إلى 0 وحذف ${txIds.size} عملية و${evalIds.size} تقييم و${redIds.size} طلب متجر نهائياً`,
        targetType: 'point',
        targetId: studentId,
      });

      updateSyncState({
        status: 'connected',
        lastUpdated: new Date(),
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
        errorMessage: undefined,
      });

      notifySubscribers();
      return {
        success: true,
        deletedTransactions: txIds.size,
        deletedEvaluations: evalIds.size,
        deletedRedemptions: redIds.size,
        message: `تم تصفير رصيد وسجل الطالب (${student.name}) إلى 0 نقطة بنجاح.`,
      };
    } catch (err: any) {
      updateSyncState({
        status: 'error',
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
        errorMessage: err?.message || 'تعذر تصفير سجل الطالب.',
      });
      return {
        success: false,
        deletedTransactions: 0,
        deletedEvaluations: 0,
        deletedRedemptions: 0,
        message: err?.message || 'تعذر تصفير سجل ورصيد الطالب في قاعدة البيانات.',
      };
    }
  }

  // Attendance
  recordAttendance(params: {
    studentId: string;
    circleId: string;
    status: 'present' | 'absent' | 'excused';
    date: string;
    session: string;
    teacherName: string;
  }): { success: boolean; message: string; pointsAwarded: number; duplicate?: boolean } {
    const attendanceRecords = loadItem<AttendanceRecord[]>(STORAGE_KEYS.ATTENDANCE, []);
    const students = this.getStudents();
    const student = students.find((s) => s.id === params.studentId);
    if (!student) return { success: false, message: 'الطالب غير موجود', pointsAwarded: 0 };

    const rules = this.getPointRules();
    const idempotencyKey = `student_${params.studentId}:${params.date}:attendance:${params.session}`;

    const existingIndex = attendanceRecords.findIndex(
      (r) => r.studentId === params.studentId && r.date === params.date && r.session === params.session
    );

    let pointsToAward = 0;
    if (params.status === 'present') {
      pointsToAward = rules.attendance ?? rules.attendanceEarly ?? 2;
    }

    if (existingIndex >= 0) {
      const existing = attendanceRecords[existingIndex];
      if (existing.status === params.status) {
        return {
          success: false,
          duplicate: true,
          message: `تم تحضير الطالب ${student.name} كـ (${params.status === 'present' ? 'حاضر' : params.status === 'excused' ? 'معتذر' : 'غائب'}) مسبقاً اليوم.`,
          pointsAwarded: 0,
        };
      }
      existing.status = params.status;
      existing.pointsAwarded = pointsToAward;
      attendanceRecords[existingIndex] = existing;
      syncToFirestore('attendance', existing);
    } else {
      const record: AttendanceRecord = {
        id: `att_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        studentId: student.id,
        studentName: student.name,
        circleId: params.circleId,
        date: params.date,
        session: params.session,
        status: params.status,
        pointsAwarded: pointsToAward,
        recordedBy: params.teacherName,
        timestamp: new Date().toISOString(),
      };
      attendanceRecords.unshift(record);
      syncToFirestore('attendance', record);
    }

    saveItem(STORAGE_KEYS.ATTENDANCE, attendanceRecords);

    if (params.status === 'present') {
      const txResult = this.addPointTransaction({
        studentId: student.id,
        amount: pointsToAward,
        type: 'attendance',
        reason: `حضور الحلقة (${params.session})`,
        createdBy: params.teacherName,
        createdByRole: 'teacher',
        idempotencyKey,
      });

      if (txResult.duplicate) {
        return {
          success: true,
          duplicate: true,
          message: `تم تحديث الحضور، ونقاط الحضور مسجلة بالفعل اليوم (${pointsToAward} نقاط).`,
          pointsAwarded: 0,
        };
      }
    }

    const freshStudents = this.getStudents();
    const sIdx = freshStudents.findIndex((s) => s.id === params.studentId);
    if (sIdx >= 0) {
      if (params.status === 'present') {
        freshStudents[sIdx].streakDays = (freshStudents[sIdx].streakDays || 0) + 1;
        freshStudents[sIdx].consecutiveAbsences = 0;
        freshStudents[sIdx].daysWithoutLog = 0;
        freshStudents[sIdx].lastActivityDate = params.date;
      } else if (params.status === 'absent') {
        freshStudents[sIdx].streakDays = 0;
        freshStudents[sIdx].consecutiveAbsences = (freshStudents[sIdx].consecutiveAbsences || 0) + 1;
        if (freshStudents[sIdx].consecutiveAbsences >= 3) {
          freshStudents[sIdx].attentionReason = `غياب متكرر (${freshStudents[sIdx].consecutiveAbsences} أيام متتالية)`;
        }
      }
      saveItem(STORAGE_KEYS.STUDENTS, freshStudents);
      syncToFirestore('students', freshStudents[sIdx]);
    }

    notifySubscribers();
    return {
      success: true,
      message:
        params.status === 'present'
          ? `تم تحضير ${student.name} وتمت إضافة +${pointsToAward} نقاط إلى رصيده! 🌟`
          : `تم تسجيل ${student.name} كـ ${params.status === 'excused' ? 'معتذر' : 'غائب'} بنجاح.`,
      pointsAwarded: pointsToAward,
    };
  }

  getAttendanceHistory(circleId?: string, date?: string): AttendanceRecord[] {
    let records = loadItem<AttendanceRecord[]>(STORAGE_KEYS.ATTENDANCE, []).filter(
      (r) => !isAttendanceBeforeStart(r)
    );
    if (circleId) records = records.filter((r) => r.circleId === circleId);
    if (date) records = records.filter((r) => r.date === date);
    return records;
  }

  private getAttendanceStatsMapForPeriod(
    period: 'week' | 'month' | 'all'
  ): Map<string, StudentAttendanceStats> {
    const evalVer = storageVersion.get(STORAGE_KEYS.EVALUATIONS) || 0;
    const attVer = storageVersion.get(STORAGE_KEYS.ATTENDANCE) || 0;
    const dayKey = period === 'all' ? 'all' : new Date().toISOString().split('T')[0];

    const cached = attendanceStatsCache.get(period);
    if (cached && cached.evalVer === evalVer && cached.attVer === attVer && cached.dayKey === dayKey) {
      return cached.map;
    }

    let effectiveMin: string | null = null;
    if (period !== 'all') {
      const now = new Date();
      let minDate = '';
      if (period === 'week') {
        const d = new Date(now);
        d.setDate(d.getDate() - d.getDay());
        minDate = d.toISOString().split('T')[0];
      } else if (period === 'month') {
        const d = new Date(now.getFullYear(), now.getMonth(), 1);
        minDate = d.toISOString().split('T')[0];
      }
      effectiveMin = minDate && minDate > RECORDING_START_DATE ? minDate : RECORDING_START_DATE;
    }

    const evals = loadItem<EvaluationRecord[]>(STORAGE_KEYS.EVALUATIONS, INITIAL_EVALUATIONS);
    const attendance = loadItem<AttendanceRecord[]>(STORAGE_KEYS.ATTENDANCE, []);
    const allStudents = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS);
    const studentCircleMap = new Map<string, string>();
    allStudents.forEach((st) => {
      if (st?.id && st.circleId) {
        studentCircleMap.set(st.id, normalizeCircleId(st.circleId));
      }
    });

    const byStudent = new Map<string, Map<string, 'present' | 'absent' | 'excused'>>();

    for (let i = 0; i < evals.length; i++) {
      const e = evals[i];
      if (!e || !e.studentId || !e.date || isEvaluationBeforeStart(e)) continue;
      if (effectiveMin && e.date < effectiveMin) continue;

      const att = e.attendance;
      const attPts = typeof e.attendancePoints === 'number' ? e.attendancePoints : undefined;
      const isPresent =
        att === 'early' ||
        att === 'late' ||
        attPts === 2 ||
        attPts === 1 ||
        (att as any) === 2 ||
        (att as any) === 1 ||
        (att as any) === '2' ||
        (att as any) === '1';
      const isAbsent =
        att === 'absent' ||
        attPts === 0 ||
        (att as any) === 0 ||
        (att as any) === '0';

      if (!isPresent && !isAbsent) continue;

      // Skip ghost 0-point absent evaluations written by a previous circle after the student transferred
      const currentCircle = studentCircleMap.get(e.studentId);
      const evalCircle = e.circleId ? normalizeCircleId(e.circleId) : null;
      if (isAbsent && !isPresent && currentCircle && evalCircle && evalCircle !== currentCircle && getEvaluationPointsValue(e) <= 0) {
        continue;
      }

      let dateStatusMap = byStudent.get(e.studentId);
      if (!dateStatusMap) {
        dateStatusMap = new Map<string, 'present' | 'absent' | 'excused'>();
        byStudent.set(e.studentId, dateStatusMap);
      }
      // Never let a ghost/duplicate absent record overwrite a present record on the same day
      const existingStatus = dateStatusMap.get(e.date);
      if (existingStatus === 'present' && !isPresent) continue;
      dateStatusMap.set(e.date, isPresent ? 'present' : 'absent');
    }

    for (let i = 0; i < attendance.length; i++) {
      const a = attendance[i];
      if (!a || !a.studentId || !a.date || isAttendanceBeforeStart(a)) continue;
      if (effectiveMin && a.date < effectiveMin) continue;

      let dateStatusMap = byStudent.get(a.studentId);
      if (!dateStatusMap) {
        dateStatusMap = new Map<string, 'present' | 'absent' | 'excused'>();
        byStudent.set(a.studentId, dateStatusMap);
      }
      if (!dateStatusMap.has(a.date)) {
        dateStatusMap.set(a.date, a.status);
      }
    }

    const statsMap = new Map<string, StudentAttendanceStats>();

    byStudent.forEach((dateStatusMap, sid) => {
      let presentDays = 0;
      let absentDays = 0;
      let excusedDays = 0;

      dateStatusMap.forEach((status) => {
        if (status === 'present') presentDays++;
        else if (status === 'absent') absentDays++;
        else if (status === 'excused') excusedDays++;
      });

      const totalSessions = presentDays + absentDays;
      const hasRecords = totalSessions > 0;
      const attendanceRate = hasRecords ? Math.round((presentDays / totalSessions) * 100) : 0;

      const sortedEntries = Array.from(dateStatusMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
      let currentStreak = 0;
      let maxStreak = 0;
      let currentConsecutiveAbsences = 0;

      for (let i = 0; i < sortedEntries.length; i++) {
        const status = sortedEntries[i][1];
        if (status === 'present') {
          currentStreak++;
          currentConsecutiveAbsences = 0;
          if (currentStreak > maxStreak) {
            maxStreak = currentStreak;
          }
        } else if (status === 'absent') {
          currentStreak = 0;
          currentConsecutiveAbsences++;
        }
      }

      statsMap.set(sid, {
        presentDays,
        absentDays,
        excusedDays,
        totalSessions,
        attendanceRate,
        hasRecords,
        streakDays: hasRecords ? currentStreak : 0,
        maxStreakDays: hasRecords ? maxStreak : 0,
        consecutiveAbsences: hasRecords ? currentConsecutiveAbsences : 0,
      });
    });

    attendanceStatsCache.set(period, { evalVer, attVer, dayKey, map: statsMap });
    return statsMap;
  }

  getStudentAttendanceStats(studentId: string, period?: 'week' | 'month' | 'all'): StudentAttendanceStats {
    const statsMap = this.getAttendanceStatsMapForPeriod(period || 'all');
    const found = statsMap.get(studentId);
    return found ? { ...found } : { ...EMPTY_ATTENDANCE_STATS };
  }

  public reconcileStudentAttendance(): void {
    if (!this.hasEvaluationsScope) return;
    try {
      const students = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS);
      let modified = false;

      students.forEach((s) => {
        const inEvalScope =
          (this.ledgerScope === 'all' && !this.scopedCircleId && !this.scopedStudentId) ||
          (this.scopedStudentId && s.id === this.scopedStudentId) ||
          (this.scopedCircleIds.size > 0 && this.scopedCircleIds.has(normalizeCircleId(s.circleId))) ||
          (this.scopedCircleId && normalizeCircleId(s.circleId) === this.scopedCircleId);

        if (!inEvalScope) return;

        const hasFullHistoryForStudent =
          this.ledgerScope === 'student' ||
          this.fullLedgerLoaded ||
          this.studentFullLedgerFetchedAt.has(s.id) ||
          typeof s.attendanceRate !== 'number';
        if (!hasFullHistoryForStudent) return;

        const stats = this.getStudentAttendanceStats(s.id);
        if (
          s.attendanceRate !== stats.attendanceRate ||
          s.streakDays !== stats.streakDays ||
          s.consecutiveAbsences !== stats.consecutiveAbsences
        ) {
          s.attendanceRate = stats.attendanceRate;
          s.streakDays = stats.streakDays;
          s.consecutiveAbsences = stats.consecutiveAbsences;
          modified = true;
        }
      });

      if (modified) {
        saveItem(STORAGE_KEYS.STUDENTS, students);
      }
    } catch (e) {
      console.warn('Student attendance reconciliation notice:', e);
    }
  }

  // Evaluations
  recordEvaluation(params: {
    studentId: string;
    circleId: string;
    date: string;
    memorizationScore: 'full' | 'partial' | 'none';
    revisionScore: 'full' | 'partial' | 'none';
    behaviorScore?: 'excellent' | 'good' | 'average';
    notes?: string;
    teacherName: string;
  }): { success: boolean; message: string; totalPoints: number } {
    if (isBeforeRecordingStart(params.date)) {
      return {
        success: false,
        message: 'الأيام السابقة مغلقة؛ يبدأ الرصد المعتمد من يوم الأحد 15 نوفمبر',
        totalPoints: 0,
      };
    }
    const students = this.getStudents();
    const student = students.find((s) => s.id === params.studentId);
    if (!student) return { success: false, message: 'الطالب غير موجود', totalPoints: 0 };

    const rules = this.getPointRules();
    let memPoints = 0;
    if (params.memorizationScore === 'full') memPoints = rules.memorizationFull ?? 2;
    else if (params.memorizationScore === 'partial') memPoints = rules.memorizationPartial ?? 1;

    let revPoints = 0;
    if (params.revisionScore === 'full') revPoints = rules.revisionFull ?? 2;
    else if (params.revisionScore === 'partial') revPoints = rules.revisionPartial ?? 1;

    let behPoints = 0;
    if (params.behaviorScore === 'excellent') behPoints = rules.excellenceBonus ?? 1;

    const totalPoints = memPoints + revPoints + behPoints;

    const evals = loadItem<EvaluationRecord[]>(STORAGE_KEYS.EVALUATIONS, []);
    const evalRecord: EvaluationRecord = {
      id: `eval_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      studentId: student.id,
      studentName: student.name,
      circleId: params.circleId,
      date: params.date,
      memorizationScore: params.memorizationScore,
      revisionScore: params.revisionScore,
      behaviorScore: params.behaviorScore,
      pointsAwarded: totalPoints,
      notes: params.notes,
      recordedBy: params.teacherName,
      timestamp: new Date().toISOString(),
    };
    evals.unshift(evalRecord);
    saveItem(STORAGE_KEYS.EVALUATIONS, evals);
    syncToFirestore('evaluations', evalRecord);

    if (memPoints > 0) {
      this.addPointTransaction({
        studentId: student.id,
        amount: memPoints,
        type: 'memorization',
        reason: `تسميع الحفظ (${params.memorizationScore === 'full' ? 'كامل المطلوب' : 'جزء من المطلوب'})`,
        createdBy: params.teacherName,
        createdByRole: 'teacher',
      });
    }

    if (revPoints > 0) {
      this.addPointTransaction({
        studentId: student.id,
        amount: revPoints,
        type: 'revision',
        reason: `مراجعة السور المقررة (${params.revisionScore === 'full' ? 'كاملة ومتقنة' : 'جزئية'})`,
        createdBy: params.teacherName,
        createdByRole: 'teacher',
      });
    }

    if (behPoints > 0) {
      this.addPointTransaction({
        studentId: student.id,
        amount: behPoints,
        type: 'task',
        reason: 'تميز في الأدب والسمت القرآني في الحلقة',
        createdBy: params.teacherName,
        createdByRole: 'teacher',
      });
    }

    const freshStudents = this.getStudents();
    const sIdx = freshStudents.findIndex((s) => s.id === params.studentId);
    if (sIdx >= 0) {
      freshStudents[sIdx].daysWithoutLog = 0;
      freshStudents[sIdx].lastActivityDate = params.date;
      if (params.memorizationScore === 'full' && params.revisionScore === 'full') {
        freshStudents[sIdx].memorizationRating = 'ممتاز';
      }
      saveItem(STORAGE_KEYS.STUDENTS, freshStudents);
      syncToFirestore('students', freshStudents[sIdx]);
    }

    notifySubscribers();
    return {
      success: true,
      message: `تم تسجيل تقييم ${student.name} بنجاح وإضافة ${totalPoints} نقطة! 🎉`,
      totalPoints,
    };
  }

  getEvaluationsList(): EvaluationRecord[] {
    return loadItem<EvaluationRecord[]>(STORAGE_KEYS.EVALUATIONS, INITIAL_EVALUATIONS).filter(
      (e) => !isEvaluationBeforeStart(e)
    );
  }

  getEvaluationsHistory(studentId?: string): EvaluationRecord[] {
    const records = this.getEvaluationsList();
    if (!studentId) return records;

    const student = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS).find(
      (s) => s.id === studentId
    );
    const currentCircleId = student?.circleId;

    const byDate = new Map<string, EvaluationRecord[]>();
    records.forEach((r) => {
      if (r.studentId !== studentId) return;
      const dateKey = r.date?.includes('T') ? r.date.split('T')[0] : r.date || '';
      if (!dateKey) return;
      const list = byDate.get(dateKey) || [];
      list.push(r);
      byDate.set(dateKey, list);
    });

    const cleaned: EvaluationRecord[] = [];
    byDate.forEach((candidates) => {
      const best = pickAuthoritativeEvaluation(candidates, currentCircleId);
      if (best) cleaned.push(best);
    });
    return cleaned;
  }

  saveDailyEvaluation(params: {
    studentId: string;
    circleId: string;
    date: string;
    dayName?: string;
    attendance?: 'early' | 'late' | 'absent' | null;
    disciplineScore?: number | null;
    uniformScore?: number | null;
    memorizationScore?: number | null;
    revisionScore?: number | null;
    familyMeetingScore?: number;
    notes?: string;
    teacherName: string;
    teacherId?: string;
  }): {
    success: boolean;
    message: string;
    record: EvaluationRecord;
    deltaPoints: number;
    syncPromise?: Promise<FirestoreWriteResult>;
  } {
    const students = this.getStudents();
    const student = students.find((s) => s.id === params.studentId);
    if (!student) {
      return { success: false, message: 'الطالب غير موجود', record: {} as any, deltaPoints: 0 };
    }

    const rules = this.getPointRules();
    let attPoints = 0;
    if (params.attendance === 'early') attPoints = rules.attendanceEarly ?? 2;
    else if (params.attendance === 'late') attPoints = rules.attendanceLate ?? 1;
    else if (params.attendance === 'absent') attPoints = rules.attendanceAbsent ?? 0;
    else attPoints = 0;

    const discPts = typeof params.disciplineScore === 'number' ? params.disciplineScore : 0;
    const uniPts = typeof params.uniformScore === 'number' ? params.uniformScore : 0;
    const memPts = typeof params.memorizationScore === 'number' ? params.memorizationScore : 0;
    const revPts = typeof params.revisionScore === 'number' ? params.revisionScore : 0;

    const totalPoints = attPoints + discPts + uniPts + memPts + revPts;

    const accurateDayName = getArabicDayName(params.date);

    if (!isCircleDay(params.date)) {
      return {
        success: false,
        message: 'الرصد متاح فقط لأيام الحلقات المقررة من الأحد إلى الأربعاء',
        record: {} as EvaluationRecord,
        deltaPoints: 0,
      };
    }

    if (!isDateOpenForRecording(params.date)) {
      const lockReason = getRecordingDateLockReason(params.date);
      return {
        success: false,
        message:
          lockReason === 'before_start'
            ? 'الأيام السابقة مغلقة؛ يبدأ الرصد المعتمد من يوم الأحد 15 نوفمبر'
            : 'الأيام القادمة مغلقة حالياً وسيُفتح الرصد عند حلول موعدها',
        record: {} as EvaluationRecord,
        deltaPoints: 0,
      };
    }

    const evals = this.getEvaluationsList();
    const existingIndex = evals.findIndex((e) => e.studentId === params.studentId && e.date === params.date);
    const oldEvalRecord = existingIndex >= 0 ? evals[existingIndex] : undefined;
    const oldEvalPoints = oldEvalRecord
      ? typeof oldEvalRecord.totalPoints === 'number'
        ? oldEvalRecord.totalPoints
        : oldEvalRecord.pointsAwarded || 0
      : 0;

    let evalRecord: EvaluationRecord;

    if (existingIndex >= 0) {
      const old = evals[existingIndex];
      evalRecord = {
        ...old,
        circleId: params.circleId,
        attendance: params.attendance || undefined,
        attendancePoints: attPoints,
        disciplineScore: typeof params.disciplineScore === 'number' ? params.disciplineScore : undefined,
        uniformScore: typeof params.uniformScore === 'number' ? params.uniformScore : undefined,
        memorizationScore: typeof params.memorizationScore === 'number' ? params.memorizationScore : undefined,
        revisionScore: typeof params.revisionScore === 'number' ? params.revisionScore : undefined,
        familyMeetingScore: params.familyMeetingScore ?? old.familyMeetingScore ?? 2,
        totalPoints,
        pointsAwarded: totalPoints,
        dayName: accurateDayName,
        notes: params.notes,
        recordedBy: params.teacherName,
        teacherId: params.teacherId,
        timestamp: new Date().toISOString(),
      };
      evals[existingIndex] = evalRecord;
    } else {
      evalRecord = {
        id: `eval_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        studentId: student.id,
        studentName: student.name,
        circleId: params.circleId,
        date: params.date,
        dayName: accurateDayName,
        attendance: params.attendance || undefined,
        attendancePoints: attPoints,
        disciplineScore: typeof params.disciplineScore === 'number' ? params.disciplineScore : undefined,
        uniformScore: typeof params.uniformScore === 'number' ? params.uniformScore : undefined,
        memorizationScore: typeof params.memorizationScore === 'number' ? params.memorizationScore : undefined,
        revisionScore: typeof params.revisionScore === 'number' ? params.revisionScore : undefined,
        familyMeetingScore: params.familyMeetingScore ?? 2,
        totalPoints,
        pointsAwarded: totalPoints,
        notes: params.notes,
        recordedBy: params.teacherName,
        teacherId: params.teacherId,
        timestamp: new Date().toISOString(),
      };
      evals.unshift(evalRecord);
    }

    const writePromises: Promise<FirestoreWriteResult>[] = [];

    recentLocalEvalSaves.set(evalRecord.id, Date.now());
    saveItem(STORAGE_KEYS.EVALUATIONS, evals);
    writePromises.push(syncToFirestore('evaluations', evalRecord));

    // Consolidate all evaluation transactions for this student and date into EXACTLY ONE deterministic doc
    const deterministicTxId = `tx_eval_${student.id}_${params.date}`;
    const transactions = this.getTransactions();
    const isThisDailyEvalTx = (t: PointTransaction) =>
      t.studentId === student.id &&
      (t.idempotencyKey === `daily_eval_${student.id}_${params.date}` ||
       t.idempotencyKey?.startsWith(`student_${student.id}:${params.date}:daily_eval`) ||
       (t.date === params.date && (t.reason?.startsWith('تقييم يوم') || t.reason?.startsWith('إلغاء وحذف تقييم يوم'))));

    const oldEvalTxs = transactions.filter(isThisDailyEvalTx);
    const oldRecordedPoints =
      this.ledgerScope === 'none'
        ? oldEvalPoints
        : oldEvalTxs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
    const netPointsDelta = totalPoints - oldRecordedPoints;

    const attendanceLabel =
      params.attendance === 'early' ? 'مبكر (2ن)' : params.attendance === 'late' ? 'متأخر (1ن)' : params.attendance === 'absent' ? 'غائب (0ن)' : 'لم يُرصد';
    const cleanReason = `تقييم يوم ${accurateDayName} (${params.date}): حضور ${attendanceLabel}، حفظ ${params.memorizationScore ?? '-'}ن، مراجعة ${params.revisionScore ?? '-'}ن، انضباط ${params.disciplineScore ?? '-'}ن، زي ${params.uniformScore ?? '-'}ن`;

    const remainingTxs = transactions.filter((t) => !isThisDailyEvalTx(t));
    const consolidatedTxId = oldEvalTxs[0]?.id || deterministicTxId;

    // Only delete transactions that actually existed (avoid pointless deletes on 0-point/absent entries)
    oldEvalTxs.forEach((t) => {
      if (totalPoints <= 0 || t.id !== consolidatedTxId) {
        writePromises.push(deleteFromFirestore('transactions', t.id));
      }
    });
    if (
      totalPoints <= 0 &&
      oldEvalPoints > 0 &&
      !oldEvalTxs.some((t) => t.id === deterministicTxId)
    ) {
      writePromises.push(deleteFromFirestore('transactions', deterministicTxId));
    }

    if (totalPoints > 0) {
      const consolidatedTx: PointTransaction = {
        id: consolidatedTxId,
        studentId: student.id,
        studentName: student.name,
        amount: totalPoints,
        type: 'memorization',
        reason: cleanReason,
        date: params.date,
        createdBy: params.teacherName,
        createdByRole: 'teacher',
        idempotencyKey: `daily_eval_${student.id}_${params.date}`,
      };
      remainingTxs.unshift(consolidatedTx);
      writePromises.push(syncToFirestore('transactions', consolidatedTx));
    }

    saveItem(STORAGE_KEYS.TRANSACTIONS, remainingTxs);

    // Compute exact balance using accurate delta on authoritative student.currentPoints across all roles
    if (this.ledgerScope === 'all' || (this.ledgerScope === 'student' && student.id === this.scopedStudentId)) {
      this.reconcileStudentPointsFromTransactions();
    }
    const studentTotalPoints = Math.max(0, (student.currentPoints || 0) + (totalPoints - oldEvalPoints));

    const freshStudents = this.getStudents();
    const sIdx = freshStudents.findIndex((s) => s.id === params.studentId);
    if (sIdx >= 0) {
      const currentTarget = freshStudents[sIdx];
      const stats = this.getStudentAttendanceStats(currentTarget.id);
      const nextAttentionReason =
        params.attendance === 'absent' && stats.consecutiveAbsences >= 3
          ? `غياب متكرر (${stats.consecutiveAbsences} أيام متتالية)`
          : currentTarget.attentionReason;

      const studentDocChanged =
        currentTarget.currentPoints !== studentTotalPoints ||
        currentTarget.attendanceRate !== stats.attendanceRate ||
        currentTarget.streakDays !== stats.streakDays ||
        currentTarget.consecutiveAbsences !== stats.consecutiveAbsences ||
        currentTarget.daysWithoutLog !== 0 ||
        currentTarget.lastActivityDate !== params.date ||
        currentTarget.attentionReason !== nextAttentionReason;

      currentTarget.currentPoints = studentTotalPoints;
      currentTarget.daysWithoutLog = 0;
      currentTarget.lastActivityDate = params.date;
      currentTarget.attendanceRate = stats.attendanceRate;
      currentTarget.streakDays = stats.streakDays;
      currentTarget.consecutiveAbsences = stats.consecutiveAbsences;
      currentTarget.attentionReason = nextAttentionReason;

      saveItem(STORAGE_KEYS.STUDENTS, freshStudents);
      if (studentDocChanged) {
        const evalPointsDelta = totalPoints - oldEvalPoints;
        if (evalPointsDelta > 0) {
          const atomicPatch: Record<string, any> = sanitizeForFirestore({
            daysWithoutLog: 0,
            lastActivityDate: params.date,
            attendanceRate: stats.attendanceRate,
            streakDays: stats.streakDays,
            consecutiveAbsences: stats.consecutiveAbsences,
            ...(nextAttentionReason !== undefined ? { attentionReason: nextAttentionReason } : {}),
          });
          atomicPatch.currentPoints = increment(evalPointsDelta);
          syncedHashes.delete(`students_${currentTarget.id}`);
          writePromises.push(
            updateDoc(doc(db, 'students', currentTarget.id), atomicPatch)
              .then(() => ({ ok: true as const }))
              .catch(() => syncToFirestore('students', currentTarget))
          );
        } else {
          writePromises.push(syncToFirestore('students', currentTarget));
        }
      }
    }

    const syncPromise: Promise<FirestoreWriteResult> = Promise.all(writePromises).then((results) => {
      const failed = results.find((r) => !r.ok);
      return failed ? failed : { ok: true };
    });

    notifySubscribers();
    return {
      success: true,
      message: `تم حفظ تقييم ${student.name} بنجاح (${totalPoints} من 10 نقاط)`,
      record: evalRecord,
      deltaPoints: netPointsDelta,
      syncPromise,
    };
  }

  deleteDailyEvaluation(params: {
    studentId: string;
    date: string;
    teacherName?: string;
  }): {
    success: boolean;
    message: string;
    deletedRecord?: EvaluationRecord;
    syncPromise?: Promise<FirestoreWriteResult>;
  } {
    const evals = this.getEvaluationsList();
    const toDelete = evals.filter((e) => e.studentId === params.studentId && e.date === params.date);
    const remainingEvals = evals.filter((e) => !(e.studentId === params.studentId && e.date === params.date));
    const old = toDelete[0];
    const oldEvalPoints = old
      ? typeof old.totalPoints === 'number'
        ? old.totalPoints
        : old.pointsAwarded || 0
      : 0;

    const writePromises: Promise<FirestoreWriteResult>[] = [];

    if (toDelete.length > 0) {
      saveItem(STORAGE_KEYS.EVALUATIONS, remainingEvals);
      toDelete.forEach((oldRec) => {
        recentLocalEvalSaves.delete(oldRec.id);
        writePromises.push(deleteFromFirestore('evaluations', oldRec.id));
        deletedDocIds.add(oldRec.id);
      });
    }

    // Cleanly remove any evaluation transactions for this date and deduct points
    const deterministicTxId = `tx_eval_${params.studentId}_${params.date}`;
    const transactions = this.getTransactions();
    const isThisDailyEvalTx = (t: PointTransaction) =>
      t.studentId === params.studentId &&
      (t.idempotencyKey === `daily_eval_${params.studentId}_${params.date}` ||
       t.idempotencyKey?.startsWith(`student_${params.studentId}:${params.date}:daily_eval`) ||
       (t.date === params.date && (t.reason?.startsWith('تقييم يوم') || t.reason?.startsWith('إلغاء وحذف تقييم يوم') || t.idempotencyKey?.includes('daily_eval'))));

    const oldEvalTxs = transactions.filter(isThisDailyEvalTx);
    const remainingTxs = transactions.filter((t) => !isThisDailyEvalTx(t));
    oldEvalTxs.forEach((t) => {
      writePromises.push(deleteFromFirestore('transactions', t.id));
      deletedDocIds.add(t.id);
    });
    if (oldEvalPoints > 0 && !oldEvalTxs.some((t) => t.id === deterministicTxId)) {
      writePromises.push(deleteFromFirestore('transactions', deterministicTxId));
    }
    deletedDocIds.add(deterministicTxId);
    saveItem(STORAGE_KEYS.TRANSACTIONS, remainingTxs);

    const freshStudents = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS);
    const sIdx = freshStudents.findIndex((s) => s.id === params.studentId);
    if (sIdx >= 0) {
      if (this.ledgerScope === 'all' || (this.ledgerScope === 'student' && params.studentId === this.scopedStudentId)) {
        this.reconcileStudentPointsFromTransactions();
      }
      const studentTotalPoints = Math.max(0, (freshStudents[sIdx].currentPoints || 0) - oldEvalPoints);

      const stats = this.getStudentAttendanceStats(freshStudents[sIdx].id);
      const studentDocChanged =
        freshStudents[sIdx].currentPoints !== studentTotalPoints ||
        freshStudents[sIdx].attendanceRate !== stats.attendanceRate ||
        freshStudents[sIdx].streakDays !== stats.streakDays ||
        freshStudents[sIdx].consecutiveAbsences !== stats.consecutiveAbsences;

      freshStudents[sIdx].currentPoints = studentTotalPoints;
      freshStudents[sIdx].attendanceRate = stats.attendanceRate;
      freshStudents[sIdx].streakDays = stats.streakDays;
      freshStudents[sIdx].consecutiveAbsences = stats.consecutiveAbsences;
      saveItem(STORAGE_KEYS.STUDENTS, freshStudents);
      if (studentDocChanged) {
        writePromises.push(syncToFirestore('students', freshStudents[sIdx]));
      }
    }

    const syncPromise: Promise<FirestoreWriteResult> = Promise.all(writePromises).then((results) => {
      const failed = results.find((r) => !r.ok);
      return failed ? failed : { ok: true };
    });

    notifySubscribers();
    return {
      success: true,
      message: 'تم إلغاء التقييم ومزامنة النقاط بنجاح',
      deletedRecord: old,
      syncPromise,
    };
  }

  getEvaluationForStudentAndDate(studentId: string, date: string): EvaluationRecord | undefined {
    const dateKey = date?.includes('T') ? date.split('T')[0] : date;
    const candidates = this.getEvaluationsList().filter((e) => {
      const eDate = e.date?.includes('T') ? e.date.split('T')[0] : e.date;
      return e.studentId === studentId && eDate === dateKey;
    });
    if (candidates.length === 0) return undefined;
    const student = loadItem<Student[]>(STORAGE_KEYS.STUDENTS, INITIAL_STUDENTS).find(
      (s) => s.id === studentId
    );
    return pickAuthoritativeEvaluation(candidates, student?.circleId);
  }

  getEvaluationsForCircleAndDate(circleId: string | string[], date: string): EvaluationRecord[] {
    const evals = this.getEvaluationsList();
    if (Array.isArray(circleId)) {
      const circleSet = new Set(circleId);
      return evals.filter((e) => circleSet.has(e.circleId) && e.date === date);
    }
    return evals.filter((e) => e.circleId === circleId && e.date === date);
  }

  getEvaluationsForCircleAndWeek(circleId: string | string[], weekDates: string[]): EvaluationRecord[] {
    const evals = this.getEvaluationsList();
    const datesSet = new Set(weekDates);
    if (Array.isArray(circleId)) {
      const circleSet = new Set(circleId);
      return evals.filter((e) => circleSet.has(e.circleId) && datesSet.has(e.date));
    }
    return evals.filter((e) => e.circleId === circleId && datesSet.has(e.date));
  }

  // Rewards & Redemptions
  private normalizeRewardForFirestore(reward: Reward): Reward {
    const cleanId = String(reward.id || `reward_${Date.now().toString(36)}`)
      .replace(/[^a-zA-Z0-9_\-]/g, '_')
      .slice(0, 128);
    const safeCost = Number.isFinite(Number(reward.costPoints))
      ? Math.max(0, Math.min(1000000, Math.round(Number(reward.costPoints))))
      : 0;
    const rawTotal = Number(reward.totalQuantity);
    const rawRemaining = Number(reward.remainingQuantity);
    const safeTotal = Number.isFinite(rawTotal)
      ? Math.max(0, Math.min(1000000, Math.round(rawTotal)))
      : Number.isFinite(rawRemaining)
      ? Math.max(0, Math.min(1000000, Math.round(rawRemaining)))
      : 0;
    const safeRemaining = Number.isFinite(rawRemaining)
      ? Math.max(0, Math.min(1000000, Math.round(rawRemaining)))
      : safeTotal;

    const normalized: Reward = {
      id: cleanId,
      title: String(reward.title || 'مكافأة').trim().slice(0, 200) || 'مكافأة',
      description: String(reward.description ?? '').trim().slice(0, 3000),
      costPoints: safeCost,
      emoji: String(reward.emoji || '🎁').trim().slice(0, 32) || '🎁',
      totalQuantity: safeTotal,
      remainingQuantity: safeRemaining,
      available: Boolean(reward.available),
    };

    if (typeof reward.imageUrl === 'string' && reward.imageUrl.trim()) {
      const trimmedImageUrl = reward.imageUrl.trim();
      if (trimmedImageUrl.length <= 60000) {
        normalized.imageUrl = trimmedImageUrl;
      } else if (!trimmedImageUrl.startsWith('data:')) {
        normalized.imageUrl = trimmedImageUrl.slice(0, 60000);
      }
    }
    if (typeof reward.category === 'string' && reward.category.trim()) {
      normalized.category = reward.category.trim().slice(0, 100);
    }
    if (typeof reward.originalValueSar === 'number' && Number.isFinite(reward.originalValueSar)) {
      normalized.originalValueSar = reward.originalValueSar;
    }
    if (typeof reward.expiresAt === 'string' && reward.expiresAt.trim()) {
      normalized.expiresAt = reward.expiresAt.trim().slice(0, 64);
    }

    return normalized;
  }

  getRewards(): Reward[] {
    return loadItem<Reward[]>(STORAGE_KEYS.REWARDS, INITIAL_REWARDS);
  }

  getRewardById(id: string): Reward | undefined {
    return this.getRewards().find((r) => r.id === id);
  }

  async refreshRewards(force = true): Promise<void> {
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;
    await this.fetchStaticCollectionCached<Reward>({
      colName: 'rewards',
      storageKey: STORAGE_KEYS.REWARDS,
      ttlMs: REWARDS_CACHE_TTL_MS,
      force,
    });
  }

  saveReward(reward: Reward, actor: { id: string; name: string; role: Role }): void {
    const cleanReward = this.normalizeRewardForFirestore(reward);
    const rewards = this.getRewards();
    const idx = rewards.findIndex((r) => r.id === cleanReward.id);
    const isNew = idx === -1;
    if (isNew) {
      rewards.push(cleanReward);
    } else {
      rewards[idx] = cleanReward;
    }
    this.bumpStaticWriteSeq('rewards');
    saveItem(STORAGE_KEYS.REWARDS, rewards);
    this.markStaticCacheFresh('rewards');
    void syncToFirestore('rewards', cleanReward);

    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: isNew ? 'إضافة مكافأة جديدة' : 'تحديث مكافأة',
      details: `${cleanReward.title} (${cleanReward.costPoints} نقطة - متبقي ${cleanReward.remainingQuantity})`,
      targetType: 'reward',
      targetId: cleanReward.id,
    });

    notifySubscribers();
  }

  async saveRewardAsync(
    reward: Reward,
    actor: { id: string; name: string; role: Role }
  ): Promise<{ success: boolean; message: string; reward?: Reward }> {
    const cleanReward = this.normalizeRewardForFirestore(reward);

    if (!auth.currentUser || auth.currentUser.isAnonymous) {
      return {
        success: false,
        message: 'جلسة المصادقة غير نشطة. يرجى إعادة تسجيل الدخول ثم المحاولة مرة أخرى.',
      };
    }

    const sanitized = sanitizeForFirestore(cleanReward);
    const docKey = `rewards_${cleanReward.id}`;

    updateSyncState({
      status: 'syncing',
      pendingWritesCount: currentSyncStatus.pendingWritesCount + 1,
    });

    try {
      await setDoc(doc(db, 'rewards', cleanReward.id), sanitized);
      syncedHashes.set(docKey, JSON.stringify(sanitized));
      deletedDocIds.delete(cleanReward.id);

      const rewards = this.getRewards();
      const idx = rewards.findIndex((r) => r.id === cleanReward.id);
      const isNew = idx === -1;
      if (isNew) {
        rewards.push(cleanReward);
      } else {
        rewards[idx] = cleanReward;
      }

      this.bumpStaticWriteSeq('rewards');
      saveItem(STORAGE_KEYS.REWARDS, rewards);
      this.markStaticCacheFresh('rewards');

      this.addAuditLog({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: isNew ? 'إضافة مكافأة جديدة' : 'تحديث مكافأة',
        details: `${cleanReward.title} (${cleanReward.costPoints} نقطة - متبقي ${cleanReward.remainingQuantity})`,
        targetType: 'reward',
        targetId: cleanReward.id,
      });

      updateSyncState({
        status: 'connected',
        lastUpdated: new Date(),
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
        errorMessage: undefined,
      });

      notifySubscribers();
      return {
        success: true,
        message: isNew ? 'تمت إضافة المكافأة الجديدة بنجاح' : 'تم حفظ تعديلات المكافأة بنجاح',
        reward: cleanReward,
      };
    } catch (err: any) {
      console.error('Failed to save reward to Firestore:', err);
      updateSyncState({
        status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error',
        errorMessage: err?.message || 'تعذر حفظ المكافأة في الخادم',
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
      });
      const isDenied = err?.code === 'permission-denied';
      return {
        success: false,
        message: isDenied
          ? 'رفض الخادم حفظ التعديل (تحقق من صلاحية الحساب أو طول النص المدخل).'
          : 'تعذر حفظ تعديلات المكافأة على الخادم. تحقق من الاتصال وحاول مرة أخرى.',
      };
    }
  }

  deleteReward(id: string, actor: { id: string; name: string; role: Role }): void {
    const rewards = this.getRewards();
    const reward = rewards.find((r) => r.id === id);
    deletedDocIds.add(id);
    const filtered = rewards.filter((r) => r.id !== id);
    this.bumpStaticWriteSeq('rewards');
    saveItem(STORAGE_KEYS.REWARDS, filtered);
    this.markStaticCacheFresh('rewards');
    void deleteFromFirestore('rewards', id);

    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'حذف مكافأة',
      details: `تم حذف المكافأة ${reward?.title || id}`,
      targetType: 'reward',
      targetId: id,
    });

    notifySubscribers();
  }

  toggleRewardAvailable(id: string, actor: { id: string; name: string; role: Role }): void {
    const rewards = this.getRewards();
    const idx = rewards.findIndex((r) => r.id === id);
    if (idx === -1) return;

    const updated = this.normalizeRewardForFirestore({
      ...rewards[idx],
      available: !rewards[idx].available,
    });
    rewards[idx] = updated;
    this.bumpStaticWriteSeq('rewards');
    saveItem(STORAGE_KEYS.REWARDS, rewards);
    this.markStaticCacheFresh('rewards');
    void syncToFirestore('rewards', updated);

    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: updated.available ? 'تفعيل استرداد مكافأة' : 'تعطيل استرداد مكافأة',
      details: `${updated.title}`,
      targetType: 'reward',
      targetId: id,
    });

    notifySubscribers();
  }

  getRedemptionRequests(filter?: { studentId?: string; status?: string }): RedemptionRequest[] {
    let requests = loadItem<RedemptionRequest[]>(STORAGE_KEYS.REDEMPTIONS, INITIAL_REDEMPTION_REQUESTS);
    if (filter?.studentId) {
      requests = requests.filter((r) => r.studentId === filter.studentId);
    }
    if (filter?.status && filter.status !== 'all') {
      requests = requests.filter((r) => r.status === filter.status);
    }
    return requests;
  }

  isAllRedemptionsLoaded(): boolean {
    if (this.allRedemptionsLoaded) return true;
    const meta = this.getStaticCacheMeta();
    const hasCached =
      typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.REDEMPTIONS));
    return Boolean(
      hasCached &&
        meta.redemptions_archive &&
        Date.now() - meta.redemptions_archive < REDEMPTIONS_ARCHIVE_TTL_MS
    );
  }

  async loadAllRedemptions(force = false): Promise<void> {
    const user = this.activeUser;
    if (!user || (user.role !== 'supervisor' && user.role !== 'admin')) return;
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      try {
        await auth.authStateReady();
      } catch {
        // Ignore auth readiness errors
      }
    }
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;

    // If the live top-50 snapshot already returned fewer than 50 docs, all redemptions are already loaded
    if (!force && this.redemptionsSnapshotLoaded && this.liveRedemptionsCount < REDEMPTIONS_LIVE_LIMIT) {
      this.allRedemptionsLoaded = true;
      return;
    }

    const meta = this.getStaticCacheMeta();
    const hasCached =
      typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.REDEMPTIONS));
    const isFresh =
      hasCached &&
      Boolean(meta.redemptions_archive) &&
      Date.now() - (meta.redemptions_archive || 0) < REDEMPTIONS_ARCHIVE_TTL_MS;

    if (!force && (this.allRedemptionsLoaded || isFresh)) {
      this.allRedemptionsLoaded = true;
      return;
    }

    const existingPromise = this.staticInFlight.get('redemptions_archive');
    if (existingPromise && !force) {
      return existingPromise;
    }

    const sessionKeyAtStart = this.activeSessionKey;
    const incrementalFromLive =
      !force && this.liveRedemptionsCount >= REDEMPTIONS_LIVE_LIMIT && Boolean(this.lastLiveRedemptionDoc);

    let fetchPromise: Promise<void> | undefined;
    fetchPromise = (async () => {
      try {
        let cursor: QueryDocumentSnapshot | null = incrementalFromLive
          ? this.lastLiveRedemptionDoc
          : null;
        const fetchedDocs: RedemptionRequest[] = [];

        while (true) {
          const q = cursor
            ? query(
                collection(db, 'redemptions'),
                orderBy('requestDate', 'desc'),
                startAfter(cursor),
                limit(REDEMPTIONS_PAGE_SIZE)
              )
            : query(
                collection(db, 'redemptions'),
                orderBy('requestDate', 'desc'),
                limit(REDEMPTIONS_PAGE_SIZE)
              );

          const snap = await getDocs(q);
          if (this.activeSessionKey !== sessionKeyAtStart) return;

          snap.forEach((d) => {
            const raw = d.data() as RedemptionRequest;
            const resolvedId = d.id || raw?.id;
            if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
              fetchedDocs.push({ ...raw, id: resolvedId });
            }
          });

          if (snap.size < REDEMPTIONS_PAGE_SIZE) break;
          cursor = snap.docs[snap.docs.length - 1] ?? null;
          if (!cursor) break;
        }

        if (this.activeSessionKey !== sessionKeyAtStart) return;

        let merged: RedemptionRequest[];
        if (incrementalFromLive) {
          const byId = new Map<string, RedemptionRequest>();
          fetchedDocs.forEach((r) => byId.set(r.id, r));
          // Keep current top-50 live docs authoritative over any boundary overlap
          const existing = loadItem<RedemptionRequest[]>(STORAGE_KEYS.REDEMPTIONS, []);
          const liveTop = existing.slice(0, REDEMPTIONS_LIVE_LIMIT);
          liveTop.forEach((r) => {
            if (r && r.id && !deletedDocIds.has(r.id)) {
              byId.set(r.id, r);
            }
          });
          merged = Array.from(byId.values());
        } else {
          const byId = new Map<string, RedemptionRequest>();
          fetchedDocs.forEach((r) => byId.set(r.id, r));
          merged = Array.from(byId.values());
        }

        merged.sort((a, b) => (b.requestDate || '').localeCompare(a.requestDate || ''));
        saveItem(STORAGE_KEYS.REDEMPTIONS, merged);
        this.allRedemptionsLoaded = true;
        const nextMeta = this.getStaticCacheMeta();
        nextMeta.redemptions_archive = Date.now();
        saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);
        debouncedNotifySubscribers();
      } catch (err: any) {
        console.warn('Full redemptions archive load notice:', err?.message || err);
      } finally {
        if (this.staticInFlight.get('redemptions_archive') === fetchPromise) {
          this.staticInFlight.delete('redemptions_archive');
        }
      }
    })();

    this.staticInFlight.set('redemptions_archive', fetchPromise);
    await fetchPromise;
  }

  async refreshStudentRedemptions(force = false): Promise<void> {
    const user = this.activeUser;
    if (!user || user.role !== 'student') return;
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      try {
        await auth.authStateReady();
      } catch {
        // Ignore auth readiness errors
      }
    }
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;

    const studentId = user.studentId || user.id;
    const meta = this.getStaticCacheMeta();
    const lastFetchedAt = meta.student_redemptions || 0;
    const hasCached =
      typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(STORAGE_KEYS.REDEMPTIONS));
    const localReqs = hasCached ? this.getRedemptionRequests({ studentId }) : [];
    const hasActivePending = localReqs.some(
      (r) => r.status === 'pending' || r.status === 'approved' || r.status === 'ready'
    );
    const effectiveTtl = hasActivePending
      ? STUDENT_ACTIVE_REDEMPTIONS_TTL_MS
      : STUDENT_REDEMPTIONS_TTL_MS;

    if (!force && hasCached && lastFetchedAt > 0 && Date.now() - lastFetchedAt < effectiveTtl) {
      this.redemptionsSnapshotLoaded = true;
      return;
    }

    const existingPromise = this.staticInFlight.get('student_redemptions');
    if (existingPromise && !force) {
      return existingPromise;
    }

    const sessionKeyAtStart = this.activeSessionKey;
    let fetchPromise: Promise<void> | undefined;
    fetchPromise = (async () => {
      try {
        const snapshot = await getDocs(
          query(collection(db, 'redemptions'), where('studentId', '==', studentId), limit(30))
        );
        if (this.activeSessionKey !== sessionKeyAtStart) return;

        const list: RedemptionRequest[] = [];
        snapshot.forEach((d) => {
          const raw = d.data() as RedemptionRequest;
          const resolvedId = d.id || raw?.id;
          if (raw && resolvedId && !deletedDocIds.has(resolvedId)) {
            list.push({ ...raw, id: resolvedId });
          }
        });
        list.sort((a, b) => (b.requestDate || '').localeCompare(a.requestDate || ''));
        this.redemptionsSnapshotLoaded = true;
        saveItem(STORAGE_KEYS.REDEMPTIONS, list);
        const nextMeta = this.getStaticCacheMeta();
        nextMeta.student_redemptions = Date.now();
        saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);
        debouncedNotifySubscribers();
      } catch (err: any) {
        console.warn('Student redemptions refresh notice:', err?.message || err);
      } finally {
        if (this.staticInFlight.get('student_redemptions') === fetchPromise) {
          this.staticInFlight.delete('student_redemptions');
        }
      }
    })();

    this.staticInFlight.set('student_redemptions', fetchPromise);
    await fetchPromise;
  }

  async createRedemptionRequest(
    studentId: string,
    rewardId: string
  ): Promise<{ success: boolean; message: string; request?: RedemptionRequest }> {
    if (this.inFlightRedemptionStudents.has(studentId)) {
      return { success: false, message: 'جارٍ معالجة طلبك، يرجى الانتظار لحظة.' };
    }

    const lastAttempt = this.recentRedemptionLock.get(studentId) || 0;
    if (Date.now() - lastAttempt < 1500) {
      return { success: false, message: 'جارٍ معالجة طلبك، يرجى الانتظار لحظة.' };
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        success: false,
        message: 'يرجى التأكد من اتصالك بالإنترنت لإتمام عملية الاسترداد.',
      };
    }

    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      try {
        await auth.authStateReady();
      } catch {
        // Ignore auth readiness errors
      }
    }
    if (!auth.currentUser || auth.currentUser.isAnonymous) {
      return {
        success: false,
        message: 'يرجى إعادة تسجيل الدخول لإتمام عملية الاسترداد.',
      };
    }

    const localStudent = this.getStudentById(studentId);
    if (!localStudent) return { success: false, message: 'الطالب غير موجود' };

    const localRewards = this.getRewards();
    const localReward = localRewards.find((r) => r.id === rewardId);
    if (!localReward) return { success: false, message: 'المكافأة غير موجودة' };

    if (!localReward.available || localReward.remainingQuantity <= 0) {
      return { success: false, message: 'عذراً، هذه المكافأة غير متاحة حالياً أو نفدت الكمية.' };
    }

    if (localStudent.currentPoints < localReward.costPoints) {
      return {
        success: false,
        message: `نقاطك غير كافية لاسترداد ${localReward.title}. تحتاج ${localReward.costPoints} نقطة ورصيدك الحالي ${localStudent.currentPoints} نقطة.`,
      };
    }

    this.inFlightRedemptionStudents.add(studentId);
    this.recentRedemptionLock.set(studentId, Date.now());

    class RedemptionValidationError extends Error {
      public readonly serverPoints?: number;
      public readonly serverQty?: number;
      constructor(message: string, serverPoints?: number, serverQty?: number) {
        super(message);
        this.name = 'RedemptionValidationError';
        this.serverPoints = serverPoints;
        this.serverQty = serverQty;
      }
    }

    try {
      const circle = this.getCircleById(localStudent.circleId);
      const circleName = circle?.name || 'حلقة القرآن';
      const nowIso = new Date().toISOString();
      const todayDate = nowIso.split('T')[0];
      const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const txId = `tx_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      const studentRef = doc(db, 'students', studentId);
      const rewardRef = doc(db, 'rewards', rewardId);

      const committed = await runTransaction(db, async (firestoreTx) => {
        const [studentSnap, rewardSnap] = await Promise.all([
          firestoreTx.get(studentRef),
          firestoreTx.get(rewardRef),
        ]);

        if (!studentSnap.exists()) {
          throw new RedemptionValidationError('الطالب غير موجود');
        }
        if (!rewardSnap.exists()) {
          throw new RedemptionValidationError('المكافأة غير موجودة');
        }

        const serverStudent = studentSnap.data() as Student;
        const serverReward = rewardSnap.data() as Reward;

        const livePoints =
          typeof serverStudent.currentPoints === 'number' && Number.isFinite(serverStudent.currentPoints)
            ? serverStudent.currentPoints
            : 0;
        const liveQty =
          typeof serverReward.remainingQuantity === 'number' && Number.isFinite(serverReward.remainingQuantity)
            ? serverReward.remainingQuantity
            : 0;
        const liveCost =
          typeof serverReward.costPoints === 'number' && Number.isFinite(serverReward.costPoints)
            ? serverReward.costPoints
            : 0;
        const rewardTitle = serverReward.title || localReward.title;
        const studentName = serverStudent.name || localStudent.name;

        if (!serverReward.available || liveQty <= 0) {
          throw new RedemptionValidationError(
            'عذراً، هذه المكافأة غير متاحة حالياً أو نفدت الكمية.',
            livePoints,
            liveQty
          );
        }

        if (livePoints < liveCost) {
          throw new RedemptionValidationError(
            `نقاطك غير كافية لاسترداد ${rewardTitle}. تحتاج ${liveCost} نقطة ورصيدك الحالي ${livePoints} نقطة.`,
            livePoints,
            liveQty
          );
        }

        const nextBalance = Math.max(0, livePoints - liveCost);
        const nextQty = Math.max(0, liveQty - 1);

        const newTx: PointTransaction | null =
          liveCost > 0
            ? {
                id: txId,
                studentId,
                studentName,
                amount: -liveCost,
                type: 'reward_redemption',
                reason: `استرداد مكافأة: ${rewardTitle}`,
                date: todayDate,
                createdBy: studentName,
                createdByRole: 'student',
              }
            : null;

        const request: RedemptionRequest = {
          id: requestId,
          studentId,
          studentName,
          circleName,
          rewardId,
          rewardTitle,
          rewardCost: liveCost,
          rewardEmoji: serverReward.emoji || localReward.emoji || '🎁',
          status: 'pending',
          requestDate: nowIso,
        };

        firestoreTx.update(studentRef, {
          currentPoints: nextBalance,
          lastActivityDate: todayDate,
        });
        firestoreTx.update(rewardRef, {
          remainingQuantity: nextQty,
        });
        if (newTx) {
          firestoreTx.set(doc(db, 'transactions', newTx.id), sanitizeForFirestore(newTx));
        }
        firestoreTx.set(doc(db, 'redemptions', request.id), sanitizeForFirestore(request));

        return {
          nextBalance,
          nextQty,
          newTx,
          request,
          rewardTitle,
          liveCost,
          studentName,
        };
      });

      // Commit verified server state to local cache immediately
      const freshStudents = this.getStudents();
      const sIdx = freshStudents.findIndex((s) => s.id === studentId);
      if (sIdx >= 0) {
        freshStudents[sIdx] = {
          ...freshStudents[sIdx],
          currentPoints: committed.nextBalance,
          lastActivityDate: todayDate,
        };
        saveItem(STORAGE_KEYS.STUDENTS, freshStudents);
      }

      const freshRewards = this.getRewards();
      const rIdx = freshRewards.findIndex((r) => r.id === rewardId);
      if (rIdx >= 0) {
        freshRewards[rIdx] = {
          ...freshRewards[rIdx],
          remainingQuantity: committed.nextQty,
        };
        saveItem(STORAGE_KEYS.REWARDS, freshRewards);
        this.markStaticCacheFresh('rewards');
      }

      if (committed.newTx) {
        const freshTxs = this.getTransactions();
        if (!freshTxs.some((t) => t.id === committed.newTx!.id)) {
          freshTxs.unshift(committed.newTx);
          saveItem(STORAGE_KEYS.TRANSACTIONS, freshTxs);
        }
        syncedHashes.set(
          `transactions_${committed.newTx.id}`,
          JSON.stringify(sanitizeForFirestore(committed.newTx))
        );
      }

      // Keep student smart-sync signature in lockstep with this atomic local+server redemption
      // when the pre-redemption cache was already up to date (prevents redundant read & false delta mismatch).
      if (
        this.activeUser?.role === 'student' &&
        sIdx >= 0 &&
        typeof localStorage !== 'undefined'
      ) {
        const prevSig = localStorage.getItem(STORAGE_KEYS.STUDENT_SYNC_SIG);
        const prevPts = parsePointsFromStudentSyncSig(prevSig, studentId);
        const expectedPreBalance = committed.nextBalance + committed.liveCost;
        if (prevPts !== null && prevPts === expectedPreBalance) {
          localStorage.setItem(STORAGE_KEYS.STUDENT_SYNC_SIG, buildStudentSyncSig(freshStudents[sIdx]));
        }
      }

      const freshRequests = this.getRedemptionRequests();
      if (!freshRequests.some((r) => r.id === committed.request.id)) {
        freshRequests.unshift(committed.request);
        saveItem(STORAGE_KEYS.REDEMPTIONS, freshRequests);
      }
      syncedHashes.set(
        `redemptions_${committed.request.id}`,
        JSON.stringify(sanitizeForFirestore(committed.request))
      );

      this.addAuditLog({
        actorId: studentId,
        actorName: committed.studentName,
        actorRole: 'student',
        action: 'رفع طلب استرداد',
        details: `تم رفع طلب استرداد (${committed.rewardTitle}) للطالب ${committed.studentName} [${committed.liveCost} نقطة] وهو بانتظار موافقة المشرف`,
        targetType: 'redemption',
        targetId: committed.request.id,
      });

      notifySubscribers();
      return {
        success: true,
        message: `تم إرسال طلب استرداد ${committed.rewardTitle} بنجاح! رصيدك المتبقي: ${committed.nextBalance} نقطة.`,
        request: committed.request,
      };
    } catch (err: any) {
      if (err instanceof RedemptionValidationError) {
        // Sync live server balance & stock to local cache so UI immediately shows accurate values
        let cacheUpdated = false;
        if (typeof err.serverPoints === 'number') {
          const freshStudents = this.getStudents();
          const sIdx = freshStudents.findIndex((s) => s.id === studentId);
          if (sIdx >= 0 && freshStudents[sIdx].currentPoints !== err.serverPoints) {
            freshStudents[sIdx] = { ...freshStudents[sIdx], currentPoints: err.serverPoints };
            saveItem(STORAGE_KEYS.STUDENTS, freshStudents);
            cacheUpdated = true;
          }
        }
        if (typeof err.serverQty === 'number') {
          const freshRewards = this.getRewards();
          const rIdx = freshRewards.findIndex((r) => r.id === rewardId);
          if (rIdx >= 0 && freshRewards[rIdx].remainingQuantity !== err.serverQty) {
            freshRewards[rIdx] = { ...freshRewards[rIdx], remainingQuantity: err.serverQty };
            saveItem(STORAGE_KEYS.REWARDS, freshRewards);
            cacheUpdated = true;
          }
        }
        if (cacheUpdated) {
          notifySubscribers();
        }
        return { success: false, message: err.message };
      }

      console.warn('Atomic redemption transaction failed:', err?.code || err?.message || err);
      reportAppError({
        source: 'firestore',
        severity: 'error',
        error: err,
        code: err?.code,
        context: `Atomic redemption: student=${studentId}, reward=${rewardId}`,
      });
      return {
        success: false,
        message: 'تعذر إتمام عملية الاسترداد حالياً، يرجى المحاولة مرة أخرى.',
      };
    } finally {
      this.inFlightRedemptionStudents.delete(studentId);
    }
  }

  updateRedemptionStatus(params: {
    requestId: string;
    status: RedemptionRequest['status'];
    handledBy: string;
    rejectionReason?: string;
    refundPoints?: boolean;
  }): { success: boolean; message: string } {
    const requests = this.getRedemptionRequests();
    const reqIndex = requests.findIndex((r) => r.id === params.requestId);
    if (reqIndex === -1) return { success: false, message: 'طلب الاسترداد غير موجود' };

    const req = requests[reqIndex];
    const previousStatus = req.status;
    req.status = params.status;
    req.handledBy = params.handledBy;
    req.updatedDate = new Date().toISOString();

    if (params.rejectionReason) {
      req.rejectionReason = params.rejectionReason;
    }

    if (params.status === 'rejected' && params.refundPoints && !req.refunded) {
      const student = this.getStudentById(req.studentId);
      if (student) {
        this.addPointTransaction({
          studentId: student.id,
          amount: req.rewardCost,
          type: 'refund',
          reason: `استرجاع نقاط طلب مرفوض: ${req.rewardTitle}${params.rejectionReason ? ` (${params.rejectionReason})` : ''}`,
          createdBy: params.handledBy,
          createdByRole: 'supervisor',
        });
        req.refunded = true;
      }
    }

    // Restore reward inventory once when rejecting a previously active request (even if points are not refunded)
    if (params.status === 'rejected' && previousStatus !== 'rejected') {
      const rewards = this.getRewards();
      const rIdx = rewards.findIndex((r) => r.id === req.rewardId);
      if (rIdx >= 0) {
        rewards[rIdx].remainingQuantity += 1;
        saveItem(STORAGE_KEYS.REWARDS, rewards);
        this.markStaticCacheFresh('rewards');
        syncToFirestore('rewards', rewards[rIdx]);
      }
    }

    requests[reqIndex] = req;
    saveItem(STORAGE_KEYS.REDEMPTIONS, requests);
    syncToFirestore('redemptions', req);

    const statusArabicLabel =
      params.status === 'approved'
        ? 'جاري تجهيز الطلب'
        : params.status === 'ready'
        ? 'جاهز للاستلام'
        : params.status === 'delivered'
        ? 'تم التسليم'
        : params.status === 'rejected'
        ? 'مرفوض'
        : 'بانتظار الموافقة';

    this.addAuditLog({
      actorId: params.handledBy,
      actorName: params.handledBy,
      actorRole: 'supervisor',
      action: `تحديث طلب استرداد إلى (${statusArabicLabel})`,
      details: `طلب ${req.rewardTitle} للطالب ${req.studentName} [${req.rewardCost} نقطة]${req.refunded ? ' - تمت إعادة النقاط' : ''}`,
      targetType: 'redemption',
      targetId: req.id,
    });

    notifySubscribers();
    return {
      success: true,
      message: `تم تحديث حالة الطلب إلى "${statusArabicLabel}" بنجاح.`,
    };
  }

  deleteRedemptionRequest(
    requestId: string,
    handledBy?: string,
    refundPoints = true
  ): { success: boolean; message: string } {
    if (this.activeUser?.role === 'student') {
      return {
        success: false,
        message: 'إلغاء أو حذف طلب الاسترداد يتم من قِبل مدير المجمع فقط.',
      };
    }

    const requests = this.getRedemptionRequests();
    const req = requests.find((r) => r.id === requestId);
    if (!req) return { success: false, message: 'طلب المطالبة غير موجود' };

    const actorRole: Role = this.activeUser?.role === 'admin' ? 'admin' : 'supervisor';
    const actorName = handledBy || (actorRole === 'admin' ? 'الدعم الفني' : 'المشرف');

    const isUndeliveredUnrefunded =
      (req.status === 'pending' ||
        req.status === 'approved' ||
        req.status === 'ready') &&
      !req.refunded;

    // If undelivered and not refunded yet, refund only when requested and always restore reward inventory
    if (isUndeliveredUnrefunded) {
      if (refundPoints) {
        const student = this.getStudentById(req.studentId);
        if (student) {
          this.addPointTransaction({
            studentId: student.id,
            amount: req.rewardCost,
            type: 'refund',
            reason: `إلغاء وحذف طلب مكافأة: ${req.rewardTitle} (إعادة ${req.rewardCost} نقطة)`,
            createdBy: actorName,
            createdByRole: actorRole,
          });
        }
      }

      const rewards = this.getRewards();
      const rIdx = rewards.findIndex((r) => r.id === req.rewardId);
      if (rIdx >= 0) {
        rewards[rIdx].remainingQuantity += 1;
        saveItem(STORAGE_KEYS.REWARDS, rewards);
        this.markStaticCacheFresh('rewards');
        syncToFirestore('rewards', rewards[rIdx]);
      }
    }

    const filtered = requests.filter((r) => r.id !== requestId);
    saveItem(STORAGE_KEYS.REDEMPTIONS, filtered);
    deleteFromFirestore('redemptions', requestId);
    deletedDocIds.add(requestId);

    this.addAuditLog({
      actorId: this.activeUser?.id || actorName,
      actorName,
      actorRole,
      action: 'حذف طلب استرداد',
      details: `تم حذف طلب ${req.rewardTitle} للطالب ${req.studentName} من سجل وتاريخ المطالبات${
        isUndeliveredUnrefunded
          ? refundPoints
            ? ' (مع إعادة النقاط)'
            : ' (بدون إعادة النقاط)'
          : ''
      }`,
      targetType: 'redemption',
      targetId: req.id,
    });

    notifySubscribers();
    return { success: true, message: 'تم حذف المطالبة من السجل بنجاح' };
  }

  // Exam Nominations (ترشيح للاختبار)
  private applyExamNominationDocs(rawDocs: Array<{ id: string; data: ExamNomination }>): void {
    const mergedMap = new Map<string, ExamNomination>();

    for (const entry of rawDocs) {
      const raw = entry.data;
      const resolvedId = entry.id || raw?.id;
      if (!raw || !resolvedId || deletedDocIds.has(resolvedId)) continue;

      const normalizedNom: ExamNomination = {
        ...raw,
        id: resolvedId,
        ...(raw.circleId ? { circleId: normalizeCircleId(raw.circleId) } : {}),
      };

      const pending = this.pendingLocalExamNominations.get(resolvedId);
      if (pending) {
        const pendingTs = new Date(pending.updatedAt || pending.createdAt || 0).getTime() || 0;
        const remoteTs = new Date(normalizedNom.updatedAt || normalizedNom.createdAt || 0).getTime() || 0;
        if (remoteTs >= pendingTs) {
          this.pendingLocalExamNominations.delete(resolvedId);
          mergedMap.set(resolvedId, normalizedNom);
        } else {
          mergedMap.set(resolvedId, pending);
        }
      } else {
        mergedMap.set(resolvedId, normalizedNom);
      }
    }

    if (this.pendingLocalExamNominations.size > 0) {
      this.pendingLocalExamNominations.forEach((pendingNom, pendingId) => {
        if (deletedDocIds.has(pendingId)) {
          this.pendingLocalExamNominations.delete(pendingId);
          return;
        }
        if (
          this.activeUser?.role === 'teacher' &&
          this.scopedCircleIds.size > 0 &&
          !this.scopedCircleIds.has(normalizeCircleId(pendingNom.circleId))
        ) {
          return;
        }
        if (!mergedMap.has(pendingId)) {
          mergedMap.set(pendingId, pendingNom);
        }
      });
    }

    const list = Array.from(mergedMap.values()).sort(
      (a, b) =>
        (new Date(b.createdAt || b.requestDate || 0).getTime() || 0) -
        (new Date(a.createdAt || a.requestDate || 0).getTime() || 0)
    );

    saveItem(STORAGE_KEYS.EXAM_NOMINATIONS, list);
    this.examNominationsSyncedSessionKey = this.activeSessionKey;
    const nextMeta = this.getStaticCacheMeta();
    nextMeta.exam_nominations = Date.now();
    saveItem(STORAGE_KEYS.STATIC_CACHE_META, nextMeta);
    debouncedNotifySubscribers();
  }

  async refreshExamNominations(force = false): Promise<void> {
    const user = this.activeUser;
    if (!user || !auth.currentUser || auth.currentUser.isAnonymous) return;
    if (user.role !== 'teacher' && user.role !== 'supervisor' && user.role !== 'admin') return;

    const sessionKeyAtStart = this.activeSessionKey;
    const meta = this.getStaticCacheMeta();
    const hasCached =
      typeof localStorage !== 'undefined' &&
      Boolean(localStorage.getItem(STORAGE_KEYS.EXAM_NOMINATIONS));
    const isFresh = hasCached && Date.now() - (meta.exam_nominations || 0) < EXAM_NOMINATIONS_CACHE_TTL_MS;

    if (!force && (isFresh || (sessionKeyAtStart && this.examNominationsSyncedSessionKey === sessionKeyAtStart))) {
      return;
    }
    if (this.examNominationsInFlight && !force) {
      return this.examNominationsInFlight;
    }

    let fetchPromise: Promise<void> | undefined;
    fetchPromise = (async () => {
      try {
        let nominationsQuery: ReturnType<typeof query> | ReturnType<typeof collection>;
        if (user.role === 'teacher') {
          const teacherCircleIds = this.getTeacherCircleIds(user).slice(0, 10);
          if (teacherCircleIds.length === 0) return;
          nominationsQuery =
            teacherCircleIds.length > 1
              ? query(collection(db, 'exam_nominations'), where('circleId', 'in', teacherCircleIds))
              : query(collection(db, 'exam_nominations'), where('circleId', '==', teacherCircleIds[0]));
        } else {
          nominationsQuery = collection(db, 'exam_nominations');
        }

        const snapshot = await getDocs(nominationsQuery as any);
        if (this.activeSessionKey !== sessionKeyAtStart) return;
        const docs: Array<{ id: string; data: ExamNomination }> = [];
        snapshot.forEach((d: any) => {
          docs.push({ id: d.id, data: d.data() as ExamNomination });
        });
        this.applyExamNominationDocs(docs);
      } catch (err: any) {
        console.warn('Exam nominations refresh notice:', err?.message || err);
      } finally {
        if (this.examNominationsInFlight === fetchPromise) {
          this.examNominationsInFlight = null;
        }
      }
    })();

    this.examNominationsInFlight = fetchPromise;
    await fetchPromise;
  }

  getExamNominations(filter?: { circleId?: string; status?: string; studentId?: string }): ExamNomination[] {
    let list = loadItem<ExamNomination[]>(STORAGE_KEYS.EXAM_NOMINATIONS, []).filter(
      (n) => n && n.id && !deletedDocIds.has(n.id)
    );
    if (filter?.circleId && filter.circleId !== 'all') {
      const targetCircleId = normalizeCircleId(filter.circleId);
      list = list.filter((n) => normalizeCircleId(n.circleId) === targetCircleId);
    }
    if (filter?.status && filter.status !== 'all') {
      list = list.filter((n) => n.status === filter.status);
    }
    if (filter?.studentId) {
      list = list.filter((n) => n.studentId === filter.studentId);
    }
    return list;
  }

  createExamNominations(
    nominations: Array<{
      studentId: string;
      studentName: string;
      circleId: string;
      circleName: string;
      teacherId: string;
      teacherName: string;
      partsCount: number;
      partsDescription?: string;
      examType?: ExamType;
      notes?: string;
    }>
  ): { success: boolean; message: string; count: number } {
    if (!nominations || nominations.length === 0) {
      return { success: false, message: 'لم يتم تحديد أي طالب للترشيح', count: 0 };
    }

    const currentList = this.getExamNominations();
    const today = new Date().toISOString().split('T')[0];
    const nowIso = new Date().toISOString();

    const createdList: ExamNomination[] = [];

    nominations.forEach((item) => {
      const normalizedCircleId = normalizeCircleId(item.circleId);
      const trimmedNotes = item.notes?.trim();
      const newNomination: ExamNomination = {
        id: `exam_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        studentId: item.studentId,
        studentName: item.studentName,
        circleId: normalizedCircleId,
        circleName: item.circleName,
        teacherId: item.teacherId,
        teacherName: item.teacherName,
        partsCount: Math.min(30, Math.max(1, Math.round(item.partsCount || 1))),
        partsDescription: item.partsDescription?.trim() || undefined,
        ...(item.examType ? { examType: item.examType } : {}),
        notes: trimmedNotes ? trimmedNotes.slice(0, 1000) : undefined,
        status: 'pending',
        requestDate: today,
        createdAt: nowIso,
      };

      createdList.push(newNomination);
      currentList.unshift(newNomination);
      this.pendingLocalExamNominations.set(newNomination.id, newNomination);
      void syncToFirestore('exam_nominations', newNomination);

      const examTypeSuffix = item.examType ? ` - ${EXAM_TYPE_LABELS[item.examType]}` : '';
      this.addAuditLog({
        actorId: item.teacherId || 'teacher',
        actorName: item.teacherName || 'معلم الحلقة',
        actorRole: 'teacher',
        action: 'ترشيح للاختبار',
        details: `ترشيح الطالب ${item.studentName} لاختبار (${item.partsDescription || `${item.partsCount} أجزاء`}${examTypeSuffix}) من قِبل ${item.teacherName}`,
        targetType: 'student',
        targetId: item.studentId,
      });
    });

    saveItem(STORAGE_KEYS.EXAM_NOMINATIONS, currentList);
    notifySubscribers();

    return {
      success: true,
      message: `تم إرسال ترشيح ${nominations.length} ${nominations.length === 1 ? 'طالب' : 'طلاب'} للاختبار بنجاح إلى المشرف العام.`,
      count: nominations.length,
    };
  }

  updateExamNominationStatus(params: {
    nominationId: string;
    status: ExamNominationStatus;
    handledBy: string;
    examResult?: 'passed' | 'failed';
    examResultNote?: string;
    cancellationReason?: string;
    nominationDay?: string;
    nominationDate?: string;
    nominationTime?: string;
  }): { success: boolean; message: string } {
    const list = this.getExamNominations();
    const idx = list.findIndex((n) => n.id === params.nominationId);
    if (idx === -1) {
      return { success: false, message: 'طلب الترشيح غير موجود' };
    }

    const item = list[idx];
    item.status = params.status;
    item.handledBy = params.handledBy;
    item.updatedAt = new Date().toISOString();

    if (params.status === 'completed') {
      item.completedAt = item.completedAt || new Date().toISOString();
      item.examResult = params.examResult || item.examResult;
      item.examResultNote = params.examResultNote?.trim() || undefined;
      item.cancellationReason = undefined;
      item.nominatedAt = undefined;
      item.nominationDay = undefined;
      item.nominationDate = undefined;
      item.nominationTime = undefined;
    } else if (params.status === 'nominated') {
      item.completedAt = item.completedAt || new Date().toISOString();
      item.nominatedAt = new Date().toISOString();
      item.nominationDay = params.nominationDay?.trim() || undefined;
      item.nominationDate = params.nominationDate?.trim() || undefined;
      item.nominationTime = params.nominationTime?.trim() || undefined;
    } else if (params.status === 'cancelled') {
      item.cancellationReason = params.cancellationReason?.trim() || 'تم الإلغاء من المشرف';
    } else if (params.status === 'pending') {
      item.examResult = undefined;
      item.examResultNote = undefined;
      item.cancellationReason = undefined;
      item.completedAt = undefined;
      item.nominatedAt = undefined;
      item.nominationDay = undefined;
      item.nominationDate = undefined;
      item.nominationTime = undefined;
    }

    list[idx] = item;
    saveItem(STORAGE_KEYS.EXAM_NOMINATIONS, list);
    this.pendingLocalExamNominations.set(item.id, item);
    syncToFirestore('exam_nominations', item);

    const resultArabic =
      item.examResult === 'passed'
        ? 'اجتاز'
        : item.examResult === 'failed'
        ? 'لم يجتز'
        : '';

    const actionLabel =
      params.status === 'nominated'
        ? 'اعتماد ترشيح الطالب وتحديد الموعد'
        : params.status === 'completed'
        ? 'اعتماد نتيجة الاختبار'
        : params.status === 'pending'
        ? 'إعادة طلب الاختبار للانتظار'
        : 'إلغاء ترشيح الاختبار';

    const statusLabel =
      params.status === 'nominated'
        ? `تم ترشيحه${
            item.nominationDay || item.nominationDate || item.nominationTime
              ? ` (${[item.nominationDay, item.nominationDate, item.nominationTime].filter(Boolean).join(' - ')})`
              : ''
          }`
        : params.status === 'completed'
        ? `تم الاختبار${resultArabic ? ` (${resultArabic})` : ''}`
        : params.status === 'pending'
        ? 'بانتظار الاختبار'
        : 'ملغي';

    this.addAuditLog({
      actorId: params.handledBy,
      actorName: params.handledBy,
      actorRole: 'supervisor',
      action: actionLabel,
      details: `طلب اختبار الطالب ${item.studentName} (${item.partsDescription || `${item.partsCount} أجزاء`}) - الحالة: ${statusLabel}`,
      targetType: 'student',
      targetId: item.studentId,
    });

    notifySubscribers();

    const statusText =
      params.status === 'nominated'
        ? 'تم ترشيحه'
        : params.status === 'completed'
        ? resultArabic
          ? `تم الاختبار · ${resultArabic}`
          : 'تم الاختبار'
        : params.status === 'pending'
        ? 'بانتظار الاختبار'
        : 'ملغي';

    return {
      success: true,
      message: `تم تحديث حالة طلب الطالب ${item.studentName} إلى (${statusText})`,
    };
  }

  deleteExamNomination(nominationId: string, handledBy?: string): { success: boolean; message: string } {
    const list = this.getExamNominations();
    const item = list.find((n) => n.id === nominationId);
    if (!item) {
      return { success: false, message: 'طلب الترشيح غير موجود' };
    }

    const filtered = list.filter((n) => n.id !== nominationId);
    saveItem(STORAGE_KEYS.EXAM_NOMINATIONS, filtered);
    this.pendingLocalExamNominations.delete(nominationId);
    deleteFromFirestore('exam_nominations', nominationId);
    deletedDocIds.add(nominationId);

    this.addAuditLog({
      actorId: handledBy || 'supervisor',
      actorName: handledBy || 'المشرف',
      actorRole: 'supervisor',
      action: 'حذف ترشيح اختبار',
      details: `تم حذف ترشيح اختبار الطالب ${item.studentName} (${item.partsDescription || `${item.partsCount} أجزاء`}) من السجل`,
      targetType: 'student',
      targetId: item.studentId,
    });

    notifySubscribers();
    return {
      success: true,
      message: `تم حذف طلب اختبار الطالب ${item.studentName} من السجل بنجاح ✓`,
    };
  }

  // Rules
  getPointRules(): PointRules {
    return loadItem<PointRules>(STORAGE_KEYS.RULES, INITIAL_POINT_RULES);
  }

  updatePointRules(rules: PointRules, actor: { id: string; name: string; role: Role }): void {
    saveItem(STORAGE_KEYS.RULES, rules);
    syncToFirestore('rules', { id: 'default_rules', ...rules });

    this.addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'تعديل قواعد النقاط',
      details: `حضور مبكر: ${rules.attendanceEarly ?? 2}ن، حفظ: ${rules.memorizationMax ?? 2}ن، مراجعة: ${rules.revisionMax ?? 2}ن، انضباط: ${rules.disciplineMax ?? 2}ن، زي: ${rules.uniformMax ?? 2}ن`,
      targetType: 'settings',
    });

    notifySubscribers();
  }

  // Audit Logs & Achievements
  getAuditLogs(): AuditLog[] {
    return loadItem<AuditLog[]>(STORAGE_KEYS.AUDIT_LOGS, INITIAL_AUDIT_LOGS);
  }

  addAuditLog(log: Omit<AuditLog, 'id' | 'timestamp'>): void {
    const logs = this.getAuditLogs();
    const officialActorName =
      log.actorRole === 'admin' || (log.actorName || '').includes('بسيل')
        ? 'الدعم الفني'
        : log.actorName;
    const cleanDetails = (log.details || '').replace(/المهندس\s*بسيل/g, 'الدعم الفني');
    const newLog: AuditLog = {
      ...log,
      actorName: officialActorName,
      details: cleanDetails,
      id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    logs.unshift(newLog);
    saveItem(STORAGE_KEYS.AUDIT_LOGS, logs);
    debouncedNotifySubscribers();
    syncToFirestore('audit_logs', newLog);
  }

  deleteAuditLog(logId: string): { success: boolean; message: string } {
    const logs = this.getAuditLogs();
    const target = logs.find((l) => l.id === logId);
    if (target?.targetType === 'point') {
      return {
        success: false,
        message: 'سجلات تعديل النقاط محمية ولا يمكن حذفها؛ يتم التصحيح بعملية عكسية جديدة.',
      };
    }
    const filtered = logs.filter((l) => l.id !== logId);
    saveItem(STORAGE_KEYS.AUDIT_LOGS, filtered);
    deleteFromFirestore('audit_logs', logId);
    deletedDocIds.add(logId);
    notifySubscribers();
    return { success: true, message: 'تم حذف السجل بنجاح' };
  }

  clearAllAuditLogs(): { success: boolean; message: string } {
    const logs = this.getAuditLogs();
    const preservedPointLogs = logs.filter((l) => l.targetType === 'point');
    logs
      .filter((l) => l.targetType !== 'point')
      .forEach((l) => {
        deleteFromFirestore('audit_logs', l.id);
        deletedDocIds.add(l.id);
      });
    saveItem(STORAGE_KEYS.AUDIT_LOGS, preservedPointLogs);
    notifySubscribers();
    return {
      success: true,
      message:
        preservedPointLogs.length > 0
          ? 'تم مسح السجلات غير المرتبطة بالنقاط مع الاحتفاظ بسجلات النقاط الموثقة.'
          : 'تم مسح كامل سجل العمليات بنجاح',
    };
  }

  // Error Logs (Tech Support Only)
  getErrorLogs(): ErrorLog[] {
    return loadItem<ErrorLog[]>(STORAGE_KEYS.ERROR_LOGS, []);
  }

  async updateErrorLogStatus(
    logId: string,
    status: ErrorLogStatus,
    resolvedBy?: string
  ): Promise<{ success: boolean; message: string }> {
    if (this.activeUser?.role !== 'admin') {
      return { success: false, message: 'هذه العملية متاحة للدعم الفني فقط.' };
    }
    const logs = this.getErrorLogs();
    const target = logs.find((l) => l.id === logId);
    if (!target) {
      return { success: false, message: 'تعذر العثور على سجل الخطأ.' };
    }

    const nowIso = new Date().toISOString();
    const actorLabel = resolvedBy?.trim() || 'الدعم الفني';
    const nextResolvedAt = status === 'resolved' ? nowIso : null;
    const nextResolvedBy = status === 'resolved' ? actorLabel : null;

    if (auth.currentUser && !auth.currentUser.isAnonymous) {
      try {
        await updateDoc(doc(db, 'error_logs', logId), {
          status,
          resolvedAt: nextResolvedAt,
          resolvedBy: nextResolvedBy,
        });
      } catch (err: any) {
        if (err?.code !== 'not-found') {
          return {
            success: false,
            message: err?.message || 'تعذر تحديث حالة الخطأ في قاعدة البيانات.',
          };
        }
      }
    }

    const updated = this.getErrorLogs().map((l) =>
      l.id === logId
        ? {
            ...l,
            status,
            ...(status === 'resolved' ? { seen: true } : {}),
            resolvedAt: status === 'resolved' ? nowIso : undefined,
            resolvedBy: status === 'resolved' ? actorLabel : undefined,
          }
        : l
    );
    saveItem(STORAGE_KEYS.ERROR_LOGS, updated);
    notifySubscribers();
    return {
      success: true,
      message: status === 'resolved' ? 'تم تحديد الخطأ كـ «تم الحل».' : 'تمت إعادة فتح سجل الخطأ.',
    };
  }

  async updateErrorLogGroupStatus(
    sampleLog: ErrorLog,
    status: ErrorLogStatus,
    resolvedBy?: string,
    explicitIds: string[] = []
  ): Promise<{ success: boolean; updatedCount: number; message: string }> {
    if (this.activeUser?.role !== 'admin') {
      return {
        success: false,
        updatedCount: 0,
        message: 'هذه العملية متاحة للدعم الفني فقط.',
      };
    }

    const targetGroupKey = getErrorGroupKey(sampleLog);
    const nowIso = new Date().toISOString();
    const actorLabel = resolvedBy?.trim() || 'الدعم الفني';
    const nextResolvedAt = status === 'resolved' ? nowIso : null;
    const nextResolvedBy = status === 'resolved' ? actorLabel : null;

    const previousLogs = this.getErrorLogs();
    const targetIdSet = new Set<string>(explicitIds.filter(Boolean));
    const unseenIds = new Set<string>();

    previousLogs.forEach((l) => {
      if (getErrorGroupKey(l) === targetGroupKey && l.status !== status) {
        targetIdSet.add(l.id);
      }
    });
    if (sampleLog.id && sampleLog.status !== status) {
      targetIdSet.add(sampleLog.id);
    }

    previousLogs.forEach((l) => {
      if (targetIdSet.has(l.id) && l.seen !== true) {
        unseenIds.add(l.id);
      }
    });

    if (targetIdSet.size === 0) {
      return {
        success: true,
        updatedCount: 0,
        message:
          status === 'resolved'
            ? 'جميع تكرارات هذا الخطأ محلولة بالفعل.'
            : 'جميع تكرارات هذا الخطأ مفتوحة بالفعل.',
      };
    }

    // Optimistic atomic local cache update so all occurrences update immediately with zero race condition
    const applyLocalStatusUpdate = (idsToUpdate: Set<string>) => {
      const current = this.getErrorLogs();
      const nextLogs = current.map((l) =>
        idsToUpdate.has(l.id)
          ? {
              ...l,
              status,
              ...(status === 'resolved' ? { seen: true } : {}),
              resolvedAt: status === 'resolved' ? nowIso : undefined,
              resolvedBy: status === 'resolved' ? actorLabel : undefined,
            }
          : l
      );
      saveItem(STORAGE_KEYS.ERROR_LOGS, nextLogs);
      notifySubscribers();
    };

    applyLocalStatusUpdate(targetIdSet);

    if (auth.currentUser && !auth.currentUser.isAnonymous) {
      // Also find any older/unloaded recurring occurrences on Firestore (single-field equality index, no composite index needed)
      if (sampleLog.message) {
        try {
          const matchingSnap = await getDocs(
            query(
              collection(db, 'error_logs'),
              where('message', '==', sampleLog.message),
              limit(250)
            )
          );
          const extraMatchedIds = new Set<string>();
          matchingSnap.forEach((d) => {
            const raw = d.data() as ErrorLog;
            const resolvedId = d.id || raw?.id;
            if (!raw || !resolvedId || deletedDocIds.has(resolvedId)) return;
            const normalized: ErrorLog = { ...raw, id: resolvedId };
            if (getErrorGroupKey(normalized) === targetGroupKey && normalized.status !== status) {
              if (!targetIdSet.has(resolvedId)) {
                targetIdSet.add(resolvedId);
                extraMatchedIds.add(resolvedId);
              }
              if (normalized.seen !== true) {
                unseenIds.add(resolvedId);
              }
            }
          });
          if (extraMatchedIds.size > 0) {
            applyLocalStatusUpdate(targetIdSet);
          }
        } catch (queryErr) {
          console.warn('Recurring error server lookup skipped:', queryErr);
        }
      }

      const allTargetIds = Array.from(targetIdSet);
      const payload = {
        status,
        resolvedAt: nextResolvedAt,
        resolvedBy: nextResolvedBy,
      };

      const BATCH_LIMIT = 400;
      let succeededCount = 0;
      let firstRealError: string | null = null;

      for (let i = 0; i < allTargetIds.length; i += BATCH_LIMIT) {
        const chunk = allTargetIds.slice(i, i + BATCH_LIMIT);
        try {
          const batch = writeBatch(db);
          chunk.forEach((id) => {
            batch.update(doc(db, 'error_logs', id), payload);
          });
          await batch.commit();
          succeededCount += chunk.length;
        } catch {
          // Fallback to per-doc updates so a single missing/deleted doc doesn't abort the rest
          await Promise.all(
            chunk.map(async (id) => {
              try {
                await updateDoc(doc(db, 'error_logs', id), payload);
                succeededCount++;
              } catch (err: any) {
                if (err?.code === 'not-found') {
                  succeededCount++;
                } else if (!firstRealError) {
                  firstRealError = err?.message || 'تعذر تحديث حالة الخطأ في قاعدة البيانات.';
                }
              }
            })
          );
        }
      }

      if (succeededCount === 0 && firstRealError) {
        saveItem(STORAGE_KEYS.ERROR_LOGS, previousLogs);
        notifySubscribers();
        return {
          success: false,
          updatedCount: 0,
          message: firstRealError,
        };
      }

      if (status === 'resolved' && unseenIds.size > 0) {
        const seenIds = Array.from(unseenIds);
        await Promise.all(
          seenIds.map((id) =>
            updateDoc(doc(db, 'error_logs', id), { seen: true }).catch(() => {})
          )
        );
      }
    }

    const totalUpdated = targetIdSet.size;
    return {
      success: true,
      updatedCount: totalUpdated,
      message:
        status === 'resolved'
          ? totalUpdated > 1
            ? `تم تحويل جميع التكرارات (${totalUpdated}) إلى محلولة`
            : 'تم تحديد الخطأ كمحلول'
          : totalUpdated > 1
          ? `تمت إعادة فتح جميع التكرارات (${totalUpdated})`
          : 'تمت إعادة فتح الخطأ',
    };
  }

  async markErrorLogsSeen(logIds: string[]): Promise<{ success: boolean }> {
    if (this.activeUser?.role !== 'admin') return { success: false };
    const idSet = new Set(logIds.filter(Boolean));
    if (idSet.size === 0) return { success: true };

    const logs = this.getErrorLogs();
    const targetIds: string[] = [];
    const updated = logs.map((l) => {
      if (idSet.has(l.id) && l.seen !== true) {
        targetIds.push(l.id);
        return { ...l, seen: true };
      }
      return l;
    });

    if (targetIds.length === 0) return { success: true };

    saveItem(STORAGE_KEYS.ERROR_LOGS, updated);
    notifySubscribers();

    if (auth.currentUser && !auth.currentUser.isAnonymous) {
      await Promise.all(
        targetIds.map((logId) =>
          updateDoc(doc(db, 'error_logs', logId), { seen: true }).catch(() => {})
        )
      );
    }
    return { success: true };
  }

  async markAllErrorLogsSeen(): Promise<{ success: boolean }> {
    const unseenIds = this.getErrorLogs()
      .filter((l) => isErrorLogUnseen(l))
      .map((l) => l.id);
    return this.markErrorLogsSeen(unseenIds);
  }

  async deleteErrorLog(logId: string): Promise<{ success: boolean; message: string }> {
    if (this.activeUser?.role !== 'admin') {
      return { success: false, message: 'هذه العملية متاحة للدعم الفني فقط.' };
    }
    const res = await deleteFromFirestore('error_logs', logId);
    if (!res.ok && res.errorCode !== 'not-found') {
      return { success: false, message: res.errorMessage || 'تعذر حذف سجل الخطأ.' };
    }
    deletedDocIds.add(logId);
    const filtered = this.getErrorLogs().filter((l) => l.id !== logId);
    saveItem(STORAGE_KEYS.ERROR_LOGS, filtered);
    notifySubscribers();
    return { success: true, message: 'تم حذف سجل الخطأ بنجاح.' };
  }

  async clearErrorLogs(mode: 'resolved' | 'all'): Promise<{ success: boolean; message: string }> {
    if (this.activeUser?.role !== 'admin') {
      return { success: false, message: 'هذه العملية متاحة للدعم الفني فقط.' };
    }
    const logs = this.getErrorLogs();
    const targets = mode === 'resolved' ? logs.filter((l) => l.status === 'resolved') : logs;
    if (targets.length === 0) {
      return { success: true, message: 'لا توجد سجلات لمسحها.' };
    }

    const deletedIds = new Set<string>();
    const chunkSize = 10;
    for (let i = 0; i < targets.length; i += chunkSize) {
      const chunk = targets.slice(i, i + chunkSize);
      await Promise.all(
        chunk.map(async (item) => {
          const res = await deleteFromFirestore('error_logs', item.id);
          if (res.ok || res.errorCode === 'not-found') {
            deletedIds.add(item.id);
            deletedDocIds.add(item.id);
          }
        })
      );
    }

    const remaining = logs.filter((l) => !deletedIds.has(l.id));
    saveItem(STORAGE_KEYS.ERROR_LOGS, remaining);
    notifySubscribers();
    return {
      success: true,
      message:
        mode === 'resolved'
          ? `تم مسح ${deletedIds.size} من السجلات المحلولة.`
          : `تم مسح ${deletedIds.size} من سجلات الأخطاء.`,
    };
  }

  getAchievements(studentId?: string): Achievement[] {
    const base = loadItem<Achievement[]>(STORAGE_KEYS.ACHIEVEMENTS, INITIAL_ACHIEVEMENTS);
    if (!studentId) return base;

    const student = this.getStudentById(studentId);
    if (!student) return base;

    const stats = this.getStudentAttendanceStats(student.id);
    // Student can only qualify for streak badges if they have recorded attendance sessions and reached the required streak
    const effectiveStreak = stats.hasRecords ? Math.max(student.streakDays || 0, stats.maxStreakDays || 0) : 0;
    const studentTransactions = this.getTransactions({ studentId: student.id });
    const cumulativeEarnedPoints = computeStudentCumulativeEarnedPoints(student, studentTransactions);

    return base.map((ach) => {
      let isUnlocked = false;
      let currentValue: number | undefined = undefined;

      if (ach.requiredPoints) {
        currentValue = cumulativeEarnedPoints;
        if (cumulativeEarnedPoints >= ach.requiredPoints) {
          isUnlocked = true;
        }
      } else if (ach.requiredStreak) {
        currentValue = effectiveStreak;
        if (effectiveStreak >= ach.requiredStreak) {
          isUnlocked = true;
        }
      }

      return {
        ...ach,
        currentValue,
        unlockedAt: isUnlocked ? (ach.unlockedAt || new Date().toISOString().split('T')[0]) : undefined,
      };
    });
  }

  // Support Tickets (الدعم الفني)
  getSupportTickets(): SupportTicket[] {
    const list = loadItem<SupportTicket[]>(STORAGE_KEYS.SUPPORT_TICKETS, []);
    let modified = false;
    list.forEach((t) => {
      if (!t.priority) {
        if (t.senderRole === 'supervisor' || t.senderRole === 'teacher' || t.senderRole === 'admin') {
          t.priority = 'high';
        } else if (t.senderRole === 'student') {
          t.priority = t.ticketType === 'مشكلة' ? 'medium' : 'low';
        } else {
          t.priority = 'medium';
        }
        modified = true;
      }
    });
    if (modified) {
      saveItem(STORAGE_KEYS.SUPPORT_TICKETS, list);
    }
    return list;
  }

  getSupportTicketsForUser(user: User): SupportTicket[] {
    const all = this.getSupportTickets();
    const cleanEmail = user.email?.trim().toLowerCase() || '';
    const candidateIds = new Set<string>();
    if (user.id) candidateIds.add(user.id);
    if (user.studentId) {
      candidateIds.add(user.studentId);
      candidateIds.add(`user_${user.studentId}`);
    }

    return all
      .filter((t) => {
        if (user.role === 'supervisor' && t.senderRole === 'supervisor') return true;
        if (t.senderId && candidateIds.has(t.senderId)) return true;
        if (cleanEmail && t.senderEmail && t.senderEmail.trim().toLowerCase() === cleanEmail) return true;
        return false;
      })
      .sort((a, b) => {
        if (Boolean(b.unreadByUser) !== Boolean(a.unreadByUser)) {
          return b.unreadByUser ? 1 : -1;
        }
        const timeA = new Date(a.adminReplyAt || a.createdAt).getTime();
        const timeB = new Date(b.adminReplyAt || b.createdAt).getTime();
        return timeB - timeA;
      });
  }

  createSupportTicket(params: Omit<SupportTicket, 'id' | 'createdAt' | 'status' | 'priority'> & { priority?: SupportTicketPriority }): {
    success: boolean;
    message: string;
    ticket: SupportTicket;
  } {
    const list = this.getSupportTickets();

    // Auto-calculate priority based on system rules:
    // مدير المجمع أو المعلمين -> أولوية عالية (high)
    // الطلاب -> أولوية متوسطة (medium) إذا مشكلة، أو منخفضة (low) للاقتراحات والاستفسارات
    let calculatedPriority: SupportTicketPriority = params.priority || 'medium';
    if (!params.priority) {
      if (params.senderRole === 'supervisor' || params.senderRole === 'teacher' || params.senderRole === 'admin') {
        calculatedPriority = 'high';
      } else if (params.senderRole === 'student') {
        calculatedPriority = params.ticketType === 'مشكلة' ? 'medium' : 'low';
      } else {
        calculatedPriority = 'medium';
      }
    }

    const newTicket: SupportTicket = {
      ...params,
      priority: calculatedPriority,
      id: `ticket_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      createdAt: new Date().toISOString(),
      status: 'new',
      replies: [],
      unreadByUser: false,
      adminUnread: true,
      lastMessageBy: 'user',
    };
    list.unshift(newTicket);
    saveItem(STORAGE_KEYS.SUPPORT_TICKETS, list);
    syncToFirestore('support_tickets', newTicket);

    this.addAuditLog({
      actorId: params.senderId || 'guest',
      actorName: params.senderName,
      actorRole: (params.senderRole as Role) || 'student',
      action: 'إرسال تذكرة دعم فني',
      details: `تذكرة [أولوية ${calculatedPriority === 'high' ? 'عالية' : calculatedPriority === 'medium' ? 'متوسطة' : 'منخفضة'}] [${params.ticketType}]: ${params.message.slice(0, 50)}...`,
      targetType: 'settings',
      targetId: newTicket.id,
    });

    notifySubscribers();
    return {
      success: true,
      message: 'تم إرسال تذكرة الدعم الفني بنجاح',
      ticket: newTicket,
    };
  }

  updateSupportTicket(
    ticketId: string,
    updates: Partial<Pick<SupportTicket, 'priority' | 'status' | 'adminUnread' | 'lastMessageBy'>>
  ): { success: boolean; message: string } {
    const list = this.getSupportTickets();
    const idx = list.findIndex((t) => t.id === ticketId);
    if (idx === -1) return { success: false, message: 'التذكرة غير موجودة' };

    const nextUpdates =
      updates.status !== undefined && updates.adminUnread === undefined
        ? { ...updates, adminUnread: false }
        : updates;

    list[idx] = { ...list[idx], ...nextUpdates };
    saveItem(STORAGE_KEYS.SUPPORT_TICKETS, list);
    syncToFirestore('support_tickets', list[idx]);
    notifySubscribers();
    return { success: true, message: 'تم تحديث التذكرة بنجاح' };
  }

  replyToSupportTicket(params: {
    ticketId: string;
    message: string;
    senderName: string;
    senderRole: Role;
    markResolved?: boolean;
  }): { success: boolean; message: string; ticket?: SupportTicket } {
    const cleanMsg = params.message.trim();
    if (!cleanMsg) {
      return { success: false, message: 'الرجاء كتابة نص الرد أولاً' };
    }

    const list = this.getSupportTickets();
    const idx = list.findIndex((t) => t.id === params.ticketId);
    if (idx === -1) return { success: false, message: 'التذكرة غير موجودة' };

    const existing = list[idx];
    const nowIso = new Date().toISOString();
    const existingReplies: SupportTicketReply[] = Array.isArray(existing.replies) ? [...existing.replies] : [];

    const isSupportReply = params.senderRole === 'admin';
    const resolvedSenderName = isSupportReply ? 'الدعم الفني' : params.senderName;

    // Preserve legacy adminReply if replies array was empty
    if (existingReplies.length === 0 && existing.adminReply) {
      existingReplies.push({
        id: `reply_legacy_${existing.id}`,
        message: existing.adminReply,
        senderName: 'الدعم الفني',
        senderRole: 'admin',
        createdAt: existing.adminReplyAt || existing.createdAt,
      });
    }

    const newReply: SupportTicketReply = {
      id: `reply_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      message: cleanMsg,
      senderName: resolvedSenderName,
      senderRole: params.senderRole,
      createdAt: nowIso,
    };
    existingReplies.push(newReply);

    const nextStatus: SupportTicket['status'] = isSupportReply
      ? params.markResolved
        ? 'resolved'
        : existing.status === 'new'
        ? 'in_progress'
        : existing.status
      : existing.status === 'resolved'
      ? 'in_progress'
      : existing.status;

    const updatedTicket: SupportTicket = {
      ...existing,
      replies: existingReplies,
      status: nextStatus,
      ...(isSupportReply
        ? {
            adminReply: cleanMsg,
            adminReplyAt: nowIso,
            adminReplyBy: 'الدعم الفني',
            unreadByUser: true,
            adminUnread: false,
            lastMessageBy: 'support' as const,
          }
        : {
            unreadByUser: false,
            adminUnread: true,
            lastMessageBy: 'user' as const,
          }),
    };

    list[idx] = updatedTicket;
    saveItem(STORAGE_KEYS.SUPPORT_TICKETS, list);
    syncToFirestore('support_tickets', updatedTicket);

    if (isSupportReply) {
      this.addAuditLog({
        actorId: params.senderName,
        actorName: params.senderName,
        actorRole: 'admin',
        action: `رد على تذكرة · ${existing.senderName}`,
        details: cleanMsg,
        targetType: 'settings',
        targetId: existing.id,
      });
    }

    notifySubscribers();
    return {
      success: true,
      message: isSupportReply ? 'تم إرسال الرد لصندوق وارد المرسل بنجاح' : 'تم إرسال ردك للدعم الفني بنجاح',
      ticket: updatedTicket,
    };
  }

  markSupportTicketAsRead(ticketId: string): { success: boolean } {
    const list = this.getSupportTickets();
    const idx = list.findIndex((t) => t.id === ticketId);
    if (idx === -1) return { success: false };
    if (!list[idx].unreadByUser) return { success: true };

    list[idx] = {
      ...list[idx],
      unreadByUser: false,
      userLastReadAt: new Date().toISOString(),
    };
    saveItem(STORAGE_KEYS.SUPPORT_TICKETS, list);
    syncToFirestore('support_tickets', list[idx]);
    notifySubscribers();
    return { success: true };
  }

  markSupportTicketAdminRead(ticketId: string): { success: boolean } {
    if (this.activeUser?.role !== 'admin') return { success: false };
    const list = this.getSupportTickets();
    const idx = list.findIndex((t) => t.id === ticketId);
    if (idx === -1) return { success: false };
    const target = list[idx];
    if (target.adminUnread === false) return { success: true };

    list[idx] = { ...target, adminUnread: false };
    saveItem(STORAGE_KEYS.SUPPORT_TICKETS, list);
    notifySubscribers();

    if (auth.currentUser && !auth.currentUser.isAnonymous) {
      void updateDoc(doc(db, 'support_tickets', ticketId), { adminUnread: false }).catch(
        () => {}
      );
    }
    return { success: true };
  }

  markAllSupportTicketsAdminRead(): { success: boolean } {
    if (this.activeUser?.role !== 'admin') return { success: false };
    const list = this.getSupportTickets();
    const toMark: string[] = [];
    const updated = list.map((t) => {
      if (isTicketAdminUnread(t)) {
        toMark.push(t.id);
        return { ...t, adminUnread: false };
      }
      return t;
    });
    if (toMark.length === 0) return { success: true };

    saveItem(STORAGE_KEYS.SUPPORT_TICKETS, updated);
    notifySubscribers();

    if (auth.currentUser && !auth.currentUser.isAnonymous) {
      toMark.forEach((tid) => {
        void updateDoc(doc(db, 'support_tickets', tid), { adminUnread: false }).catch(
          () => {}
        );
      });
    }
    return { success: true };
  }

  async closeSupportTicket(ticketId: string): Promise<{ success: boolean; message: string }> {
    if (!ticketId) {
      return { success: false, message: 'معرّف التذكرة غير صالح' };
    }

    const ticketPath = `support_tickets/${ticketId}`;
    deletedDocIds.add(ticketId);
    syncedHashes.delete(`support_tickets_${ticketId}`);

    // Remove from local support tickets immediately
    const list = this.getSupportTickets();
    const filtered = list.filter((t) => t.id !== ticketId);
    saveItem(STORAGE_KEYS.SUPPORT_TICKETS, filtered);

    // Remove any local audit logs linked to this ticket so no trace remains
    const logs = this.getAuditLogs();
    const removedLogIds = new Set<string>();
    const remainingLogs = logs.filter((l) => {
      if (l.targetId === ticketId) {
        removedLogIds.add(l.id);
        deletedDocIds.add(l.id);
        syncedHashes.delete(`audit_logs_${l.id}`);
        return false;
      }
      return true;
    });
    if (removedLogIds.size > 0) {
      saveItem(STORAGE_KEYS.AUDIT_LOGS, remainingLogs);
    }

    notifySubscribers();

    updateSyncState({
      status: 'syncing',
      pendingWritesCount: currentSyncStatus.pendingWritesCount + 1,
    });

    try {
      // Permanently delete the support ticket document (and its embedded replies) from Firestore
      await deleteDoc(doc(db, 'support_tickets', ticketId));

      // Purge any server-side audit logs referencing this ticketId to free space completely
      try {
        const auditSnap = await getDocs(
          query(collection(db, 'audit_logs'), where('targetId', '==', ticketId))
        );
        const serverDeletePromises: Promise<void>[] = [];
        auditSnap.forEach((d) => {
          deletedDocIds.add(d.id);
          syncedHashes.delete(`audit_logs_${d.id}`);
          serverDeletePromises.push(deleteDoc(d.ref));
        });
        removedLogIds.forEach((logId) => {
          if (!auditSnap.docs.some((d) => d.id === logId)) {
            serverDeletePromises.push(deleteDoc(doc(db, 'audit_logs', logId)));
          }
        });
        if (serverDeletePromises.length > 0) {
          await Promise.all(serverDeletePromises);
        }
      } catch (auditErr: any) {
        console.warn('Linked audit log cleanup notice:', auditErr?.message || auditErr);
      }

      updateSyncState({
        status: 'connected',
        lastUpdated: new Date(),
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
        errorMessage: undefined,
      });

      notifySubscribers();
      return {
        success: true,
        message: 'تم إغلاق التذكرة وحذفها نهائياً من السجلات والخادم',
      };
    } catch (err: any) {
      updateSyncState({
        status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error',
        errorMessage: err?.message,
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
      });

      if (err?.code === 'permission-denied') {
        handleFirestoreError(err, OperationType.DELETE, ticketPath);
      }

      return {
        success: false,
        message: 'تعذر حذف التذكرة من الخادم، تحقق من الاتصال وحاول مجدداً',
      };
    }
  }

  deleteSupportTicket(ticketId: string): Promise<{ success: boolean; message: string }> {
    return this.closeSupportTicket(ticketId);
  }

  // Support Outbound Messages (رسائل الدعم الفني للمستخدمين)
  private getCanonicalUserIdForSupportMessages(user: User): string {
    if (user.role === 'student') {
      return user.studentId || user.id.replace(/^user_/, '');
    }
    return user.id;
  }

  getSupportMessages(): SupportMessage[] {
    const list = loadItem<SupportMessage[]>(STORAGE_KEYS.SUPPORT_MESSAGES, []);
    return list
      .filter((m) => m && m.id && !deletedDocIds.has(m.id))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  getSupportMessageReads(messageId?: string): SupportMessageRead[] {
    const list = loadItem<SupportMessageRead[]>(STORAGE_KEYS.SUPPORT_MESSAGE_READS, []);
    return list
      .filter((r) => r && r.id && !deletedDocIds.has(r.id) && (!messageId || r.messageId === messageId))
      .sort((a, b) => new Date(b.readAt).getTime() - new Date(a.readAt).getTime());
  }

  isSupportMessageReadByUser(messageId: string, user: User): boolean {
    if (user.role === 'admin') return true;
    const canonicalId = this.getCanonicalUserIdForSupportMessages(user);
    const fbUid = auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser.uid : null;
    const reads = this.getSupportMessageReads(messageId);
    return reads.some(
      (r) =>
        r.userId === canonicalId ||
        r.userId === user.id ||
        (fbUid !== null && r.userId === fbUid)
    );
  }

  getSupportMessagesForUser(user: User): SupportMessage[] {
    if (user.role === 'admin') {
      return this.getSupportMessages();
    }
    const all = this.getSupportMessages();
    const canonicalId = this.getCanonicalUserIdForSupportMessages(user);
    const fbUid = auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser.uid : null;
    const matchingKeys = new Set<string>(['all', `role:${user.role}`]);
    if (canonicalId) matchingKeys.add(`user:${canonicalId}`);
    if (user.id) matchingKeys.add(`user:${user.id}`);
    if (fbUid) matchingKeys.add(`user:${fbUid}`);

    const readSet = new Set<string>();
    this.getSupportMessageReads().forEach((r) => {
      if (
        r.userId === canonicalId ||
        r.userId === user.id ||
        (fbUid !== null && r.userId === fbUid)
      ) {
        readSet.add(r.messageId);
      }
    });

    return all
      .filter((m) => Array.isArray(m.targetKeys) && m.targetKeys.some((k) => matchingKeys.has(k)))
      .sort((a, b) => {
        const aUnread = !readSet.has(a.id);
        const bUnread = !readSet.has(b.id);
        if (aUnread !== bUnread) {
          return bUnread ? 1 : -1;
        }
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }

  private buildSupportMessagePayload(params: {
    title?: string;
    body: string;
    audienceType: SupportMessageAudience;
    targetUserIds?: string[];
    recipientNames?: string[];
    recipientCount: number;
    senderId: string;
    senderName: string;
  }): { success: boolean; message?: string; supportMessage?: SupportMessage } {
    const cleanBody = params.body.trim().slice(0, 3000);
    if (!cleanBody) {
      return { success: false, message: 'الرجاء كتابة نص الرسالة أولاً' };
    }

    const cleanTitle = (params.title || '').trim().slice(0, 200);

    let targetKeys: string[] = [];
    if (params.audienceType === 'all') {
      targetKeys = ['all'];
    } else if (params.audienceType === 'teachers') {
      targetKeys = ['role:teacher'];
    } else if (params.audienceType === 'students') {
      targetKeys = ['role:student'];
    } else if (params.audienceType === 'supervisors') {
      targetKeys = ['role:supervisor'];
    } else {
      const uniqueIds = Array.from(
        new Set(
          (params.targetUserIds || [])
            .map((id) => id.trim().replace(/^user_/, ''))
            .filter(Boolean)
        )
      ).slice(0, 300);

      if (uniqueIds.length === 0) {
        return { success: false, message: 'الرجاء اختيار مستلم واحد على الأقل' };
      }
      targetKeys = uniqueIds.map((id) => `user:${id}`);
    }

    const cleanRecipientNames = Array.isArray(params.recipientNames)
      ? params.recipientNames
          .map((n) => n.trim().slice(0, 120))
          .filter(Boolean)
          .slice(0, 300)
      : undefined;

    const newMsg: SupportMessage = {
      id: `smsg_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      ...(cleanTitle ? { title: cleanTitle } : {}),
      body: cleanBody,
      audienceType: params.audienceType,
      targetKeys,
      ...(cleanRecipientNames && cleanRecipientNames.length > 0
        ? { recipientNames: cleanRecipientNames }
        : {}),
      recipientCount: Math.max(0, Math.min(10000, params.recipientCount)),
      senderId: (params.senderId || 'admin').slice(0, 128),
      senderName:
        !params.senderName ||
        params.senderName.includes('بسيل') ||
        params.senderName.startsWith('الدعم الفني (')
          ? 'الدعم الفني'
          : params.senderName.slice(0, 200),
      createdAt: new Date().toISOString(),
    };

    return { success: true, supportMessage: newMsg };
  }

  private finalizeLocalSupportMessage(newMsg: SupportMessage): void {
    const list = this.getSupportMessages().filter((m) => m.id !== newMsg.id);
    list.unshift(newMsg);
    saveItem(STORAGE_KEYS.SUPPORT_MESSAGES, list);

    const audienceArabic: Record<SupportMessageAudience, string> = {
      all: 'جميع المستخدمين',
      teachers: 'جميع المعلمين',
      students: 'جميع الطلاب',
      supervisors: 'مدير المجمع',
      custom: `مستلمون محددون (${newMsg.recipientCount})`,
    };

    this.addAuditLog({
      actorId: newMsg.senderId,
      actorName: newMsg.senderName,
      actorRole: 'admin',
      action: 'إرسال رسالة من الدعم الفني',
      details: `إلى ${audienceArabic[newMsg.audienceType]}: ${(newMsg.title || newMsg.body).slice(0, 70)}`,
      targetType: 'settings',
      targetId: newMsg.id,
    });

    notifySubscribers();
  }

  sendSupportMessage(params: {
    title?: string;
    body: string;
    audienceType: SupportMessageAudience;
    targetUserIds?: string[];
    recipientNames?: string[];
    recipientCount: number;
    senderId: string;
    senderName: string;
  }): { success: boolean; message: string; supportMessage?: SupportMessage } {
    const built = this.buildSupportMessagePayload(params);
    if (!built.success || !built.supportMessage) {
      return { success: false, message: built.message || 'تعذر تجهيز الرسالة' };
    }
    const newMsg = built.supportMessage;
    this.finalizeLocalSupportMessage(newMsg);
    void syncToFirestore('support_messages', newMsg);
    return {
      success: true,
      message: 'تم إرسال الرسالة إلى صندوق الوارد بنجاح',
      supportMessage: newMsg,
    };
  }

  async sendSupportMessageAsync(params: {
    title?: string;
    body: string;
    audienceType: SupportMessageAudience;
    targetUserIds?: string[];
    recipientNames?: string[];
    recipientCount: number;
    senderId: string;
    senderName: string;
  }): Promise<{ success: boolean; message: string; supportMessage?: SupportMessage }> {
    const built = this.buildSupportMessagePayload(params);
    if (!built.success || !built.supportMessage) {
      return { success: false, message: built.message || 'تعذر تجهيز الرسالة' };
    }

    if (!auth.currentUser || auth.currentUser.isAnonymous) {
      return {
        success: false,
        message: 'جلسة المصادقة غير نشطة. يرجى تسجيل الخروج ثم إعادة الدخول بحساب الدعم الفني لإرسال الرسالة.',
      };
    }

    const newMsg = built.supportMessage;
    const sanitized = sanitizeForFirestore(newMsg);

    updateSyncState({
      status: 'syncing',
      pendingWritesCount: currentSyncStatus.pendingWritesCount + 1,
    });

    try {
      await setDoc(doc(db, 'support_messages', newMsg.id), sanitized);
      syncedHashes.set(`support_messages_${newMsg.id}`, JSON.stringify(sanitized));
      this.finalizeLocalSupportMessage(newMsg);
      updateSyncState({
        status: 'connected',
        lastUpdated: new Date(),
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
        errorMessage: undefined,
      });
      return {
        success: true,
        message: 'تم إرسال الرسالة ووصولها إلى الخادم بنجاح',
        supportMessage: newMsg,
      };
    } catch (err: any) {
      console.error('Failed to send support message to Firestore:', err);
      updateSyncState({
        status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error',
        errorMessage: err?.message || 'تعذر إرسال الرسالة إلى الخادم',
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
      });
      const isDenied = err?.code === 'permission-denied';
      return {
        success: false,
        message: isDenied
          ? 'رفض الخادم حفظ الرسالة (صلاحيات غير كافية). تأكد من تسجيل الدخول بحساب الدعم الفني الرسمي.'
          : 'تعذر إرسال الرسالة إلى الخادم. تحقق من اتصال الإنترنت وحاول مرة أخرى.',
      };
    }
  }

  markSupportMessageAsRead(messageId: string, user: User): { success: boolean } {
    if (!messageId || user.role === 'admin') return { success: true };
    if (this.isSupportMessageReadByUser(messageId, user)) {
      return { success: true };
    }

    const fbUid = auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser.uid : null;
    const effectiveUserId = fbUid || this.getCanonicalUserIdForSupportMessages(user);
    const readId = `${messageId}__${effectiveUserId}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);

    const receipt: SupportMessageRead = {
      id: readId,
      messageId,
      userId: effectiveUserId.slice(0, 128),
      userName: (user.name || 'مستخدم').slice(0, 200),
      userRole: user.role,
      readAt: new Date().toISOString(),
    };

    const list = this.getSupportMessageReads();
    const existingIdx = list.findIndex((r) => r.id === readId);
    if (existingIdx >= 0) {
      list[existingIdx] = receipt;
    } else {
      list.unshift(receipt);
    }
    saveItem(STORAGE_KEYS.SUPPORT_MESSAGE_READS, list);
    void syncToFirestore('support_message_reads', receipt);
    notifySubscribers();
    return { success: true };
  }

  async deleteSupportMessage(messageId: string): Promise<{ success: boolean; message: string }> {
    if (!messageId) {
      return { success: false, message: 'معرّف الرسالة غير صالح' };
    }

    const msgPath = `support_messages/${messageId}`;
    deletedDocIds.add(messageId);
    syncedHashes.delete(`support_messages_${messageId}`);

    // Remove message locally
    const list = this.getSupportMessages().filter((m) => m.id !== messageId);
    saveItem(STORAGE_KEYS.SUPPORT_MESSAGES, list);

    // Remove linked local read receipts
    const reads = this.getSupportMessageReads();
    const removedReadIds = new Set<string>();
    const remainingReads = reads.filter((r) => {
      if (r.messageId === messageId) {
        removedReadIds.add(r.id);
        deletedDocIds.add(r.id);
        syncedHashes.delete(`support_message_reads_${r.id}`);
        return false;
      }
      return true;
    });
    if (removedReadIds.size > 0) {
      saveItem(STORAGE_KEYS.SUPPORT_MESSAGE_READS, remainingReads);
    }

    // Remove linked local audit logs
    const logs = this.getAuditLogs();
    const removedLogIds = new Set<string>();
    const remainingLogs = logs.filter((l) => {
      if (l.targetId === messageId) {
        removedLogIds.add(l.id);
        deletedDocIds.add(l.id);
        syncedHashes.delete(`audit_logs_${l.id}`);
        return false;
      }
      return true;
    });
    if (removedLogIds.size > 0) {
      saveItem(STORAGE_KEYS.AUDIT_LOGS, remainingLogs);
    }

    notifySubscribers();

    updateSyncState({
      status: 'syncing',
      pendingWritesCount: currentSyncStatus.pendingWritesCount + 1,
    });

    try {
      await deleteDoc(doc(db, 'support_messages', messageId));

      try {
        const readsSnap = await getDocs(
          query(collection(db, 'support_message_reads'), where('messageId', '==', messageId))
        );
        const readDeletes: Promise<void>[] = [];
        readsSnap.forEach((d) => {
          deletedDocIds.add(d.id);
          syncedHashes.delete(`support_message_reads_${d.id}`);
          readDeletes.push(deleteDoc(d.ref));
        });
        removedReadIds.forEach((rId) => {
          if (!readsSnap.docs.some((d) => d.id === rId)) {
            readDeletes.push(deleteDoc(doc(db, 'support_message_reads', rId)));
          }
        });
        if (readDeletes.length > 0) {
          await Promise.all(readDeletes);
        }
      } catch (readErr: any) {
        console.warn('Linked support message reads cleanup notice:', readErr?.message || readErr);
      }

      try {
        const auditSnap = await getDocs(
          query(collection(db, 'audit_logs'), where('targetId', '==', messageId))
        );
        const logDeletes: Promise<void>[] = [];
        auditSnap.forEach((d) => {
          deletedDocIds.add(d.id);
          syncedHashes.delete(`audit_logs_${d.id}`);
          logDeletes.push(deleteDoc(d.ref));
        });
        removedLogIds.forEach((lId) => {
          if (!auditSnap.docs.some((d) => d.id === lId)) {
            logDeletes.push(deleteDoc(doc(db, 'audit_logs', lId)));
          }
        });
        if (logDeletes.length > 0) {
          await Promise.all(logDeletes);
        }
      } catch (auditErr: any) {
        console.warn('Linked audit log cleanup notice:', auditErr?.message || auditErr);
      }

      updateSyncState({
        status: 'connected',
        lastUpdated: new Date(),
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
        errorMessage: undefined,
      });

      notifySubscribers();
      return {
        success: true,
        message: 'تم حذف الرسالة وإزالتها من صناديق الوارد بنجاح',
      };
    } catch (err: any) {
      updateSyncState({
        status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error',
        errorMessage: err?.message,
        pendingWritesCount: Math.max(0, currentSyncStatus.pendingWritesCount - 1),
      });

      if (err?.code === 'permission-denied') {
        handleFirestoreError(err, OperationType.DELETE, msgPath);
      }

      return {
        success: false,
        message: 'تعذر حذف الرسالة من الخادم، تحقق من الاتصال وحاول مجدداً',
      };
    }
  }

  resetToDefaults(): void {
    removeItem(STORAGE_KEYS.STUDENTS);
    removeItem(STORAGE_KEYS.CIRCLES);
    removeItem(STORAGE_KEYS.TEACHERS);
    removeItem(STORAGE_KEYS.TRANSACTIONS);
    removeItem(STORAGE_KEYS.REWARDS);
    removeItem(STORAGE_KEYS.REDEMPTIONS);
    removeItem(STORAGE_KEYS.ATTENDANCE);
    removeItem(STORAGE_KEYS.EVALUATIONS);
    removeItem(STORAGE_KEYS.RULES);
    removeItem(STORAGE_KEYS.AUDIT_LOGS);
    removeItem(STORAGE_KEYS.ACHIEVEMENTS);
    removeItem(STORAGE_KEYS.SUPPORT_TICKETS);
    removeItem(STORAGE_KEYS.SUPPORT_MESSAGES);
    removeItem(STORAGE_KEYS.SUPPORT_MESSAGE_READS);
    notifySubscribers();
  }
}

// Singleton repository instance connected to Firebase
export const repository: IRepository = new FirestoreConnectedRepository();
