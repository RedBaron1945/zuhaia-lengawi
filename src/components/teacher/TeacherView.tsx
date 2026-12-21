import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { User, Circle, Student, Teacher } from '../../types';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { DateNavigator, DayEvaluationCount } from './DateNavigator';
import { WeeklySummaryTable } from './WeeklySummaryTable';
import {
  getSundayOfWeek,
  getCircleDaysOfWeek,
  formatISODate,
  parseISODate,
  getArabicDayName,
  getLatestOpenCircleDate,
  getRecordingDateLockReason,
  isDateOpenForRecording,
  WeekDayInfo,
} from '../../utils/dateUtils';
import {
  Search,
  CheckCheck,
  Check,
  MoreVertical,
  LogOut,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  UserX,
  Award,
  Layers,
  X,
  RotateCcw,
  RefreshCw,
  Loader2,
} from 'lucide-react';
import { ExamNominationModal } from './ExamNominationModal';

interface TeacherViewProps {
  currentUser: User;
}

type CriterionType = 'attendance' | 'memorization' | 'revision' | 'discipline' | 'uniform';

type StudentCriterionDraft = {
  attendance: 'early' | 'late' | 'absent' | null;
  memorization: number | null;
  revision: number | null;
  discipline: number | null;
  uniform: number | null;
};

interface CriterionRowDef {
  key: CriterionType;
  label: string;
  description: string;
  fullVal: any; // 'early' or 2
  partialVal: any; // 'late' or 1
  zeroVal: any; // 'absent' or 0
}

const CRITERIA_ROWS: CriterionRowDef[] = [
  {
    key: 'attendance',
    label: 'الحضور',
    description: '2: حضور مبكر · 1: حضور متأخر · 0: غائب',
    fullVal: 'early',
    partialVal: 'late',
    zeroVal: 'absent',
  },
  {
    key: 'memorization',
    label: 'الحفظ',
    description: '2: حفظ متقن كامل · 1: حفظ جزئي · 0: لم يحفظ',
    fullVal: 2,
    partialVal: 1,
    zeroVal: 0,
  },
  {
    key: 'revision',
    label: 'المراجعة',
    description: '2: مراجعة متقنة كاملة · 1: مراجعة جزئية · 0: لم يراجع',
    fullVal: 2,
    partialVal: 1,
    zeroVal: 0,
  },
  {
    key: 'discipline',
    label: 'الانضباط',
    description: '2: منضبط وهادئ · 1: متوسط · 0: غير منضبط',
    fullVal: 2,
    partialVal: 1,
    zeroVal: 0,
  },
  {
    key: 'uniform',
    label: 'الزي',
    description: '2: ملتزم بالزي كاملاً · 1: ملاحظة بسيطة · 0: غير ملتزم',
    fullVal: 2,
    partialVal: 1,
    zeroVal: 0,
  },
];

function isStudentAbsentDraft(d?: StudentCriterionDraft): boolean {
  if (!d) return false;
  return (
    d.attendance === 'absent' &&
    d.memorization === 0 &&
    d.revision === 0 &&
    d.discipline === 0 &&
    d.uniform === 0
  );
}

function getStudentScoreTotal(d?: StudentCriterionDraft): number {
  if (!d) return 0;
  let score = 0;
  if (d.attendance === 'early') score += 2;
  else if (d.attendance === 'late') score += 1;
  if (typeof d.memorization === 'number') score += d.memorization;
  if (typeof d.revision === 'number') score += d.revision;
  if (typeof d.discipline === 'number') score += d.discipline;
  if (typeof d.uniform === 'number') score += d.uniform;
  return score;
}

function getMissingCriteria(d?: StudentCriterionDraft): CriterionRowDef[] {
  if (!d) return CRITERIA_ROWS;
  return CRITERIA_ROWS.filter((row) => d[row.key] === null || d[row.key] === undefined);
}

const TEACHER_UNSYNCED_EVALS_KEY = 'zuhaia_teacher_unsynced_evals_v1';

interface PendingStudentSync {
  studentId: string;
  circleId: string;
  date: string;
  teacherName: string;
  teacherId?: string;
  draft: StudentCriterionDraft;
}

