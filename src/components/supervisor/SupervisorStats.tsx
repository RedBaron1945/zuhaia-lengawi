import React, { useMemo, useState, useRef, useEffect } from 'react';
import { Student } from '../../types';
import { repository } from '../../services/storageService';
import { useToast } from '../../context/ToastContext';
import {
  MoreVertical,
  Download,
  TrendingUp,
  TrendingDown,
  Minus,
  Info,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  Loader2,
} from 'lucide-react';
import {
  AttendanceSettings,
  AttendanceStatusTier,
  buildAttendanceRecordIndex,
  computeCircleAttendanceMetrics,
  computeUnifiedStudentAttendance,
  formatArabicCircles,
  formatArabicSessions,
  formatArabicStudents,
  getAttendanceSettings,
  getAttendanceTierSummaryText,
  subscribeToAttendanceSettings,
  UnifiedStudentAttendance,
} from '../../utils/attendanceThresholds';
import {
  exportSupervisorReportCsv,
  getPeriodBounds,
  StatsPeriod,
} from '../../utils/supervisorReportExport';
import { formatISODate } from '../../utils/dateUtils';

interface SupervisorStatsProps {
  students: Student[];
  dataVersion?: number;
  onNavigateToRanking?: (filter?: {
    tiers?: AttendanceStatusTier[];
    circleId?: string;
    period?: StatsPeriod;
  }) => void;
}

const INITIAL_CIRCLES_VISIBLE = 5;

