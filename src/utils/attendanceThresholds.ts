import {
  AttendanceRecord,
  EvaluationRecord,
  Student,
} from '../types';
import { formatISODate, RECORDING_START_DATE } from './dateUtils';

/**
 * Shared attendance status thresholds & classification settings.
 * - منتظم: ≥ 85% (with >= minSessionsForClassification counted sessions)
 * - متابعة: 70% – 84%
 * - تدخل: < 70%
 * - جديد: < minSessionsForClassification counted sessions (excluded from tiers & tier counters)
 */
export const ATTENDANCE_THRESHOLDS = {
  REGULAR_MIN: 85,
  FOLLOW_UP_MIN: 70,
  CONSECUTIVE_ABSENCES_ALERT: 2,
  DEFAULT_MIN_SESSIONS: 4,
  DEFAULT_RECENT_DROPOUT_SESSIONS: 3,
  DEFAULT_FREQUENT_ABSENCE_MIN: 3,
} as const;

export type ExcusedPolicy = 'exclude' | 'present' | 'absent';

export interface AttendanceSettings {
  minSessionsForClassification: number; // default 4
  recentDropoutSessions: number; // default 3
  frequentAbsenceThreshold: number; // default 3
  excusedPolicy: ExcusedPolicy; // default 'exclude'
}

export const DEFAULT_ATTENDANCE_SETTINGS: AttendanceSettings = {
  minSessionsForClassification: ATTENDANCE_THRESHOLDS.DEFAULT_MIN_SESSIONS,
  recentDropoutSessions: ATTENDANCE_THRESHOLDS.DEFAULT_RECENT_DROPOUT_SESSIONS,
  frequentAbsenceThreshold: ATTENDANCE_THRESHOLDS.DEFAULT_FREQUENT_ABSENCE_MIN,
  excusedPolicy: 'exclude',
};

const SETTINGS_STORAGE_KEY = 'zuhaia_supervisor_attendance_settings_v1';
const settingsListeners = new Set<() => void>();

export function getAttendanceSettings(): AttendanceSettings {
  if (typeof window === 'undefined') return DEFAULT_ATTENDANCE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_ATTENDANCE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AttendanceSettings>;
    const minSessions = Number(parsed.minSessionsForClassification);
    const dropout = Number(parsed.recentDropoutSessions);
    const frequent = Number(parsed.frequentAbsenceThreshold);
    const policy: ExcusedPolicy =
      parsed.excusedPolicy === 'present' ||
      parsed.excusedPolicy === 'absent' ||
      parsed.excusedPolicy === 'exclude'
        ? parsed.excusedPolicy
        : 'exclude';

    return {
      minSessionsForClassification:
        Number.isFinite(minSessions) && minSessions >= 1 && minSessions <= 20
          ? Math.round(minSessions)
          : DEFAULT_ATTENDANCE_SETTINGS.minSessionsForClassification,
      recentDropoutSessions:
        Number.isFinite(dropout) && dropout >= 2 && dropout <= 15
          ? Math.round(dropout)
          : DEFAULT_ATTENDANCE_SETTINGS.recentDropoutSessions,
      frequentAbsenceThreshold:
        Number.isFinite(frequent) && frequent >= 1 && frequent <= 30
          ? Math.round(frequent)
          : DEFAULT_ATTENDANCE_SETTINGS.frequentAbsenceThreshold,
      excusedPolicy: policy,
    };
  } catch {
    return DEFAULT_ATTENDANCE_SETTINGS;
  }
}