function loadUnsyncedQueue(): Map<string, PendingStudentSync> {
  const map = new Map<string, PendingStudentSync>();
  try {
    const raw = localStorage.getItem(TEACHER_UNSYNCED_EVALS_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as Record<string, PendingStudentSync>;
    Object.entries(parsed).forEach(([key, entry]) => {
      if (entry && entry.studentId && entry.date && entry.draft) {
        map.set(key, entry);
      }
    });
  } catch {
    // ignore corrupted local cache
  }
  return map;
}

function saveUnsyncedQueue(map: Map<string, PendingStudentSync>): void {
  try {
    if (map.size === 0) {
      localStorage.removeItem(TEACHER_UNSYNCED_EVALS_KEY);
      return;
    }
    const obj: Record<string, PendingStudentSync> = {};
    map.forEach((val, key) => {
      obj[key] = val;
    });
    localStorage.setItem(TEACHER_UNSYNCED_EVALS_KEY, JSON.stringify(obj));
  } catch {
    // ignore quota errors
  }
}

function formatArabicStudentsCount(count: number): string {
  const mod100 = count % 100;
  if (count === 1) return 'طالب';
  if (count === 2) return 'طالبين';
  if (mod100 >= 11) return 'طالباً';
  if (mod100 >= 3 && mod100 <= 10) return 'طلاب';
  return count === 0 ? 'طلاب' : 'طالب';
}

function isSavedEvaluationComplete(ev: {
  attendance?: unknown;
  memorizationScore?: unknown;
  revisionScore?: unknown;
  disciplineScore?: unknown;
  uniformScore?: unknown;
  totalPoints?: unknown;
  pointsAwarded?: unknown;
}): boolean {
  let recordedCriteria = 0;
  if (ev.attendance !== null && ev.attendance !== undefined) recordedCriteria++;
  if (typeof ev.memorizationScore === 'number') recordedCriteria++;
  if (typeof ev.revisionScore === 'number') recordedCriteria++;
  if (typeof ev.disciplineScore === 'number') recordedCriteria++;
  if (typeof ev.uniformScore === 'number') recordedCriteria++;
  if (recordedCriteria === 5) return true;
  if (recordedCriteria > 0) return false;
  const pts =
    typeof ev.totalPoints === 'number'
      ? ev.totalPoints
      : Number(ev.pointsAwarded) || 0;
  return pts > 0;
}

function getLockedDateToastMessage(dateStr: string, todayStr: string): string {
  const reason = getRecordingDateLockReason(dateStr, todayStr);
  if (reason === 'before_start') {
    return 'الأيام السابقة مغلقة؛ يبدأ الرصد من يوم الأحد 15 نوفمبر';
  }
  if (reason === 'future') {
    return 'الأيام القادمة مغلقة حالياً وسيُفتح الرصد عند حلول موعدها';
  }
  return 'الرصد متاح فقط لأيام الحلقات من الأحد إلى الأربعاء';
}

export const TeacherView: React.FC<TeacherViewProps> = ({ currentUser }) => {
  const { logout, switchTeacherCircle, switchUser } = useAuth();
  const { showToast } = useToast();
  const [circles, setCircles] = useState<Circle[]>(() => repository.getCircles());
  const [, setTeachers] = useState<Teacher[]>(() => repository.getTeachers());

  // Selected Circle
  const [selectedCircleId, setSelectedCircleId] = useState<string>(
    currentUser.circleId || 'circle_othman'
  );

  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const isPrivileged = currentUser?.role === 'supervisor' || currentUser?.role === 'admin';

  // Date and Week Navigation (clamped to open recording window starting Sunday Nov 15, 2026)
  const [currentWeekStart, setCurrentWeekStart] = useState<Date>(() =>
    getSundayOfWeek(parseISODate(getLatestOpenCircleDate()))
  );
  const weekDays = getCircleDaysOfWeek(currentWeekStart);

  const [tick, setTick] = useState(0);

  // Selected Circle object
  const selectedCircle = useMemo(() => {
    return (
      circles.find((c) => c.id === selectedCircleId) ||
      circles[0] || {
        id: 'circle_othman',
        name: 'حلقة عثمان بن عفّان',
        teacherName: 'سيد نقيب الله',
        teacherId: 'a1Mc0gxwTJeBTs0znMfT717Mzvv1',
        schedule: 'الأحد إلى الأربعاء (بعد العصر)',
        studentCount: 23,
        room: 'جامع زهية لنجاوي - ركن عثمان بن عفان',
      }
    );
  }, [circles, selectedCircleId]);

  const activeTeacherCircles: Circle[] = useMemo(() => {
    const list = repository.getCirclesForTeacher(selectedCircle.teacherId, selectedCircle.id);
    return list.length > 0 ? list : [selectedCircle];
  }, [selectedCircle, tick, circles]);

  const activeCircleIds = useMemo(
    () => activeTeacherCircles.map((c) => c.id),
    [activeTeacherCircles]
  );
  const activeCircleKey = activeCircleIds.join(',');
  const activeCircleIdsSet = useMemo(() => new Set(activeCircleIds), [activeCircleIds]);

  const compareArabicNames = (nameA: string, nameB: string): number => {
    const normalize = (val: string) =>
      val
        .trim()
        .replace(/[\u064B-\u065F\u0670]/g, '')
        .replace(/[أإآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/\s+/g, ' ');
    return normalize(nameA).localeCompare(normalize(nameB), 'ar');
  };

  const allCircleStudents: Student[] = useMemo(() => {
    const orderMap = new Map(activeCircleIds.map((id, index) => [id, index]));
    return repository
      .getStudents()
      .filter((s: Student) => activeCircleIdsSet.has(s.circleId) && s.active !== false)
      .sort((a, b) => {
        const circleDiff = (orderMap.get(a.circleId) ?? 99) - (orderMap.get(b.circleId) ?? 99);
        if (circleDiff !== 0) return circleDiff;
        return compareArabicNames(a.name, b.name);
      });
  }, [activeCircleIds, activeCircleIdsSet, tick]);

  const studentsSortedByPoints: Student[] = useMemo(() => {
    return [...allCircleStudents].sort((a, b) => {
      const pointsDiff = (b.currentPoints || 0) - (a.currentPoints || 0);
      if (pointsDiff !== 0) return pointsDiff;
      return compareArabicNames(a.name, b.name);
    });
  }, [allCircleStudents]);

  // Auto-open target open date on load (never selects a locked past or future date)
  const getInitialDate = (days: WeekDayInfo[]) => {
    const todayStr = formatISODate(new Date());
    const openDays = days.filter((d) => isDateOpenForRecording(d.date, todayStr));
    if (openDays.length === 0) {
      return getLatestOpenCircleDate(todayStr);
    }

    const todayMatch = openDays.find((d) => d.date === todayStr);
    if (todayMatch) {
      return todayMatch.date;
    }

    return openDays[openDays.length - 1].date;
  };

  const [selectedDate, setSelectedDate] = useState<string>(() =>
    getInitialDate(weekDays)
  );

  const [activeTab, setActiveTab] = useState<'daily' | 'weekly_summary' | 'students_list'>('daily');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'incomplete' | 'absent'>('all');

  // Cards are collapsed (null) by default. The selected student card can be folded anytime by tapping it again.
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(null);
  const [showNominationModal, setShowNominationModal] = useState(false);

  // 8-second undo banner & unsynced queue state
  const [undoBanner, setUndoBanner] = useState<{
    message: string;
    previousDrafts: Record<string, StudentCriterionDraft>;
    targetStudentId?: string;
    secondsLeft: number;
  } | null>(null);
  const unsyncedQueueRef = useRef<Map<string, PendingStudentSync>>(loadUnsyncedQueue());
  const inFlightWritesRef = useRef(0);
  const retryInFlightRef = useRef(false);
  const mountedRetryDoneRef = useRef(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>(() =>
    unsyncedQueueRef.current.size > 0 ? 'failed' : 'idle'
  );
  // 2-step inline confirmation for «تسجيل غائب» to prevent accidental taps beside «الدرجة الكاملة»
  const [confirmAbsentStudentId, setConfirmAbsentStudentId] = useState<string | null>(null);
  const confirmAbsentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const headerMenuRef = useRef<HTMLDivElement>(null);
  const undoIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const criterionRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const clearUndoTimer = useCallback(() => {
    if (undoIntervalRef.current) {
      clearInterval(undoIntervalRef.current);
      undoIntervalRef.current = null;
    }
  }, []);

  const dismissUndoBanner = useCallback(() => {
    clearUndoTimer();
    setUndoBanner(null);
  }, [clearUndoTimer]);

  // Close header dropdown menu on outside click or Escape
  useEffect(() => {
    const handlePointerDownOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (showHeaderMenu && headerMenuRef.current && !headerMenuRef.current.contains(target)) {
        setShowHeaderMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowHeaderMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDownOutside);
    document.addEventListener('touchstart', handlePointerDownOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDownOutside);
      document.removeEventListener('touchstart', handlePointerDownOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showHeaderMenu]);

  // Cleanup UI timers on unmount
  useEffect(() => {
    return () => {
      clearUndoTimer();
      if (autoAdvanceTimerRef.current) clearTimeout(autoAdvanceTimerRef.current);
      if (confirmAbsentTimerRef.current) clearTimeout(confirmAbsentTimerRef.current);
    };
  }, [clearUndoTimer]);


  // Sync circle if currentUser changes
  useEffect(() => {
    if (currentUser.circleId) {
      const targetCircleId = currentUser.circleId;
      setSelectedCircleId((prev) => (prev !== targetCircleId ? targetCircleId : prev));
    }
  }, [currentUser.circleId]);

  useEffect(() => {
    const unsub = subscribeToDataChanges(() => {
      setCircles(repository.getCircles());
      setTeachers(repository.getTeachers());
      setTick((t) => t + 1);
    });
    return unsub;
  }, []);

  const handleWeekChange = (newWeekStart: Date, targetDate?: string) => {
    const todayStr = formatISODate(new Date());
    const newDays = getCircleDaysOfWeek(newWeekStart);
    const openDays = newDays.filter((d) => isDateOpenForRecording(d.date, todayStr));

    if (openDays.length === 0) {
      const sampleDate = newDays[0]?.date || formatISODate(newWeekStart);
      showToast(getLockedDateToastMessage(sampleDate, todayStr), 'info');
      return;
    }

    flushPendingSyncs();
    setCurrentWeekStart(newWeekStart);

    if (targetDate && isDateOpenForRecording(targetDate, todayStr)) {
      setSelectedDate(targetDate);
    } else {
      setSelectedDate(getInitialDate(newDays));
    }
  };

  const handleSelectDate = (date: string) => {
    const todayStr = formatISODate(new Date());
    if (!isDateOpenForRecording(date, todayStr)) {
      showToast(getLockedDateToastMessage(date, todayStr), 'info');
      return;
    }
    if (date !== selectedDate) {
      flushPendingSyncs();
    }
    setSelectedDate(date);
  };

  const [isLoadingOlderWeek, setIsLoadingOlderWeek] = useState(false);

  useEffect(() => {
    const startISO = weekDays[0]?.date;
    const endISO = weekDays[weekDays.length - 1]?.date;
    if (!startISO || !endISO) return;
    if (repository.isFullLedgerLoaded() || startISO >= repository.getLedgerWindowCutoff()) {
      setIsLoadingOlderWeek(false);
      return;
    }
    let cancelled = false;
    setIsLoadingOlderWeek(true);
    void repository.loadEvaluationsForDateRange(startISO, endISO).finally(() => {
      if (!cancelled) {
        setIsLoadingOlderWeek(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [weekDays]);

  const currentStudentIds = new Set(allCircleStudents.map((s: Student) => s.id));

  // Date evaluations
  const weekDatesList = weekDays.map((d) => d.date);
  const weeklyEvaluations = selectedCircle
    ? repository.getEvaluationsForCircleAndWeek(activeCircleIds, weekDatesList)
    : [];

  // Full-history day evaluation counts for calendar indicators (completed 5/5 vs partial/missing)
  const baseDayEvaluationCounts = useMemo(() => {
    const total = allCircleStudents.length;
    const byDate = new Map<string, { completedIds: Set<string>; recordedIds: Set<string> }>();
    const allEvals = repository.getEvaluationsHistory();

    allEvals.forEach((ev) => {
      if (!ev.date || !currentStudentIds.has(ev.studentId)) return;
      const dateKey = ev.date.split('T')[0];
      let bucket = byDate.get(dateKey);
      if (!bucket) {
        bucket = { completedIds: new Set<string>(), recordedIds: new Set<string>() };
        byDate.set(dateKey, bucket);
      }
      bucket.recordedIds.add(ev.studentId);
      if (isSavedEvaluationComplete(ev)) {
        bucket.completedIds.add(ev.studentId);
      }
    });

    const result: Record<string, DayEvaluationCount> = {};
    byDate.forEach((bucket, dateKey) => {
      result[dateKey] = {
        completed: Math.min(bucket.completedIds.size, total),
        recorded: Math.min(bucket.recordedIds.size, total),
        total,
      };
    });

    weekDays.forEach((wd) => {
      if (!result[wd.date]) {
        result[wd.date] = { completed: 0, recorded: 0, total };
      }
    });

    return result;
  }, [allCircleStudents, activeCircleKey, tick, currentWeekStart]);

  const dayEvaluationCounts: Record<string, DayEvaluationCount> = {
    ...baseDayEvaluationCounts,
  };

  // Draft evaluations state per student
  const getInitialDrafts = (
    date: string,
    students: Student[],
    circleIds: string[] = activeCircleIds
  ): Record<string, StudentCriterionDraft> => {
    // Clean up any stale draft keys from localStorage to prevent resurrection
    try {
      circleIds.forEach((cId) => {
        localStorage.removeItem(`teacher_daily_draft_${cId}_${date}`);
      });
    } catch {
      // ignore
    }

    const result: Record<string, StudentCriterionDraft> = {};
    students.forEach((s) => {
      const existing = repository.getEvaluationForStudentAndDate(s.id, date);
      if (existing) {
        result[s.id] = {
          attendance: existing.attendance ?? null,
          memorization: typeof existing.memorizationScore === 'number' ? existing.memorizationScore : null,
          revision: typeof existing.revisionScore === 'number' ? existing.revisionScore : null,
          discipline: typeof existing.disciplineScore === 'number' ? existing.disciplineScore : null,
          uniform: typeof existing.uniformScore === 'number' ? existing.uniformScore : null,
        };
      } else {
        result[s.id] = {
          attendance: null,
          memorization: null,
          revision: null,
          discipline: null,
          uniform: null,
        };
      }
    });

    // Preserve any locally-queued offline/failed edits on top
    const circleSet = new Set(circleIds);
    unsyncedQueueRef.current.forEach((queued) => {
      if (circleSet.has(queued.circleId) && queued.date === date && result[queued.studentId]) {
        result[queued.studentId] = { ...queued.draft };
      }
    });

    return result;
  };

  const [draftEvaluations, setDraftEvaluations] = useState<Record<string, StudentCriterionDraft>>(() =>
    getInitialDrafts(selectedDate, allCircleStudents, activeCircleIds)
  );

  // Track selection key so cards collapse only when date or circle changes, not on reactive tick
  const prevSelectionKey = useRef(`${activeCircleKey}_${selectedDate}`);
  const isLocalActionRef = useRef(false);

  // Per-student 600ms debounce for incomplete partial taps; completed (5/5), full-score, and absent flush immediately
  const EVAL_SYNC_DEBOUNCE_MS = 600;
  const pendingSyncTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingStudentSyncsRef = useRef<Map<string, PendingStudentSync>>(new Map());

  const isBrowserOffline = useCallback(() => {
    return typeof navigator !== 'undefined' && !navigator.onLine;
  }, []);

  const persistSingleStudentDraft = useCallback(
    async (
      entry: PendingStudentSync
    ): Promise<{ ok: boolean; errorCode?: string; errorMessage?: string }> => {
      try {
        localStorage.removeItem(`teacher_daily_draft_${entry.circleId}_${entry.date}`);
      } catch {
        // ignore
      }

      const syncKey = `${entry.circleId}::${entry.date}::${entry.studentId}`;
      // Write-ahead persistence: record in unsynced queue BEFORE remote write so force-closing mobile tab never loses edits
      unsyncedQueueRef.current.set(syncKey, entry);
      saveUnsyncedQueue(unsyncedQueueRef.current);

      const d = entry.draft;
      const hasAny =
        (d.attendance !== null && d.attendance !== undefined) ||
        (d.memorization !== null && d.memorization !== undefined) ||
        (d.revision !== null && d.revision !== undefined) ||
        (d.discipline !== null && d.discipline !== undefined) ||
        (d.uniform !== null && d.uniform !== undefined);

      let localOk = true;
      let syncPromise: Promise<{ ok: boolean; errorCode?: string; errorMessage?: string }> | undefined;

      try {
        if (hasAny) {
          const res = repository.saveDailyEvaluation({
            studentId: entry.studentId,
            circleId: entry.circleId,
            date: entry.date,
            dayName: getArabicDayName(entry.date),
            attendance: d.attendance ?? null,
            disciplineScore: typeof d.discipline === 'number' ? d.discipline : null,
            uniformScore: typeof d.uniform === 'number' ? d.uniform : null,
            memorizationScore: typeof d.memorization === 'number' ? d.memorization : null,
            revisionScore: typeof d.revision === 'number' ? d.revision : null,
            teacherName: entry.teacherName,
            teacherId: entry.teacherId,
          });
          localOk = res.success;
          syncPromise = res.syncPromise;
        } else {
          const res = repository.deleteDailyEvaluation({
            studentId: entry.studentId,
            date: entry.date,
            teacherName: entry.teacherName,
          });
          localOk = res.success;
          syncPromise = res.syncPromise;
        }
      } catch {
        localOk = false;
      }

      if (!localOk || isBrowserOffline()) {
        unsyncedQueueRef.current.set(syncKey, entry);
        saveUnsyncedQueue(unsyncedQueueRef.current);
        return {
          ok: false,
          errorCode: isBrowserOffline() ? 'unavailable' : 'local_error',
        };
      }

      if (syncPromise) {
        inFlightWritesRef.current += 1;
        try {
          const writeRes = await syncPromise;
          if (!writeRes.ok) {
            unsyncedQueueRef.current.set(syncKey, entry);
            saveUnsyncedQueue(unsyncedQueueRef.current);
            return writeRes;
          }
        } finally {
          inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
        }
      }

      // Only remove from write-ahead queue if a newer tap for this same student didn't supersede this entry
      const currentQueued = unsyncedQueueRef.current.get(syncKey);
      if (currentQueued === entry) {
        unsyncedQueueRef.current.delete(syncKey);
        saveUnsyncedQueue(unsyncedQueueRef.current);
      }
      return { ok: true };
    },
    [isBrowserOffline]
  );

  const flushPendingSyncs = useCallback(() => {
    pendingSyncTimersRef.current.forEach((timerId) => clearTimeout(timerId));
    pendingSyncTimersRef.current.clear();

    if (pendingStudentSyncsRef.current.size === 0) return;
    const entries = Array.from(pendingStudentSyncsRef.current.values());
    pendingStudentSyncsRef.current.clear();

    isLocalActionRef.current = true;
    setSaveStatus('saving');
    void Promise.all(entries.map((entry) => persistSingleStudentDraft(entry))).then((results) => {
      const anyFailed = results.some((r) => !r.ok);
      if (anyFailed || unsyncedQueueRef.current.size > 0) {
        setSaveStatus('failed');
      } else if (pendingStudentSyncsRef.current.size === 0 && inFlightWritesRef.current === 0) {
        setSaveStatus('saved');
      }
      setTick((t) => t + 1);
    });
  }, [persistSingleStudentDraft]);

  const retryUnsyncedEntries = useCallback(
    async (manual = false) => {
      if (isBrowserOffline()) {
        setSaveStatus('failed');
        if (manual) {
          showToast('لا يوجد اتصال حالياً — تعديلاتك محفوظة محلياً وستُزامن تلقائياً عند عودة الاتصال', 'info');
        }
        return;
      }

      if (retryInFlightRef.current) return;

      // First flush any pending debounced edits into the queue
      pendingSyncTimersRef.current.forEach((timerId) => clearTimeout(timerId));
      pendingSyncTimersRef.current.clear();
      pendingStudentSyncsRef.current.forEach((entry, key) => {
        unsyncedQueueRef.current.set(key, entry);
      });
      pendingStudentSyncsRef.current.clear();

      if (unsyncedQueueRef.current.size === 0) {
        setSaveStatus('saved');
        return;
      }

      retryInFlightRef.current = true;
      setSaveStatus('saving');
      const entries = Array.from(unsyncedQueueRef.current.values());

      try {
        isLocalActionRef.current = true;
        const results = await Promise.all(entries.map((entry) => persistSingleStudentDraft(entry)));
        const firstFailure = results.find((r) => !r.ok);

        if (!firstFailure && unsyncedQueueRef.current.size === 0) {
          setSaveStatus('saved');
          setTick((t) => t + 1);
          if (manual) {
            showToast('تم حفظ ومزامنة جميع التعديلات بنجاح', 'success');
          }
        } else {
          setSaveStatus('failed');
          if (manual) {
            if (firstFailure?.errorCode === 'unauthenticated') {
              showToast('انتهت جلسة تسجيل الدخول — يرجى تسجيل الخروج ثم الدخول مجدداً للحفظ في السحابة', 'error');
            } else if (firstFailure?.errorCode === 'permission-denied') {
              showToast('تعذر الحفظ على الخادم بسبب صلاحيات الحساب — يرجى إعادة تسجيل الدخول والمحاولة مرة أخرى', 'error');
            } else {
              showToast('تعذرت المزامنة مع الخادم حالياً — تعديلاتك محفوظة محلياً', 'error');
            }
          }
        }
      } finally {
        retryInFlightRef.current = false;
      }
    },
    [isBrowserOffline, persistSingleStudentDraft, showToast]
  );

  // Attempt one recovery sync on mount if there are leftover unsynced edits from a prior offline session
  useEffect(() => {
    if (mountedRetryDoneRef.current) return;
    mountedRetryDoneRef.current = true;
    if (unsyncedQueueRef.current.size > 0 && !isBrowserOffline()) {
      void retryUnsyncedEntries(false);
    }
  }, [isBrowserOffline, retryUnsyncedEntries]);

  // Listen to browser online/offline transitions for immediate local feedback & one-shot auto-sync
  useEffect(() => {
    const handleOnline = () => {
      if (unsyncedQueueRef.current.size > 0 || pendingStudentSyncsRef.current.size > 0) {
        void retryUnsyncedEntries(false);
      }
    };
    const handleOffline = () => {
      if (pendingStudentSyncsRef.current.size > 0) {
        flushPendingSyncs();
      } else if (unsyncedQueueRef.current.size > 0) {
        setSaveStatus('failed');
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [flushPendingSyncs, retryUnsyncedEntries]);

  const scheduleStudentSync = (
    studentId: string,
    studentDraft: StudentCriterionDraft,
    immediate = false
  ) => {
    const studentCircleId =
      allCircleStudents.find((s) => s.id === studentId)?.circleId || selectedCircle.id;
    const targetCircleObj =
      activeTeacherCircles.find((c) => c.id === studentCircleId) || selectedCircle;
    const syncKey = `${studentCircleId}::${selectedDate}::${studentId}`;
    const existingTimer = pendingSyncTimersRef.current.get(syncKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
      pendingSyncTimersRef.current.delete(syncKey);
    }

    const entry: PendingStudentSync = {
      studentId,
      circleId: studentCircleId,
      date: selectedDate,
      teacherName: targetCircleObj.teacherName,
      teacherId: targetCircleObj.teacherId,
      draft: studentDraft,
    };

    // Write-ahead persist immediately so even instant tab kill recovers on next open
    unsyncedQueueRef.current.set(syncKey, entry);
    saveUnsyncedQueue(unsyncedQueueRef.current);

    // Only bypass remote write when the device browser is actually offline
    if (isBrowserOffline()) {
      pendingStudentSyncsRef.current.delete(syncKey);
      isLocalActionRef.current = true;
      void persistSingleStudentDraft(entry);
      setSaveStatus('failed');
      setTick((t) => t + 1);
      return;
    }

    setSaveStatus('saving');

    const runSyncNow = (pendingEntry: PendingStudentSync) => {
      isLocalActionRef.current = true;
      void persistSingleStudentDraft(pendingEntry).then((writeRes) => {
        // Ignore stale failure/success if user tapped this same student again while writing
        if (pendingStudentSyncsRef.current.has(syncKey)) {
          return;
        }
        if (!writeRes.ok || unsyncedQueueRef.current.size > 0) {
          setSaveStatus('failed');
        } else if (pendingStudentSyncsRef.current.size === 0 && inFlightWritesRef.current === 0) {
          setSaveStatus('saved');
        }
        setTick((t) => t + 1);
      });
    };

    if (immediate) {
      pendingStudentSyncsRef.current.delete(syncKey);
      runSyncNow(entry);
      return;
    }

    pendingStudentSyncsRef.current.set(syncKey, entry);

    const timer = setTimeout(() => {
      pendingSyncTimersRef.current.delete(syncKey);
      const pending = pendingStudentSyncsRef.current.get(syncKey);
      pendingStudentSyncsRef.current.delete(syncKey);
      if (!pending) return;
      runSyncNow(pending);
    }, EVAL_SYNC_DEBOUNCE_MS);

    pendingSyncTimersRef.current.set(syncKey, timer);
  };

  // Flush any buffered taps if app is backgrounded, hidden, or unmounted, and warn on abrupt close mid-write
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSyncs();
      }
    };
    const handlePageHide = () => {
      flushPendingSyncs();
    };
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (pendingStudentSyncsRef.current.size > 0) {
        flushPendingSyncs();
      }
      if (
        inFlightWritesRef.current > 0 ||
        pendingStudentSyncsRef.current.size > 0 ||
        unsyncedQueueRef.current.size > 0
      ) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      flushPendingSyncs();
    };
  }, [flushPendingSyncs]);

  // Re-sync drafts and fold cards by default when selectedDate, circle, or database tick changes
  useEffect(() => {
    const currentKey = `${activeCircleKey}_${selectedDate}`;
    const dateOrCircleChanged = prevSelectionKey.current !== currentKey;
    const freshCircleIds = activeCircleKey.split(',').filter(Boolean);
    const freshCircleIdsSet = new Set(freshCircleIds);

    if (dateOrCircleChanged) {
      prevSelectionKey.current = currentKey;
      const freshStudents = repository
        .getStudents()
        .filter((s: Student) => freshCircleIdsSet.has(s.circleId) && s.active !== false);
      setDraftEvaluations(getInitialDrafts(selectedDate, freshStudents, freshCircleIds));
      setExpandedStudentId(null);
      setStatusFilter('all');
      setSaveStatus(unsyncedQueueRef.current.size > 0 ? 'failed' : 'idle');
      dismissUndoBanner();
      if (autoAdvanceTimerRef.current) {
        clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
    } else if (!isLocalActionRef.current) {
      // Re-sync from external change (e.g. Firestore remote snapshot), preserving any unsynced buffered local taps
      const freshStudents = repository
        .getStudents()
        .filter((s: Student) => freshCircleIdsSet.has(s.circleId) && s.active !== false);
      const nextDrafts = getInitialDrafts(selectedDate, freshStudents, freshCircleIds);
      pendingStudentSyncsRef.current.forEach((pending) => {
        if (freshCircleIdsSet.has(pending.circleId) && pending.date === selectedDate) {
          nextDrafts[pending.studentId] = pending.draft;
        }
      });
      setDraftEvaluations(nextDrafts);
    }
    isLocalActionRef.current = false;
  }, [selectedDate, activeCircleKey, tick, dismissUndoBanner]);

  // Clear pending absent confirmation whenever the expanded card changes
  useEffect(() => {
    setConfirmAbsentStudentId(null);
    if (confirmAbsentTimerRef.current) {
      clearTimeout(confirmAbsentTimerRef.current);
      confirmAbsentTimerRef.current = null;
    }
  }, [expandedStudentId, selectedDate]);

  // Open expanded card directly onto the student's first missing criterion
  useEffect(() => {
    if (!expandedStudentId) return;
    const missing = getMissingCriteria(draftEvaluations[expandedStudentId]);
    const firstMissingKey = missing[0]?.key;
    const rafId = requestAnimationFrame(() => {
      if (firstMissingKey) {
        const rowEl = criterionRowRefs.current.get(`${expandedStudentId}::${firstMissingKey}`);
        if (rowEl) {
          rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
      const cardEl = cardRefs.current.get(expandedStudentId);
      if (cardEl) {
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(rafId);
    // Scroll only when the expanded student changes, not on every button tap inside the same card
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedStudentId]);

  // Helper: count recorded criteria for a student
  const getStudentRecordedCount = (studentId: string, drafts: Record<string, StudentCriterionDraft> = draftEvaluations) => {
    const d = drafts[studentId];
    if (!d) return 0;
    let count = 0;
    if (d.attendance !== null && d.attendance !== undefined) count++;
    if (d.memorization !== null && d.memorization !== undefined) count++;
    if (d.revision !== null && d.revision !== undefined) count++;
    if (d.discipline !== null && d.discipline !== undefined) count++;
    if (d.uniform !== null && d.uniform !== undefined) count++;
    return count;
  };

  // Reflect buffered drafts immediately in DateNavigator & Calendar counts for selectedDate
  let bufferedCompletedToday = 0;
  let bufferedRecordedToday = 0;
  let incompleteTodayCount = 0;
  let absentTodayCount = 0;

  allCircleStudents.forEach((s) => {
    const d = draftEvaluations[s.id];
    const cnt = getStudentRecordedCount(s.id, draftEvaluations);
    if (cnt > 0) bufferedRecordedToday++;
    if (cnt === 5) bufferedCompletedToday++;
    else incompleteTodayCount++;
    if (isStudentAbsentDraft(d)) absentTodayCount++;
  });

  dayEvaluationCounts[selectedDate] = {
    completed: bufferedCompletedToday,
    recorded: bufferedRecordedToday,
    total: allCircleStudents.length,
  };

  // Filtered list of students for the daily recording tab (search + status filter chip)
  const circleStudents: Student[] = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();
    return allCircleStudents.filter((s: Student) => {
      if (normalizedSearch && !s.name.toLowerCase().includes(normalizedSearch)) {
        return false;
      }
      if (statusFilter === 'incomplete') {
        return getStudentRecordedCount(s.id, draftEvaluations) < 5;
      }
      if (statusFilter === 'absent') {
        return isStudentAbsentDraft(draftEvaluations[s.id]);
      }
      return true;
    });
  }, [allCircleStudents, searchQuery, statusFilter, draftEvaluations]);

  // Immediate bulk/single-student persistence (flushes pending debounce timers first)
  const autoSyncToStorage = (
    updatedDrafts: Record<string, StudentCriterionDraft>,
    targetStudentId?: string
  ) => {
    if (!targetStudentId) {
      pendingSyncTimersRef.current.forEach((timerId) => clearTimeout(timerId));
      pendingSyncTimersRef.current.clear();
      pendingStudentSyncsRef.current.clear();
    } else {
      const studentCircleId =
        allCircleStudents.find((s) => s.id === targetStudentId)?.circleId || selectedCircle.id;
      const syncKey = `${studentCircleId}::${selectedDate}::${targetStudentId}`;
      const existingTimer = pendingSyncTimersRef.current.get(syncKey);
      if (existingTimer) clearTimeout(existingTimer);
      pendingSyncTimersRef.current.delete(syncKey);
      pendingStudentSyncsRef.current.delete(syncKey);
    }

    isLocalActionRef.current = true;
    setSaveStatus('saving');

    const studentsToProcess = targetStudentId
      ? allCircleStudents.filter((s) => s.id === targetStudentId)
      : allCircleStudents;

    const tasks: Promise<{ ok: boolean }>[] = [];
    studentsToProcess.forEach((student) => {
      const d = updatedDrafts[student.id];
      if (!d) return;
      const targetCircleObj =
        activeTeacherCircles.find((c) => c.id === student.circleId) || selectedCircle;
      tasks.push(
        persistSingleStudentDraft({
          studentId: student.id,
          circleId: student.circleId || selectedCircle.id,
          date: selectedDate,
          teacherName: targetCircleObj.teacherName,
          teacherId: targetCircleObj.teacherId,
          draft: d,
        })
      );
    });

    void Promise.all(tasks).then((results) => {
      const anyFailed = results.some((r) => !r.ok);
      if (anyFailed || unsyncedQueueRef.current.size > 0) {
        setSaveStatus('failed');
      } else if (pendingStudentSyncsRef.current.size === 0 && inFlightWritesRef.current === 0) {
        setSaveStatus('saved');
      }
      setTick((t) => t + 1);
    });
  };

  // Action to reset/clear evaluation for a student completely (explicit with 8-second Undo & immediate sync)
  const handleClearStudentEvaluation = (
    studentId: string,
    studentName: string,
    withUndo = true
  ) => {
    if (!isSelectedDateRecordable) {
      showToast(getLockedDateToastMessage(selectedDate, todayISO), 'error');
      return;
    }

    const previousSnapshot = { ...draftEvaluations };
    const clearedDraft: StudentCriterionDraft = {
      attendance: null,
      memorization: null,
      revision: null,
      discipline: null,
      uniform: null,
    };

    const updated: Record<string, StudentCriterionDraft> = {
      ...draftEvaluations,
      [studentId]: clearedDraft,
    };
    setDraftEvaluations(updated);
    scheduleStudentSync(studentId, clearedDraft, true);
    if (withUndo) {
      startUndoBanner(`تم مسح رصد ${studentName}`, previousSnapshot, studentId);
    }
  };

  // Start an 8-second undo banner with snapshot for bulk actions or single-student absence
  const startUndoBanner = (
    message: string,
    previousDrafts: Record<string, StudentCriterionDraft>,
    targetStudentId?: string
  ) => {
    clearUndoTimer();
    const snapshot: Record<string, StudentCriterionDraft> = {};
    Object.entries(previousDrafts).forEach(([id, draft]) => {
      snapshot[id] = { ...draft };
    });

    setUndoBanner({ message, previousDrafts: snapshot, targetStudentId, secondsLeft: 8 });

    undoIntervalRef.current = setInterval(() => {
      setUndoBanner((prev) => {
        if (!prev) {
          clearUndoTimer();
          return null;
        }
        if (prev.secondsLeft <= 1) {
          clearUndoTimer();
          return null;
        }
        return { ...prev, secondsLeft: prev.secondsLeft - 1 };
      });
    }, 1000);
  };

  const handleUndoBulkAction = () => {
    if (!undoBanner) return;
    const { previousDrafts, targetStudentId } = undoBanner;
    dismissUndoBanner();

    if (targetStudentId) {
      const priorStudentDraft = previousDrafts[targetStudentId] || {
        attendance: null,
        memorization: null,
        revision: null,
        discipline: null,
        uniform: null,
      };
      const restored: Record<string, StudentCriterionDraft> = {
        ...draftEvaluations,
        [targetStudentId]: priorStudentDraft,
      };
      setDraftEvaluations(restored);
      autoSyncToStorage(restored, targetStudentId);
      setExpandedStudentId(targetStudentId);
      return;
    }

    setDraftEvaluations(previousDrafts);
    autoSyncToStorage(previousDrafts);
  };

  // Auto-collapse completed card and open the next student card smoothly
  const scheduleAutoAdvance = (completedStudentId: string) => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }

    const currentIdx = circleStudents.findIndex((s) => s.id === completedStudentId);
    const nextStudent =
      currentIdx >= 0 && currentIdx + 1 < circleStudents.length
        ? circleStudents[currentIdx + 1]
        : null;

    autoAdvanceTimerRef.current = setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      setExpandedStudentId(nextStudent ? nextStudent.id : null);
    }, 220);
  };

  // Direct selection of 2 / 1 / 0 buttons — tapping the selected value unselects it
  const handleSelectCriterionValue = (
    studentId: string,
    key: CriterionType,
    targetVal: any
  ) => {
    if (!isSelectedDateRecordable) {
      showToast(getLockedDateToastMessage(selectedDate, todayISO), 'error');
      return;
    }

    const current = draftEvaluations[studentId] || {
      attendance: null,
      memorization: null,
      revision: null,
      discipline: null,
      uniform: null,
    };

    const prevCount = getStudentRecordedCount(studentId, draftEvaluations);
    const isAlreadySelected = current[key] === targetVal;
    const nextVal = isAlreadySelected ? null : targetVal;

    const updatedStudent: StudentCriterionDraft = {
      ...current,
      [key]: nextVal,
    };

    const updated: Record<string, StudentCriterionDraft> = {
      ...draftEvaluations,
      [studentId]: updatedStudent,
    };

    const nextCount = getStudentRecordedCount(studentId, updated);

    setConfirmAbsentStudentId(null);
    setDraftEvaluations(updated);
    // Flush immediately when all 5 criteria are complete (or when cleared), debounce partial edits
    scheduleStudentSync(studentId, updatedStudent, nextCount === 5 || nextCount === 0);

    if (prevCount < 5 && nextCount === 5 && expandedStudentId === studentId) {
      scheduleAutoAdvance(studentId);
    }
  };

  // Mark student absent with 2-step inline confirmation (prevents accidental mis-taps beside «الدرجة الكاملة»)
  const handleMarkStudentAbsent = (studentId: string, studentName: string) => {
    if (!isSelectedDateRecordable) {
      showToast(getLockedDateToastMessage(selectedDate, todayISO), 'error');
      return;
    }

    const current = draftEvaluations[studentId];
    if (isStudentAbsentDraft(current)) {
      setConfirmAbsentStudentId(null);
      handleClearStudentEvaluation(studentId, studentName, true);
      return;
    }

    // Step 1: Ask for confirmation on the same button (auto-resets after 4s)
    if (confirmAbsentStudentId !== studentId) {
      if (confirmAbsentTimerRef.current) clearTimeout(confirmAbsentTimerRef.current);
      setConfirmAbsentStudentId(studentId);
      confirmAbsentTimerRef.current = setTimeout(() => {
        setConfirmAbsentStudentId((prev) => (prev === studentId ? null : prev));
        confirmAbsentTimerRef.current = null;
      }, 4000);
      return;
    }

    // Step 2: Confirmed — save immediately with 8-second Undo banner
    if (confirmAbsentTimerRef.current) {
      clearTimeout(confirmAbsentTimerRef.current);
      confirmAbsentTimerRef.current = null;
    }
    setConfirmAbsentStudentId(null);

    const previousSnapshot = { ...draftEvaluations };
    const absentDraft: StudentCriterionDraft = {
      attendance: 'absent',
      memorization: 0,
      revision: 0,
      discipline: 0,
      uniform: 0,
    };

    const updated: Record<string, StudentCriterionDraft> = {
      ...draftEvaluations,
      [studentId]: absentDraft,
    };

    setDraftEvaluations(updated);
    scheduleStudentSync(studentId, absentDraft, true);
    startUndoBanner(`تم تسجيل ${studentName} غائباً`, previousSnapshot, studentId);

    if (expandedStudentId === studentId) {
      scheduleAutoAdvance(studentId);
    }
  };

  // Quick button inside card: idempotent full score 10/10 (NEVER deletes on double-tap!) + immediate sync
  const handleSetStudentAllTop = (studentId: string, _studentName: string) => {
    if (!isSelectedDateRecordable) {
      showToast(getLockedDateToastMessage(selectedDate, todayISO), 'error');
      return;
    }

    setConfirmAbsentStudentId(null);
    const current = draftEvaluations[studentId];
    const isAlreadyFull =
      current?.attendance === 'early' &&
      current?.memorization === 2 &&
      current?.revision === 2 &&
      current?.discipline === 2 &&
      current?.uniform === 2;

    const fullDraft: StudentCriterionDraft = {
      attendance: 'early',
      memorization: 2,
      revision: 2,
      discipline: 2,
      uniform: 2,
    };

    // Even if already 10/10, keep it 10/10 (never wipe!) and advance smoothly
    if (!isAlreadyFull) {
      const updated: Record<string, StudentCriterionDraft> = {
        ...draftEvaluations,
        [studentId]: fullDraft,
      };
      setDraftEvaluations(updated);
      scheduleStudentSync(studentId, fullDraft, true);
    }

    if (expandedStudentId === studentId) {
      scheduleAutoAdvance(studentId);
    }
  };

  // Recording window & lock status for selected date
  const todayISO = formatISODate(new Date());
  const selectedDateLockReason = getRecordingDateLockReason(selectedDate, todayISO);
  const isSelectedDateRecordable = selectedDateLockReason === 'open';
  const dayMatch = weekDays.find((d) => d.date === selectedDate);
  const selectedDayInfo = {
    dayName: dayMatch?.dayName || getArabicDayName(selectedDate),
  };

  const handleResetToToday = () => {
    flushPendingSyncs();
    const targetDate = getLatestOpenCircleDate(todayISO);
    const sunday = getSundayOfWeek(parseISODate(targetDate));
    setCurrentWeekStart(sunday);
    setSelectedDate(targetDate);
  };

  return (
    <div className="pb-10 max-w-3xl mx-auto px-3 sm:px-4 pt-2.5 space-y-3 text-right overflow-visible">
      {/* Merged Card containing Circle Info AND Date Controls */}
      <div className="bg-white rounded-3xl border border-slate-200/90 p-3.5 shadow-xs space-y-3">
        {/* Top: Circle Info + Teacher Name + Menu */}
        <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
          <div className="flex flex-col min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-extrabold text-[15px] sm:text-base text-slate-900 break-words leading-snug">
                {activeTeacherCircles.length > 1
                  ? activeTeacherCircles.map((c) => c.name).join(' · ')
                  : selectedCircle.name}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full font-bold tabular-nums bg-teal-50 text-teal-800 border border-teal-200 shrink-0">
                {allCircleStudents.length} {formatArabicStudentsCount(allCircleStudents.length)}
              </span>
            </div>
            <span className="text-xs font-bold text-slate-500 break-words leading-snug mt-0.5">
              المعلم: {selectedCircle.teacherName}
            </span>
          </div>

          {/* Circle Actions Menu */}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Header ⋮ Menu */}
            <div ref={headerMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setShowHeaderMenu((prev) => !prev)}
                className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 flex items-center justify-center border border-slate-200 transition-colors cursor-pointer"
                title="القائمة"
                aria-label="القائمة"
                aria-expanded={showHeaderMenu}
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              {showHeaderMenu && (
                <div className="absolute left-0 top-full mt-2 w-56 bg-white rounded-2xl shadow-xl border border-slate-200 p-2 z-50 animate-fade-in text-xs space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      setShowNominationModal(true);
                    }}
                    className="w-full text-right px-3 py-2 rounded-xl text-amber-900 hover:bg-amber-50 font-extrabold text-xs flex items-center gap-2 cursor-pointer transition-colors min-h-[40px]"
                  >
                    <Award className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>ترشيح للاختبار</span>
                  </button>

                  {isPrivileged && (
                    <div className="pt-1 mt-1 pb-1 mb-1 border-y border-slate-100">
                      <span className="px-2.5 py-1 text-[11px] font-extrabold text-slate-400 block">تبديل الحلقة</span>
                      {circles.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            flushPendingSyncs();
                            setSelectedCircleId(c.id);
                            switchTeacherCircle(c.id);
                            setShowHeaderMenu(false);
                            showToast(`تم التبديل إلى ${c.name}`, 'info');
                          }}
                          className={`w-full text-right px-2.5 py-2 rounded-xl font-bold text-xs flex items-center justify-between cursor-pointer min-h-[38px] ${
                            c.id === selectedCircleId ? 'bg-teal-50 text-teal-950 font-black' : 'hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <span className="break-words">{c.name}</span>
                          {c.id === selectedCircleId && <Check className="w-4 h-4 text-teal-800 shrink-0" />}
                        </button>
                      ))}
                      <div className="pt-1 mt-1 border-t border-slate-100 flex gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            flushPendingSyncs();
                            setShowHeaderMenu(false);
                            switchUser('supervisor');
                          }}
                          className="flex-1 text-center py-1 bg-slate-100 hover:bg-slate-200 rounded-xl text-[11px] font-extrabold text-slate-800 min-h-[34px] cursor-pointer"
                        >
                          واجهة المشرف
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            flushPendingSyncs();
                            setShowHeaderMenu(false);
                            switchUser('admin');
                          }}
                          className="flex-1 text-center py-1 bg-slate-100 hover:bg-slate-200 rounded-xl text-[11px] font-extrabold text-slate-800 min-h-[34px] cursor-pointer"
                        >
                          الإدارة
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      flushPendingSyncs();
                      setShowHeaderMenu(false);
                      logout();
                    }}
                    className="w-full text-right px-3 py-2 rounded-xl text-rose-800 hover:bg-rose-50 font-extrabold text-xs flex items-center gap-2 cursor-pointer transition-colors min-h-[40px]"
                  >
                    <LogOut className="w-4 h-4 text-rose-700 shrink-0" />
                    <span>تسجيل خروج</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Date Controls merged inside card */}
        <DateNavigator
          currentWeekStart={currentWeekStart}
          selectedDate={selectedDate}
          weekDays={weekDays}
          onSelectDate={handleSelectDate}
          onWeekChange={handleWeekChange}
          onResetToToday={handleResetToToday}
          dayEvaluationCounts={dayEvaluationCounts}
          totalStudentsCount={allCircleStudents.length}
        />
      </div>

      {/* Main Navigation Tabs: «اليوم» · «الأسبوع» · «الطلاب» */}
      <div className="bg-slate-200/90 p-1 rounded-2xl grid grid-cols-3 gap-1">
        <button
          type="button"
          onClick={() => {
            flushPendingSyncs();
            setActiveTab('daily');
          }}
          className={`py-2 px-1.5 rounded-xl text-xs sm:text-sm font-extrabold transition-all min-h-[40px] flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
            activeTab === 'daily'
              ? 'bg-white text-teal-950 shadow-2xs font-black'
              : 'text-slate-700 hover:text-slate-900'
          }`}
        >
          <CheckCheck className="w-4 h-4 text-teal-800 shrink-0" />
          <span>اليوم</span>
        </button>

        <button
          type="button"
          onClick={() => {
            flushPendingSyncs();
            setActiveTab('weekly_summary');
          }}
          className={`py-2 px-1.5 rounded-xl text-xs sm:text-sm font-extrabold transition-all min-h-[40px] cursor-pointer flex items-center justify-center whitespace-nowrap ${
            activeTab === 'weekly_summary'
              ? 'bg-white text-teal-950 shadow-2xs font-black'
              : 'text-slate-700 hover:text-slate-900'
          }`}
        >
          <span>الأسبوع</span>
        </button>

        <button
          type="button"
          onClick={() => {
            flushPendingSyncs();
            setActiveTab('students_list');
          }}
          className={`py-2 px-1.5 rounded-xl text-xs sm:text-sm font-extrabold transition-all min-h-[40px] cursor-pointer flex items-center justify-center whitespace-nowrap tabular-nums ${
            activeTab === 'students_list'
              ? 'bg-white text-teal-950 shadow-2xs font-black'
              : 'text-slate-700 hover:text-slate-900'
          }`}
        >
          <span>الطلاب ({allCircleStudents.length})</span>
        </button>
      </div>

      {/* Content View 1: رصد اليوم */}
      {isLoadingOlderWeek && (
        <div className="mb-2 flex items-center justify-center gap-1.5 rounded-xl bg-teal-50/80 border border-teal-200/80 px-3 py-1.5 text-xs font-bold text-teal-800">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 shrink-0" />
          <span>جارٍ التحميل...</span>
        </div>
      )}
      {activeTab === 'daily' && (
        <div className="space-y-2.5 pb-6">
          {/* تنبيه في حال كان اليوم مغلقاً */}
          {!isSelectedDateRecordable && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 sm:p-3.5 text-xs text-amber-950 font-bold flex items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span className="break-words">
                  {selectedDateLockReason === 'before_start'
                    ? 'هذا اليوم مغلق — يبدأ الرصد من يوم الأحد 15 نوفمبر.'
                    : selectedDateLockReason === 'future'
                    ? 'هذا اليوم مغلق حالياً — يُفتح الرصد عند حلول موعده.'
                    : `يوم (${selectedDayInfo.dayName}) خارج أيام الحلقات المقررة. الرصد متاح فقط من الأحد إلى الأربعاء.`}
                </span>
              </div>
              {isDateOpenForRecording(getLatestOpenCircleDate(todayISO), todayISO) && (
                <button
                  type="button"
                  onClick={handleResetToToday}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs shrink-0 cursor-pointer shadow-2xs transition-all active:scale-95"
                >
                  الانتقال ليوم الحلقة
                </button>
              )}
            </div>
          )}

          {/* Single Toolbar Row: Search Input + «ترشيح للاختبار» */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث باسم الطالب..."
                className="w-full pr-9 pl-8 py-2 text-[16px] leading-snug rounded-xl border border-slate-200 bg-white focus:border-teal-600 focus:outline-hidden h-[42px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                  aria-label="مسح البحث"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowNominationModal(true)}
              className="h-[42px] px-3 rounded-xl border border-amber-200/90 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-extrabold flex items-center gap-1.5 shadow-2xs shrink-0 whitespace-nowrap cursor-pointer active:scale-95 transition-all"
              title="ترشيح الطلاب لاختبار الأجزاء القرآنية"
            >
              <Award className="w-4 h-4 text-amber-700 shrink-0" />
              <span>ترشيح للاختبار</span>
            </button>
          </div>

          {/* Sticky Counter + Fixed Save Status + Filter Chips Bar */}
          <div className="sticky top-14 md:top-16 z-30 -mx-3 sm:-mx-4 px-3 sm:px-4 py-2 bg-slate-50/95 backdrop-blur-md border-b border-slate-200/90 space-y-2">
            {/* Row 1: Pure-Info Recording Counter + Fixed-Position Save Status */}
            <div className="flex items-center justify-between gap-2 min-h-[28px]">
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-extrabold tabular-nums ${
                  allCircleStudents.length > 0 && bufferedCompletedToday === allCircleStudents.length
                    ? 'text-emerald-800'
                    : 'text-slate-700'
                }`}
              >
                {allCircleStudents.length > 0 && bufferedCompletedToday === allCircleStudents.length && (
                  <Check className="w-3.5 h-3.5 text-emerald-700 stroke-[3] shrink-0" />
                )}
                <span>
                  {allCircleStudents.length > 0 && bufferedCompletedToday === allCircleStudents.length
                    ? `اكتمل رصد ${bufferedCompletedToday} من ${allCircleStudents.length} ${formatArabicStudentsCount(allCircleStudents.length)}`
                    : `رُصد ${bufferedCompletedToday} من ${allCircleStudents.length} ${formatArabicStudentsCount(allCircleStudents.length)}`}
                </span>
              </span>

              {/* Save feedback: calm indicator while saving / saved, retry button on failure */}
              {saveStatus === 'failed' ? (
                <button
                  type="button"
                  onClick={() => void retryUnsyncedEntries(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-black cursor-pointer active:scale-95 transition-all shrink-0"
                  title="تعديلاتك محفوظة محلياً — انقر لإعادة المحاولة"
                >
                  <RefreshCw className="w-3 h-3 shrink-0" />
                  <span>لم يُحفظ · إعادة المحاولة</span>
                </button>
              ) : saveStatus === 'saving' ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 shrink-0">
                  <Loader2 className="w-3 h-3 animate-spin text-teal-700 shrink-0" />
                  <span>جارٍ الحفظ...</span>
                </span>
              ) : saveStatus === 'saved' ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 shrink-0">
                  <Check className="w-3 h-3 stroke-[3] shrink-0" />
                  <span>تم الحفظ</span>
                </span>
              ) : null}
            </div>

            {/* Row 2: Filter Chips (الكل / ناقص / غائب) */}
            <div className="flex items-center gap-1.5 flex-wrap" role="tablist" aria-label="تصفية الطلاب">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`px-3 py-1.5 min-h-[34px] rounded-xl text-xs font-extrabold border transition-all cursor-pointer tabular-nums ${
                  statusFilter === 'all'
                    ? 'bg-teal-700 text-white border-teal-700 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                الكل ({allCircleStudents.length})
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter((prev) => (prev === 'incomplete' ? 'all' : 'incomplete'))}
                className={`px-3 py-1.5 min-h-[34px] rounded-xl text-xs font-extrabold border transition-all cursor-pointer tabular-nums ${
                  statusFilter === 'incomplete'
                    ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50/70'
                }`}
              >
                ناقص ({incompleteTodayCount})
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter((prev) => (prev === 'absent' ? 'all' : 'absent'))}
                className={`px-3 py-1.5 min-h-[34px] rounded-xl text-xs font-extrabold border transition-all cursor-pointer tabular-nums ${
                  statusFilter === 'absent'
                    ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-rose-50/70'
                }`}
              >
                غائب ({absentTodayCount})
              </button>
            </div>
          </div>

          {/* Student List */}
          {(() => {
            const renderStudentCard = (student: Student, idx: number) => {
              const isExpanded = expandedStudentId === student.id;
              const studentDraft = draftEvaluations[student.id];
              const missingCriteria = getMissingCriteria(studentDraft);
              const recordedCount = 5 - missingCriteria.length;
              const isComplete = recordedCount === 5;
              const isAbsent = isStudentAbsentDraft(studentDraft);
              const isFullScore =
                studentDraft?.attendance === 'early' &&
                studentDraft?.memorization === 2 &&
                studentDraft?.revision === 2 &&
                studentDraft?.discipline === 2 &&
                studentDraft?.uniform === 2;
              const scoreTotal = getStudentScoreTotal(studentDraft);
              const firstMissingKey = missingCriteria[0]?.key ?? null;
              const missingBadgeLabel =
                missingCriteria.length === 1
                  ? `ناقص: ${missingCriteria[0].label}`
                  : `ناقص ${missingCriteria.length}`;

              return (
                <div
                  key={student.id}
                  ref={(el) => {
                    if (el) cardRefs.current.set(student.id, el);
                    else cardRefs.current.delete(student.id);
                  }}
                  className={`bg-white rounded-2xl border transition-all shadow-2xs overflow-hidden ${
                    isExpanded
                      ? 'border-teal-600 ring-2 ring-teal-600/10'
                      : 'border-slate-200/90 hover:border-slate-300'
                  }`}
                >
                  {/* Unified Row & Expanded Card Header */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (autoAdvanceTimerRef.current) {
                        clearTimeout(autoAdvanceTimerRef.current);
                        autoAdvanceTimerRef.current = null;
                      }
                      setExpandedStudentId(isExpanded ? null : student.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setExpandedStudentId(isExpanded ? null : student.id);
                      }
                    }}
                    className="px-3 py-2.5 sm:px-3.5 min-h-[48px] flex items-center justify-between gap-2 cursor-pointer select-none bg-white hover:bg-slate-50/70 transition-colors"
                  >
                    {/* Index + Unbroken Non-Truncated Student Name */}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-[11px] font-bold text-slate-400 shrink-0 min-w-[18px] text-center tabular-nums">
                        {idx + 1}
                      </span>
                      <span className="font-extrabold text-[13.5px] sm:text-sm text-slate-900 leading-snug break-words">
                        {student.name}
                      </span>
                    </div>

                    {/* Unified Status Indicator (identical semantics when collapsed & expanded) */}
                    <div className="flex items-center gap-2 shrink-0">
                      {isAbsent ? (
                        <span className="text-[11px] font-black px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                          غائب
                        </span>
                      ) : isComplete ? (
                        <span className="inline-flex items-center gap-1 text-xs font-black text-emerald-700 tabular-nums">
                          <span>{scoreTotal}/10</span>
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </span>
                      ) : recordedCount > 0 ? (
                        <div className="inline-flex items-center gap-1.5">
                          <span className="text-[11px] font-black px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-300 tabular-nums">
                            {missingBadgeLabel}
                          </span>
                          {isExpanded && (
                            <span className="text-xs font-black text-slate-700 tabular-nums">
                              {scoreTotal}/10
                            </span>
                          )}
                        </div>
                      ) : isExpanded ? (
                        <span className="text-xs font-black text-slate-500 tabular-nums">
                          {scoreTotal}/10
                        </span>
                      ) : (
                        <span
                          className="w-3.5 h-3.5 rounded-full border-2 border-slate-300 bg-slate-100 inline-block"
                          aria-label="لم يُرصد"
                          title="لم يُرصد"
                        />
                      )}

                      <span className="text-slate-400 flex items-center justify-center">
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 stroke-[2.5]" />
                        ) : (
                          <ChevronDown className="w-4 h-4 stroke-[2.5]" />
                        )}
                      </span>
                    </div>
                  </div>

                  {/* Expanded Card Body */}
                  {isExpanded && (
                    <div className="p-3 sm:p-3.5 border-t border-slate-100 bg-slate-50/50 space-y-2.5 animate-fade-in">
                      {/* High-Contrast Rubric Legend Line */}
                      <div className="flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-slate-200/80 border border-slate-300/80 text-xs font-black text-slate-900">
                        <span>
                          <span className="text-emerald-700">2</span> كامل
                        </span>
                        <span className="text-slate-400">·</span>
                        <span>
                          <span className="text-amber-700">1</span> جزئي
                        </span>
                        <span className="text-slate-400">·</span>
                        <span>
                          <span className="text-neutral-600">0</span> لا شيء
                        </span>
                      </div>

                      {/* 5 Criteria Rows */}
                      <div className="space-y-1">
                        {CRITERIA_ROWS.map((row) => {
                          const currentVal = studentDraft ? studentDraft[row.key] : null;
                          const isUnrecordedCriterion = currentVal === null || currentVal === undefined;
                          const isFirstMissing = isUnrecordedCriterion && firstMissingKey === row.key;
                          const rowRefKey = `${student.id}::${row.key}`;

                          return (
                            <div
                              key={row.key}
                              ref={(el) => {
                                if (el) criterionRowRefs.current.set(rowRefKey, el);
                                else criterionRowRefs.current.delete(rowRefKey);
                              }}
                              className={`py-1.5 border-b border-slate-200/60 last:border-b-0 space-y-1.5 transition-colors ${
                                isFirstMissing ? 'bg-amber-50/70 rounded-xl px-2 -mx-2 border-b-0' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                {/* Criterion Label + Unrecorded Marker */}
                                <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
                                  <span className="font-extrabold text-xs sm:text-sm text-slate-900 leading-tight">
                                    {row.label}
                                  </span>
                                  {isUnrecordedCriterion && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-800 bg-amber-100/90 border border-amber-300/80 px-1.5 py-0.5 rounded-md leading-none">
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                                      <span>لم يُرصد</span>
                                    </span>
                                  )}
                                </div>

                                {/* 2 / 1 / 0 Buttons (2: Green, 1: Yellow, 0: Medium Neutral Grey) */}
                                <div className="grid grid-cols-3 gap-2 w-[184px] sm:w-[224px] shrink-0">
                                  {/* 2 — Green */}
                                  <button
                                    type="button"
                                    onClick={() => handleSelectCriterionValue(student.id, row.key, row.fullVal)}
                                    className={`h-[40px] rounded-xl text-sm font-black border transition-all flex items-center justify-center cursor-pointer select-none touch-manipulation active:scale-95 tabular-nums ${
                                      currentVal === row.fullVal
                                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs ring-2 ring-emerald-500/25'
                                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                    aria-pressed={currentVal === row.fullVal}
                                  >
                                    2
                                  </button>

                                  {/* 1 — Yellow */}
                                  <button
                                    type="button"
                                    onClick={() => handleSelectCriterionValue(student.id, row.key, row.partialVal)}
                                    className={`h-[40px] rounded-xl text-sm font-black border transition-all flex items-center justify-center cursor-pointer select-none touch-manipulation active:scale-95 tabular-nums ${
                                      currentVal === row.partialVal
                                        ? 'bg-amber-400 text-slate-950 border-amber-500 shadow-xs ring-2 ring-amber-400/30'
                                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                    aria-pressed={currentVal === row.partialVal}
                                  >
                                    1
                                  </button>

                                  {/* 0 — Medium Neutral Grey with White Text */}
                                  <button
                                    type="button"
                                    onClick={() => handleSelectCriterionValue(student.id, row.key, row.zeroVal)}
                                    className={`h-[40px] rounded-xl text-sm font-black border transition-all flex items-center justify-center cursor-pointer select-none touch-manipulation active:scale-95 tabular-nums ${
                                      currentVal === row.zeroVal
                                        ? 'bg-neutral-500 text-white border-neutral-500 shadow-xs ring-2 ring-neutral-400/30'
                                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                    aria-pressed={currentVal === row.zeroVal}
                                  >
                                    0
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Action Hierarchy: Idempotent Solid Green «الدرجة الكاملة» + 2-Step Confirm «تسجيل غائب» */}
                      <div className="space-y-2 pt-2 border-t border-slate-200/80">
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleSetStudentAllTop(student.id, student.name)}
                            className={`h-[40px] px-3 rounded-xl text-xs font-black border flex items-center justify-center gap-1.5 cursor-pointer shadow-xs active:scale-95 transition-all ${
                              isFullScore
                                ? 'bg-emerald-700 hover:bg-emerald-800 text-white border-emerald-700 ring-2 ring-emerald-500/30'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                            <span>{isFullScore ? 'الدرجة الكاملة ✓' : 'الدرجة الكاملة'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleMarkStudentAbsent(student.id, student.name)}
                            className={`h-[40px] px-3 rounded-xl text-xs font-black border flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 transition-all ${
                              confirmAbsentStudentId === student.id
                                ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-600 ring-2 ring-rose-300/60'
                                : isAbsent
                                ? 'bg-rose-50 hover:bg-rose-100 text-rose-800 border-rose-500 ring-2 ring-rose-300/40'
                                : 'bg-white hover:bg-rose-50 text-rose-700 border-rose-400'
                            }`}
                          >
                            <UserX className="w-3.5 h-3.5" />
                            <span>
                              {confirmAbsentStudentId === student.id
                                ? 'تأكيد الغياب؟'
                                : isAbsent
                                ? 'إلغاء الغياب'
                                : 'تسجيل غائب'}
                            </span>
                          </button>
                        </div>

                        {recordedCount > 0 && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() =>
                                handleClearStudentEvaluation(student.id, student.name, true)
                              }
                              className="text-[11px] font-bold text-slate-400 hover:text-rose-700 px-2 py-1 rounded-lg hover:bg-rose-50/70 inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>مسح رصد اليوم</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            if (circleStudents.length === 0) {
              return (
                <div className="bg-white rounded-2xl p-6 text-center border border-slate-200 text-xs text-slate-500 font-bold space-y-2">
                  <div>
                    {searchQuery
                      ? `لا توجد نتائج مطابقة لـ "${searchQuery}"`
                      : statusFilter === 'incomplete'
                      ? 'أحسنت! تم اكتمال رصد جميع الطلاب لهذا اليوم'
                      : statusFilter === 'absent'
                      ? 'لا يوجد طلاب غائبون لهذا اليوم'
                      : 'لا يوجد طلاب مسجلون بالحلقة حالياً'}
                  </div>
                  {(statusFilter !== 'all' || searchQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter('all');
                        setSearchQuery('');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold text-xs cursor-pointer"
                    >
                      عرض الكل
                    </button>
                  )}
                </div>
              );
            }

            if (activeTeacherCircles.length > 1) {
              const sections = activeTeacherCircles
                .map((c) => ({
                  circle: c,
                  students: circleStudents.filter((s) => s.circleId === c.id),
                  allInCircle: allCircleStudents.filter((s) => s.circleId === c.id),
                }))
                .filter((sec) => sec.students.length > 0 || (!searchQuery.trim() && statusFilter === 'all'));

              return (
                <div className="space-y-2">
                  {sections.map((sec, secIdx) => {
                    const isFirst = secIdx === 0;
                    const recordedInCircle = sec.allInCircle.filter(
                      (s) => getStudentRecordedCount(s.id, draftEvaluations) === 5
                    ).length;

                    return (
                      <div
                        key={sec.circle.id}
                        className={secIdx > 0 ? 'mt-6 pt-5 border-t-2 border-dashed border-slate-300' : ''}
                      >
                        <div
                          className={`mb-2.5 px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 shadow-2xs ${
                            isFirst
                              ? 'bg-teal-50/90 border-teal-200/90 text-teal-950'
                              : 'bg-indigo-50/90 border-indigo-200/90 text-indigo-950'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Layers
                              className={`w-4 h-4 shrink-0 ${
                                isFirst ? 'text-teal-700' : 'text-indigo-700'
                              }`}
                            />
                            <span className="font-black text-sm break-words leading-snug">{sec.circle.name}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 text-[11px] font-extrabold tabular-nums">
                            <span
                              className={
                                isFirst
                                  ? 'px-2 py-0.5 rounded-lg bg-white/80 text-teal-800 border border-teal-200/80'
                                  : 'px-2 py-0.5 rounded-lg bg-white/80 text-indigo-800 border border-indigo-200/80'
                              }
                            >
                              رُصد {recordedInCircle} / {sec.allInCircle.length}
                            </span>
                            <span className="text-slate-600">
                              {sec.allInCircle.length} {formatArabicStudentsCount(sec.allInCircle.length)}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {sec.students.map((student, idx) => renderStudentCard(student, idx))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            }

            return (
              <div className="space-y-1.5">
                {circleStudents.map((student: Student, idx: number) => renderStudentCard(student, idx))}
              </div>
            );
          })()}
        </div>
      )}

      {/* Content View 2: سجل الأسبوع */}
      {activeTab === 'weekly_summary' && (
        <WeeklySummaryTable
          students={allCircleStudents}
          weekDays={weekDays}
          weeklyEvaluations={weeklyEvaluations}
          onSelectDay={(date) => {
            handleSelectDate(date);
            setActiveTab('daily');
          }}
          currentWeekStart={currentWeekStart}
          onWeekChange={handleWeekChange}
          circles={activeTeacherCircles}
        />
      )}

      {/* Content View 3: قائمة الطلاب + زر ترشيح للاختبار */}
      {activeTab === 'students_list' && (
        <div className="bg-white rounded-3xl p-4 border border-slate-200/90 shadow-xs space-y-3">
          {activeTeacherCircles.length > 1 ? (
            <div className="space-y-4">
              <div className="pb-2 border-b border-slate-100">
                <h3 className="text-sm font-extrabold text-slate-900">
                  ترتيب طلاب المعلم نقطيًا
                </h3>
              </div>
              {activeTeacherCircles.map((circle, cIdx) => {
                const groupStudents = studentsSortedByPoints.filter((s) => s.circleId === circle.id);
                const isFirst = cIdx === 0;
                return (
                  <div
                    key={circle.id}
                    className={cIdx > 0 ? 'pt-4 border-t-2 border-dashed border-slate-200' : ''}
                  >
                    <div
                      className={`mb-2.5 px-3 py-2 rounded-xl border flex items-center justify-between gap-2 ${
                        isFirst
                          ? 'bg-teal-50/80 border-teal-200/80 text-teal-950'
                          : 'bg-indigo-50/80 border-indigo-200/80 text-indigo-950'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Layers
                          className={`w-4 h-4 shrink-0 ${
                            isFirst ? 'text-teal-700' : 'text-indigo-700'
                          }`}
                        />
                        <span className="font-black text-xs sm:text-sm break-words leading-snug">
                          ترتيب طلاب {circle.name} نقطيًا
                        </span>
                      </div>
                    </div>
                    <div className="space-y-2">
                      {groupStudents.map((s: Student, idx: number) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                        >
                          <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
                            <span className="w-6 h-6 rounded-lg bg-teal-100 text-teal-950 font-bold flex items-center justify-center text-[11px] shrink-0 mt-0.5 sm:mt-0 tabular-nums">
                              {idx + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                              <span className="font-bold text-slate-800 block break-words leading-snug">{s.name}</span>
                            </div>
                          </div>
                          <div className="text-left font-black text-teal-900 tabular-nums">
                            {s.currentPoints} نقطة
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              <h3 className="text-sm font-extrabold text-slate-900 break-words leading-snug">
                ترتيب طلاب {selectedCircle.name} نقطيًا
              </h3>
              <div className="space-y-2">
                {studentsSortedByPoints.map((s: Student, idx: number) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                  >
                    <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
                      <span className="w-6 h-6 rounded-lg bg-teal-100 text-teal-950 font-bold flex items-center justify-center text-[11px] shrink-0 mt-0.5 sm:mt-0 tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <span className="font-bold text-slate-800 block break-words leading-snug">{s.name}</span>
                      </div>
                    </div>
                    <div className="text-left font-black text-teal-900 tabular-nums">
                      {s.currentPoints} نقطة
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* مودال ترشيح الطلاب للاختبارات */}
      {showNominationModal && (
        <ExamNominationModal
          isOpen={showNominationModal}
          onClose={() => setShowNominationModal(false)}
          students={allCircleStudents}
          circle={selectedCircle}
          circles={activeTeacherCircles}
        />
      )}

      {/* Floating 8-Second Undo Banner (visible at any scroll position for «تسجيل غائب») */}
      {undoBanner && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-3 right-3 max-w-xl mx-auto z-40 bg-slate-900 text-white rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 shadow-xl border border-slate-700/80 animate-fade-in"
        >
          <span className="text-xs font-bold leading-snug break-words">{undoBanner.message}</span>
          <button
            type="button"
            onClick={handleUndoBulkAction}
            className="px-3 py-1.5 min-h-[38px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-all tabular-nums"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>تراجع ({undoBanner.secondsLeft})</span>
          </button>
        </div>
      )}
    </div>
  );
};
