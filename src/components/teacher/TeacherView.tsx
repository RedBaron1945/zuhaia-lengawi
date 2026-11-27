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
} from 'lucide-react';
import logoZuhaia from '../../assets/logo-zuhaia-transparent.png';
import { FirestoreStatusBadge } from '../common/FirestoreStatusBadge';
import { ExamNominationModal } from './ExamNominationModal';
import { SupportInboxButton } from '../support/SupportInboxButton';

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
  fullVal: any; // 'early' or 2
  partialVal: any; // 'late' or 1
  zeroVal: any; // 'absent' or 0
}

const CRITERIA_ROWS: CriterionRowDef[] = [
  { key: 'attendance', label: 'الحضور', fullVal: 'early', partialVal: 'late', zeroVal: 'absent' },
  { key: 'memorization', label: 'الحفظ', fullVal: 2, partialVal: 1, zeroVal: 0 },
  { key: 'revision', label: 'المراجعة', fullVal: 2, partialVal: 1, zeroVal: 0 },
  { key: 'discipline', label: 'الانضباط', fullVal: 2, partialVal: 1, zeroVal: 0 },
  { key: 'uniform', label: 'الزي', fullVal: 2, partialVal: 1, zeroVal: 0 },
];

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

  // Cards are collapsed (null) by default. The selected student card can be folded anytime by tapping it again.
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(null);
  const [showNominationModal, setShowNominationModal] = useState(false);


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

  // Filter students by search
  const circleStudents: Student[] = searchQuery.trim()
    ? allCircleStudents.filter((s: Student) => s.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    : allCircleStudents;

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
    return result;
  };

  const [draftEvaluations, setDraftEvaluations] = useState<Record<string, StudentCriterionDraft>>(() =>
    getInitialDrafts(selectedDate, allCircleStudents, activeCircleIds)
  );

  // Track selection key so cards collapse only when date or circle changes, not on reactive tick
  const prevSelectionKey = useRef(`${activeCircleKey}_${selectedDate}`);
  const isLocalActionRef = useRef(false);

  // Per-student 1200ms debounced sync buffer so 5 criterion taps flush as 1 Firestore cycle
  interface PendingStudentSync {
    studentId: string;
    circleId: string;
    date: string;
    teacherName: string;
    teacherId?: string;
    draft: StudentCriterionDraft;
  }
  const EVAL_SYNC_DEBOUNCE_MS = 1200;
  const pendingSyncTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingStudentSyncsRef = useRef<Map<string, PendingStudentSync>>(new Map());

  const persistSingleStudentDraft = (entry: PendingStudentSync) => {
    try {
      localStorage.removeItem(`teacher_daily_draft_${entry.circleId}_${entry.date}`);
    } catch {
      // ignore
    }

    const d = entry.draft;
    const hasAny =
      (d.attendance !== null && d.attendance !== undefined) ||
      (d.memorization !== null && d.memorization !== undefined) ||
      (d.revision !== null && d.revision !== undefined) ||
      (d.discipline !== null && d.discipline !== undefined) ||
      (d.uniform !== null && d.uniform !== undefined);

    if (hasAny) {
      repository.saveDailyEvaluation({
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
    } else {
      repository.deleteDailyEvaluation({
        studentId: entry.studentId,
        date: entry.date,
        teacherName: entry.teacherName,
      });
    }
  };

  const flushPendingSyncs = useCallback(() => {
    pendingSyncTimersRef.current.forEach((timerId) => clearTimeout(timerId));
    pendingSyncTimersRef.current.clear();

    if (pendingStudentSyncsRef.current.size === 0) return;
    const entries = Array.from(pendingStudentSyncsRef.current.values());
    pendingStudentSyncsRef.current.clear();

    isLocalActionRef.current = true;
    entries.forEach((entry) => persistSingleStudentDraft(entry));
    setTick((t) => t + 1);
  }, []);

  const scheduleStudentSync = (studentId: string, studentDraft: StudentCriterionDraft) => {
    const studentCircleId =
      allCircleStudents.find((s) => s.id === studentId)?.circleId || selectedCircle.id;
    const targetCircleObj =
      activeTeacherCircles.find((c) => c.id === studentCircleId) || selectedCircle;
    const syncKey = `${studentCircleId}::${selectedDate}::${studentId}`;
    const existingTimer = pendingSyncTimersRef.current.get(syncKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    pendingStudentSyncsRef.current.set(syncKey, {
      studentId,
      circleId: studentCircleId,
      date: selectedDate,
      teacherName: targetCircleObj.teacherName,
      teacherId: targetCircleObj.teacherId,
      draft: studentDraft,
    });

    const timer = setTimeout(() => {
      pendingSyncTimersRef.current.delete(syncKey);
      const pending = pendingStudentSyncsRef.current.get(syncKey);
      pendingStudentSyncsRef.current.delete(syncKey);
      if (!pending) return;

      isLocalActionRef.current = true;
      persistSingleStudentDraft(pending);
      setTick((t) => t + 1);
    }, EVAL_SYNC_DEBOUNCE_MS);

    pendingSyncTimersRef.current.set(syncKey, timer);
  };

  // Flush any buffered taps if app is backgrounded, hidden, or unmounted
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSyncs();
      }
    };
    const handlePageHide = () => {
      flushPendingSyncs();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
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
  }, [selectedDate, activeCircleKey, tick]);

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
  {
    let bufferedCompleted = 0;
    let bufferedRecorded = 0;
    allCircleStudents.forEach((s) => {
      const cnt = getStudentRecordedCount(s.id, draftEvaluations);
      if (cnt > 0) bufferedRecorded++;
      if (cnt === 5) bufferedCompleted++;
    });
    dayEvaluationCounts[selectedDate] = {
      completed: bufferedCompleted,
      recorded: bufferedRecorded,
      total: allCircleStudents.length,
    };
  }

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

    const studentsToProcess = targetStudentId
      ? allCircleStudents.filter((s) => s.id === targetStudentId)
      : allCircleStudents;

    studentsToProcess.forEach((student) => {
      const d = updatedDrafts[student.id];
      if (!d) return;
      const targetCircleObj =
        activeTeacherCircles.find((c) => c.id === student.circleId) || selectedCircle;
      persistSingleStudentDraft({
        studentId: student.id,
        circleId: student.circleId || selectedCircle.id,
        date: selectedDate,
        teacherName: targetCircleObj.teacherName,
        teacherId: targetCircleObj.teacherId,
        draft: d,
      });
    });

    setTick((t) => t + 1);
  };

  // Action to reset/clear evaluation for a student completely (debounced)
  const handleClearStudentEvaluation = (studentId: string, _studentName: string) => {
    if (!isSelectedDateRecordable) {
      showToast(getLockedDateToastMessage(selectedDate, todayISO), 'error');
      return;
    }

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
    scheduleStudentSync(studentId, clearedDraft);
  };

  // Dedicated double-click handler on any criterion button: unconditionally resets that item to null
  const handleDoubleClickCriterion = (studentId: string, key: CriterionType) => {
    if (!isSelectedDateRecordable) return;

    const current = draftEvaluations[studentId] || {
      attendance: null,
      memorization: null,
      revision: null,
      discipline: null,
      uniform: null,
    };

    const updatedStudent: StudentCriterionDraft = {
      ...current,
      [key]: null,
    };

    const updated: Record<string, StudentCriterionDraft> = {
      ...draftEvaluations,
      [studentId]: updatedStudent,
    };

    setDraftEvaluations(updated);
    scheduleStudentSync(studentId, updatedStudent);
  };

  // Button «الكل كامل ✅» at the top - with two clicks/second click, it undoes/resets for all!
  const handleFillAllFullScore = () => {
    if (!isSelectedDateRecordable) {
      showToast(getLockedDateToastMessage(selectedDate, todayISO), 'error');
      return;
    }

    // Check if already all students are full score: if so, second click resets / undoes!
    const allAreFull = allCircleStudents.length > 0 && allCircleStudents.every((s) => {
      const d = draftEvaluations[s.id];
      return (
        d &&
        d.attendance === 'early' &&
        d.memorization === 2 &&
        d.revision === 2 &&
        d.discipline === 2 &&
        d.uniform === 2
      );
    });

    if (allAreFull) {
      const updated: Record<string, StudentCriterionDraft> = { ...draftEvaluations };
      allCircleStudents.forEach((s) => {
        updated[s.id] = {
          attendance: null,
          memorization: null,
          revision: null,
          discipline: null,
          uniform: null,
        };
      });
      setDraftEvaluations(updated);
      autoSyncToStorage(updated);
      return;
    }

    const updated: Record<string, StudentCriterionDraft> = { ...draftEvaluations };
    allCircleStudents.forEach((s) => {
      updated[s.id] = {
        attendance: 'early',
        memorization: 2,
        revision: 2,
        discipline: 2,
        uniform: 2,
      };
    });

    setDraftEvaluations(updated);
    autoSyncToStorage(updated);
  };

  // Direct selection of 2 / 1 / 0 buttons with toggle-to-unselect capability
  // Clicking the selected button a second time (نقرتين) unselects it and resets to null!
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

    const isAlreadySelected = current[key] === targetVal;
    // With two clicks / clicking the selected button again, it resets it to null!
    const nextVal = isAlreadySelected ? null : targetVal;

    const updatedStudent: StudentCriterionDraft = {
      ...current,
      [key]: nextVal,
    };

    const updated: Record<string, StudentCriterionDraft> = {
      ...draftEvaluations,
      [studentId]: updatedStudent,
    };

    setDraftEvaluations(updated);
    scheduleStudentSync(studentId, updatedStudent);
  };

  // Text button «غائب» sets all 5 items to 0 (absent / 0 / 0 / 0 / 0)
  // If already absent, clicking it again (second click) undoes the absence!
  const handleMarkStudentAbsent = (studentId: string, studentName: string) => {
    if (!isSelectedDateRecordable) {
      showToast(getLockedDateToastMessage(selectedDate, todayISO), 'error');
      return;
    }

    const current = draftEvaluations[studentId];
    const isAlreadyAbsent =
      current?.attendance === 'absent' &&
      current?.memorization === 0 &&
      current?.revision === 0 &&
      current?.discipline === 0 &&
      current?.uniform === 0;

    if (isAlreadyAbsent) {
      // Second click: UNDO absence!
      handleClearStudentEvaluation(studentId, studentName);
      return;
    }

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
    scheduleStudentSync(studentId, absentDraft);
  };

  // Quick button inside card: set student full score (2 for all)
  // If already full score, clicking it again (second click) undoes full score!
  const handleSetStudentAllTop = (studentId: string, studentName: string) => {
    if (!isSelectedDateRecordable) {
      showToast(getLockedDateToastMessage(selectedDate, todayISO), 'error');
      return;
    }

    const current = draftEvaluations[studentId];
    const isAlreadyFull =
      current?.attendance === 'early' &&
      current?.memorization === 2 &&
      current?.revision === 2 &&
      current?.discipline === 2 &&
      current?.uniform === 2;

    if (isAlreadyFull) {
      // Second click: UNDO full score!
      handleClearStudentEvaluation(studentId, studentName);
      return;
    }

    const fullDraft: StudentCriterionDraft = {
      attendance: 'early',
      memorization: 2,
      revision: 2,
      discipline: 2,
      uniform: 2,
    };

    const updated: Record<string, StudentCriterionDraft> = {
      ...draftEvaluations,
      [studentId]: fullDraft,
    };

    setDraftEvaluations(updated);
    scheduleStudentSync(studentId, fullDraft);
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

  const allAreFull = useMemo(() => {
    return (
      allCircleStudents.length > 0 &&
      allCircleStudents.every((s) => {
        const d = draftEvaluations[s.id];
        return (
          d &&
          d.attendance === 'early' &&
          d.memorization === 2 &&
          d.revision === 2 &&
          d.discipline === 2 &&
          d.uniform === 2
        );
      })
    );
  }, [allCircleStudents, draftEvaluations]);

  return (
    <div className="pb-10 max-w-3xl mx-auto px-3 sm:px-4 pt-2.5 space-y-3 text-right overflow-visible">
      {/* Merged Card containing Circle Info AND Date Controls */}
      <div className="bg-white rounded-3xl border border-slate-200/90 p-3.5 shadow-xs space-y-3">
        {/* Top: Circle Info + Teacher Name + Menu */}
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={logoZuhaia}
              alt="شعار المسجد"
              className="h-8 w-auto object-contain shrink-0"
              loading="eager"
            />
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-extrabold text-base text-slate-900 truncate">
                  {activeTeacherCircles.length > 1
                    ? activeTeacherCircles.map((c) => c.name).join(' · ')
                    : selectedCircle.name}
                </span>
                <span className="text-[11px] px-2 py-0.5 rounded-full font-bold tabular-nums bg-teal-50 text-teal-800 border border-teal-200 shrink-0">
                  {allCircleStudents.length} {formatArabicStudentsCount(allCircleStudents.length)}
                </span>
              </div>
              <span className="text-xs font-bold text-slate-500 truncate mt-0.5">
                المعلم: {selectedCircle.teacherName}
              </span>
            </div>
          </div>

          {/* Top Actions: Live Firestore Status Badge + Support Inbox + Menu */}
          <div className="flex items-center gap-1.5 shrink-0">
            <FirestoreStatusBadge compact />
            <SupportInboxButton className="bg-slate-50 border border-slate-200" />

            {/* Menu button */}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setShowHeaderMenu(!showHeaderMenu)}
                className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 flex items-center justify-center border border-slate-200 transition-colors cursor-pointer"
                title="القائمة"
                aria-label="القائمة"
              >
                <MoreVertical className="w-4 h-4" />
              </button>

            {showHeaderMenu && (
              <div className="absolute left-0 top-full mt-2 w-52 bg-white rounded-2xl shadow-xl border border-slate-200 p-2 z-50 animate-fade-in text-xs space-y-1">
                {isPrivileged && (
                  <div className="pb-1 mb-1 border-b border-slate-100">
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
                        <span>{c.name}</span>
                        {c.id === selectedCircleId && <Check className="w-4 h-4 text-teal-800" />}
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
                        className="flex-1 text-center py-1 bg-slate-100 hover:bg-slate-200 rounded-xl text-[11px] font-extrabold text-slate-800 min-h-[34px]"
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
                        className="flex-1 text-center py-1 bg-slate-100 hover:bg-slate-200 rounded-xl text-[11px] font-extrabold text-slate-800 min-h-[34px]"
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
                  className="w-full text-right px-3 py-2 rounded-xl text-rose-800 hover:bg-rose-50 font-extrabold text-xs flex items-center gap-2 cursor-pointer transition-colors min-h-[38px]"
                >
                  <LogOut className="w-4 h-4 text-rose-700" />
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

      {/* Main Navigation Tabs: «اليوم» · «الأسبوع» · «الطلاب» + «ترشيح للاختبار» */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <div className="bg-slate-200/90 p-1 rounded-2xl grid grid-cols-3 gap-1 flex-1">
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

        {/* زر ترشيح للاختبار بلون هادئ */}
        <button
          type="button"
          onClick={() => setShowNominationModal(true)}
          className="px-3.5 py-2 rounded-2xl text-xs sm:text-sm font-bold transition-all min-h-[40px] cursor-pointer flex items-center justify-center gap-1.5 bg-amber-50/90 hover:bg-amber-100/90 text-amber-900 border border-amber-200/90 shadow-2xs shrink-0 active:scale-95"
          title="ترشيح الطلاب لاختبار الأجزاء القرآنية"
        >
          <Award className="w-4 h-4 text-amber-700 shrink-0" />
          <span>ترشيح للاختبار</span>
        </button>
      </div>

      {/* Content View 1: رصد اليوم — مطوية بشكل افتراضي مع أزرار 2 · 1 · 0 */}
      {activeTab === 'daily' && (
        <div className="space-y-2.5 pb-6">
          {/* تنبيه في حال كان اليوم مغلقاً (قبل بدء الرصد، أو قادم، أو خارج أيام الحلقات) */}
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

          {/* Top Bar: زر «الكل كامل» بنفس تصميم زر «ترشيح للاختبار» */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <button
              type="button"
              onClick={handleFillAllFullScore}
              disabled={!isSelectedDateRecordable}
              className={`px-3.5 py-2 rounded-2xl text-xs sm:text-sm font-bold transition-all min-h-[40px] flex items-center justify-center gap-1.5 border shadow-2xs shrink-0 active:scale-95 ${
                allAreFull
                  ? 'bg-teal-100 hover:bg-teal-200/80 text-teal-950 border-teal-300'
                  : 'bg-teal-50/90 hover:bg-teal-100/90 text-teal-900 border-teal-200/90'
              } ${!isSelectedDateRecordable ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
              title={
                isSelectedDateRecordable
                  ? allAreFull
                    ? 'انقر مرة ثانية للتراجع عن رصد جميع الطلاب وإفراغ السجل'
                    : 'تعبئة الدرجة الكاملة (2) لكافة الطلاب — انقر مرة أخرى للتراجع'
                  : getLockedDateToastMessage(selectedDate, todayISO)
              }
            >
              <CheckCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <span>الكل كامل</span>
            </button>
          </div>


          {allCircleStudents.length >= 10 && (
            <div className="relative w-full">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث باسم الطالب..."
                className="w-full pr-9 pl-3 py-2 text-[16px] leading-snug rounded-xl border border-slate-200 bg-white focus:border-teal-600 focus:outline-hidden min-h-[42px]"
                style={{ fontFamily: 'inherit' }}
              />
            </div>
          )}

          {/* قائمة بطاقات الطلاب: مطوية بشكل افتراضي مع إمكانية طي الطالب المحدد بنقرة عليه */}
          {(() => {
            const renderStudentCard = (student: Student, idx: number) => {
              const isExpanded = expandedStudentId === student.id;
              const studentDraft = draftEvaluations[student.id];
              const recordedCount = getStudentRecordedCount(student.id);
              const isComplete = recordedCount === 5;

              return (
                <div
                  key={student.id}
                  className={`bg-white rounded-2xl border transition-all shadow-2xs overflow-hidden ${
                    isExpanded
                      ? 'border-teal-600 ring-2 ring-teal-600/10'
                      : 'border-slate-200/90 hover:border-slate-300'
                  }`}
                >
                  {/* رأس البطاقة: سطر واحد (الاسم + «اكتمل 5/5» أو «بقي N» + زر «غائب» نصي + سهم الفتح/الطي) */}
                  <div
                    onClick={() => setExpandedStudentId(isExpanded ? null : student.id)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      handleClearStudentEvaluation(student.id, student.name);
                    }}
                    className="px-3 py-2 sm:px-3.5 sm:py-2.5 flex items-center justify-between gap-2 cursor-pointer select-none bg-white hover:bg-slate-50/70 transition-colors"
                    title={isExpanded ? 'انقر لطي البطاقة (نقرتين للتراجع عن الرصد)' : 'انقر لفتح بطاقة الطالب (نقرتين للتراجع عن الرصد)'}
                  >
                    {/* Name and index */}
                    <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
                      <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-black flex items-center justify-center shrink-0 border border-slate-200 mt-0.5 sm:mt-0 tabular-nums">
                        {idx + 1}
                      </span>
                      <span className="font-extrabold text-sm sm:text-base text-slate-900 break-words leading-tight sm:leading-snug">
                        {student.name}
                      </span>
                    </div>

                    {/* Status + Quick Undo + Text Absence Button + Chevron */}
                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                      {/* الحالة المكتوبة: «اكتمل 5/5» أو «بقي N» */}
                      {isComplete ? (
                        <span className="text-[11px] font-black px-2.5 py-0.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-300 tabular-nums">
                          اكتمل 5/5 ✓
                        </span>
                      ) : recordedCount > 0 ? (
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-300 tabular-nums">
                          رُصد {recordedCount}/5
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200">
                          لم يُرصد
                        </span>
                      )}

                      {/* زر «غائب» نصياً يضبط كل البنود على 0 أو يتراجع إذا كان غائباً بالفعل */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMarkStudentAbsent(student.id, student.name);
                        }}
                        className={`px-2.5 py-1 rounded-xl text-xs font-black flex items-center gap-1 cursor-pointer transition-all active:scale-95 ${
                          studentDraft?.attendance === 'absent' && studentDraft?.memorization === 0
                            ? 'text-white bg-rose-600 hover:bg-rose-700 border border-rose-600 shadow-xs'
                            : 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                        }`}
                        title="تسجيل الطالب غائباً (أو انقر نقرتين للتراجع)"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span>غائب</span>
                      </button>

                      {/* السهم للإشارة لفتح/طي البطاقة */}
                      <div className="w-6 h-6 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600">
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 stroke-[2.5]" />
                        ) : (
                          <ChevronDown className="w-4 h-4 stroke-[2.5]" />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* محتوى البطاقة المفتوحة: خمسة أسطر للبنود، وكل سطر بثلاثة أزرار واضحة: 2   1   0 */}
                  {isExpanded && (
                    <div className="p-3 sm:p-3.5 border-t border-slate-100 bg-slate-50/40 space-y-2 animate-fade-in">
                      {CRITERIA_ROWS.map((row) => {
                        const currentVal = studentDraft ? studentDraft[row.key] : null;

                        return (
                          <div
                            key={row.key}
                            className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-200/60 last:border-b-0"
                          >
                            {/* اسم البند كاملاً */}
                            <span className="font-extrabold text-xs sm:text-sm text-slate-800 shrink-0 min-w-[60px] sm:min-w-[70px]">
                              {row.label}
                            </span>

                            {/* أزرار 2  1  0 مباشرة */}
                            <div className="grid grid-cols-3 gap-2 flex-1 max-w-[210px] sm:max-w-[240px]">
                              {/* 1. القيمة 2 */}
                              <button
                                type="button"
                                style={{ touchAction: 'manipulation' }}
                                onClick={() => handleSelectCriterionValue(student.id, row.key, row.fullVal)}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  handleDoubleClickCriterion(student.id, row.key);
                                }}
                                className={`h-[38px] rounded-xl text-sm font-black border transition-all flex items-center justify-center cursor-pointer select-none active:scale-95 ${
                                  currentVal === row.fullVal
                                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs ring-2 ring-emerald-500/30'
                                    : 'bg-slate-100 hover:bg-slate-200/80 text-slate-700 border-slate-200'
                                }`}
                                title="2 (كاملة) — انقر مرة ثانية أو نقرتين للتراجع عن الرصد"
                              >
                                2
                              </button>

                              {/* 2. القيمة 1 */}
                              <button
                                type="button"
                                style={{ touchAction: 'manipulation' }}
                                onClick={() => handleSelectCriterionValue(student.id, row.key, row.partialVal)}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  handleDoubleClickCriterion(student.id, row.key);
                                }}
                                className={`h-[38px] rounded-xl text-sm font-black border transition-all flex items-center justify-center cursor-pointer select-none active:scale-95 ${
                                  currentVal === row.partialVal
                                    ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-xs ring-2 ring-amber-400/30'
                                    : 'bg-slate-100 hover:bg-slate-200/80 text-slate-700 border-slate-200'
                                }`}
                                title="1 (جزئية) — انقر مرة ثانية أو نقرتين للتراجع عن الرصد"
                              >
                                1
                              </button>

                              {/* 3. القيمة 0 */}
                              <button
                                type="button"
                                style={{ touchAction: 'manipulation' }}
                                onClick={() => handleSelectCriterionValue(student.id, row.key, row.zeroVal)}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  handleDoubleClickCriterion(student.id, row.key);
                                }}
                                className={`h-[38px] rounded-xl text-sm font-black border transition-all flex items-center justify-center cursor-pointer select-none active:scale-95 ${
                                  currentVal === row.zeroVal
                                    ? 'bg-rose-600 text-white border-rose-600 shadow-xs ring-2 ring-rose-500/30'
                                    : 'bg-slate-100 hover:bg-slate-200/80 text-slate-700 border-slate-200'
                                }`}
                                title="0 (لا شيء) — انقر مرة ثانية أو نقرتين للتراجع عن الرصد"
                              >
                                0
                              </button>
                            </div>
                          </div>
                        );
                      })}

                      {/* شريط الإجراءات السريعة أسفل البطاقة المفتوحة */}
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/80 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => handleSetStudentAllTop(student.id, student.name)}
                            className="px-3 py-1.5 rounded-xl text-xs font-black bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-300 flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 transition-all"
                            title="تعيين الدرجة الكاملة لكافة البنود (انقر مرة ثانية للتراجع)"
                          >
                            <span>الدرجة الكاملة (2 للكل)</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleMarkStudentAbsent(student.id, student.name)}
                            className="px-3 py-1.5 rounded-xl text-xs font-black text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-300 flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 transition-all"
                            title="تسجيل غائب لجميع البنود (انقر مرة ثانية للتراجع)"
                          >
                            <UserX className="w-3.5 h-3.5" />
                            <span>تسجيل غائب (0 للكل)</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            if (circleStudents.length === 0) {
              return (
                <div className="bg-white rounded-2xl p-6 text-center border border-slate-200 text-xs text-slate-500 font-bold">
                  {searchQuery ? `لا توجد نتائج مطابقة لـ "${searchQuery}"` : 'لا يوجد طلاب مسجلون بالحلقة حالياً'}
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
                .filter((sec) => sec.students.length > 0 || !searchQuery.trim());

              return (
                <div className="space-y-2">
                  {sections.map((sec, secIdx) => {
                    const isFirst = secIdx === 0;
                    const recordedInCircle = sec.allInCircle.filter(
                      (s) => getStudentRecordedCount(s.id, draftEvaluations) > 0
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
                            <span className="font-black text-sm truncate">{sec.circle.name}</span>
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

      {/* Content View 3: قائمة الطلاب */}
      {activeTab === 'students_list' && (
        <div className="bg-white rounded-3xl p-4 border border-slate-200/90 shadow-xs space-y-3">
          {activeTeacherCircles.length > 1 ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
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
                        <span className="font-black text-xs sm:text-sm truncate">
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
              <h3 className="text-sm font-extrabold text-slate-900">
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
    </div>
  );
};