function shiftDateStr(baseStr: string, deltaDays: number): string {
  const d = new Date(baseStr + 'T12:00:00');
  d.setDate(d.getDate() + deltaDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export const SupervisorStats: React.FC<SupervisorStatsProps> = ({
  students,
  dataVersion = 0,
  onNavigateToRanking,
}) => {
  const [period, setPeriod] = useState<StatsPeriod>('week');
  const [settings, setSettings] = useState<AttendanceSettings>(() =>
    getAttendanceSettings()
  );
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [showTierHint, setShowTierHint] = useState(false);
  const [circleSortOrder, setCircleSortOrder] = useState<'lowest' | 'highest'>(
    'lowest'
  );
  const [showAllCircles, setShowAllCircles] = useState(false);
  const [isLoadingOlderData, setIsLoadingOlderData] = useState(false);
  const [fullHistoryLoaded, setFullHistoryLoaded] = useState<boolean>(() =>
    repository.isFullLedgerLoaded()
  );
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const { showToast } = useToast();

  useEffect(() => {
    setFullHistoryLoaded(repository.isFullLedgerLoaded());
  }, [dataVersion]);

  const handleLoadFullHistory = async () => {
    if (isLoadingOlderData || repository.isFullLedgerLoaded()) return;
    setIsLoadingOlderData(true);
    try {
      await repository.loadFullLedgerHistory();
      setFullHistoryLoaded(repository.isFullLedgerLoaded());
      showToast('تم تحميل كامل السجل التاريخي بنجاح', 'success');
    } finally {
      setIsLoadingOlderData(false);
    }
  };

  useEffect(() => {
    return subscribeToAttendanceSettings(() => {
      setSettings(getAttendanceSettings());
    });
  }, []);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(e.target as Node)
      ) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [exportMenuOpen]);

  const circles = useMemo(() => repository.getCircles(), [dataVersion]);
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

  const periodBounds = useMemo(() => getPeriodBounds(period), [period]);

  // Lazy-load 30-day evaluations range only when Supervisor switches to 'month'
  useEffect(() => {
    if (period !== 'month') return;
    if (repository.isFullLedgerLoaded()) return;
    if (periodBounds.minDate >= repository.getLedgerWindowCutoff()) return;
    let cancelled = false;
    setIsLoadingOlderData(true);
    void repository
      .loadEvaluationsForDateRange(periodBounds.minDate, periodBounds.maxDate)
      .finally(() => {
        if (!cancelled) {
          setIsLoadingOlderData(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [period, periodBounds.minDate, periodBounds.maxDate]);

  // Unified per-student metrics in the selected period (single calculation engine)
  const studentStatsMap = useMemo(() => {
    const todayStr = formatISODate(new Date());
    const periodIndex = buildAttendanceRecordIndex(
      evaluations,
      attendanceRecords,
      period === 'all' ? undefined : periodBounds.minDate,
      periodBounds.maxDate
    );

    const map = new Map<string, UnifiedStudentAttendance>();
    activeStudents.forEach((s) => {
      map.set(
        s.id,
        computeUnifiedStudentAttendance(s.id, periodIndex, {
          settings,
          todayStr,
        })
      );
    });
    return map;
  }, [activeStudents, period, evaluations, attendanceRecords, periodBounds, settings]);

  // Complex overall attendance % (weighted: total effectivePresent / total countedSessions) + comparison vs previous period
  const { complexAttendanceRate, hasAttendanceData, periodDelta, totalExcused } =
    useMemo(() => {
      const aggregateRate = (
        map: Map<string, UnifiedStudentAttendance>
      ): { rate: number; hasRecords: boolean; excused: number } => {
        let presentSum = 0;
        let countedSum = 0;
        let excusedSum = 0;
        activeStudents.forEach((s) => {
          const st = map.get(s.id);
          if (!st) return;
          presentSum += st.effectivePresent;
          countedSum += st.countedSessions;
          excusedSum += st.excusedDays;
        });
        return {
          rate: countedSum > 0 ? Math.round((presentSum / countedSum) * 100) : 0,
          hasRecords: countedSum > 0,
          excused: excusedSum,
        };
      };

      const curAgg = aggregateRate(studentStatsMap);

      const todayStr = formatISODate(new Date());
      const curCmpMin =
        period === 'all' ? shiftDateStr(todayStr, -13) : periodBounds.minDate;
      const curCmpMax = periodBounds.maxDate;
      const prevCmpMin =
        period === 'all' ? shiftDateStr(todayStr, -27) : periodBounds.prevMinDate;
      const prevCmpMax =
        period === 'all' ? shiftDateStr(todayStr, -14) : periodBounds.prevMaxDate;

      let delta: number | null = null;
      if (prevCmpMin && prevCmpMax) {
        let curCmpPresent = 0;
        let curCmpCounted = 0;
        let prevPresent = 0;
        let prevCounted = 0;

        const curCmpIndex =
          period === 'all'
            ? buildAttendanceRecordIndex(
                evaluations,
                attendanceRecords,
                curCmpMin,
                curCmpMax
              )
            : null;
        const prevIndex = buildAttendanceRecordIndex(
          evaluations,
          attendanceRecords,
          prevCmpMin,
          prevCmpMax
        );

        activeStudents.forEach((s) => {
          const cSt = curCmpIndex
            ? computeUnifiedStudentAttendance(s.id, curCmpIndex, {
                settings,
                todayStr,
              })
            : studentStatsMap.get(s.id);
          if (cSt) {
            curCmpPresent += cSt.effectivePresent;
            curCmpCounted += cSt.countedSessions;
          }
          const pSt = computeUnifiedStudentAttendance(s.id, prevIndex, {
            settings,
            todayStr,
          });
          prevPresent += pSt.effectivePresent;
          prevCounted += pSt.countedSessions;
        });

        if (curCmpCounted > 0 && prevCounted > 0) {
          const curAvg = Math.round((curCmpPresent / curCmpCounted) * 100);
          const prevAvg = Math.round((prevPresent / prevCounted) * 100);
          delta = curAvg - prevAvg;
        }
      }

      return {
        complexAttendanceRate: curAgg.rate,
        hasAttendanceData: curAgg.hasRecords,
        periodDelta: delta,
        totalExcused: curAgg.excused,
      };
    }, [
      activeStudents,
      studentStatsMap,
      period,
      periodBounds,
      evaluations,
      attendanceRecords,
      settings,
    ]);

  // Last 8 weeks sparkline data (using the same unified index & excused policy)
  const weeklySparkline = useMemo(() => {
    const todayStr = formatISODate(new Date());

    const buckets: Array<{
      index: number;
      minDate: string;
      maxDate: string;
      label: string;
      rate: number | null;
    }> = [];

    for (let i = 7; i >= 0; i--) {
      const endDate = shiftDateStr(todayStr, -i * 7);
      const startDate = shiftDateStr(endDate, -6);
      const weekIndex = buildAttendanceRecordIndex(
        evaluations,
        attendanceRecords,
        startDate,
        endDate
      );

      let presentSum = 0;
      let countedSum = 0;
      activeStudents.forEach((s) => {
        const st = computeUnifiedStudentAttendance(s.id, weekIndex, {
          settings,
          todayStr,
        });
        presentSum += st.effectivePresent;
        countedSum += st.countedSessions;
      });

      buckets.push({
        index: 8 - i,
        minDate: startDate,
        maxDate: endDate,
        label: i === 0 ? 'هذا الأسبوع' : `قبل ${i} أسبوع`,
        rate:
          countedSum > 0 ? Math.round((presentSum / countedSum) * 100) : null,
      });
    }

    return buckets;
  }, [activeStudents, evaluations, attendanceRecords, settings]);

  // Period recitation & revision session counts derived directly from evaluations (0 transaction reads)
  const { recitationCount, revisionCount } = useMemo(() => {
    let mem = 0;
    let rev = 0;
    evaluations.forEach((ev) => {
      if (ev.attendance === 'absent') return;
      const d = (ev.date || '').split('T')[0];
      if (period !== 'all') {
        if (!d || d < periodBounds.minDate || d > periodBounds.maxDate) return;
      }
      if ((ev.memorizationScore || 0) > 0) mem++;
      if ((ev.revisionScore || 0) > 0) rev++;
    });
    return { recitationCount: mem, revisionCount: rev };
  }, [evaluations, period, periodBounds]);

  // Student status distribution from the single shared tier engine
  // منتظم + متابعة + تدخل + جدد === إجمالي الطلاب النشطين
  const studentHealth = useMemo(() => {
    let regular = 0;
    let followUp = 0;
    let needsIntervention = 0;
    let newCount = 0;

    activeStudents.forEach((s) => {
      const st = studentStatsMap.get(s.id);
      if (!st || st.tier === 'new') {
        newCount++;
      } else if (st.tier === 'regular') {
        regular++;
      } else if (st.tier === 'follow_up') {
        followUp++;
      } else if (st.tier === 'needs_intervention') {
        needsIntervention++;
      }
    });

    const classifiedTotal = regular + followUp + needsIntervention;
    const followUpCombined = followUp + needsIntervention;

    const pct = (n: number) =>
      classifiedTotal > 0 ? Math.round((n / classifiedTotal) * 100) : 0;

    return {
      regular,
      followUp,
      needsIntervention,
      newCount,
      classifiedTotal,
      followUpCombined,
      regularPct: pct(regular),
      followUpPct: pct(followUp),
      interventionPct: pct(needsIntervention),
    };
  }, [activeStudents, studentStatsMap]);

  // Circles list computed via shared computeCircleAttendanceMetrics
  const { sortedCircles, unstartedCirclesCount } = useMemo(() => {
    let unstarted = 0;

    const rows = circles.map((circle) => {
      const cStudents = activeStudents.filter((s) => s.circleId === circle.id);
      const metrics = computeCircleAttendanceMetrics(
        cStudents,
        studentStatsMap,
        settings
      );

      if (!metrics.hasRecords) unstarted++;

      return {
        id: circle.id,
        name: circle.name,
        teacherName: circle.teacherName,
        studentCount: cStudents.length,
        hasRecords: metrics.hasRecords,
        attendanceRate: metrics.attendanceRate,
        followUpCount: metrics.followUpCount + metrics.interventionCount,
        statusMeta: metrics.statusMeta,
      };
    });

    rows.sort((a, b) => {
      if (a.hasRecords !== b.hasRecords) return a.hasRecords ? -1 : 1;
      if (!a.hasRecords && !b.hasRecords) return a.name.localeCompare(b.name, 'ar');
      const diff =
        circleSortOrder === 'lowest'
          ? a.attendanceRate - b.attendanceRate
          : b.attendanceRate - a.attendanceRate;
      if (diff !== 0) return diff;
      return a.name.localeCompare(b.name, 'ar');
    });

    return { sortedCircles: rows, unstartedCirclesCount: unstarted };
  }, [circles, activeStudents, studentStatsMap, settings, circleSortOrder]);

  const visibleCircles = showAllCircles
    ? sortedCircles
    : sortedCircles.slice(0, INITIAL_CIRCLES_VISIBLE);

  const handleExportCurrentPeriod = async () => {
    setExportMenuOpen(false);
    if (period === 'all' && !repository.isFullLedgerLoaded()) {
      setIsLoadingOlderData(true);
      try {
        await repository.loadFullLedgerHistory();
        setFullHistoryLoaded(repository.isFullLedgerLoaded());
      } finally {
        setIsLoadingOlderData(false);
      }
    }
    exportSupervisorReportCsv({
      students,
      circles,
      period,
    });
    showToast(`تم تصدير تقرير ${periodBounds.label} بنجاح`, 'success');
  };

  // SVG Sparkline geometry
  const sparklineCoords = useMemo(() => {
    const width = 280;
    const height = 64;
    const padX = 10;
    const padY = 8;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;

    const points = weeklySparkline
      .map((bucket, idx) => {
        if (bucket.rate === null) return null;
        const x = padX + (idx / 7) * usableW;
        const clamped = Math.max(0, Math.min(100, bucket.rate));
        const y = padY + ((100 - clamped) / 100) * usableH;
        return { x, y, rate: bucket.rate, label: bucket.label };
      })
      .filter(
        (p): p is { x: number; y: number; rate: number; label: string } =>
          p !== null
      );

    const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaPath =
      points.length >= 2
        ? `M ${points[0].x.toFixed(1)} ${(height - padY).toFixed(1)} ` +
          points.map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') +
          ` L ${points[points.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
        : '';
    const ref85Y = padY + ((100 - 85) / 100) * usableH;

    return { width, height, points, polyline, areaPath, ref85Y };
  }, [weeklySparkline]);

  const periodTabs: Array<{ id: StatsPeriod; label: string }> = [
    { id: 'week', label: 'أسبوع' },
    { id: 'month', label: 'شهر' },
    { id: 'all', label: 'الكل' },
  ];

  const tierSummaryHint = getAttendanceTierSummaryText(settings);

  return (
    <div className="space-y-4">
      {/* 1. Top Control Bar: Period Selector (أسبوع / شهر / الكل) + ⋮ Export Button */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center bg-white p-1 rounded-xl border border-slate-200/90 shadow-2xs">
            {periodTabs.map((tab) => {
              const active = period === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPeriod(tab.id)}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                    active
                      ? 'bg-teal-700 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          {isLoadingOlderData ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>جارٍ التحميل...</span>
            </span>
          ) : (
            period === 'all' &&
            !fullHistoryLoaded && (
              <button
                type="button"
                onClick={handleLoadFullHistory}
                className="min-h-[34px] px-2.5 py-1 rounded-xl border border-teal-200 bg-teal-50/70 hover:bg-teal-100/70 text-[11px] font-bold text-teal-800 transition-colors cursor-pointer"
              >
                تحميل كامل السجل الأقدم
              </button>
            )
          )}
        </div>

        {/* ⋮ Export Overflow Menu */}
        <div className="relative" ref={exportMenuRef}>
          <button
            type="button"
            onClick={() => setExportMenuOpen((prev) => !prev)}
            className="w-10 h-10 rounded-xl bg-white border border-slate-200/90 text-slate-600 hover:text-slate-900 hover:bg-slate-50 flex items-center justify-center shadow-2xs transition-colors cursor-pointer"
            aria-label="خيارات التصدير"
            aria-expanded={exportMenuOpen}
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          {exportMenuOpen && (
            <div
              role="menu"
              className="absolute left-0 mt-1.5 w-56 bg-white rounded-2xl border border-slate-200 shadow-lg py-1.5 px-1.5 text-right z-30 animate-fade-in"
            >
              <button
                type="button"
                role="menuitem"
                onClick={handleExportCurrentPeriod}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4 text-teal-700 shrink-0" />
                <span>تصدير تقرير ({periodBounds.label})</span>
              </button>
              {!fullHistoryLoaded && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={isLoadingOlderData}
                  onClick={() => {
                    setExportMenuOpen(false);
                    void handleLoadFullHistory();
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold text-teal-800 hover:bg-teal-50 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Loader2 className={`w-4 h-4 shrink-0 ${isLoadingOlderData ? 'animate-spin' : ''}`} />
                  <span>تحميل كامل السجل التاريخي</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 2. Desktop Side-by-Side Row: «حضور المجمع» + «حال الطلاب» */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        {/* Card A: حضور المجمع */}
        <section className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-xs font-extrabold text-slate-500">
                حضور المجمع
              </h2>
              <div className="flex items-baseline gap-2.5 mt-1">
                <span className="text-3xl sm:text-4xl font-black text-slate-900 tabular-nums tracking-tight">
                  {hasAttendanceData ? `${complexAttendanceRate}%` : '—'}
                </span>

                {periodDelta !== null && (
                  <span
                    className={`inline-flex items-center gap-0.5 text-xs font-extrabold tabular-nums ${
                      periodDelta > 0
                        ? 'text-emerald-700'
                        : periodDelta < 0
                        ? 'text-rose-600'
                        : 'text-slate-500'
                    }`}
                  >
                    {periodDelta > 0 ? (
                      <TrendingUp className="w-3.5 h-3.5" />
                    ) : periodDelta < 0 ? (
                      <TrendingDown className="w-3.5 h-3.5" />
                    ) : (
                      <Minus className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {periodDelta > 0 ? `+${periodDelta}%` : `${periodDelta}%`} عن
                      الفترة السابقة
                    </span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Mini 8-Week Sparkline Chart */}
          <div className="space-y-1">
            <div className="w-full" dir="ltr">
              <svg
                viewBox={`0 0 ${sparklineCoords.width} ${sparklineCoords.height}`}
                className="w-full h-16 overflow-visible"
                role="img"
                aria-label="مخطط حضور المجمع لآخر 8 أسابيع"
              >
                <defs>
                  <linearGradient id="complexSparkFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0f766e" stopOpacity="0.16" />
                    <stop offset="100%" stopColor="#0f766e" stopOpacity="0" />
                  </linearGradient>
                </defs>

                {/* 85% target reference line */}
                <line
                  x1="10"
                  x2={sparklineCoords.width - 10}
                  y1={sparklineCoords.ref85Y}
                  y2={sparklineCoords.ref85Y}
                  stroke="#cbd5e1"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />

                {sparklineCoords.areaPath && (
                  <path
                    d={sparklineCoords.areaPath}
                    fill="url(#complexSparkFill)"
                  />
                )}

                {sparklineCoords.points.length >= 2 && (
                  <polyline
                    points={sparklineCoords.polyline}
                    fill="none"
                    stroke="#0f766e"
                    strokeWidth="2.25"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {sparklineCoords.points.map((pt, i) => {
                  const isLast = i === sparklineCoords.points.length - 1;
                  return (
                    <circle
                      key={i}
                      cx={pt.x}
                      cy={pt.y}
                      r={isLast ? 3.8 : 2.6}
                      fill={isLast ? '#0f766e' : '#14b8a6'}
                      stroke="#ffffff"
                      strokeWidth="1.5"
                    >
                      <title>{`${pt.label}: ${pt.rate}%`}</title>
                    </circle>
                  );
                })}
              </svg>
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-400 font-semibold">
              <span>آخر 8 أسابيع</span>
              <span>الخط المتقطع: 85%</span>
            </div>
          </div>

          {/* Summary Line Beneath: Active Students · Recitation Sessions (· Revision ONLY if > 0, · Excused if > 0) */}
          <div className="pt-3 border-t border-slate-100 text-xs font-bold text-slate-600 flex items-center flex-wrap gap-x-1.5 gap-y-1 tabular-nums">
            <span>{formatArabicStudents(activeStudents.length)} نشطاً</span>
            <span className="text-slate-300">·</span>
            <span>{formatArabicSessions(recitationCount)} تسميع</span>
            {revisionCount > 0 && (
              <>
                <span className="text-slate-300">·</span>
                <span>{formatArabicSessions(revisionCount)} مراجعة</span>
              </>
            )}
            {totalExcused > 0 && (
              <>
                <span className="text-slate-300">·</span>
                <span className="text-slate-500">معتذر {totalExcused}</span>
              </>
            )}
          </div>
        </section>

        {/* Card B: حال الطلاب */}
        <section className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs flex flex-col justify-between gap-4">
          <div className="space-y-3">
            {/* Title + Threshold Info Tooltip */}
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold text-slate-500">
                حال الطلاب
              </h2>
              <button
                type="button"
                onClick={() => setShowTierHint((prev) => !prev)}
                title={tierSummaryHint}
                aria-label="تعريف مؤشرات الحالة"
                className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-400 hover:text-teal-700 cursor-pointer transition-colors"
              >
                <Info className="w-3.5 h-3.5" />
                <span>المعايير</span>
              </button>
            </div>

            {showTierHint && (
              <div className="text-[11px] font-bold text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 tabular-nums leading-relaxed">
                {tierSummaryHint}
              </div>
            )}

            {/* Single Horizontal 3-Segment Bar for Classified Students */}
            {studentHealth.classifiedTotal > 0 ? (
              <div className="space-y-3">
                <div className="w-full h-3.5 rounded-full bg-slate-100 overflow-hidden flex gap-0.5">
                  {studentHealth.regular > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onNavigateToRanking?.({ tiers: ['regular'], period })
                      }
                      style={{
                        width: `${(studentHealth.regular / studentHealth.classifiedTotal) * 100}%`,
                      }}
                      className="h-full bg-emerald-600 hover:bg-emerald-700 transition-colors cursor-pointer"
                      title={`منتظم (≥ 85%): ${studentHealth.regular} (${studentHealth.regularPct}%)`}
                      aria-label={`منتظم: ${studentHealth.regular}`}
                    />
                  )}
                  {studentHealth.followUp > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onNavigateToRanking?.({ tiers: ['follow_up'], period })
                      }
                      style={{
                        width: `${(studentHealth.followUp / studentHealth.classifiedTotal) * 100}%`,
                      }}
                      className="h-full bg-amber-400 hover:bg-amber-500 transition-colors cursor-pointer"
                      title={`متابعة (70–84%): ${studentHealth.followUp} (${studentHealth.followUpPct}%)`}
                      aria-label={`متابعة: ${studentHealth.followUp}`}
                    />
                  )}
                  {studentHealth.needsIntervention > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onNavigateToRanking?.({
                          tiers: ['needs_intervention'],
                          period,
                        })
                      }
                      style={{
                        width: `${(studentHealth.needsIntervention / studentHealth.classifiedTotal) * 100}%`,
                      }}
                      className="h-full bg-rose-500 hover:bg-rose-600 transition-colors cursor-pointer"
                      title={`تدخل (< 70%): ${studentHealth.needsIntervention} (${studentHealth.interventionPct}%)`}
                      aria-label={`تدخل: ${studentHealth.needsIntervention}`}
                    />
                  )}
                </div>

                {/* Clickable Segment Breakdown (Count + Percentage) */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onNavigateToRanking?.({ tiers: ['regular'], period })
                    }
                    className="p-2 rounded-xl bg-slate-50/90 hover:bg-emerald-50/70 border border-slate-200/70 text-right transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                      <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0" />
                      <span className="truncate">منتظم</span>
                    </div>
                    <div className="mt-1 flex items-baseline gap-1 tabular-nums">
                      <span className="text-sm font-black text-slate-900">
                        {studentHealth.regular}
                      </span>
                      <span className="text-[11px] font-bold text-slate-400">
                        {studentHealth.regularPct}%
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onNavigateToRanking?.({ tiers: ['follow_up'], period })
                    }
                    className="p-2 rounded-xl bg-slate-50/90 hover:bg-amber-50/70 border border-slate-200/70 text-right transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                      <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                      <span className="truncate">متابعة</span>
                    </div>
                    <div className="mt-1 flex items-baseline gap-1 tabular-nums">
                      <span className="text-sm font-black text-slate-900">
                        {studentHealth.followUp}
                      </span>
                      <span className="text-[11px] font-bold text-slate-400">
                        {studentHealth.followUpPct}%
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onNavigateToRanking?.({
                        tiers: ['needs_intervention'],
                        period,
                      })
                    }
                    className="p-2 rounded-xl bg-slate-50/90 hover:bg-rose-50/70 border border-slate-200/70 text-right transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                      <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                      <span className="truncate">تدخل</span>
                    </div>
                    <div className="mt-1 flex items-baseline gap-1 tabular-nums">
                      <span className="text-sm font-black text-slate-900">
                        {studentHealth.needsIntervention}
                      </span>
                      <span className="text-[11px] font-bold text-slate-400">
                        {studentHealth.interventionPct}%
                      </span>
                    </div>
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400 font-medium py-4 text-center">
                لا يوجد طلاب مصنَّفون في هذه الفترة (أقل من{' '}
                {settings.minSessionsForClassification} جلسات)
              </p>
            )}

            {/* Separate «جدد» Line (excluded from tiers so classified + new === total active) */}
            {studentHealth.newCount > 0 && (
              <button
                type="button"
                onClick={() =>
                  onNavigateToRanking?.({ tiers: ['new'], period })
                }
                className="w-full px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/70 text-[11px] font-bold text-slate-600 flex items-center justify-between transition-colors cursor-pointer tabular-nums"
              >
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0" />
                  <span>
                    جدد (أقل من {settings.minSessionsForClassification} جلسات):{' '}
                    <strong className="text-slate-900">{studentHealth.newCount}</strong>
                  </span>
                </span>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
            )}
          </div>

          {/* Full-width Follow-up CTA + Optional Unstarted Circles Hint (> 0 only) */}
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() =>
                onNavigateToRanking?.({
                  tiers: ['follow_up', 'needs_intervention'],
                  period,
                })
              }
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 hover:bg-teal-50/70 border border-slate-200/90 hover:border-teal-300 text-slate-800 text-xs font-extrabold flex items-center justify-between transition-colors cursor-pointer tabular-nums"
            >
              <span>
                {formatArabicStudents(studentHealth.followUpCombined)} يحتاجون
                متابعة
              </span>
              <ChevronLeft className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            {unstartedCirclesCount > 0 && (
              <p className="text-[11px] font-semibold text-slate-500 px-1 tabular-nums">
                {formatArabicCircles(unstartedCirclesCount)} لم تبدأ الرصد في هذه
                الفترة
              </p>
            )}
          </div>
        </section>
      </div>

      {/* 3. Full-Width «الحلقات» List */}
      <section className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-black text-slate-900">الحلقات</h2>
            {hasAttendanceData && (
              <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                المتوسط {complexAttendanceRate}%
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              setCircleSortOrder((prev) =>
                prev === 'lowest' ? 'highest' : 'lowest'
              )
            }
            className="min-h-[34px] px-2.5 py-1 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-teal-700" />
            <span>
              {circleSortOrder === 'lowest' ? 'الأدنى حضوراً' : 'الأعلى حضوراً'}
            </span>
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {visibleCircles.map((circle) => (
            <button
              key={circle.id}
              type="button"
              onClick={() =>
                onNavigateToRanking?.({
                  circleId: circle.id,
                  tiers: ['follow_up', 'needs_intervention'],
                  period,
                })
              }
              className="w-full py-3 first:pt-1 last:pb-1 text-right hover:bg-slate-50/80 rounded-xl px-2 -mx-2 transition-colors cursor-pointer space-y-2 group"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 truncate">
                  <span className="text-xs sm:text-[13px] font-extrabold text-slate-900 group-hover:text-teal-800 transition-colors">
                    {circle.name}
                  </span>
                  {circle.teacherName && (
                    <span className="text-[11px] font-medium text-slate-500">
                      {' '}
                      · {circle.teacherName}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                  <span
                    className={`text-xs font-black ${
                      circle.hasRecords ? 'text-slate-900' : 'text-slate-400'
                    }`}
                  >
                    {circle.hasRecords ? `${circle.attendanceRate}%` : '—'}
                  </span>
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${circle.statusMeta.dotClass}`}
                    title={circle.statusMeta.label}
                  />
                </div>
              </div>

              {/* Single Thin Calm Bar with Complex Average Marker */}
              <div className="relative h-2 w-full rounded-full bg-slate-100 overflow-visible">
                {circle.hasRecords && (
                  <div
                    className="h-full rounded-full bg-teal-600/75 transition-all duration-300"
                    style={{
                      width: `${Math.max(2, Math.min(100, circle.attendanceRate))}%`,
                    }}
                  />
                )}
                {hasAttendanceData && (
                  <div
                    aria-hidden="true"
                    title={`متوسط المجمع: ${complexAttendanceRate}%`}
                    className="absolute -top-0.5 -bottom-0.5 w-0.5 bg-slate-800/60 rounded-full pointer-events-none"
                    style={{
                      right: `${Math.max(0, Math.min(100, complexAttendanceRate))}%`,
                    }}
                  />
                )}
              </div>
            </button>
          ))}
        </div>

        {/* Expand / Collapse All Circles */}
        {sortedCircles.length > INITIAL_CIRCLES_VISIBLE && (
          <button
            type="button"
            onClick={() => setShowAllCircles((prev) => !prev)}
            className="w-full min-h-[42px] py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-teal-800 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer tabular-nums"
          >
            {showAllCircles ? (
              <>
                <span>عرض أقل</span>
                <ChevronUp className="w-4 h-4" />
              </>
            ) : (
              <>
                <span>عرض كل الحلقات ({sortedCircles.length})</span>
                <ChevronDown className="w-4 h-4" />
              </>
            )}
          </button>
        )}
      </section>
    </div>
  );
};
