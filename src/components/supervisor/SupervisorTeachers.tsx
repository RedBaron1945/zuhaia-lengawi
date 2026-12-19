import React, { useEffect, useMemo, useState } from 'react';
import { Student, Circle, Teacher } from '../../types';
import { repository } from '../../services/storageService';
import {
  ChevronRight,
  ChevronLeft,
  Search,
  X,
  Check,
  Clock,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  PhoneCall,
  CalendarDays,
  Users,
  Loader2,
} from 'lucide-react';
import {
  formatGregorianArabicDate,
  formatISODate,
  getCircleDaysOfWeek,
  getLatestOpenCircleDate,
  getRecordingDateLockReason,
  getSundayOfWeek,
  parseISODate,
  RECORDING_START_DATE,
  shiftWeek,
  WeekDayInfo,
} from '../../utils/dateUtils';
import { formatArabicStudents } from '../../utils/attendanceThresholds';

interface SupervisorTeachersProps {
  students: Student[];
  dataVersion?: number;
  onNavigateToCircle?: (circleId: string) => void;
}

type TeacherStatusFilter = 'all' | 'complete' | 'partial' | 'not_started';
type TeacherSortBy = 'lowest' | 'highest' | 'name';

interface DayProgress {
  day: WeekDayInfo;
  lockReason: ReturnType<typeof getRecordingDateLockReason>;
  recordedCount: number;
  expectedCount: number;
  unrecordedStudents: Student[];
  status: 'complete' | 'partial' | 'missing' | 'future' | 'locked' | 'no_students';
}

interface TeacherWeeklySummary {
  id: string;
  name: string;
  phone?: string;
  circles: Circle[];
  activeStudents: Student[];
  recordedTotal: number; // M
  expectedTotal: number; // Y
  completionPct: number;
  openDaysCount: number;
  completedDaysCount: number;
  days: DayProgress[];
  status: 'complete' | 'partial' | 'not_started' | 'no_due';
  lastRecordedDate: string | null;
}

