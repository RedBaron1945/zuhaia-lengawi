import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Student, Circle, getStudentIdFieldLabel } from '../../types';
import { repository } from '../../services/storageService';
import { useToast } from '../../context/ToastContext';
import {
  Search,
  X,
  User,
  CreditCard,
  PhoneCall,
  Save,
  MessageSquare,
  Check,
  Eye,
  GraduationCap,
  Users as UsersIcon,
  ChevronDown,
  AlertCircle,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  CalendarDays,
  SlidersHorizontal,
  Info,
  SearchX,
  Loader2,
} from 'lucide-react';
import { StudentPointsLogModal } from '../common/StudentPointsLogModal';
import { calculateAge, formatISODate } from '../../utils/dateUtils';
import {
  hasMissingStudentData,
  getMissingStudentDataTooltip,
} from '../../utils/studentDataUtils';
import {
  AttendanceSettings,
  AttendanceStatusTier,
  buildAttendanceRecordIndex,
  computeUnifiedStudentAttendance,
  getAttendanceSettings,
  getAttendanceStatusMetaByTier,
  getAttendanceStatusTier,
  subscribeToAttendanceSettings,
  UnifiedStudentAttendance,
} from '../../utils/attendanceThresholds';
import {
  getPeriodBounds,
  RankingPresetFilter,
  StatsPeriod,
} from '../../utils/supervisorReportExport';

interface NeedsAttentionListProps {
  students: Student[];
  dataVersion?: number;
  presetFilter?: RankingPresetFilter;
}

type SortBy = 'points' | 'attendance' | 'absences' | 'name' | 'circle';
type SortDir = 'desc' | 'asc';
type DataCompletenessFilter = 'all' | 'complete' | 'incomplete';

interface AdvancedFilterState {
  recentDropout: boolean;
  recentDropoutMin: number;
  frequentAbsence: boolean;
  frequentAbsenceMin: number;
  consecutiveAbsence: boolean;
  absentThisWeek: boolean;
  dataCompleteness: DataCompletenessFilter;
  period: StatsPeriod;
  sortBy: SortBy;
  sortDir: SortDir;
}

const PAGE_SIZE = 25;

const VALID_SORTS: SortBy[] = ['points', 'attendance', 'absences', 'name', 'circle'];
const VALID_PERIODS: StatsPeriod[] = ['week', 'month', 'all'];
const VALID_TIERS: AttendanceStatusTier[] = [
  'regular',
  'follow_up',
  'needs_intervention',
  'new',
];

const isAlphaSort = (field: SortBy) => field === 'name' || field === 'circle';

const SORT_LABELS: Record<SortBy, string> = {
  points: 'النقاط',
  attendance: 'نسبة الحضور',
  absences: 'الغياب',
  name: 'الاسم',
  circle: 'الحلقة',
};

const PERIOD_LABELS: Record<StatsPeriod, string> = {
  week: 'أسبوع',
  month: 'شهر',
  all: 'الكل',
};

const TIER_FILTER_LABELS: Record<AttendanceStatusTier, string> = {
  regular: 'منتظمون',
  follow_up: 'متابعة',
  needs_intervention: 'تدخل',
  new: 'جدد',
};