export function saveAttendanceSettings(
  partial: Partial<AttendanceSettings>
): AttendanceSettings {
  const current = getAttendanceSettings();
  const next: AttendanceSettings = {
    minSessionsForClassification: Math.max(
      1,
      Math.min(
        20,
        Math.round(
          partial.minSessionsForClassification ??
            current.minSessionsForClassification
        )
      )
    ),
    recentDropoutSessions: Math.max(
      2,
      Math.min(
        15,
        Math.round(
          partial.recentDropoutSessions ?? current.recentDropoutSessions
        )
      )
    ),
    frequentAbsenceThreshold: Math.max(
      1,
      Math.min(
        30,
        Math.round(
          partial.frequentAbsenceThreshold ?? current.frequentAbsenceThreshold
        )
      )
    ),
    excusedPolicy: partial.excusedPolicy ?? current.excusedPolicy,
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  settingsListeners.forEach((cb) => cb());
  return next;
}

export function subscribeToAttendanceSettings(cb: () => void): () => void {
  settingsListeners.add(cb);
  return () => {
    settingsListeners.delete(cb);
  };
}

export type AttendanceStatusTier =
  | 'regular'
  | 'follow_up'
  | 'needs_intervention'
  | 'new';

export interface AttendanceStatusMeta {
  tier: AttendanceStatusTier;
  label: string;
  pluralLabel: string;
  rangeLabel: string;
  gaugeColor: string;
  barClass: string;
  textClass: string;
  chipClass: string;
  dotClass: string;
}

export function getAttendanceTierSummaryText(
  settings: AttendanceSettings = getAttendanceSettings()
): string {
  return `منتظم ≥ ${ATTENDANCE_THRESHOLDS.REGULAR_MIN}% · متابعة ${ATTENDANCE_THRESHOLDS.FOLLOW_UP_MIN}–${ATTENDANCE_THRESHOLDS.REGULAR_MIN - 1}% · تدخل < ${ATTENDANCE_THRESHOLDS.FOLLOW_UP_MIN}% · جديد (< ${settings.minSessionsForClassification} جلسات)`;
}

export const ATTENDANCE_TIER_SUMMARY_TEXT =
  'منتظم ≥ 85% · متابعة 70–84% · تدخل < 70% · جديد (< 4 جلسات)';

export function getAttendanceStatusTier(
  attendanceRate: number,
  countedSessions: number,
  minSessions: number = getAttendanceSettings().minSessionsForClassification
): AttendanceStatusTier {
  if (countedSessions < minSessions) return 'new';
  if (attendanceRate >= ATTENDANCE_THRESHOLDS.REGULAR_MIN) return 'regular';
  if (attendanceRate >= ATTENDANCE_THRESHOLDS.FOLLOW_UP_MIN) return 'follow_up';
  return 'needs_intervention';
}

export function getAttendanceStatusMetaByTier(
  tier: AttendanceStatusTier,
  minSessions: number = getAttendanceSettings().minSessionsForClassification
): AttendanceStatusMeta {
  switch (tier) {
    case 'regular':
      return {
        tier,
        label: 'منتظم',
        pluralLabel: 'منتظمون',
        rangeLabel: `≥ ${ATTENDANCE_THRESHOLDS.REGULAR_MIN}%`,
        gaugeColor: '#059669',
        barClass: 'bg-emerald-600',
        textClass: 'text-emerald-700',
        chipClass: 'text-emerald-800 bg-emerald-50 border-emerald-200',
        dotClass: 'bg-emerald-600',
      };
    case 'follow_up':
      return {
        tier,
        label: 'متابعة',
        pluralLabel: 'متابعة',
        rangeLabel: `${ATTENDANCE_THRESHOLDS.FOLLOW_UP_MIN}–${ATTENDANCE_THRESHOLDS.REGULAR_MIN - 1}%`,
        gaugeColor: '#d97706',
        barClass: 'bg-amber-500',
        textClass: 'text-amber-700',
        chipClass: 'text-amber-800 bg-amber-50 border-amber-200',
        dotClass: 'bg-amber-500',
      };
    case 'needs_intervention':
      return {
        tier,
        label: 'تدخل',
        pluralLabel: 'تدخل',
        rangeLabel: `< ${ATTENDANCE_THRESHOLDS.FOLLOW_UP_MIN}%`,
        gaugeColor: '#e11d48',
        barClass: 'bg-rose-600',
        textClass: 'text-rose-700',
        chipClass: 'text-rose-800 bg-rose-50 border-rose-200',
        dotClass: 'bg-rose-600',
      };
    case 'new':
    default:
      return {
        tier: 'new',
        label: 'جديد',
        pluralLabel: 'جدد',
        rangeLabel: `< ${minSessions} جلسات`,
        gaugeColor: '#94a3b8',
        barClass: 'bg-slate-300',
        textClass: 'text-slate-500',
        chipClass: 'text-slate-600 bg-slate-100 border-slate-200',
        dotClass: 'bg-slate-400',
      };
  }
}

/**
 * Backwards-compatible wrapper accepting either countedSessions (number) or boolean hasRecords.
 */
export function getAttendanceStatusMeta(
  attendanceRate: number,
  countedSessionsOrHasRecords: number | boolean,
  minSessions: number = getAttendanceSettings().minSessionsForClassification
): AttendanceStatusMeta {
  const counted =
    typeof countedSessionsOrHasRecords === 'boolean'
      ? countedSessionsOrHasRecords
        ? minSessions
        : 0
      : countedSessionsOrHasRecords;
  const tier = getAttendanceStatusTier(attendanceRate, counted, minSessions);
  return getAttendanceStatusMetaByTier(tier, minSessions);
}

export interface UnifiedStudentAttendance {
  presentDays: number;
  absentDays: number;
  excusedDays: number;
  /** Numerator used for attendanceRate (presentDays, or presentDays + excusedDays if excusedPolicy === 'present') */
  effectivePresent: number;
  /** Denominator used for attendanceRate (present + absent when excusedPolicy === 'exclude', or + excused otherwise) */
  countedSessions: number;
  /** Total recorded days including excused */
  totalRecordedDays: number;
  /** Percentage 0..100 based on effectivePresent / countedSessions */
  attendanceRate: number;
  hasRecords: boolean;
  /** Single authoritative status tier ('regular' | 'follow_up' | 'needs_intervention' | 'new') */
  tier: AttendanceStatusTier;
  statusMeta: AttendanceStatusMeta;
  /** Number of consecutive absences at the end of recorded sessions (ignoring excused days when excluded) */
  trailingConsecutiveAbsences: number;
  /** True if absent at least once within the last 7 days */
  absentThisWeek: boolean;
}

function shiftDays(baseStr: string, deltaDays: number): string {
  const d = new Date(baseStr + 'T12:00:00');
  d.setDate(d.getDate() + deltaDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export interface AttendanceRecordIndex {
  byStudent: Map<string, Map<string, 'present' | 'absent' | 'excused'>>;
}

/**
 * Pre-indexes evaluations and legacy attendance records once per render/period for O(1) lookup per student.
 */
export function buildAttendanceRecordIndex(
  evals: EvaluationRecord[],
  attendance: AttendanceRecord[],
  minDate?: string,
  maxDate?: string
): AttendanceRecordIndex {
  const byStudent = new Map<string, Map<string, 'present' | 'absent' | 'excused'>>();

  const effectiveMin =
    minDate && minDate > RECORDING_START_DATE ? minDate : RECORDING_START_DATE;

  const inRange = (dateStr?: string) => {
    if (!dateStr) return false;
    const d = dateStr.split('T')[0];
    if (d < effectiveMin) return false;
    if (maxDate && d > maxDate) return false;
    return true;
  };

  for (let i = 0; i < evals.length; i++) {
    const e = evals[i];
    if (!e || !e.studentId || !inRange(e.date)) continue;
    const dateKey = e.date.split('T')[0];
    const att = e.attendance;
    const attPts =
      typeof e.attendancePoints === 'number' ? e.attendancePoints : undefined;
    const rawAtt = att as unknown;

    const isPresent =
      att === 'early' ||
      att === 'late' ||
      attPts === 2 ||
      attPts === 1 ||
      rawAtt === 2 ||
      rawAtt === 1 ||
      rawAtt === '2' ||
      rawAtt === '1';
    const isAbsent =
      att === 'absent' || attPts === 0 || rawAtt === 0 || rawAtt === '0';
    const isExcused = rawAtt === 'excused';

    if (!isPresent && !isAbsent && !isExcused) continue;

    let studentDates = byStudent.get(e.studentId);
    if (!studentDates) {
      studentDates = new Map();
      byStudent.set(e.studentId, studentDates);
    }
    studentDates.set(
      dateKey,
      isPresent ? 'present' : isExcused ? 'excused' : 'absent'
    );
  }

  for (let i = 0; i < attendance.length; i++) {
    const a = attendance[i];
    if (!a || !a.studentId || !inRange(a.date)) continue;
    const dateKey = a.date.split('T')[0];
    let studentDates = byStudent.get(a.studentId);
    if (!studentDates) {
      studentDates = new Map();
      byStudent.set(a.studentId, studentDates);
    }
    if (!studentDates.has(dateKey)) {
      studentDates.set(dateKey, a.status);
    }
  }

  return { byStudent };
}

/**
 * Single authoritative function computing attendance rate, tier, excused count,
 * recent trailing absences, and weekly absence flag for a student.
 * Used uniformly across Ranking, Statistics, Student Profile, and Circle Cards.
 */
export function computeUnifiedStudentAttendance(
  studentId: string,
  index: AttendanceRecordIndex,
  options?: {
    settings?: AttendanceSettings;
    todayStr?: string;
    /** Optional full-history index so "منقطع مؤخراً" & "غاب هذا الأسبوع" always reflect real recent sessions */
    fullHistoryIndex?: AttendanceRecordIndex;
  }
): UnifiedStudentAttendance {
  const settings = options?.settings ?? getAttendanceSettings();
  const todayStr = options?.todayStr ?? formatISODate(new Date());
  const weekStartStr = shiftDays(todayStr, -6);

  const dateMap = index.byStudent.get(studentId);
  let presentDays = 0;
  let absentDays = 0;
  let excusedDays = 0;

  if (dateMap) {
    dateMap.forEach((status) => {
      if (status === 'present') presentDays++;
      else if (status === 'absent') absentDays++;
      else if (status === 'excused') excusedDays++;
    });
  }

  let effectivePresent = presentDays;
  let countedSessions = presentDays + absentDays;

  if (settings.excusedPolicy === 'present') {
    effectivePresent = presentDays + excusedDays;
    countedSessions = presentDays + absentDays + excusedDays;
  } else if (settings.excusedPolicy === 'absent') {
    effectivePresent = presentDays;
    countedSessions = presentDays + absentDays + excusedDays;
  }

  const totalRecordedDays = presentDays + absentDays + excusedDays;
  const hasRecords = countedSessions > 0;
  const attendanceRate = hasRecords
    ? Math.round((effectivePresent / countedSessions) * 100)
    : 0;

  const tier = getAttendanceStatusTier(
    attendanceRate,
    countedSessions,
    settings.minSessionsForClassification
  );
  const statusMeta = getAttendanceStatusMetaByTier(
    tier,
    settings.minSessionsForClassification
  );

  // Trailing consecutive absences & weekly absence check (use fullHistoryIndex if provided so period filters don't hide recent dropouts)
  const recentMap = (options?.fullHistoryIndex ?? index).byStudent.get(studentId);
  let trailingConsecutiveAbsences = 0;
  let absentThisWeek = false;

  if (recentMap && recentMap.size > 0) {
    const sortedEntries = Array.from(recentMap.entries()).sort((a, b) =>
      b[0].localeCompare(a[0])
    );

    for (let i = 0; i < sortedEntries.length; i++) {
      const [dateKey, st] = sortedEntries[i];
      if (st === 'absent' && dateKey >= weekStartStr && dateKey <= todayStr) {
        absentThisWeek = true;
      }
    }

    for (let i = 0; i < sortedEntries.length; i++) {
      const st = sortedEntries[i][1];
      if (st === 'excused' && settings.excusedPolicy === 'exclude') {
        continue;
      }
      if (st === 'absent' || (st === 'excused' && settings.excusedPolicy === 'absent')) {
        trailingConsecutiveAbsences++;
      } else {
        break;
      }
    }
  }

  return {
    presentDays,
    absentDays,
    excusedDays,
    effectivePresent,
    countedSessions,
    totalRecordedDays,
    attendanceRate,
    hasRecords,
    tier,
    statusMeta,
    trailingConsecutiveAbsences,
    absentThisWeek,
  };
}

/**
 * Single authoritative function computing attendance metrics & tier for a circle
 * using the exact same formula and thresholds as students.
 */
export function computeCircleAttendanceMetrics(
  circleStudents: Student[],
  studentMetricsMap: Map<string, UnifiedStudentAttendance>,
  settings: AttendanceSettings = getAttendanceSettings()
): {
  presentSum: number;
  countedSessionsSum: number;
  excusedSum: number;
  recordedStudentsCount: number;
  classifiedStudentsCount: number;
  attendanceRate: number;
  hasRecords: boolean;
  tier: AttendanceStatusTier;
  statusMeta: AttendanceStatusMeta;
  regularCount: number;
  followUpCount: number;
  interventionCount: number;
  newCount: number;
} {
  let presentSum = 0;
  let countedSessionsSum = 0;
  let excusedSum = 0;
  let recordedStudentsCount = 0;
  let classifiedStudentsCount = 0;
  let regularCount = 0;
  let followUpCount = 0;
  let interventionCount = 0;
  let newCount = 0;

  circleStudents.forEach((s) => {
    const m = studentMetricsMap.get(s.id);
    if (!m) {
      newCount++;
      return;
    }
    presentSum += m.effectivePresent;
    countedSessionsSum += m.countedSessions;
    excusedSum += m.excusedDays;
    if (m.hasRecords) recordedStudentsCount++;
    if (m.tier === 'regular') {
      regularCount++;
      classifiedStudentsCount++;
    } else if (m.tier === 'follow_up') {
      followUpCount++;
      classifiedStudentsCount++;
    } else if (m.tier === 'needs_intervention') {
      interventionCount++;
      classifiedStudentsCount++;
    } else {
      newCount++;
    }
  });

  const hasRecords = countedSessionsSum > 0;
  const attendanceRate = hasRecords
    ? Math.round((presentSum / countedSessionsSum) * 100)
    : 0;
  const tier = getAttendanceStatusTier(
    attendanceRate,
    hasRecords ? Math.max(settings.minSessionsForClassification, countedSessionsSum) : 0,
    settings.minSessionsForClassification
  );
  const statusMeta = getAttendanceStatusMetaByTier(
    hasRecords ? tier : 'new',
    settings.minSessionsForClassification
  );

  return {
    presentSum,
    countedSessionsSum,
    excusedSum,
    recordedStudentsCount,
    classifiedStudentsCount,
    attendanceRate,
    hasRecords,
    tier: hasRecords ? tier : 'new',
    statusMeta,
    regularCount,
    followUpCount,
    interventionCount,
    newCount,
  };
}

/**
 * Convenience range helper delegating to the unified engine.
 */
export function computeAttendanceStatsInRange(
  studentId: string,
  evals: EvaluationRecord[],
  attendance: AttendanceRecord[],
  minDate?: string,
  maxDate?: string,
  settings: AttendanceSettings = getAttendanceSettings()
): UnifiedStudentAttendance {
  const idx = buildAttendanceRecordIndex(evals, attendance, minDate, maxDate);
  return computeUnifiedStudentAttendance(studentId, idx, { settings });
}

export function isStudentNeedsFollowUpCombined(
  metrics: Pick<UnifiedStudentAttendance, 'tier'>
): boolean {
  return (
    metrics.tier === 'follow_up' || metrics.tier === 'needs_intervention'
  );
}

interface ArabicNounForms {
  zero: string;
  one: string;
  two: string;
  few: string; // 3..10
  many: string; // 11..99
  hundred: string; // 100, 101, 102, 200...
}

function formatArabicCountedNoun(count: number, forms: ArabicNounForms): string {
  const n = Math.max(0, Math.round(count));
  if (n === 0) return `0 ${forms.zero}`;
  if (n === 1) return `1 ${forms.one}`;
  if (n === 2) return forms.two;

  const rem100 = n % 100;
  if (rem100 >= 3 && rem100 <= 10) return `${n} ${forms.few}`;
  if (rem100 >= 11 && rem100 <= 99) return `${n} ${forms.many}`;
  return `${n} ${forms.hundred}`;
}

export function formatArabicStudents(count: number): string {
  return formatArabicCountedNoun(count, {
    zero: 'طلاب',
    one: 'طالب',
    two: 'طالبان',
    few: 'طلاب',
    many: 'طالباً',
    hundred: 'طالب',
  });
}

export function formatArabicPoints(count: number): string {
  return formatArabicCountedNoun(count, {
    zero: 'نقاط',
    one: 'نقطة',
    two: 'نقطتان',
    few: 'نقاط',
    many: 'نقطة',
    hundred: 'نقطة',
  });
}

export function formatArabicCircles(count: number): string {
  return formatArabicCountedNoun(count, {
    zero: 'حلقات',
    one: 'حلقة',
    two: 'حلقتان',
    few: 'حلقات',
    many: 'حلقة',
    hundred: 'حلقة',
  });
}

export function formatArabicSessions(count: number): string {
  return formatArabicCountedNoun(count, {
    zero: 'جلسات',
    one: 'جلسة',
    two: 'جلستان',
    few: 'جلسات',
    many: 'جلسة',
    hundred: 'جلسة',
  });
}