export const SupervisorTeachers: React.FC<SupervisorTeachersProps> = ({
  students,
  dataVersion = 0,
  onNavigateToCircle,
}) => {
  const todayStr = useMemo(() => formatISODate(new Date()), []);
  const latestOpenDate = useMemo(
    () => getLatestOpenCircleDate(todayStr),
    [todayStr]
  );
  const currentWeekSunday = useMemo(
    () => getSundayOfWeek(parseISODate(latestOpenDate)),
    [latestOpenDate]
  );
  const minWeekSunday = useMemo(
    () => getSundayOfWeek(parseISODate(RECORDING_START_DATE)),
    []
  );

  const [weekStart, setWeekStart] = useState<Date>(() => currentWeekSunday);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TeacherStatusFilter>('all');
  const [sortBy, setSortBy] = useState<TeacherSortBy>('lowest');
  const [expandedTeacherId, setExpandedTeacherId] = useState<string | null>(null);
  const [selectedDayByTeacher, setSelectedDayByTeacher] = useState<
    Record<string, string>
  >({});
  const [isLoadingOlderWeek, setIsLoadingOlderWeek] = useState(false);

  const circles = useMemo(() => repository.getCircles(), [dataVersion]);
  const teachers = useMemo(() => repository.getTeachers(), [dataVersion]);
  const evaluations = useMemo(
    () => repository.getEvaluationsHistory(),
    [dataVersion]
  );
  const attendanceRecords = useMemo(
    () => repository.getAttendanceHistory(),
    [dataVersion]
  );

  const activeStudents = useMemo(
    () => students.filter((s) => s.active),
    [students]
  );

  const weekDays = useMemo(() => getCircleDaysOfWeek(weekStart), [weekStart]);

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
  const weekRangeLabel = useMemo(() => {
    if (!weekDays || weekDays.length === 0) return '';
    const first = parseISODate(weekDays[0].date);
    const last = parseISODate(weekDays[weekDays.length - 1].date);
    const monthFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'long' });
    const firstMonth = monthFmt.format(first);
    const lastMonth = monthFmt.format(last);
    if (
      first.getFullYear() === last.getFullYear() &&
      first.getMonth() === last.getMonth()
    ) {
      return `${first.getDate()} – ${last.getDate()} ${firstMonth} ${first.getFullYear()}`;
    }
    if (first.getFullYear() === last.getFullYear()) {
      return `${first.getDate()} ${firstMonth} – ${last.getDate()} ${lastMonth} ${first.getFullYear()}`;
    }
    return `${first.getDate()} ${firstMonth} ${first.getFullYear()} – ${last.getDate()} ${lastMonth} ${last.getFullYear()}`;
  }, [weekDays]);

  const isCurrentWeek =
    formatISODate(weekStart) === formatISODate(currentWeekSunday);
  const canGoPrev =
    formatISODate(shiftWeek(weekStart, -1)) >= formatISODate(minWeekSunday);
  const canGoNext =
    formatISODate(shiftWeek(weekStart, 1)) <= formatISODate(currentWeekSunday);

  // Build O(1) lookup set of recorded (studentId__YYYY-MM-DD) within the selected week
  const recordedKeySet = useMemo(() => {
    const startISO = weekDays[0]?.date || '';
    const endISO = weekDays[weekDays.length - 1]?.date || '';
    const set = new Set<string>();

    for (let i = 0; i < evaluations.length; i++) {
      const e = evaluations[i];
      if (!e || !e.studentId || !e.date) continue;
      const d = e.date.split('T')[0];
      if (d < startISO || d > endISO) continue;
      set.add(`${e.studentId}__${d}`);
    }

    for (let i = 0; i < attendanceRecords.length; i++) {
      const a = attendanceRecords[i];
      if (!a || !a.studentId || !a.date) continue;
      const d = a.date.split('T')[0];
      if (d < startISO || d > endISO) continue;
      set.add(`${a.studentId}__${d}`);
    }

    return set;
  }, [evaluations, attendanceRecords, weekDays]);

  // Compute weekly recording summary for every teacher (merging Teacher records & Circle assignments cleanly)
  const teacherSummaries = useMemo((): TeacherWeeklySummary[] => {
    // Group circles by teacherId (or fallback key by teacherName/circleId)
    const teacherById = new Map<string, Teacher>();
    teachers.forEach((t) => teacherById.set(t.id, t));

    const circlesByTeacherKey = new Map<
      string,
      { id: string; name: string; phone?: string; circles: Circle[] }
    >();

    // Seed from registered active teachers
    teachers
      .filter((t) => t.active)
      .forEach((t) => {
        circlesByTeacherKey.set(t.id, {
          id: t.id,
          name: t.name,
          phone: t.phone,
          circles: [],
        });
      });

    // Attach circles to their respective teachers
    circles.forEach((c) => {
      const matchedByCircleList = teachers.find(
        (t) =>
          t.id === c.teacherId ||
          (Array.isArray(t.circleIds) && t.circleIds.includes(c.id))
      );
      const key = matchedByCircleList?.id || c.teacherId || `circle_${c.id}`;
      const existing = circlesByTeacherKey.get(key);
      if (existing) {
        if (!existing.circles.some((x) => x.id === c.id)) {
          existing.circles.push(c);
        }
      } else {
        const regTeacher = teacherById.get(key);
        circlesByTeacherKey.set(key, {
          id: key,
          name: regTeacher?.name || c.teacherName || c.name,
          phone: regTeacher?.phone,
          circles: [c],
        });
      }
    });

    const summaries: TeacherWeeklySummary[] = [];

    circlesByTeacherKey.forEach((entry) => {
      // Skip teachers with no assigned circles at all
      if (entry.circles.length === 0) return;

      const circleIds = new Set(entry.circles.map((c) => c.id));
      const tStudents = activeStudents.filter((s) => circleIds.has(s.circleId));
      const studentCount = tStudents.length;

      let recordedTotal = 0;
      let expectedTotal = 0;
      let openDaysCount = 0;
      let completedDaysCount = 0;
      let lastRecordedDate: string | null = null;

      const days: DayProgress[] = weekDays.map((day) => {
        const lockReason = getRecordingDateLockReason(day.date, todayStr);
        const unrecordedStudents: Student[] = [];
        let recordedCount = 0;

        if (lockReason === 'open' || lockReason === 'before_start') {
          tStudents.forEach((s) => {
            if (recordedKeySet.has(`${s.id}__${day.date}`)) {
              recordedCount++;
            } else {
              unrecordedStudents.push(s);
            }
          });
        }

        if (recordedCount > 0) {
          lastRecordedDate = day.date;
        }

        if (lockReason === 'open') {
          openDaysCount++;
          recordedTotal += recordedCount;
          expectedTotal += studentCount;
          if (studentCount > 0 && recordedCount >= studentCount) {
            completedDaysCount++;
          }
        }

        let status: DayProgress['status'];
        if (lockReason === 'future') status = 'future';
        else if (lockReason === 'before_start' || lockReason === 'not_circle_day')
          status = 'locked';
        else if (studentCount === 0) status = 'no_students';
        else if (recordedCount >= studentCount) status = 'complete';
        else if (recordedCount > 0) status = 'partial';
        else status = 'missing';

        return {
          day,
          lockReason,
          recordedCount,
          expectedCount: studentCount,
          unrecordedStudents,
          status,
        };
      });

      const completionPct =
        expectedTotal > 0
          ? Math.round((recordedTotal / expectedTotal) * 100)
          : 0;

      let status: TeacherWeeklySummary['status'];
      if (expectedTotal === 0) status = 'no_due';
      else if (recordedTotal >= expectedTotal) status = 'complete';
      else if (recordedTotal > 0) status = 'partial';
      else status = 'not_started';

      summaries.push({
        id: entry.id,
        name: entry.name,
        phone: entry.phone,
        circles: entry.circles,
        activeStudents: tStudents,
        recordedTotal,
        expectedTotal,
        completionPct,
        openDaysCount,
        completedDaysCount,
        days,
        status,
        lastRecordedDate,
      });
    });

    return summaries;
  }, [teachers, circles, activeStudents, weekDays, todayStr, recordedKeySet]);

  // Complex-wide weekly summary totals
  const complexWeeklyStats = useMemo(() => {
    let recordedTotal = 0;
    let expectedTotal = 0;
    let completeCount = 0;
    let partialCount = 0;
    let notStartedCount = 0;

    teacherSummaries.forEach((t) => {
      recordedTotal += t.recordedTotal;
      expectedTotal += t.expectedTotal;
      if (t.status === 'complete') completeCount++;
      else if (t.status === 'partial') partialCount++;
      else if (t.status === 'not_started') notStartedCount++;
    });

    const pct =
      expectedTotal > 0 ? Math.round((recordedTotal / expectedTotal) * 100) : 0;

    return {
      recordedTotal,
      expectedTotal,
      pct,
      completeCount,
      partialCount,
      notStartedCount,
      totalTeachers: teacherSummaries.length,
    };
  }, [teacherSummaries]);

  // Filtered and sorted teacher list
  const displayedTeachers = useMemo(() => {
    const q = search.trim();
    const filtered = teacherSummaries.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (q) {
        const matchesName = t.name.includes(q);
        const matchesCircle = t.circles.some((c) => c.name.includes(q));
        if (!matchesName && !matchesCircle) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'name') {
        return a.name.localeCompare(b.name, 'ar');
      }
      if (sortBy === 'highest') {
        if (b.completionPct !== a.completionPct) {
          return b.completionPct - a.completionPct;
        }
        if (b.recordedTotal !== a.recordedTotal) {
          return b.recordedTotal - a.recordedTotal;
        }
        return a.name.localeCompare(b.name, 'ar');
      }
      // lowest first (default — surfaces unrecorded / incomplete teachers immediately)
      if (a.completionPct !== b.completionPct) {
        return a.completionPct - b.completionPct;
      }
      const remA = a.expectedTotal - a.recordedTotal;
      const remB = b.expectedTotal - b.recordedTotal;
      if (remB !== remA) return remB - remA;
      return a.name.localeCompare(b.name, 'ar');
    });
  }, [teacherSummaries, statusFilter, search, sortBy]);

  const cycleSort = () => {
    setSortBy((prev) =>
      prev === 'lowest' ? 'highest' : prev === 'highest' ? 'name' : 'lowest'
    );
  };

  const sortLabel =
    sortBy === 'lowest'
      ? 'الأقل إنجازاً'
      : sortBy === 'highest'
      ? 'الأعلى إنجازاً'
      : 'الاسم';

  const getStatusDisplay = (status: TeacherWeeklySummary['status']) => {
    switch (status) {
      case 'complete':
        return {
          label: 'مكتمل',
          textClass: 'text-emerald-700',
          barClass: 'bg-emerald-600',
          dotClass: 'bg-emerald-600',
        };
      case 'partial':
        return {
          label: 'ناقص',
          textClass: 'text-amber-700',
          barClass: 'bg-amber-500',
          dotClass: 'bg-amber-500',
        };
      case 'not_started':
        return {
          label: 'لم يرصد',
          textClass: 'text-rose-700',
          barClass: 'bg-rose-500',
          dotClass: 'bg-rose-600',
        };
      default:
        return {
          label: 'بلا رصد مطلوب',
          textClass: 'text-slate-400',
          barClass: 'bg-slate-300',
          dotClass: 'bg-slate-400',
        };
    }
  };

  const handleToggleExpand = (teacher: TeacherWeeklySummary) => {
    if (expandedTeacherId === teacher.id) {
      setExpandedTeacherId(null);
      return;
    }
    setExpandedTeacherId(teacher.id);
    // Auto-select the first open incomplete day (or latest open day) for quick inspection
    if (!selectedDayByTeacher[teacher.id]) {
      const firstIncomplete = teacher.days.find(
        (d) => d.status === 'missing' || d.status === 'partial'
      );
      const lastOpen = [...teacher.days]
        .reverse()
        .find((d) => d.lockReason === 'open');
      const targetDate = firstIncomplete?.day.date || lastOpen?.day.date;
      if (targetDate) {
        setSelectedDayByTeacher((prev) => ({
          ...prev,
          [teacher.id]: targetDate,
        }));
      }
    }
  };

  return (
    <div className="space-y-3.5 pb-10 select-text">
      {/* 1. Week Navigation Bar */}
      <div className="bg-white rounded-2xl p-2.5 sm:p-3 border border-slate-200/90 shadow-2xs flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => canGoPrev && setWeekStart((prev) => shiftWeek(prev, -1))}
          disabled={!canGoPrev}
          aria-label="الأسبوع السابق"
          className={`min-w-[44px] min-h-[40px] px-2.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors ${
            canGoPrev
              ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 cursor-pointer'
              : 'bg-slate-50/50 border-slate-100 text-slate-300 cursor-not-allowed'
          }`}
        >
          <ChevronRight className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">السابق</span>
        </button>

        <div className="text-center min-w-0 flex-1">
          <div className="flex items-center justify-center gap-1.5 text-xs sm:text-sm font-black text-slate-900 truncate">
            <CalendarDays className="w-4 h-4 text-teal-700 shrink-0" />
            <span className="truncate tabular-nums">{weekRangeLabel}</span>
          </div>
          <div className="flex items-center justify-center gap-2 mt-0.5 text-[11px] font-semibold text-slate-500">
            {isLoadingOlderWeek ? (
              <span className="inline-flex items-center gap-1 text-teal-700 font-bold">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>جارٍ التحميل...</span>
              </span>
            ) : (
              <span>{isCurrentWeek ? 'الأسبوع الحالي' : 'أسبوع سابق'}</span>
            )}
            {!isCurrentWeek && (
              <>
                <span className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => setWeekStart(currentWeekSunday)}
                  className="text-teal-700 hover:text-teal-800 font-extrabold cursor-pointer"
                >
                  العودة للحالي
                </button>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => canGoNext && setWeekStart((prev) => shiftWeek(prev, 1))}
          disabled={!canGoNext}
          aria-label="الأسبوع التالي"
          className={`min-w-[44px] min-h-[40px] px-2.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors ${
            canGoNext
              ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 cursor-pointer'
              : 'bg-slate-50/50 border-slate-100 text-slate-300 cursor-not-allowed'
          }`}
        >
          <span className="hidden sm:inline">التالي</span>
          <ChevronLeft className="w-4 h-4 shrink-0" />
        </button>
      </div>

      {/* 2. Weekly Complex Recording Summary Card */}
      <section className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xs font-extrabold text-slate-500">
              تقدم الرصد الأسبوعي للمجمع
            </h2>
            <div className="flex items-baseline gap-2.5 mt-1 tabular-nums">
              <span className="text-3xl font-black text-slate-900 tracking-tight">
                {complexWeeklyStats.expectedTotal > 0
                  ? `${complexWeeklyStats.pct}%`
                  : '—'}
              </span>
              <span className="text-xs sm:text-sm font-extrabold text-teal-800">
                تم رصد {complexWeeklyStats.recordedTotal} من{' '}
                {complexWeeklyStats.expectedTotal}
              </span>
            </div>
          </div>

          <span className="text-[11px] font-bold text-slate-500 tabular-nums shrink-0 mt-0.5">
            {complexWeeklyStats.totalTeachers} معلم
          </span>
        </div>

        {/* Single Calm Progress Bar */}
        <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              complexWeeklyStats.pct >= 100
                ? 'bg-emerald-600'
                : complexWeeklyStats.pct > 0
                ? 'bg-teal-600'
                : 'bg-slate-300'
            }`}
            style={{
              width: `${Math.max(
                complexWeeklyStats.recordedTotal > 0 ? 3 : 0,
                Math.min(100, complexWeeklyStats.pct)
              )}%`,
            }}
          />
        </div>

        {/* Clean Unboxed Status Breakdown */}
        <div className="flex items-center flex-wrap gap-x-2.5 gap-y-1 text-xs font-bold tabular-nums pt-0.5">
          <span className="text-emerald-700">
            مكتمل {complexWeeklyStats.completeCount}
          </span>
          <span className="text-slate-300">·</span>
          <span className="text-amber-700">
            ناقص {complexWeeklyStats.partialCount}
          </span>
          <span className="text-slate-300">·</span>
          <span className="text-rose-700">
            لم يرصد {complexWeeklyStats.notStartedCount}
          </span>
        </div>
      </section>

      {/* 3. Filter & Sort Bar */}
      <div className="bg-white rounded-2xl p-3 border border-slate-200/90 shadow-2xs space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم المعلم أو الحلقة..."
              className="w-full pr-9 pl-8 py-1.5 text-xs sm:text-[13px] rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-hidden focus:border-teal-600 min-h-[40px] placeholder:text-slate-400 font-medium"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="مسح البحث"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={cycleSort}
            className="min-h-[40px] px-3 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>{sortLabel}</span>
          </button>
        </div>

        {/* Non-Overlapping Status Filter Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {(
            [
              {
                id: 'all' as TeacherStatusFilter,
                label: 'الكل',
                count: complexWeeklyStats.totalTeachers,
                activeClass: 'bg-teal-700 text-white border-teal-800',
              },
              {
                id: 'not_started' as TeacherStatusFilter,
                label: 'لم يرصد',
                count: complexWeeklyStats.notStartedCount,
                activeClass: 'bg-rose-600 text-white border-rose-700',
              },
              {
                id: 'partial' as TeacherStatusFilter,
                label: 'ناقص',
                count: complexWeeklyStats.partialCount,
                activeClass: 'bg-amber-600 text-white border-amber-700',
              },
              {
                id: 'complete' as TeacherStatusFilter,
                label: 'مكتمل',
                count: complexWeeklyStats.completeCount,
                activeClass: 'bg-emerald-700 text-white border-emerald-800',
              },
            ] as const
          ).map((chip) => {
            const active = statusFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setStatusFilter(chip.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-bold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? `${chip.activeClass} shadow-2xs`
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>{chip.label}</span>
                <span
                  className={`tabular-nums text-[10.5px] font-black ${
                    active ? 'text-white/80' : 'text-slate-400'
                  }`}
                >
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Teachers Weekly Progress Cards */}
      {displayedTeachers.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 space-y-2">
          <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
            <Users className="w-5 h-5" />
          </div>
          <p className="text-sm font-black text-slate-800">
            لا يوجد معلمون مطابقون للتصفية الحالية
          </p>
          {(search.trim() || statusFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
              }}
              className="mt-1 inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold cursor-pointer"
            >
              مسح التصفية
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {displayedTeachers.map((teacher) => {
            const statusDisplay = getStatusDisplay(teacher.status);
            const isExpanded = expandedTeacherId === teacher.id;
            const circleNames = teacher.circles.map((c) => c.name).join(' · ');
            const selectedDayDate = selectedDayByTeacher[teacher.id];
            const activeDayObj =
              teacher.days.find((d) => d.day.date === selectedDayDate) ||
              teacher.days.find((d) => d.lockReason === 'open');

            return (
              <div
                key={teacher.id}
                className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden transition-colors"
              >
                <div className="p-3.5 sm:p-4 space-y-3">
                  {/* Top Row: Teacher Name + Circle Meta | Completion % + Status Label */}
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => handleToggleExpand(teacher)}
                      className="text-right min-w-0 flex-1 cursor-pointer group"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <h3 className="text-sm font-black text-slate-900 group-hover:text-teal-800 truncate transition-colors">
                          {teacher.name}
                        </h3>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11.5px] font-medium text-slate-500 truncate mt-0.5 tabular-nums">
                        {circleNames} ·{' '}
                        {formatArabicStudents(teacher.activeStudents.length)}
                      </p>
                    </button>

                    <div className="text-left shrink-0 tabular-nums">
                      <div className="flex items-center justify-end gap-1.5">
                        <span
                          className={`text-sm font-black ${statusDisplay.textClass}`}
                        >
                          {teacher.expectedTotal > 0
                            ? `${teacher.completionPct}%`
                            : '—'}
                        </span>
                      </div>
                      <span
                        className={`text-[11px] font-bold block ${statusDisplay.textClass}`}
                      >
                        {statusDisplay.label}
                      </span>
                    </div>
                  </div>

                  {/* Middle Row: Explicit «تم رصد M من Y» + Progress Bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                      <span className="font-extrabold text-slate-800">
                        تم رصد{' '}
                        <strong className={statusDisplay.textClass}>
                          {teacher.recordedTotal}
                        </strong>{' '}
                        من <strong>{teacher.expectedTotal}</strong>
                      </span>
                      {teacher.openDaysCount > 0 && (
                        <span className="text-[11px] font-semibold text-slate-500">
                          {teacher.completedDaysCount} من {teacher.openDaysCount}{' '}
                          أيام مكتملة
                        </span>
                      )}
                    </div>

                    <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${statusDisplay.barClass}`}
                        style={{
                          width: `${Math.max(
                            teacher.recordedTotal > 0 ? 3 : 0,
                            Math.min(100, teacher.completionPct)
                          )}%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Bottom Row: 4-Day Weekly Strip (الأحد - الأربعاء) */}
                  <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                    {teacher.days.map((dInfo) => {
                      const isDaySelected =
                        isExpanded && activeDayObj?.day.date === dInfo.day.date;
                      const isClickable = dInfo.lockReason === 'open';

                      let cardStyle =
                        'bg-slate-50/80 border-slate-200/70 text-slate-400';
                      if (dInfo.status === 'complete') {
                        cardStyle =
                          'bg-emerald-50/70 border-emerald-200/90 text-emerald-900';
                      } else if (dInfo.status === 'partial') {
                        cardStyle =
                          'bg-amber-50/80 border-amber-200/90 text-amber-900';
                      } else if (dInfo.status === 'missing') {
                        cardStyle =
                          'bg-rose-50/70 border-rose-200/90 text-rose-900';
                      }

                      return (
                        <button
                          key={dInfo.day.date}
                          type="button"
                          disabled={!isClickable}
                          onClick={() => {
                            if (!isClickable) return;
                            setExpandedTeacherId(teacher.id);
                            setSelectedDayByTeacher((prev) => ({
                              ...prev,
                              [teacher.id]: dInfo.day.date,
                            }));
                          }}
                          className={`rounded-xl px-1.5 py-2 border text-center transition-all flex flex-col items-center justify-center gap-0.5 min-h-[54px] ${cardStyle} ${
                            isClickable
                              ? 'cursor-pointer hover:brightness-95'
                              : 'cursor-default opacity-75'
                          } ${
                            isDaySelected ? 'ring-2 ring-teal-600 ring-offset-1' : ''
                          }`}
                        >
                          <span className="text-[10.5px] font-extrabold leading-tight">
                            {dInfo.day.dayName}
                          </span>
                          <span className="text-[9.5px] font-semibold opacity-75 tabular-nums leading-tight">
                            {(() => {
                              const d = parseISODate(dInfo.day.date);
                              return `${d.getDate()}/${d.getMonth() + 1}`;
                            })()}
                          </span>
                          <span className="text-[11px] font-black tabular-nums leading-tight flex items-center gap-0.5">
                            {dInfo.status === 'future' ? (
                              <span className="text-[10px] font-semibold">قادم</span>
                            ) : dInfo.status === 'locked' ? (
                              <span className="text-[10px] font-semibold">—</span>
                            ) : dInfo.status === 'complete' ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-700 shrink-0" />
                                <span>
                                  {dInfo.recordedCount}/{dInfo.expectedCount}
                                </span>
                              </>
                            ) : dInfo.status === 'partial' ? (
                              <>
                                <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                                <span>
                                  {dInfo.recordedCount}/{dInfo.expectedCount}
                                </span>
                              </>
                            ) : (
                              <>
                                <AlertTriangle className="w-3 h-3 text-rose-600 shrink-0" />
                                <span>
                                  {dInfo.recordedCount}/{dInfo.expectedCount}
                                </span>
                              </>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Expanded Daily Detail Drawer */}
                {isExpanded && activeDayObj && (
                  <div className="bg-slate-50/90 border-t border-slate-200/80 px-3.5 sm:px-4 py-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-extrabold text-slate-800 tabular-nums">
                        {activeDayObj.day.dayName} ·{' '}
                        {formatGregorianArabicDate(activeDayObj.day.date)}
                      </span>
                      <span className="font-bold text-slate-600 tabular-nums">
                        تم رصد {activeDayObj.recordedCount} من{' '}
                        {activeDayObj.expectedCount}
                      </span>
                    </div>

                    {activeDayObj.unrecordedStudents.length === 0 ? (
                      <p className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                        <Check className="w-4 h-4 shrink-0" />
                        <span>اكتمل رصد جميع طلاب الحلقة في هذا اليوم.</span>
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-bold text-rose-700 tabular-nums">
                          الطلاب غير المرصودين ({activeDayObj.unrecordedStudents.length}
                          ):
                        </p>
                        <div className="text-xs font-semibold text-slate-700 leading-relaxed">
                          {activeDayObj.unrecordedStudents
                            .map((s) => s.name)
                            .join(' · ')}
                        </div>
                      </div>
                    )}

                    {/* Quick Supervisor Actions */}
                    <div className="pt-2 border-t border-slate-200/70 flex items-center flex-wrap gap-2">
                      {teacher.circles.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onNavigateToCircle?.(c.id)}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white hover:bg-teal-50 border border-slate-200 hover:border-teal-300 text-teal-800 text-xs font-extrabold transition-colors cursor-pointer"
                        >
                          عرض طلاب {teacher.circles.length > 1 ? c.name : 'الحلقة'}
                        </button>
                      ))}

                      {teacher.phone && (
                        <a
                          href={`tel:${teacher.phone}`}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <PhoneCall className="w-3.5 h-3.5 text-teal-700" />
                          <span>اتصال بالمعلم</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