export const NeedsAttentionList: React.FC<NeedsAttentionListProps> = ({
  students,
  dataVersion = 0,
  presetFilter,
}) => {
  const [settings, setSettings] = useState<AttendanceSettings>(() =>
    getAttendanceSettings()
  );

  useEffect(() => {
    return subscribeToAttendanceSettings(() => {
      setSettings(getAttendanceSettings());
    });
  }, []);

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
  const validCircleIds = useMemo(() => new Set(circles.map((c) => c.id)), [circles]);

  const getCircleTeacherName = useCallback(
    (circle?: Circle): string => {
      if (!circle) return '';
      if (circle.teacherName?.trim()) return circle.teacherName.trim();
      const matchedTeacher = teachers.find(
        (t) =>
          t.id === circle.teacherId ||
          (Array.isArray(t.circleIds) && t.circleIds.includes(circle.id))
      );
      return matchedTeacher?.name?.trim() || '';
    },
    [teachers]
  );

  const circleInfoMap = useMemo(() => {
    const map = new Map<string, { name: string; teacherName: string }>();
    circles.forEach((c) => {
      map.set(c.id, {
        name: c.name || '',
        teacherName: getCircleTeacherName(c),
      });
    });
    return map;
  }, [circles, getCircleTeacherName]);

  const readInitialState = useCallback(() => {
    const curSettings = getAttendanceSettings();
    const defaults = {
      search: '',
      circleFilter: 'all',
      selectedTiers: [] as AttendanceStatusTier[],
      advanced: {
        recentDropout: false,
        recentDropoutMin: curSettings.recentDropoutSessions,
        frequentAbsence: false,
        frequentAbsenceMin: curSettings.frequentAbsenceThreshold,
        consecutiveAbsence: false,
        absentThisWeek: false,
        dataCompleteness: 'all' as DataCompletenessFilter,
        period: 'all' as StatsPeriod,
        sortBy: 'points' as SortBy,
        sortDir: 'desc' as SortDir,
      } satisfies AdvancedFilterState,
    };

    if (typeof window === 'undefined') return defaults;

    const params = new URLSearchParams(window.location.search);
    const q = params.get('q') || '';
    const rawCircle = params.get('circle') || 'all';
    const circleFilter =
      rawCircle !== 'all' && validCircleIds.has(rawCircle) ? rawCircle : 'all';

    const rawTiers = (params.get('tiers') || '')
      .split(',')
      .map((t) => t.trim())
      .filter((t): t is AttendanceStatusTier =>
        VALID_TIERS.includes(t as AttendanceStatusTier)
      );
    const selectedTiers = Array.from(new Set(rawTiers));

    const recentDropout = params.get('dropout') === '1';
    const parsedDropoutMin = Number(params.get('dropoutN'));
    const recentDropoutMin =
      Number.isFinite(parsedDropoutMin) && parsedDropoutMin >= 2 && parsedDropoutMin <= 15
        ? Math.round(parsedDropoutMin)
        : curSettings.recentDropoutSessions;

    const frequentAbsence = params.get('freq') === '1';
    const parsedFreqMin = Number(params.get('freqMin'));
    const frequentAbsenceMin =
      Number.isFinite(parsedFreqMin) && parsedFreqMin >= 1 && parsedFreqMin <= 30
        ? Math.round(parsedFreqMin)
        : curSettings.frequentAbsenceThreshold;

    const consecutiveAbsence = params.get('consec') === '1';
    const absentThisWeek = params.get('weekAbs') === '1';
    const rawData = params.get('data');
    const dataCompleteness: DataCompletenessFilter =
      rawData === 'complete' || rawData === 'incomplete'
        ? rawData
        : params.get('incomplete') === '1'
        ? 'incomplete'
        : 'all';

    const rawPeriod = params.get('period') as StatsPeriod | null;
    const period: StatsPeriod =
      rawPeriod && VALID_PERIODS.includes(rawPeriod) ? rawPeriod : 'all';

    const rawSort = params.get('sort') as SortBy | null;
    const isWorstFirstDefault =
      selectedTiers.length > 0 &&
      selectedTiers.every((t) => t === 'follow_up' || t === 'needs_intervention');
    const sortBy: SortBy =
      rawSort && VALID_SORTS.includes(rawSort)
        ? rawSort
        : isWorstFirstDefault
        ? 'attendance'
        : 'points';
    const rawDir = params.get('dir');
    const defaultDir: SortDir =
      !rawSort && isWorstFirstDefault
        ? 'asc'
        : isAlphaSort(sortBy)
        ? 'asc'
        : 'desc';
    const sortDir: SortDir =
      rawDir === 'asc' || rawDir === 'desc' ? rawDir : defaultDir;

    return {
      search: q,
      circleFilter,
      selectedTiers,
      advanced: {
        recentDropout,
        recentDropoutMin,
        frequentAbsence,
        frequentAbsenceMin,
        consecutiveAbsence,
        absentThisWeek,
        dataCompleteness,
        period,
        sortBy,
        sortDir,
      },
    };
  }, [validCircleIds]);

  const initial = useMemo(readInitialState, [readInitialState]);

  const [search, setSearch] = useState<string>(initial.search);
  const [circleFilter, setCircleFilter] = useState<string>(initial.circleFilter);
  const [selectedTiers, setSelectedTiers] = useState<AttendanceStatusTier[]>(
    initial.selectedTiers
  );
  const [advanced, setAdvanced] = useState<AdvancedFilterState>(initial.advanced);
  const [draftAdvanced, setDraftAdvanced] = useState<AdvancedFilterState>(
    initial.advanced
  );
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [showDropoutTip, setShowDropoutTip] = useState(false);
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);

  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [isLoadingStudentLedger, setIsLoadingStudentLedger] = useState(false);
  const [pointsLogStudent, setPointsLogStudent] = useState<Student | null>(null);
  const [showNationalId, setShowNationalId] = useState(false);
  const [editingNote, setEditingNote] = useState('');
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const { showToast } = useToast();

  // Load full history on demand when opening a student card modal
  useEffect(() => {
    if (!selectedStudent) {
      setIsLoadingStudentLedger(false);
      return;
    }
    let cancelled = false;
    const needsFetch = !repository.isStudentFullLedgerLoaded(selectedStudent.id);
    if (needsFetch) {
      setIsLoadingStudentLedger(true);
    }
    void repository.refreshStudentLedger(selectedStudent.id, false).finally(() => {
      if (!cancelled) {
        setIsLoadingStudentLedger(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedStudent?.id]);

  // Keep default thresholds synced when supervisor saves new defaults in Settings (unless user actively enabled custom filter)
  useEffect(() => {
    setAdvanced((prev) => ({
      ...prev,
      recentDropoutMin: prev.recentDropout
        ? prev.recentDropoutMin
        : settings.recentDropoutSessions,
      frequentAbsenceMin: prev.frequentAbsence
        ? prev.frequentAbsenceMin
        : settings.frequentAbsenceThreshold,
    }));
  }, [settings.recentDropoutSessions, settings.frequentAbsenceThreshold]);

  // Apply preset filter navigated from Statistics tab (requirement 10)
  useEffect(() => {
    if (!presetFilter) return;
    const nextTiers = presetFilter.tiers ? [...presetFilter.tiers] : [];
    const worstFirst =
      nextTiers.length > 0 &&
      nextTiers.every((t) => t === 'follow_up' || t === 'needs_intervention');
    setSearch('');
    setCircleFilter(
      presetFilter.circleId &&
        (presetFilter.circleId === 'all' || validCircleIds.has(presetFilter.circleId))
        ? presetFilter.circleId
        : 'all'
    );
    setSelectedTiers(nextTiers);
    setAdvanced((prev) => ({
      ...prev,
      recentDropout: false,
      frequentAbsence: false,
      consecutiveAbsence: false,
      absentThisWeek: false,
      dataCompleteness: 'all',
      period: presetFilter.period ?? prev.period,
      sortBy: worstFirst ? 'attendance' : 'points',
      sortDir: worstFirst ? 'asc' : 'desc',
    }));
  }, [presetFilter, validCircleIds]);

  // Close desktop filter dropdown on outside click or Escape
  useEffect(() => {
    if (!filterPanelOpen) return;
    const handleOutside = (e: MouseEvent) => {
      // Only auto-close desktop popover (mobile uses full-screen backdrop click)
      if (
        typeof window !== 'undefined' &&
        window.innerWidth >= 768 &&
        filterPopoverRef.current &&
        !filterPopoverRef.current.contains(e.target as Node)
      ) {
        setFilterPanelOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterPanelOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [filterPanelOpen]);

  // Sync filters & sort to URL (requirement 9)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);

    if (search.trim()) params.set('q', search.trim());
    else params.delete('q');

    if (circleFilter !== 'all') params.set('circle', circleFilter);
    else params.delete('circle');

    if (selectedTiers.length > 0) params.set('tiers', selectedTiers.join(','));
    else params.delete('tiers');

    if (advanced.recentDropout) {
      params.set('dropout', '1');
      if (advanced.recentDropoutMin !== settings.recentDropoutSessions) {
        params.set('dropoutN', String(advanced.recentDropoutMin));
      } else {
        params.delete('dropoutN');
      }
    } else {
      params.delete('dropout');
      params.delete('dropoutN');
    }

    if (advanced.frequentAbsence) {
      params.set('freq', '1');
      params.set('freqMin', String(advanced.frequentAbsenceMin));
    } else {
      params.delete('freq');
      params.delete('freqMin');
    }

    if (advanced.consecutiveAbsence) params.set('consec', '1');
    else params.delete('consec');

    if (advanced.absentThisWeek) params.set('weekAbs', '1');
    else params.delete('weekAbs');

    if (advanced.dataCompleteness !== 'all') {
      params.set('data', advanced.dataCompleteness);
    } else {
      params.delete('data');
    }

    if (advanced.period !== 'all') params.set('period', advanced.period);
    else params.delete('period');

    if (advanced.sortBy !== 'points') params.set('sort', advanced.sortBy);
    else params.delete('sort');

    const defaultDir: SortDir = isAlphaSort(advanced.sortBy) ? 'asc' : 'desc';
    if (advanced.sortDir !== defaultDir) params.set('dir', advanced.sortDir);
    else params.delete('dir');

    // Clean deprecated params
    params.delete('status');
    params.delete('incomplete');
    params.delete('circles');
    params.delete('flagged');

    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [search, circleFilter, selectedTiers, advanced, settings.recentDropoutSessions]);

  // Reset pagination whenever filters/sort change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [search, circleFilter, selectedTiers, advanced]);

  const activeStudents = useMemo(() => students.filter((s) => s.active), [students]);

  const periodBounds = useMemo(
    () => getPeriodBounds(advanced.period),
    [advanced.period]
  );

  // Unified attendance calculation index (period-scoped + full-history for recent dropout & weekly absence)
  const studentStatsMap = useMemo(() => {
    const todayStr = formatISODate(new Date());
    const fullHistoryIndex = buildAttendanceRecordIndex(
      evaluations,
      attendanceRecords,
      undefined,
      todayStr
    );
    const periodIndex =
      advanced.period === 'all'
        ? fullHistoryIndex
        : buildAttendanceRecordIndex(
            evaluations,
            attendanceRecords,
            periodBounds.minDate,
            periodBounds.maxDate
          );

    const fullLoaded = repository.isFullLedgerLoaded();
    const map = new Map<string, UnifiedStudentAttendance>();
    activeStudents.forEach((s) => {
      const computed = computeUnifiedStudentAttendance(s.id, periodIndex, {
        settings,
        todayStr,
        fullHistoryIndex,
      });

      // When viewing overall ('all') before full history is loaded, rely on authoritative
      // students/{id} doc fields (attendanceRate, consecutiveAbsences, lastActivityDate)
      // so students with older records are not misclassified from the 35-day partial window.
      if (
        advanced.period === 'all' &&
        !fullLoaded &&
        !repository.isStudentFullLedgerLoaded(s.id)
      ) {
        const docConsecutive = typeof s.consecutiveAbsences === 'number' ? s.consecutiveAbsences : 0;
        const effectiveTrailingAbs = Math.max(computed.trailingConsecutiveAbsences, docConsecutive);
        const hasDocHistory =
          Boolean(s.lastActivityDate) &&
          typeof s.attendanceRate === 'number' &&
          Number.isFinite(s.attendanceRate);

        if (hasDocHistory && (!computed.hasRecords || computed.countedSessions < settings.minSessionsForClassification)) {
          const docRate = Math.max(0, Math.min(100, Math.round(s.attendanceRate)));
          const docTier = getAttendanceStatusTier(
            docRate,
            settings.minSessionsForClassification,
            settings.minSessionsForClassification
          );
          const docMeta = getAttendanceStatusMetaByTier(docTier, settings.minSessionsForClassification);
          map.set(s.id, {
            ...computed,
            attendanceRate: docRate,
            hasRecords: true,
            tier: docTier,
            statusMeta: docMeta,
            trailingConsecutiveAbsences: effectiveTrailingAbs,
          });
          return;
        }

        if (effectiveTrailingAbs !== computed.trailingConsecutiveAbsences) {
          map.set(s.id, {
            ...computed,
            trailingConsecutiveAbsences: effectiveTrailingAbs,
          });
          return;
        }
      }

      map.set(s.id, computed);
    });
    return map;
  }, [activeStudents, evaluations, attendanceRecords, advanced.period, periodBounds, settings]);

  // Helper to get guaranteed metrics for a student
  const getStudentMetrics = useCallback(
    (studentId: string): UnifiedStudentAttendance => {
      const existing = studentStatsMap.get(studentId);
      if (existing) return existing;
      const emptyIdx = { byStudent: new Map() };
      return computeUnifiedStudentAttendance(studentId, emptyIdx, { settings });
    },
    [studentStatsMap, settings]
  );

  // Non-overlapping status counts (respecting circle filter so counts strictly sum to total)
  // منتظمون + متابعة + تدخل + جدد === الكل
  const statusCounts = useMemo(() => {
    let total = 0;
    let regular = 0;
    let followUp = 0;
    let needsIntervention = 0;
    let newCount = 0;

    activeStudents.forEach((s) => {
      if (circleFilter !== 'all' && s.circleId !== circleFilter) return;
      total++;
      const m = getStudentMetrics(s.id);
      if (m.tier === 'regular') regular++;
      else if (m.tier === 'follow_up') followUp++;
      else if (m.tier === 'needs_intervention') needsIntervention++;
      else newCount++;
    });

    return {
      total,
      regular,
      followUp,
      needsIntervention,
      newCount,
    };
  }, [activeStudents, circleFilter, getStudentMetrics]);

  // Data completeness counts (complete vs incomplete profiles, respecting circle filter)
  const dataCounts = useMemo(() => {
    let complete = 0;
    let incomplete = 0;
    activeStudents.forEach((s) => {
      if (circleFilter !== 'all' && s.circleId !== circleFilter) return;
      if (hasMissingStudentData(s)) incomplete++;
      else complete++;
    });
    return { complete, incomplete, total: complete + incomplete };
  }, [activeStudents, circleFilter]);

  // Count of active filters inside «تصفية (N)»
  const advancedFilterCount = useMemo(() => {
    let count = 0;
    if (advanced.recentDropout) count++;
    if (advanced.frequentAbsence) count++;
    if (advanced.consecutiveAbsence) count++;
    if (advanced.absentThisWeek) count++;
    if (advanced.dataCompleteness !== 'all') count++;
    if (advanced.period !== 'all') count++;
    const defaultDir: SortDir = isAlphaSort(advanced.sortBy) ? 'asc' : 'desc';
    if (advanced.sortBy !== 'points' || advanced.sortDir !== defaultDir) count++;
    return count;
  }, [advanced]);

  // Filter and sort students
  const rankedStudents = useMemo(() => {
    const q = search.trim();
    const filtered = activeStudents.filter((s) => {
      if (circleFilter !== 'all' && s.circleId !== circleFilter) return false;
      if (q && !s.name.includes(q)) return false;
      if (advanced.dataCompleteness === 'incomplete' && !hasMissingStudentData(s)) {
        return false;
      }
      if (advanced.dataCompleteness === 'complete' && hasMissingStudentData(s)) {
        return false;
      }

      const m = getStudentMetrics(s.id);

      if (selectedTiers.length > 0 && !selectedTiers.includes(m.tier)) {
        return false;
      }

      if (
        advanced.recentDropout &&
        m.trailingConsecutiveAbsences < advanced.recentDropoutMin
      ) {
        return false;
      }

      if (
        advanced.frequentAbsence &&
        m.absentDays < advanced.frequentAbsenceMin
      ) {
        return false;
      }

      if (advanced.consecutiveAbsence && m.trailingConsecutiveAbsences < 2) {
        return false;
      }

      if (advanced.absentThisWeek && !m.absentThisWeek) {
        return false;
      }

      return true;
    });

    const dirFactor = advanced.sortDir === 'desc' ? 1 : -1;

    return [...filtered].sort((a, b) => {
      if (advanced.sortBy === 'name') {
        const cmp = a.name.localeCompare(b.name, 'ar');
        return advanced.sortDir === 'asc' ? cmp : -cmp;
      }

      if (advanced.sortBy === 'circle') {
        const infoA = circleInfoMap.get(a.circleId);
        const infoB = circleInfoMap.get(b.circleId);
        const primaryA = infoA?.teacherName || infoA?.name || '';
        const primaryB = infoB?.teacherName || infoB?.name || '';
        if (!primaryA && primaryB) return 1;
        if (primaryA && !primaryB) return -1;
        const cmp =
          primaryA.localeCompare(primaryB, 'ar') ||
          (infoA?.name || '').localeCompare(infoB?.name || '', 'ar');
        const primaryCmp = advanced.sortDir === 'asc' ? cmp : -cmp;
        return primaryCmp !== 0 ? primaryCmp : a.name.localeCompare(b.name, 'ar');
      }

      const statsA = getStudentMetrics(a.id);
      const statsB = getStudentMetrics(b.id);
      const rateA = statsA.hasRecords ? statsA.attendanceRate : -1;
      const rateB = statsB.hasRecords ? statsB.attendanceRate : -1;

      if (advanced.sortBy === 'points') {
        if (b.currentPoints !== a.currentPoints) {
          return (b.currentPoints - a.currentPoints) * dirFactor;
        }
        // Secondary attendance criterion for ties
        if (rateB !== rateA) return rateB - rateA;
        if (statsB.effectivePresent !== statsA.effectivePresent) {
          return statsB.effectivePresent - statsA.effectivePresent;
        }
        return a.name.localeCompare(b.name, 'ar');
      }

      if (advanced.sortBy === 'attendance') {
        // Unrecorded students always stay at the bottom
        if (statsA.hasRecords !== statsB.hasRecords) {
          return statsA.hasRecords ? -1 : 1;
        }
        if (rateB !== rateA) {
          return (rateB - rateA) * dirFactor;
        }
        if (advanced.sortDir === 'asc') {
          // Worst-first tie-breakers: more absences first, then fewer points
          if (statsB.absentDays !== statsA.absentDays) {
            return statsB.absentDays - statsA.absentDays;
          }
          if (a.currentPoints !== b.currentPoints) {
            return a.currentPoints - b.currentPoints;
          }
          return a.name.localeCompare(b.name, 'ar');
        }
        if (statsB.countedSessions !== statsA.countedSessions) {
          return statsB.countedSessions - statsA.countedSessions;
        }
        if (b.currentPoints !== a.currentPoints) {
          return b.currentPoints - a.currentPoints;
        }
        return a.name.localeCompare(b.name, 'ar');
      }

      // absences
      if (statsB.absentDays !== statsA.absentDays) {
        return (statsB.absentDays - statsA.absentDays) * dirFactor;
      }
      if (rateA !== rateB) return rateA - rateB;
      if (a.currentPoints !== b.currentPoints) {
        return a.currentPoints - b.currentPoints;
      }
      return a.name.localeCompare(b.name, 'ar');
    });
  }, [
    activeStudents,
    circleFilter,
    search,
    selectedTiers,
    advanced,
    getStudentMetrics,
    circleInfoMap,
  ]);

  // Competition rank calculation with shared tie indicator (e.g. "4=")
  const rankDisplayList = useMemo(() => {
    const getMetric = (s: Student): number | null => {
      if (advanced.sortBy === 'points') return s.currentPoints;
      const st = getStudentMetrics(s.id);
      if (advanced.sortBy === 'attendance') {
        return st.hasRecords ? st.attendanceRate : null;
      }
      if (advanced.sortBy === 'absences') return st.absentDays;
      return null;
    };

    const metrics = rankedStudents.map(getMetric);
    const ranks: number[] = [];

    for (let i = 0; i < rankedStudents.length; i++) {
      if (i === 0 || metrics[i] === null || metrics[i] !== metrics[i - 1]) {
        ranks.push(i + 1);
      } else {
        ranks.push(ranks[i - 1]);
      }
    }

    return rankedStudents.map((_, i) => {
      const m = metrics[i];
      const isTied =
        m !== null &&
        ((i > 0 && metrics[i - 1] === m) ||
          (i < rankedStudents.length - 1 && metrics[i + 1] === m));
      return {
        rank: ranks[i],
        isTied,
        label: isTied ? `${ranks[i]}=` : `${ranks[i]}`,
      };
    });
  }, [rankedStudents, advanced.sortBy, getStudentMetrics]);

  const hasAnyActiveFilter =
    search.trim().length > 0 ||
    circleFilter !== 'all' ||
    selectedTiers.length > 0 ||
    advancedFilterCount > 0;

  // Compact 3-Card Podium Logic (shown only on default merit view without narrowing filters)
  const podiumAnalysis = useMemo(() => {
    const isMeritSort =
      advanced.sortDir === 'desc' &&
      (advanced.sortBy === 'points' || advanced.sortBy === 'attendance');
    const hasNarrowingFilter =
      search.trim().length > 0 ||
      selectedTiers.length > 0 ||
      advanced.recentDropout ||
      advanced.frequentAbsence ||
      advanced.consecutiveAbsence ||
      advanced.absentThisWeek ||
      advanced.dataCompleteness !== 'all';

    if (hasNarrowingFilter || !isMeritSort || rankedStudents.length < 3) {
      return {
        showPodium: false,
        entries: [] as { student: Student; rankLabel: string }[],
      };
    }

    const top3 = rankedStudents.slice(0, 3);
    const hasStrength = top3.every((s) => {
      if (advanced.sortBy === 'points') return s.currentPoints > 0;
      const st = getStudentMetrics(s.id);
      return st.hasRecords && st.effectivePresent > 0;
    });

    if (!hasStrength) {
      return { showPodium: false, entries: [] };
    }

    const entries = top3.map((student, idx) => ({
      student,
      rankLabel: rankDisplayList[idx]?.label || String(idx + 1),
    }));

    return { showPodium: true, entries };
  }, [
    search,
    selectedTiers,
    advanced,
    rankedStudents,
    getStudentMetrics,
    rankDisplayList,
  ]);

  const showPodium = podiumAnalysis.showPodium;
  const listOffset = showPodium ? 3 : 0;
  const listStudents = showPodium ? rankedStudents.slice(3) : rankedStudents;
  const paginatedStudents = listStudents.slice(0, visibleCount);

  const resetAdvancedDefaults = useCallback(
    (): AdvancedFilterState => ({
      recentDropout: false,
      recentDropoutMin: settings.recentDropoutSessions,
      frequentAbsence: false,
      frequentAbsenceMin: settings.frequentAbsenceThreshold,
      consecutiveAbsence: false,
      absentThisWeek: false,
      dataCompleteness: 'all',
      period: 'all',
      sortBy: 'points',
      sortDir: 'desc',
    }),
    [settings.recentDropoutSessions, settings.frequentAbsenceThreshold]
  );

  const clearAllFilters = () => {
    const clean = resetAdvancedDefaults();
    setSearch('');
    setCircleFilter('all');
    setSelectedTiers([]);
    setAdvanced(clean);
    setDraftAdvanced(clean);
    setFilterPanelOpen(false);
  };

  const handleOpenFilterPanel = () => {
    setDraftAdvanced(advanced);
    setShowDropoutTip(false);
    setFilterPanelOpen((prev) => !prev);
  };

  const handleApplyDraftFilters = () => {
    setAdvanced(draftAdvanced);
    setFilterPanelOpen(false);
  };

  const handleClearDraftAndApply = () => {
    clearAllFilters();
  };

  const handleSortColumn = (field: SortBy) => {
    setAdvanced((prev) => {
      if (prev.sortBy === field) {
        return {
          ...prev,
          sortDir: prev.sortDir === 'desc' ? 'asc' : 'desc',
        };
      }
      return {
        ...prev,
        sortBy: field,
        sortDir: isAlphaSort(field) ? 'asc' : 'desc',
      };
    });
  };

  const handleSortDirection = (field: SortBy, dir: SortDir) => {
    setAdvanced((prev) => ({
      ...prev,
      sortBy: field,
      sortDir: dir,
    }));
  };

  // Non-overlapping status selection handlers (start from worst attendance on متابعة / تدخل)
  const applyTierSelection = useCallback((nextTiers: AttendanceStatusTier[]) => {
    setSelectedTiers(nextTiers);
    const worstFirst =
      nextTiers.length > 0 &&
      nextTiers.every((t) => t === 'follow_up' || t === 'needs_intervention');
    setAdvanced((prev) => {
      if (worstFirst) {
        return { ...prev, sortBy: 'attendance', sortDir: 'asc' };
      }
      if (prev.sortBy === 'attendance' && prev.sortDir === 'asc') {
        return { ...prev, sortBy: 'points', sortDir: 'desc' };
      }
      return prev;
    });
  }, []);

  const handleSelectSingleTier = (tier: AttendanceStatusTier) => {
    const nextTiers: AttendanceStatusTier[] =
      selectedTiers.length === 1 && selectedTiers[0] === tier ? [] : [tier];
    applyTierSelection(nextTiers);
  };

  // Requirement 8 (from prior spec): Sort arrow rendered ONLY on the active column
  const renderActiveSortIcon = (field: SortBy) => {
    if (advanced.sortBy !== field) return null;
    return advanced.sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-teal-700 shrink-0" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-teal-700 shrink-0" />
    );
  };

  // Active removable filter chips (requirement 9)
  const activeFilterChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; onRemove: () => void }> = [];

    if (search.trim()) {
      chips.push({
        id: 'search',
        label: `بحث: ${search.trim()}`,
        onRemove: () => setSearch(''),
      });
    }

    if (circleFilter !== 'all') {
      const cInfo = circleInfoMap.get(circleFilter);
      chips.push({
        id: 'circle',
        label: `الحلقة: ${cInfo?.teacherName || cInfo?.name || 'محددة'}`,
        onRemove: () => setCircleFilter('all'),
      });
    }

    selectedTiers.forEach((tier) => {
      chips.push({
        id: `tier-${tier}`,
        label: `الحالة: ${TIER_FILTER_LABELS[tier]}`,
        onRemove: () =>
          applyTierSelection(selectedTiers.filter((t) => t !== tier)),
      });
    });

    if (advanced.recentDropout) {
      chips.push({
        id: 'dropout',
        label: `منقطع مؤخراً (آخر ${advanced.recentDropoutMin} جلسات)`,
        onRemove: () =>
          setAdvanced((prev) => ({ ...prev, recentDropout: false })),
      });
    }

    if (advanced.frequentAbsence) {
      chips.push({
        id: 'frequent',
        label: `غياب متكرر (≥ ${advanced.frequentAbsenceMin})`,
        onRemove: () =>
          setAdvanced((prev) => ({ ...prev, frequentAbsence: false })),
      });
    }

    if (advanced.consecutiveAbsence) {
      chips.push({
        id: 'consecutive',
        label: 'غياب متتالٍ (≥ 2)',
        onRemove: () =>
          setAdvanced((prev) => ({ ...prev, consecutiveAbsence: false })),
      });
    }

    if (advanced.absentThisWeek) {
      chips.push({
        id: 'weekAbs',
        label: 'غاب هذا الأسبوع',
        onRemove: () =>
          setAdvanced((prev) => ({ ...prev, absentThisWeek: false })),
      });
    }

    if (advanced.dataCompleteness !== 'all') {
      chips.push({
        id: 'dataCompleteness',
        label:
          advanced.dataCompleteness === 'incomplete'
            ? 'البيانات: ناقصة'
            : 'البيانات: مكتملة',
        onRemove: () =>
          setAdvanced((prev) => ({ ...prev, dataCompleteness: 'all' })),
      });
    }

    if (advanced.period !== 'all') {
      chips.push({
        id: 'period',
        label: `الفترة: ${PERIOD_LABELS[advanced.period]}`,
        onRemove: () => setAdvanced((prev) => ({ ...prev, period: 'all' })),
      });
    }

    const defaultDir: SortDir = isAlphaSort(advanced.sortBy) ? 'asc' : 'desc';
    if (advanced.sortBy !== 'points' || advanced.sortDir !== defaultDir) {
      chips.push({
        id: 'sort',
        label: `الترتيب: ${SORT_LABELS[advanced.sortBy]} (${
          advanced.sortDir === 'desc' ? 'تنازلي' : 'تصاعدي'
        })`,
        onRemove: () =>
          setAdvanced((prev) => ({
            ...prev,
            sortBy: 'points',
            sortDir: 'desc',
          })),
      });
    }

    return chips;
  }, [search, circleFilter, circleInfoMap, selectedTiers, advanced, applyTierSelection]);

  const handleShowMissingHint = (e: React.MouseEvent, student: Student) => {
    e.stopPropagation();
    showToast(getMissingStudentDataTooltip(student), 'info');
  };

  const handleOpenStudentModal = (student: Student) => {
    setSelectedStudent(student);
    setEditingNote(student.attentionReason || '');
    setShowNationalId(false);
    setShowClearConfirm(false);
  };

  const handleShowIdWithAudit = () => {
    if (!selectedStudent) return;
    setShowNationalId(true);
    repository.addAuditLog({
      actorId: 'supervisor',
      actorName: 'المشرف العام',
      actorRole: 'supervisor',
      action: 'عرض بيانات حساسة',
      details: `تمت معاينة رقم الهوية الوطنية للطالب (${selectedStudent.name})`,
      targetType: 'student',
      targetId: selectedStudent.id,
    });
    showToast('تم إظهار الهوية وتسجيل إجراء المعاينة في سجل التدقيق', 'info');
  };

  const handleSaveNote = () => {
    if (!selectedStudent) return;
    const updated: Student = {
      ...selectedStudent,
      attentionReason: editingNote.trim() || undefined,
    };

    const res = repository.saveStudent(updated, {
      id: 'supervisor',
      name: 'المشرف العام',
      role: 'supervisor',
    });

    if (res.success) {
      showToast('تم حفظ ملاحظات الطالب بنجاح', 'success');
      setSelectedStudent(updated);
    } else {
      showToast(res.message, 'error');
    }
  };

  const handleClearNoteConfirm = () => {
    if (!selectedStudent) return;
    const updated: Student = {
      ...selectedStudent,
      attentionReason: undefined,
      consecutiveAbsences: 0,
      daysWithoutLog: 0,
    };

    const res = repository.saveStudent(updated, {
      id: 'supervisor',
      name: 'المشرف العام',
      role: 'supervisor',
    });

    if (res.success) {
      showToast('تمت إزالة الملاحظة وتحديث السجل بنجاح', 'info');
      setEditingNote('');
      setShowClearConfirm(false);
      setSelectedStudent(updated);
    }
  };

  const maskNationalId = (idStr?: string) => {
    const base = (idStr || '').trim();
    if (!base) return '—';
    if (base.length <= 4) return '****';
    const prefixLen = Math.min(4, Math.max(2, base.length - 4));
    return base.slice(0, prefixLen) + '****' + base.slice(-2);
  };

  // Shared Filter Panel Body (used inside Mobile Bottom Sheet & Desktop Dropdown Panel)
  const renderFilterPanelBody = () => (
    <div className="space-y-4 text-right">
      {/* 1. Absence Filters */}
      <div className="space-y-2">
        <h4 className="text-[11px] font-black text-slate-500">الغياب والانقطاع</h4>

        {/* منقطع مؤخراً */}
        <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
              <input
                type="checkbox"
                checked={draftAdvanced.recentDropout}
                onChange={(e) =>
                  setDraftAdvanced((prev) => ({
                    ...prev,
                    recentDropout: e.target.checked,
                  }))
                }
                className="w-4 h-4 rounded accent-teal-700 cursor-pointer shrink-0"
              />
              <span className="text-xs font-extrabold text-slate-800 truncate">
                منقطع مؤخراً
              </span>
            </label>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowDropoutTip((v) => !v)}
                className="p-1 rounded-lg text-slate-400 hover:text-teal-700 hover:bg-white cursor-pointer"
                title={`الطالب الذي غاب آخر ${draftAdvanced.recentDropoutMin} جلسات متتالية بغض النظر عن نسبته الكلية`}
                aria-label="تعريف منقطع مؤخراً"
              >
                <Info className="w-3.5 h-3.5" />
              </button>
              <div className="flex items-center gap-1 text-[11px] font-bold text-slate-600">
                <span>آخر</span>
                <input
                  type="number"
                  min={2}
                  max={15}
                  value={draftAdvanced.recentDropoutMin}
                  onChange={(e) =>
                    setDraftAdvanced((prev) => ({
                      ...prev,
                      recentDropout: true,
                      recentDropoutMin: Math.max(
                        2,
                        Math.min(15, Number(e.target.value) || 2)
                      ),
                    }))
                  }
                  aria-label="عدد الجلسات المتتالية للانقطاع"
                  className="w-12 h-7 text-center rounded-lg border border-slate-200 bg-white text-xs font-black tabular-nums focus:border-teal-600 focus:outline-hidden"
                />
                <span>جلسات</span>
              </div>
            </div>
          </div>

          {showDropoutTip && (
            <p className="text-[11px] text-slate-600 bg-white border border-slate-200/80 rounded-lg px-2.5 py-1.5 leading-relaxed">
              الطالب الذي غاب آخر {draftAdvanced.recentDropoutMin} جلسات مرصودة متتالية بغض النظر عن نسبة حضوره الكلية.
            </p>
          )}
        </div>

        {/* غياب متكرر (≥ N مرات، قابل للتعديل) */}
        <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
            <input
              type="checkbox"
              checked={draftAdvanced.frequentAbsence}
              onChange={(e) =>
                setDraftAdvanced((prev) => ({
                  ...prev,
                  frequentAbsence: e.target.checked,
                }))
              }
              className="w-4 h-4 rounded accent-teal-700 cursor-pointer shrink-0"
            />
            <span className="text-xs font-extrabold text-slate-800 truncate">
              غياب متكرر
            </span>
          </label>
          <div className="flex items-center gap-1 text-[11px] font-bold text-slate-600 shrink-0">
            <span>≥</span>
            <input
              type="number"
              min={1}
              max={30}
              value={draftAdvanced.frequentAbsenceMin}
              onChange={(e) =>
                setDraftAdvanced((prev) => ({
                  ...prev,
                  frequentAbsence: true,
                  frequentAbsenceMin: Math.max(
                    1,
                    Math.min(30, Number(e.target.value) || 1)
                  ),
                }))
              }
              aria-label="الحد الأدنى لمرات الغياب"
              className="w-12 h-7 text-center rounded-lg border border-slate-200 bg-white text-xs font-black tabular-nums focus:border-teal-600 focus:outline-hidden"
            />
            <span>مرات</span>
          </div>
        </div>

        {/* غياب متتالٍ + غاب هذا الأسبوع */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 flex items-center gap-2 cursor-pointer hover:bg-slate-100/70 transition-colors">
            <input
              type="checkbox"
              checked={draftAdvanced.consecutiveAbsence}
              onChange={(e) =>
                setDraftAdvanced((prev) => ({
                  ...prev,
                  consecutiveAbsence: e.target.checked,
                }))
              }
              className="w-4 h-4 rounded accent-teal-700 cursor-pointer shrink-0"
            />
            <span className="text-xs font-bold text-slate-800 leading-snug">
              غياب متتالٍ (آخر جلستين فأكثر)
            </span>
          </label>

          <label className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 flex items-center gap-2 cursor-pointer hover:bg-slate-100/70 transition-colors">
            <input
              type="checkbox"
              checked={draftAdvanced.absentThisWeek}
              onChange={(e) =>
                setDraftAdvanced((prev) => ({
                  ...prev,
                  absentThisWeek: e.target.checked,
                }))
              }
              className="w-4 h-4 rounded accent-teal-700 cursor-pointer shrink-0"
            />
            <span className="text-xs font-bold text-slate-800 leading-snug">
              غاب هذا الأسبوع
            </span>
          </label>
        </div>
      </div>

      {/* 2. Data Completeness Filter (الكل / بيانات مكتملة / بيانات ناقصة) */}
      <div className="pt-3 border-t border-slate-100 space-y-2">
        <span className="text-[11px] font-black text-slate-500 block">
          اكتمال بيانات الطالب
        </span>
        <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl">
          {(
            [
              { id: 'all', label: 'الكل' },
              { id: 'complete', label: 'بيانات مكتملة' },
              { id: 'incomplete', label: 'بيانات ناقصة' },
            ] as const
          ).map((opt) => {
            const active = draftAdvanced.dataCompleteness === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  setDraftAdvanced((prev) => ({
                    ...prev,
                    dataCompleteness: opt.id,
                  }))
                }
                className={`min-h-[36px] px-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-teal-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Period Selector (أسبوع / شهر / الكل) */}
      <div className="pt-3 border-t border-slate-100 space-y-2">
        <span className="text-[11px] font-black text-slate-500 block">
          الفترة الزمنية
        </span>
        <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl">
          {(['week', 'month', 'all'] as const).map((p) => {
            const active = draftAdvanced.period === p;
            return (
              <button
                key={p}
                type="button"
                onClick={() =>
                  setDraftAdvanced((prev) => ({ ...prev, period: p }))
                }
                className={`min-h-[36px] rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-teal-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {PERIOD_LABELS[p]}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Sort Field & Direction */}
      <div className="pt-3 border-t border-slate-100 space-y-2">
        <span className="text-[11px] font-black text-slate-500 block">
          الترتيب
        </span>
        <div className="flex items-center gap-2">
          <select
            value={draftAdvanced.sortBy}
            onChange={(e) => {
              const nextField = e.target.value as SortBy;
              setDraftAdvanced((prev) => ({
                ...prev,
                sortBy: nextField,
                sortDir: isAlphaSort(nextField) ? 'asc' : 'desc',
              }));
            }}
            aria-label="ترتيب حسب"
            className="flex-1 min-h-[38px] px-2.5 text-xs font-bold text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-teal-600 focus:outline-hidden cursor-pointer"
          >
            {VALID_SORTS.map((field) => (
              <option key={field} value={field}>
                {SORT_LABELS[field]}
              </option>
            ))}
          </select>

          <div className="inline-flex bg-slate-100 p-1 rounded-xl shrink-0">
            <button
              type="button"
              onClick={() =>
                setDraftAdvanced((prev) => ({ ...prev, sortDir: 'desc' }))
              }
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                draftAdvanced.sortDir === 'desc'
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-600'
              }`}
            >
              تنازلي
            </button>
            <button
              type="button"
              onClick={() =>
                setDraftAdvanced((prev) => ({ ...prev, sortDir: 'asc' }))
              }
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                draftAdvanced.sortDir === 'asc'
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-600'
              }`}
            >
              تصاعدي
            </button>
          </div>
        </div>
      </div>

      {/* Footer Actions: تطبيق & مسح الكل */}
      <div className="pt-3 border-t border-slate-100 flex items-center gap-2">
        <button
          type="button"
          onClick={handleApplyDraftFilters}
          className="flex-1 min-h-[42px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold transition-colors cursor-pointer shadow-2xs"
        >
          تطبيق
        </button>
        <button
          type="button"
          onClick={handleClearDraftAndApply}
          className="min-h-[42px] px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
        >
          مسح الكل
        </button>
      </div>
    </div>
  );

  // Format attendance display text «حضور X من Y» + optional separate «معتذر E»
  const renderAttendanceSummary = (
    stats: UnifiedStudentAttendance,
    compact = false
  ) => {
    if (!stats.hasRecords && stats.excusedDays === 0) {
      return <span className="text-slate-400 font-medium">بلا رصد</span>;
    }

    return (
      <span className="inline-flex items-center gap-1.5 flex-wrap justify-center tabular-nums">
        {stats.hasRecords ? (
          <span className={`font-bold ${stats.statusMeta.textClass}`}>
            حضور {stats.effectivePresent} من {stats.countedSessions}
          </span>
        ) : (
          <span className="text-slate-400 font-medium">حضور 0 من 0</span>
        )}
        {stats.excusedDays > 0 && (
          <span
            className={`${
              compact ? 'text-[10px]' : 'text-[10.5px]'
            } text-slate-500 font-semibold`}
            title="أيام الغياب بعذر (معتذر)"
          >
            · معتذر {stats.excusedDays}
          </span>
        )}
      </span>
    );
  };

  return (
    <div className="space-y-3 pb-10 select-text">
      {/* Sticky Filter Bar (pinned directly below 56px mobile / 64px desktop header) */}
      <div className="sticky top-14 md:top-16 z-20 -mx-3 px-3 py-2.5 bg-slate-50/95 backdrop-blur-md border-b border-slate-200/90 md:mx-0 md:rounded-2xl md:bg-white/95 md:px-3.5 md:py-3 md:border md:border-slate-200/90 md:shadow-xs space-y-2.5">
        {/* Row 1: Exactly 3 Visible Controls — Search, Circle Dropdown, «تصفية (N)» */}
        <div className="flex items-center gap-2">
          {/* 1. Search Input */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم الطالب..."
              className="w-full pr-9 pl-8 py-1.5 text-xs sm:text-[13px] rounded-xl bg-white md:bg-slate-50 border border-slate-200 focus:bg-white focus:outline-hidden focus:border-teal-600 min-h-[40px] placeholder:text-slate-400 font-medium"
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

          {/* 2. Circle Dropdown (Teacher name only) */}
          <select
            value={circleFilter}
            onChange={(e) => setCircleFilter(e.target.value)}
            aria-label="تصفية حسب المعلم"
            className="w-[42%] sm:w-48 md:w-56 px-2.5 py-1.5 text-xs rounded-xl bg-white md:bg-slate-50 border border-slate-200 text-slate-800 font-bold min-h-[40px] cursor-pointer focus:bg-white focus:outline-hidden focus:border-teal-600 shrink-0"
          >
            <option value="all">جميع الحلقات</option>
            {circles.map((c) => {
              const teacherName = getCircleTeacherName(c);
              return (
                <option key={c.id} value={c.id}>
                  {teacherName || c.name}
                </option>
              );
            })}
          </select>

          {/* 3. Filter Button «تصفية (N)» + Desktop Dropdown Panel (hidden on mobile) */}
          <div className="hidden md:block relative shrink-0" ref={filterPopoverRef}>
            <button
              type="button"
              onClick={handleOpenFilterPanel}
              aria-expanded={filterPanelOpen}
              aria-haspopup="dialog"
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                advancedFilterCount > 0 || filterPanelOpen
                  ? 'bg-teal-700 text-white border-teal-800 shadow-2xs'
                  : 'bg-white md:bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>تصفية</span>
              {advancedFilterCount > 0 && (
                <span className="tabular-nums font-black text-[11px] bg-white/20 px-1.5 py-0.5 rounded-md leading-none">
                  {advancedFilterCount}
                </span>
              )}
            </button>

            {/* Desktop Dropdown Panel */}
            {filterPanelOpen && (
              <div
                role="dialog"
                aria-label="خيارات التصفية"
                className="hidden md:block absolute left-0 mt-2 w-[380px] bg-white rounded-2xl border border-slate-200 shadow-2xl p-4 z-40 animate-fade-in"
              >
                <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-slate-100">
                  <span className="text-xs font-black text-slate-900">
                    خيارات التصفية والترتيب
                  </span>
                  <button
                    type="button"
                    onClick={() => setFilterPanelOpen(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                    aria-label="إغلاق"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {renderFilterPanelBody()}
              </div>
            )}
          </div>
        </div>

        {/* Row 2: Single Non-Overlapping Status Bar (الكل · منتظمون · متابعة · تدخل · جدد) + Multi-Select Hint */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {/* الكل (N) */}
          <button
            type="button"
            onClick={() => applyTierSelection([])}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-bold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              selectedTiers.length === 0
                ? 'bg-teal-700 text-white border-teal-800 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <span>الكل</span>
            <span
              className={`tabular-nums text-[10.5px] font-black ${
                selectedTiers.length === 0 ? 'text-teal-100' : 'text-slate-400'
              }`}
            >
              {statusCounts.total}
            </span>
          </button>

          {/* منتظمون */}
          <button
            type="button"
            onClick={() => handleSelectSingleTier('regular')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-bold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              selectedTiers.includes('regular')
                ? 'bg-emerald-700 text-white border-emerald-800 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50/60'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                selectedTiers.includes('regular') ? 'bg-emerald-200' : 'bg-emerald-600'
              }`}
            />
            <span>منتظمون</span>
            <span
              className={`tabular-nums text-[10.5px] font-black ${
                selectedTiers.includes('regular') ? 'text-emerald-100' : 'text-slate-400'
              }`}
            >
              {statusCounts.regular}
            </span>
          </button>

          {/* متابعة */}
          <button
            type="button"
            onClick={() => handleSelectSingleTier('follow_up')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-bold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              selectedTiers.includes('follow_up')
                ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50/60'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                selectedTiers.includes('follow_up') ? 'bg-amber-100' : 'bg-amber-500'
              }`}
            />
            <span>متابعة</span>
            <span
              className={`tabular-nums text-[10.5px] font-black ${
                selectedTiers.includes('follow_up') ? 'text-amber-100' : 'text-slate-400'
              }`}
            >
              {statusCounts.followUp}
            </span>
          </button>

          {/* تدخل */}
          <button
            type="button"
            onClick={() => handleSelectSingleTier('needs_intervention')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-bold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              selectedTiers.includes('needs_intervention')
                ? 'bg-rose-600 text-white border-rose-700 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-rose-50/60'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                selectedTiers.includes('needs_intervention')
                  ? 'bg-rose-100'
                  : 'bg-rose-600'
              }`}
            />
            <span>تدخل</span>
            <span
              className={`tabular-nums text-[10.5px] font-black ${
                selectedTiers.includes('needs_intervention')
                  ? 'text-rose-100'
                  : 'text-slate-400'
              }`}
            >
              {statusCounts.needsIntervention}
            </span>
          </button>

          {/* جدد (< minSessionsForClassification) — excluded from tiers above so sum strictly equals الكل */}
          {statusCounts.newCount > 0 && (
            <button
              type="button"
              onClick={() => handleSelectSingleTier('new')}
              title={`أقل من ${settings.minSessionsForClassification} جلسات مرصودة`}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-bold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                selectedTiers.includes('new')
                  ? 'bg-slate-700 text-white border-slate-800 shadow-2xs'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  selectedTiers.includes('new') ? 'bg-slate-300' : 'bg-slate-400'
                }`}
              />
              <span>جدد</span>
              <span
                className={`tabular-nums text-[10.5px] font-black ${
                  selectedTiers.includes('new') ? 'text-slate-200' : 'text-slate-400'
                }`}
              >
                {statusCounts.newCount}
              </span>
            </button>
          )}

        </div>

        {/* Row 2b: Data Completeness Filter Bar (بيانات مكتملة / بيانات ناقصة) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          <span className="text-[11px] font-extrabold text-slate-500 shrink-0 pl-0.5">
            البيانات:
          </span>

          <button
            type="button"
            onClick={() =>
              setAdvanced((prev) => ({ ...prev, dataCompleteness: 'all' }))
            }
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              advanced.dataCompleteness === 'all'
                ? 'bg-teal-700 text-white border-teal-800 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <span>الكل</span>
            <span
              className={`tabular-nums text-[10px] font-black ${
                advanced.dataCompleteness === 'all' ? 'text-teal-100' : 'text-slate-400'
              }`}
            >
              {dataCounts.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setAdvanced((prev) => ({
                ...prev,
                dataCompleteness:
                  prev.dataCompleteness === 'complete' ? 'all' : 'complete',
              }))
            }
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              advanced.dataCompleteness === 'complete'
                ? 'bg-emerald-700 text-white border-emerald-800 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50/60'
            }`}
          >
            <Check
              className={`w-3 h-3 shrink-0 ${
                advanced.dataCompleteness === 'complete'
                  ? 'text-emerald-100'
                  : 'text-emerald-600'
              }`}
            />
            <span>بيانات مكتملة</span>
            <span
              className={`tabular-nums text-[10px] font-black ${
                advanced.dataCompleteness === 'complete'
                  ? 'text-emerald-100'
                  : 'text-slate-400'
              }`}
            >
              {dataCounts.complete}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setAdvanced((prev) => ({
                ...prev,
                dataCompleteness:
                  prev.dataCompleteness === 'incomplete' ? 'all' : 'incomplete',
              }))
            }
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              advanced.dataCompleteness === 'incomplete'
                ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50/60'
            }`}
          >
            <AlertCircle
              className={`w-3 h-3 shrink-0 ${
                advanced.dataCompleteness === 'incomplete'
                  ? 'text-amber-100'
                  : 'text-amber-600'
              }`}
            />
            <span>بيانات ناقصة</span>
            <span
              className={`tabular-nums text-[10px] font-black ${
                advanced.dataCompleteness === 'incomplete'
                  ? 'text-amber-100'
                  : 'text-slate-400'
              }`}
            >
              {dataCounts.incomplete}
            </span>
          </button>
        </div>

        {/* Row 3: Active Removable Filter Chips + «عرض X من Y» */}
        {activeFilterChips.length > 0 && (
          <div className="flex items-center flex-wrap gap-1.5 pt-1 border-t border-slate-100">
            {activeFilterChips.map((chip) => (
              <span
                key={chip.id}
                className="inline-flex items-center gap-1 pl-1.5 pr-2.5 py-1 rounded-lg bg-teal-50 text-teal-900 border border-teal-200/80 text-[11px] font-bold"
              >
                <span>{chip.label}</span>
                <button
                  type="button"
                  onClick={chip.onRemove}
                  className="p-0.5 rounded hover:bg-teal-100 text-teal-700 cursor-pointer"
                  aria-label={`حذف فلتر ${chip.label}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}

            <button
              type="button"
              onClick={clearAllFilters}
              className="text-[11px] font-extrabold text-rose-700 hover:text-rose-800 px-2 py-1 rounded-lg hover:bg-rose-50 cursor-pointer"
            >
              مسح الكل
            </button>
          </div>
        )}
      </div>

      {/* Compact 3-Card Podium in One Row (Name + Points) */}
      {showPodium && (
        <div className="grid grid-cols-3 gap-2 w-full items-stretch">
          {[1, 0, 2].map((podiumIdx) => {
            const entry = podiumAnalysis.entries[podiumIdx];
            const student = entry.student;
            const isGold = podiumIdx === 0;
            const medal = podiumIdx === 0 ? '🥇' : podiumIdx === 1 ? '🥈' : '🥉';
            const incomplete = hasMissingStudentData(student);
            const missingTip = incomplete ? getMissingStudentDataTooltip(student) : '';
            const stats = getStudentMetrics(student.id);

            return (
              <div
                key={student.id}
                role="button"
                tabIndex={0}
                onClick={() => handleOpenStudentModal(student)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleOpenStudentModal(student);
                  }
                }}
                className={`rounded-xl px-2.5 py-2.5 text-center flex flex-col items-center justify-between gap-1 cursor-pointer transition-colors ${
                  isGold
                    ? 'bg-amber-50/60 border border-amber-300 hover:border-amber-400'
                    : 'bg-white border border-slate-200/90 hover:border-teal-300'
                }`}
              >
                <div className="flex items-center justify-center gap-1">
                  <span className="text-base leading-none">{medal}</span>
                  {entry.rankLabel.endsWith('=') && (
                    <span className="text-[10px] font-black text-amber-800 tabular-nums">
                      {entry.rankLabel}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-center gap-1 w-full min-w-0">
                  <span className="text-xs font-extrabold text-slate-900 truncate">
                    {student.name}
                  </span>
                  {incomplete && (
                    <button
                      type="button"
                      onClick={(e) => handleShowMissingHint(e, student)}
                      title={missingTip}
                      aria-label={missingTip}
                      className="text-amber-600 hover:text-amber-800 shrink-0 cursor-pointer"
                    >
                      <AlertCircle className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <span
                  className={`text-xs font-black tabular-nums ${
                    isGold ? 'text-amber-900' : 'text-teal-800'
                  }`}
                >
                  {advanced.sortBy === 'attendance'
                    ? `حضور ${stats.effectivePresent} من ${stats.countedSessions}`
                    : `${student.currentPoints} نقطة`}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Results Count Line & Mobile Quick Sort Arrows for Points and Attendance */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <span className="text-xs font-bold text-slate-500 tabular-nums">
          عرض <strong className="text-slate-900 font-black">{rankedStudents.length}</strong> من{' '}
          <strong className="text-slate-700 font-extrabold">{activeStudents.length}</strong>
          {advanced.period !== 'all' ? ` · ${periodBounds.label}` : ''}
        </span>

        {rankedStudents.length > 0 && (
          <div className="md:hidden flex items-center gap-1.5">
            {(['points', 'attendance'] as const).map((field) => {
              const label = field === 'points' ? 'النقاط' : 'الحضور';
              const isActive = advanced.sortBy === field;
              const isDesc = isActive && advanced.sortDir === 'desc';
              const isAsc = isActive && advanced.sortDir === 'asc';
              return (
                <div
                  key={field}
                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-xl border text-[11px] font-bold transition-colors ${
                    isActive
                      ? 'bg-teal-50 border-teal-300 text-teal-900'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSortColumn(field)}
                    className="px-1 py-1 cursor-pointer"
                  >
                    {label}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSortDirection(field, 'desc')}
                    title={`فرز ${label} تنازلياً`}
                    aria-label={`فرز ${label} تنازلياً`}
                    className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                      isDesc
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <ArrowDown className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSortDirection(field, 'asc')}
                    title={`فرز ${label} تصاعدياً`}
                    aria-label={`فرز ${label} تصاعدياً`}
                    className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                      isAsc
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <ArrowUp className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Student List: Empty State, Desktop Table, Mobile 2-Line Cards */}
      {rankedStudents.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
            <SearchX className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-black text-slate-800">لا نتائج مطابقة</p>
            <p className="text-xs text-slate-500 font-medium">
              جرّب تعديل معايير البحث أو مسح الفلاتر النشطة.
            </p>
          </div>
          {hasAnyActiveFilter && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>مسح جميع الفلاتر</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {listStudents.length > 0 && (
            <>
              {/* Desktop Data Table (Sort arrow ONLY on active column) */}
              <div className="hidden md:block bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-black text-slate-600">
                      <th className="py-2.5 px-3 w-16 text-center">الترتيب</th>
                      <th className="py-2 px-3">
                        <button
                          type="button"
                          onClick={() => handleSortColumn('name')}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                            advanced.sortBy === 'name'
                              ? 'text-teal-800 bg-teal-50/90'
                              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                          }`}
                        >
                          <span>اسم الطالب</span>
                          {renderActiveSortIcon('name')}
                        </button>
                      </th>
                      <th className="py-2 px-3">
                        <button
                          type="button"
                          onClick={() => handleSortColumn('circle')}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                            advanced.sortBy === 'circle'
                              ? 'text-teal-800 bg-teal-50/90'
                              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                          }`}
                        >
                          <span>المعلم والحلقة</span>
                          {renderActiveSortIcon('circle')}
                        </button>
                      </th>
                      <th className="py-2 px-3 w-48 text-center">
                        <div
                          className={`inline-flex items-center justify-center gap-0.5 px-1.5 py-0.5 rounded-lg transition-colors ${
                            advanced.sortBy === 'attendance'
                              ? 'text-teal-800 bg-teal-50/90'
                              : 'text-slate-600'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSortColumn('attendance')}
                            className="px-1 py-0.5 font-black hover:text-slate-900 cursor-pointer"
                          >
                            الحضور
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSortDirection('attendance', 'desc')}
                            title="فرز الحضور تنازلياً"
                            aria-label="فرز الحضور تنازلياً"
                            className={`w-5 h-5 rounded flex items-center justify-center transition-colors cursor-pointer ${
                              advanced.sortBy === 'attendance' &&
                              advanced.sortDir === 'desc'
                                ? 'bg-teal-700 text-white'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
                            }`}
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSortDirection('attendance', 'asc')}
                            title="فرز الحضور تصاعدياً"
                            aria-label="فرز الحضور تصاعدياً"
                            className={`w-5 h-5 rounded flex items-center justify-center transition-colors cursor-pointer ${
                              advanced.sortBy === 'attendance' &&
                              advanced.sortDir === 'asc'
                                ? 'bg-teal-700 text-white'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
                            }`}
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                        </div>
                      </th>
                      <th className="py-2 px-3 w-20 text-center">
                        <button
                          type="button"
                          onClick={() => handleSortColumn('absences')}
                          className={`inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                            advanced.sortBy === 'absences'
                              ? 'text-teal-800 bg-teal-50/90'
                              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                          }`}
                        >
                          <span>الغياب</span>
                          {renderActiveSortIcon('absences')}
                        </button>
                      </th>
                      <th className="py-2 px-3 w-32 text-left">
                        <div
                          className={`inline-flex items-center justify-end gap-0.5 px-1.5 py-0.5 rounded-lg transition-colors ${
                            advanced.sortBy === 'points'
                              ? 'text-teal-800 bg-teal-50/90'
                              : 'text-slate-600'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSortColumn('points')}
                            className="px-1 py-0.5 font-black hover:text-slate-900 cursor-pointer"
                          >
                            النقاط
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSortDirection('points', 'desc')}
                            title="فرز النقاط تنازلياً"
                            aria-label="فرز النقاط تنازلياً"
                            className={`w-5 h-5 rounded flex items-center justify-center transition-colors cursor-pointer ${
                              advanced.sortBy === 'points' &&
                              advanced.sortDir === 'desc'
                                ? 'bg-teal-700 text-white'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
                            }`}
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSortDirection('points', 'asc')}
                            title="فرز النقاط تصاعدياً"
                            aria-label="فرز النقاط تصاعدياً"
                            className={`w-5 h-5 rounded flex items-center justify-center transition-colors cursor-pointer ${
                              advanced.sortBy === 'points' &&
                              advanced.sortDir === 'asc'
                                ? 'bg-teal-700 text-white'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
                            }`}
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {paginatedStudents.map((student, index) => {
                      const rankInfo = rankDisplayList[listOffset + index];
                      const circleInfo = circleInfoMap.get(student.circleId);
                      const teacherName = circleInfo?.teacherName || '';
                      const circleName = circleInfo?.name || 'عامة';
                      const incomplete = hasMissingStudentData(student);
                      const missingTip = incomplete
                        ? getMissingStudentDataTooltip(student)
                        : '';
                      const stats = getStudentMetrics(student.id);
                      const statusTip =
                        stats.tier === 'new'
                          ? `جديد (${stats.countedSessions} من ${settings.minSessionsForClassification} جلسات للتصنيف)`
                          : `${stats.statusMeta.label} (${stats.attendanceRate}%)`;

                      return (
                        <tr
                          key={student.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => handleOpenStudentModal(student)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleOpenStudentModal(student);
                            }
                          }}
                          className="cursor-pointer transition-colors hover:bg-teal-50/40"
                        >
                          <td className="py-2.5 px-3 text-center font-black text-slate-600 tabular-nums">
                            {rankInfo?.label || listOffset + index + 1}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`w-2.5 h-2.5 rounded-full shrink-0 ${stats.statusMeta.dotClass}`}
                                title={statusTip}
                              />
                              <span className="font-bold text-slate-900">
                                {student.name}
                              </span>
                              {stats.tier === 'new' && (
                                <span
                                  className="text-[10px] font-bold text-slate-500 bg-slate-100 border border-slate-200/80 px-1.5 py-0.5 rounded-md"
                                  title={statusTip}
                                >
                                  جديد
                                </span>
                              )}
                              {incomplete && (
                                <button
                                  type="button"
                                  onClick={(e) => handleShowMissingHint(e, student)}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:text-amber-900 shrink-0 cursor-pointer"
                                  title={missingTip}
                                >
                                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                  <span>بيانات ناقصة</span>
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            {teacherName && (
                              <div className="text-xs font-bold text-slate-800 leading-snug">
                                {teacherName}
                              </div>
                            )}
                            <div
                              className={
                                teacherName
                                  ? 'text-[10px] text-slate-500 font-medium mt-0.5'
                                  : 'text-xs font-semibold text-slate-700 leading-snug'
                              }
                            >
                              {circleName}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {renderAttendanceSummary(stats)}
                          </td>
                          <td className="py-2.5 px-3 text-center font-bold tabular-nums">
                            {stats.hasRecords ? (
                              <span
                                className={
                                  stats.absentDays > 0
                                    ? 'text-rose-600'
                                    : 'text-slate-400'
                                }
                              >
                                {stats.absentDays}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-left font-black text-teal-800 tabular-nums">
                            {student.currentPoints}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile 2-Line Cards: Line 1 (Rank + Status Dot + Name + Points), Line 2 (Teacher · Circle + حضور X من Y · معتذر E) */}
              <div className="md:hidden space-y-1.5">
                {paginatedStudents.map((student, index) => {
                  const rankInfo = rankDisplayList[listOffset + index];
                  const circleInfo = circleInfoMap.get(student.circleId);
                  const teacherName = circleInfo?.teacherName || '';
                  const circleName = circleInfo?.name || 'عامة';
                  const incomplete = hasMissingStudentData(student);
                  const missingTip = incomplete
                    ? getMissingStudentDataTooltip(student)
                    : '';
                  const stats = getStudentMetrics(student.id);
                  const statusTip =
                    stats.tier === 'new'
                      ? `جديد (${stats.countedSessions} من ${settings.minSessionsForClassification} جلسات)`
                      : `${stats.statusMeta.label} (${stats.attendanceRate}%)`;

                  return (
                    <div
                      key={student.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => handleOpenStudentModal(student)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleOpenStudentModal(student);
                        }
                      }}
                      className="bg-white rounded-xl px-3 py-2.5 border border-slate-200/90 hover:border-teal-300 shadow-2xs transition-colors cursor-pointer space-y-1 select-text"
                    >
                      {/* Line 1: Rank + Status Dot + Name (+ New / Missing Data) + Points */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-black text-slate-500 tabular-nums shrink-0 min-w-[22px]">
                            {rankInfo?.label || listOffset + index + 1}
                          </span>
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${stats.statusMeta.dotClass}`}
                            title={statusTip}
                          />
                          <h4 className="text-[13px] font-bold text-slate-900 truncate">
                            {student.name}
                          </h4>
                          {stats.tier === 'new' && (
                            <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md shrink-0">
                              جديد
                            </span>
                          )}
                          {incomplete && (
                            <button
                              type="button"
                              onClick={(e) => handleShowMissingHint(e, student)}
                              title={missingTip}
                              aria-label={missingTip}
                              className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700 shrink-0 cursor-pointer"
                            >
                              <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            </button>
                          )}
                        </div>
                        <span className="text-xs font-black text-teal-800 tabular-nums shrink-0">
                          {student.currentPoints} ن
                        </span>
                      </div>

                      {/* Line 2: Teacher · Circle + حضور X من Y (· معتذر E) */}
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="truncate min-w-0">
                          {teacherName ? (
                            <>
                              <span className="font-bold text-slate-700">
                                {teacherName}
                              </span>
                              <span className="text-slate-400 font-medium">
                                {' '}
                                · {circleName}
                              </span>
                            </>
                          ) : (
                            <span className="font-medium text-slate-600">
                              {circleName}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                          {renderAttendanceSummary(stats, true)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination: 25 rows initially with «عرض المزيد» */}
              {listStudents.length > visibleCount && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                  className="w-full min-h-[44px] py-2.5 rounded-xl bg-white border border-slate-200 text-teal-800 text-xs font-bold hover:bg-slate-50 shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors tabular-nums"
                >
                  <span>
                    عرض المزيد ({listStudents.length - visibleCount} طالب متبقٍ)
                  </span>
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Student Detail Modal (uses the exact same unified attendance function) */}
      {selectedStudent && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-3 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[88vh] overflow-y-auto border border-slate-200 shadow-2xl p-5 space-y-4 text-right relative select-text">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-teal-50 border border-teal-200 text-teal-800 flex items-center justify-center font-black text-base shadow-2xs">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-slate-900">
                    بطاقة الطالب وسجل المتابعة
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {selectedStudent.name} · كود الطالب: {selectedStudent.id}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudent(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Attendance & Points Summary Card (Unified Engine) */}
            {(() => {
              const liveModalStudent =
                students.find((st) => st.id === selectedStudent.id) || selectedStudent;
              const mStats = getStudentMetrics(liveModalStudent.id);
              const circle = circles.find((c) => c.id === liveModalStudent.circleId);
              const teacherName = getCircleTeacherName(circle);
              const meta = getAttendanceStatusMetaByTier(
                mStats.tier,
                settings.minSessionsForClassification
              );

              return (
                <div className="space-y-2">
                  {isLoadingStudentLedger && (
                    <div className="flex items-center justify-center gap-1.5 rounded-xl bg-teal-50/80 border border-teal-200/80 px-3 py-1.5 text-[11px] font-bold text-teal-800">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 shrink-0" />
                      <span>جارٍ التحميل...</span>
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs font-bold">
                    {/* الحضور X من Y */}
                    <div className="bg-emerald-50/80 p-2.5 rounded-2xl border border-emerald-200/90">
                      <span className="text-[10px] text-emerald-800 block font-bold">
                        الحضور
                      </span>
                      <span className="text-sm font-black text-emerald-950 block mt-0.5 tabular-nums">
                        {mStats.effectivePresent} من {mStats.countedSessions}
                      </span>
                      <span className="text-[9px] text-emerald-700 font-medium block">
                        جلسات مرصودة
                      </span>
                    </div>

                    {/* النقاط الحالية */}
                    <div className="bg-amber-50/80 p-2.5 rounded-2xl border border-amber-200/90">
                      <span className="text-[10px] text-amber-800 block font-bold">
                        رصيد النقاط
                      </span>
                      <span className="text-sm font-black text-amber-950 block mt-0.5 tabular-nums">
                        {liveModalStudent.currentPoints} نقطة
                      </span>
                      <span className="text-[9px] text-amber-700 font-medium block">
                        إجمالي الرصيد
                      </span>
                    </div>

                    {/* أيام الغياب (+ معتذر منفصلاً) */}
                    <div className="bg-rose-50/80 p-2.5 rounded-2xl border border-rose-200/90">
                      <span className="text-[10px] text-rose-800 block font-bold">
                        أيام الغياب
                      </span>
                      <span className="text-sm font-black text-rose-950 block mt-0.5 tabular-nums">
                        {mStats.absentDays > 0 ? `${mStats.absentDays} يوم` : '0'}
                      </span>
                      <span className="text-[9px] text-rose-700 font-medium block tabular-nums">
                        {mStats.excusedDays > 0
                          ? `معتذر: ${mStats.excusedDays}`
                          : 'دون عذر'}
                      </span>
                    </div>

                    {/* نسبة الحضور والتصنيف */}
                    <div className="bg-slate-50 p-2.5 rounded-2xl border border-slate-200">
                      <span className="text-[10px] text-slate-500 block font-bold">
                        الحالة
                      </span>
                      <span
                        className={`text-sm font-black block mt-0.5 tabular-nums ${
                          mStats.hasRecords ? meta.textClass : 'text-slate-400'
                        }`}
                      >
                        {mStats.tier === 'new'
                          ? 'جديد'
                          : mStats.hasRecords
                          ? `${mStats.attendanceRate}%`
                          : '—'}
                      </span>
                      <span className="text-[9px] text-slate-500 font-bold block">
                        {mStats.tier === 'new'
                          ? `< ${settings.minSessionsForClassification} جلسات`
                          : meta.label}
                      </span>
                      {teacherName && (
                        <span className="text-[10px] text-slate-700 font-bold block truncate mt-0.5">
                          {teacherName}
                        </span>
                      )}
                      <span
                        className={`text-[9px] text-slate-400 font-medium block truncate ${
                          !teacherName ? 'mt-0.5' : ''
                        }`}
                      >
                        {circle?.name || 'عامة'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Student Daily Points Log Trigger */}
            <button
              type="button"
              onClick={() => setPointsLogStudent(selectedStudent)}
              className="w-full py-2.5 px-3.5 rounded-2xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors shadow-2xs cursor-pointer"
            >
              <CalendarDays className="w-4 h-4 text-teal-100 shrink-0" />
              <span>سجل النقاط</span>
            </button>

            {/* Official Demographic Information List */}
            <div className="bg-slate-50/80 rounded-2xl p-3.5 border border-slate-200/90 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-teal-700" />
                  <span>البيانات الشخصية ومعلومات الاتصال</span>
                </h4>
                {!hasMissingStudentData(selectedStudent) ? (
                  <span className="text-[10px] font-black text-emerald-800 bg-emerald-100/90 border border-emerald-200 px-2 py-0.5 rounded-md flex items-center gap-1">
                    <Check className="w-3 h-3 text-emerald-700" />
                    <span>مكتملة البيانات</span>
                  </span>
                ) : (
                  <span className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md flex items-center gap-1">
                    <AlertCircle className="w-3 h-3 text-amber-600" />
                    <span>بيانات ناقصة</span>
                  </span>
                )}
              </div>

              {/* 1. قسم البيانات الشخصية والهوية */}
              <div>
                <div className="text-[11px] font-black text-teal-900 mb-1 flex items-center gap-1">
                  <User className="w-3 h-3 text-teal-700" />
                  <span>البيانات الشخصية والهوية:</span>
                </div>
                <div className="divide-y divide-slate-200/70 flex flex-col text-xs font-medium bg-white rounded-xl p-2.5 border border-slate-200/70">
                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">اسم الطالب الرباعي:</span>
                    <span className={`text-left ${selectedStudent.fullNameQuad ? 'font-extrabold text-slate-900' : 'text-slate-400'}`}>
                      {selectedStudent.fullNameQuad || '—'}
                    </span>
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">
                      {getStudentIdFieldLabel(selectedStudent.idType)}:
                    </span>
                    {selectedStudent.nationalId ? (
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-slate-900 tabular-nums">
                          {showNationalId
                            ? selectedStudent.nationalId
                            : maskNationalId(selectedStudent.nationalId)}
                        </span>
                        {!showNationalId && (
                          <button
                            type="button"
                            onClick={handleShowIdWithAudit}
                            className="px-2 py-0.5 rounded-md bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <Eye className="w-3 h-3 text-teal-700" />
                            <span>إظهار</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">الجنسية:</span>
                    <span className={selectedStudent.nationality ? 'font-bold text-slate-900' : 'text-slate-400'}>
                      {selectedStudent.nationality || '—'}
                    </span>
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">تاريخ الميلاد:</span>
                    <span className={selectedStudent.birthDate ? 'font-bold text-slate-900 tabular-nums' : 'text-slate-400'}>
                      {selectedStudent.birthDate || '—'}
                    </span>
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">عمر الطالب:</span>
                    <span className={selectedStudent.birthDate || selectedStudent.age ? 'font-black text-teal-900 tabular-nums' : 'text-slate-400'}>
                      {selectedStudent.birthDate && calculateAge(selectedStudent.birthDate) !== null
                        ? `${calculateAge(selectedStudent.birthDate)} سنة`
                        : selectedStudent.age
                        ? `${selectedStudent.age} سنة`
                        : '—'}
                    </span>
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">مكان الميلاد:</span>
                    <span className={selectedStudent.birthPlace ? 'font-bold text-slate-900' : 'text-slate-400'}>
                      {selectedStudent.birthPlace || '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* 2. قسم البيانات الدراسية والسكن */}
              <div>
                <div className="text-[11px] font-black text-teal-900 mb-1 flex items-center gap-1">
                  <GraduationCap className="w-3 h-3 text-teal-700" />
                  <span>البيانات الدراسية والسكن:</span>
                </div>
                <div className="divide-y divide-slate-200/70 flex flex-col text-xs font-medium bg-white rounded-xl p-2.5 border border-slate-200/70">
                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">المدرسة التي يدرس بها:</span>
                    <span className={selectedStudent.schoolName ? 'font-bold text-slate-900 text-left' : 'text-slate-400'}>
                      {selectedStudent.schoolName || '—'}
                    </span>
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">المرحلة الدراسية:</span>
                    <span className={selectedStudent.educationalLevel ? 'font-bold text-slate-900' : 'text-slate-400'}>
                      {selectedStudent.educationalLevel || '—'}
                    </span>
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">عنوان الطالب:</span>
                    <span className={selectedStudent.address ? 'font-bold text-slate-900 text-left' : 'text-slate-400'}>
                      {selectedStudent.address || '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* 3. قسم بيانات ولي الأمر والتواصل */}
              <div>
                <div className="text-[11px] font-black text-teal-900 mb-1 flex items-center gap-1">
                  <UsersIcon className="w-3 h-3 text-teal-700" />
                  <span>بيانات ولي الأمر والتواصل:</span>
                </div>
                <div className="divide-y divide-slate-200/70 flex flex-col text-xs font-medium bg-white rounded-xl p-2.5 border border-slate-200/70">
                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">اسم ولي الأمر:</span>
                    <span className={selectedStudent.guardianName ? 'font-extrabold text-slate-900' : 'text-slate-400'}>
                      {selectedStudent.guardianName || '—'}
                    </span>
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">صلة القرابة:</span>
                    <span className={selectedStudent.guardianRelation ? 'font-bold text-slate-900' : 'text-slate-400'}>
                      {selectedStudent.guardianRelation || '—'}
                    </span>
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">جوال ولي الأمر:</span>
                    {selectedStudent.guardianPhone || selectedStudent.parentPhone ? (
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-teal-900 tabular-nums">
                          {selectedStudent.guardianPhone || selectedStudent.parentPhone}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <a
                            href={`tel:${selectedStudent.guardianPhone || selectedStudent.parentPhone}`}
                            className="p-1 rounded-lg bg-teal-700 text-white text-[10px] font-bold flex items-center gap-1 shadow-2xs"
                            title="اتصال تلفوني"
                          >
                            <PhoneCall className="w-3 h-3" />
                          </a>
                          <a
                            href={`https://wa.me/966${(selectedStudent.guardianPhone || selectedStudent.parentPhone)!.replace(/^0/, '')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-1.5 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold"
                            title="واتساب"
                          >
                            واتساب
                          </a>
                        </div>
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">جوال الطالب:</span>
                    <span className={selectedStudent.phone ? 'font-bold text-slate-800 tabular-nums' : 'text-slate-400'}>
                      {selectedStudent.phone || '—'}
                    </span>
                  </div>

                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-bold shrink-0">البريد الإلكتروني:</span>
                    <span className="font-bold text-slate-800 truncate max-w-[180px]">
                      {selectedStudent.email}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Follow-up Note Section */}
            <div className="space-y-2 pt-1 border-t border-slate-100">
              <label className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                <MessageSquare className="w-4 h-4 text-amber-600" />
                <span>سجل ملاحظات المتابعة والتدخل التربوي:</span>
              </label>

              <textarea
                value={editingNote}
                onChange={(e) => setEditingNote(e.target.value)}
                placeholder="اكتب ملاحظة خاصة بالطالب..."
                className="w-full p-2.5 text-xs rounded-2xl bg-white border border-slate-200 focus:outline-hidden focus:border-teal-600 min-h-[70px] shadow-2xs text-slate-800"
              />

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSaveNote}
                  className="px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold shadow-xs active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>حفظ الملاحظة</span>
                </button>

                {(selectedStudent.attentionReason ||
                  selectedStudent.consecutiveAbsences > 0 ||
                  selectedStudent.daysWithoutLog > 0) && (
                  <div>
                    {!showClearConfirm ? (
                      <button
                        type="button"
                        onClick={() => setShowClearConfirm(true)}
                        className="text-slate-500 hover:text-rose-600 underline text-xs font-bold cursor-pointer transition-colors"
                      >
                        إزالة حالة المتابعة
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-rose-700 font-bold">تأكيد الإزالة؟</span>
                        <button
                          type="button"
                          onClick={handleClearNoteConfirm}
                          className="px-2 py-1 bg-rose-600 text-white rounded-lg text-[10px] font-bold cursor-pointer"
                        >
                          نعم
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowClearConfirm(false)}
                          className="px-2 py-1 bg-slate-200 text-slate-700 rounded-lg text-[10px] font-bold cursor-pointer"
                        >
                          إلغاء
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Fixed Bottom Close Button */}
            <div className="pt-2 border-t border-slate-100 sticky bottom-0 bg-white">
              <button
                type="button"
                onClick={() => setSelectedStudent(null)}
                className="w-full py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs transition-colors cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Daily Student Points Log Modal (Day Cards) */}
      <StudentPointsLogModal
        student={pointsLogStudent}
        onClose={() => setPointsLogStudent(null)}
      />
    </div>
  );
};
