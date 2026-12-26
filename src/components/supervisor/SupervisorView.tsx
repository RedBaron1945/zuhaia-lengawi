import React, { useState, useEffect, useRef, useMemo } from 'react';
import { User, Student } from '../../types';
import { UNASSIGNED_CIRCLE_ID } from '../../data/mockData';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import { SupervisorStats } from './SupervisorStats';
import { NeedsAttentionList } from './NeedsAttentionList';
import { SupervisorTeachers } from './SupervisorTeachers';
import { RedemptionManager } from './RedemptionManager';
import { ExamRequestsManager } from './ExamRequestsManager';
import { BottomNav } from '../common/BottomNav';
import { SupportInboxButton } from '../support/SupportInboxButton';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import logoZuhaia from '../../assets/logo-zuhaia-transparent.png';
import {
  RefreshCw,
  Download,
  LogOut,
  Settings,
  ChevronDown,
  X,
  RotateCcw,
  Check,
} from 'lucide-react';
import {
  AttendanceSettings,
  AttendanceStatusTier,
  DEFAULT_ATTENDANCE_SETTINGS,
  ExcusedPolicy,
  formatArabicCircles,
  formatArabicStudents,
  getAttendanceSettings,
  saveAttendanceSettings,
  subscribeToAttendanceSettings,
} from '../../utils/attendanceThresholds';
import {
  exportSupervisorReportCsv,
  RankingPresetFilter,
  StatsPeriod,
} from '../../utils/supervisorReportExport';

interface SupervisorViewProps {
  currentUser: User;
}

type SupervisorTab = 'attention' | 'teachers' | 'exam_requests' | 'stats' | 'redemptions';

const TAB_META: Record<SupervisorTab, { label: string; title: string }> = {
  attention: { label: 'الترتيب', title: 'الترتيب' },
  teachers: { label: 'المعلمون', title: 'المعلمون' },
  exam_requests: { label: 'الاختبارات', title: 'طلبات الاختبارات' },
  stats: { label: 'الإحصائيات', title: 'الإحصائيات' },
  redemptions: { label: 'المطالبات', title: 'مطالبات الجوائز' },
};

function getInitialLetter(name?: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return 'م';
  return trimmed.charAt(0);
}

export const SupervisorView: React.FC<SupervisorViewProps> = ({ currentUser }) => {
  const { logout } = useAuth();
  const [activeTab, setActiveTab] = useState<SupervisorTab>('attention');
  const [students, setStudents] = useState<Student[]>(() => repository.getStudents());
  const [dataVersion, setDataVersion] = useState(0);
  const [rankingPreset, setRankingPreset] = useState<RankingPresetFilter | undefined>(undefined);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [draftSettings, setDraftSettings] = useState<AttendanceSettings>(() =>
    getAttendanceSettings()
  );
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const { showToast } = useToast();

  // Pull-to-refresh state
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const touchStartY = useRef(0);
  const isPulling = useRef(false);

  useEffect(() => {
    const unsub = subscribeToDataChanges(() => {
      setStudents(repository.getStudents());
      setDataVersion((t) => t + 1);
    });
    return unsub;
  }, []);

  useEffect(() => {
    const unsub = subscribeToAttendanceSettings(() => {
      setDataVersion((t) => t + 1);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [accountMenuOpen]);

  const circles = useMemo(() => repository.getCircles(), [dataVersion]);
  const officialStudents = useMemo(
    () => students.filter((s) => s.circleId !== UNASSIGNED_CIRCLE_ID),
    [students]
  );
  const activeStudentsCount = useMemo(
    () => officialStudents.filter((s) => s.active).length,
    [officialStudents]
  );
  const activeRedemptionRequests = useMemo(
    () =>
      repository
        .getRedemptionRequests()
        .filter(
          (r) =>
            r.status === 'pending' ||
            r.status === 'approved' ||
            r.status === 'ready'
        ),
    [dataVersion]
  );
  const activeExamNominations = useMemo(
    () =>
      repository
        .getExamNominations()
        .filter(
          (n) =>
            n.status === 'pending' ||
            (n.status === 'completed' && n.examResult === 'passed')
        ),
    [dataVersion]
  );

  const handleNavigateToRanking = (filter?: {
    tiers?: AttendanceStatusTier[];
    circleId?: string;
    period?: StatsPeriod;
  }) => {
    setRankingPreset({
      tiers: filter?.tiers ?? [],
      circleId: filter?.circleId ?? 'all',
      period: filter?.period,
      key: Date.now(),
    });
    setActiveTab('attention');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleExportCsv = async () => {
    setAccountMenuOpen(false);
    if (!repository.isFullLedgerLoaded()) {
      showToast('جارٍ التحميل...', 'info');
      await repository.loadFullLedgerHistory();
    }
    exportSupervisorReportCsv({
      students: officialStudents,
      circles,
      period: 'all',
    });
    showToast('تم تصدير تقرير المجمع بنجاح', 'success');
  };

  const handleOpenSettings = () => {
    setAccountMenuOpen(false);
    setDraftSettings(getAttendanceSettings());
    setSettingsModalOpen(true);
  };

  const handleSaveSettings = () => {
    saveAttendanceSettings(draftSettings);
    setSettingsModalOpen(false);
    showToast('تم حفظ إعدادات الحضور والتصنيف', 'success');
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (window.scrollY <= 5 && !isRefreshing) {
      touchStartY.current = e.touches[0].clientY;
      isPulling.current = true;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isPulling.current || isRefreshing) return;
    const currentY = e.touches[0].clientY;
    const delta = currentY - touchStartY.current;
    if (delta > 0 && window.scrollY <= 5) {
      const damped = Math.min(delta * 0.42, 80);
      setPullDistance(damped);
    } else {
      setPullDistance(0);
    }
  };

  const handleTouchEnd = async () => {
    if (!isPulling.current) return;
    isPulling.current = false;
    if (pullDistance >= 50 && !isRefreshing) {
      setIsRefreshing(true);
      setPullDistance(56);
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(15);
      }
      setTimeout(() => {
        setStudents(repository.getStudents());
        setDataVersion((t) => t + 1);
        setIsRefreshing(false);
        setPullDistance(0);
        showToast('تم تحديث البيانات بنجاح', 'success');
      }, 700);
    } else {
      setPullDistance(0);
    }
  };

  const navTabs: Array<{
    id: SupervisorTab;
    label: string;
    badge?: number;
  }> = [
    { id: 'attention', label: 'الترتيب' },
    { id: 'teachers', label: 'المعلمون' },
    { id: 'exam_requests', label: 'الاختبارات', badge: activeExamNominations.length },
    { id: 'stats', label: 'الإحصائيات' },
    { id: 'redemptions', label: 'المطالبات', badge: activeRedemptionRequests.length },
  ];

  const userInitial = getInitialLetter(currentUser.name);

  return (
    <div
      className="min-h-screen flex flex-col"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Sticky Green Gradient Header (56px mobile / 64px desktop) + 5% Islamic Geometric Pattern + 1px Gold Bottom Line */}
      <header className="sticky top-0 z-40 h-14 md:h-16 bg-gradient-to-l from-[#064e45] to-[#0b6b5e] border-b border-[#d4af37] shadow-xs">
        {/* Subtle 5% Opacity Islamic Geometric Pattern Overlay */}
        <svg
          aria-hidden="true"
          className="absolute inset-0 w-full h-full opacity-[0.05] pointer-events-none select-none overflow-hidden"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <pattern
              id="zuhaiaIslamicHeaderPattern"
              width="48"
              height="48"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M24 2 L30 14 L42 14 L33 24 L42 34 L30 34 L24 46 L18 34 L6 34 L15 24 L6 14 L18 14 Z"
                fill="none"
                stroke="#ffffff"
                strokeWidth="1.2"
              />
              <circle
                cx="24"
                cy="24"
                r="5"
                fill="none"
                stroke="#ffffff"
                strokeWidth="1"
              />
              <path
                d="M0 0 L12 12 M48 0 L36 12 M0 48 L12 36 M48 48 L36 36"
                stroke="#ffffff"
                strokeWidth="0.9"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#zuhaiaIslamicHeaderPattern)" />
        </svg>

        <div className="relative h-full max-w-5xl mx-auto px-3 sm:px-4 flex items-center justify-between gap-3">
          {/* Right (RTL Start): 40px Logo in white 12px-radius square + Title & Subtitle + Desktop Inline Tabs */}
          <div className="flex items-center gap-3 md:gap-5 h-full min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-[12px] bg-white p-1 flex items-center justify-center shrink-0 shadow-xs">
                <img
                  src={logoZuhaia}
                  alt="شعار حلقات زهية لنجاوي"
                  className="w-full h-full object-contain"
                  loading="eager"
                />
              </div>
              <div className="min-w-0 flex flex-col justify-center">
                <span className="text-[16px] sm:text-[18px] font-extrabold text-white leading-tight truncate">
                  حلقات زهية لنجاوي
                </span>
                <span className="text-[10.5px] font-medium text-teal-100/80 leading-tight truncate mt-0.5">
                  مدير المجمع
                </span>
              </div>
            </div>

            {/* Desktop Navigation Tabs Inside Header (White Text, Gold Active Bottom Line) */}
            <nav
              aria-label="التنقل الرئيسي"
              className="hidden md:flex items-stretch h-full gap-1 mr-1"
            >
              {navTabs.map((tab) => {
                const isActive = activeTab === tab.id;
                const badgeCount = tab.badge ?? 0;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative px-3.5 h-full flex items-center gap-1.5 text-[13px] font-bold whitespace-nowrap transition-colors cursor-pointer ${
                      isActive
                        ? 'text-white'
                        : 'text-white/75 hover:text-white'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {badgeCount > 0 && (
                      <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#e5c158] text-[#053b34] text-[10.5px] font-black tabular-nums flex items-center justify-center leading-none">
                        {badgeCount}
                      </span>
                    )}
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 inset-x-2 h-[3px] rounded-t-full bg-[#e5c158]"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Left (RTL End): Support Inbox (with counter when unread) + Account Button Dropdown */}
          <div className="flex items-center gap-1.5 shrink-0">
            <SupportInboxButton variant="dark" />

            <div className="relative" ref={accountMenuRef}>
              <button
                type="button"
                onClick={() => setAccountMenuOpen((prev) => !prev)}
                className="min-h-[40px] pl-2.5 pr-1.5 py-1 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white flex items-center gap-2 transition-colors cursor-pointer"
                aria-label="قائمة الحساب"
                aria-expanded={accountMenuOpen}
                aria-haspopup="menu"
              >
                <span className="w-7 h-7 rounded-full bg-[#e5c158] text-[#064e45] text-xs font-black flex items-center justify-center shrink-0">
                  {userInitial}
                </span>
                <span className="hidden sm:inline text-xs font-bold whitespace-nowrap">
                  مدير المجمع
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-white/80 transition-transform ${
                    accountMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {accountMenuOpen && (
                <div
                  role="menu"
                  className="absolute left-0 mt-2 w-60 bg-white rounded-2xl border border-slate-200 shadow-xl py-1.5 px-1.5 text-right z-50 animate-fade-in"
                >
                  <div className="px-3 py-2.5 border-b border-slate-100 mb-1 flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-sm font-black flex items-center justify-center shrink-0">
                      {userInitial}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900 truncate">
                        {currentUser.name || 'مدير المجمع'}
                      </p>
                      <p className="text-[11px] font-medium text-slate-500 truncate mt-0.5">
                        المشرف العام · مدير المجمع
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleOpenSettings}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <Settings className="w-4 h-4 text-teal-700 shrink-0" />
                    <span>الإعدادات</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportCsv}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-teal-700 shrink-0" />
                    <span>تصدير التقرير (CSV)</span>
                  </button>

                  <div className="my-1 border-t border-slate-100" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      logout();
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span>تسجيل الخروج</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <div className="pb-24 md:pb-10 max-w-5xl w-full mx-auto px-3 sm:px-4 pt-4 overflow-visible relative">
        {/* Pull to refresh visual indicator */}
        {(pullDistance > 0 || isRefreshing) && (
          <div
            className="flex items-center justify-center transition-all duration-150 overflow-hidden text-xs font-bold text-teal-800"
            style={{ height: `${pullDistance}px` }}
          >
            <div className="flex items-center gap-2 bg-teal-50 border border-teal-200/90 py-1.5 px-3.5 rounded-full shadow-2xs">
              <RefreshCw
                className={`w-4 h-4 text-teal-700 transition-transform ${
                  isRefreshing ? 'animate-spin' : pullDistance >= 50 ? 'rotate-180' : ''
                }`}
                style={
                  !isRefreshing && pullDistance < 50
                    ? { transform: `rotate(${pullDistance * 4}deg)` }
                    : undefined
                }
              />
              <span>
                {isRefreshing
                  ? 'جارٍ تحديث البيانات...'
                  : pullDistance >= 50
                  ? 'أفلت للتحديث الآن'
                  : 'اسحب للأسفل للتحديث'}
              </span>
            </div>
          </div>
        )}

        {/* Page Title + Subtitle Line («N حلقات · N طالباً» — hidden on Redemptions tab) */}
        <div className="mb-3.5 px-0.5">
          <h1 className="text-lg sm:text-xl font-black text-slate-900 leading-tight">
            {TAB_META[activeTab].title}
          </h1>
          {activeTab !== 'redemptions' && (
            <p className="text-xs font-semibold text-slate-500 mt-0.5 tabular-nums">
              {formatArabicCircles(circles.length)} · {formatArabicStudents(activeStudentsCount)}
            </p>
          )}
        </div>

        {/* Active Tab View */}
        {activeTab === 'attention' && (
          <NeedsAttentionList
            students={officialStudents}
            dataVersion={dataVersion}
            presetFilter={rankingPreset}
          />
        )}
        {activeTab === 'teachers' && (
          <SupervisorTeachers
            students={officialStudents}
            dataVersion={dataVersion}
            onNavigateToCircle={(circleId) =>
              handleNavigateToRanking({ circleId, tiers: [] })
            }
          />
        )}
        {activeTab === 'exam_requests' && (
          <ExamRequestsManager
            supervisorName={currentUser.name}
            onUpdate={() => setDataVersion((t) => t + 1)}
          />
        )}
        {activeTab === 'stats' && (
          <SupervisorStats
            students={officialStudents}
            dataVersion={dataVersion}
            onNavigateToRanking={handleNavigateToRanking}
          />
        )}
        {activeTab === 'redemptions' && (
          <RedemptionManager
            supervisorName={currentUser.name}
            onUpdate={() => setDataVersion((t) => t + 1)}
          />
        )}
      </div>

      {/* Attendance & Classification Settings Modal */}
      {settingsModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
          onClick={() => setSettingsModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="supervisor-settings-title"
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl p-5 space-y-4 text-right max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200 text-teal-800 flex items-center justify-center">
                  <Settings className="w-4 h-4" />
                </div>
                <div>
                  <h2
                    id="supervisor-settings-title"
                    className="text-sm font-black text-slate-900"
                  >
                    إعدادات الحضور والتصنيف
                  </h2>
                  <p className="text-[11px] text-slate-500 font-medium">
                    تُطبَّق المعايير موحَّدةً على الترتيب والإحصائيات
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSettingsModalOpen(false)}
                className="w-9 h-9 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Minimum Sessions for Classification */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="min-sessions-input"
                    className="text-xs font-extrabold text-slate-800"
                  >
                    الحد الأدنى للجلسات للتصنيف
                  </label>
                  <input
                    id="min-sessions-input"
                    type="number"
                    min={1}
                    max={20}
                    value={draftSettings.minSessionsForClassification}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        minSessionsForClassification: Math.max(
                          1,
                          Math.min(20, Number(e.target.value) || 1)
                        ),
                      }))
                    }
                    className="w-20 min-h-[38px] px-2.5 text-center text-xs font-black tabular-nums rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-teal-600 focus:outline-hidden"
                  />
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  الطالب الذي له أقل من هذا العدد من الجلسات المرصودة يُوسَم «جديد» رمادياً ولا يدخل في عدّادات منتظم/متابعة/تدخل.
                </p>
              </div>

              {/* Recent Dropout Threshold */}
              <div className="space-y-1.5 pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="recent-dropout-input"
                    className="text-xs font-extrabold text-slate-800"
                  >
                    عتبة «منقطع مؤخراً» (جلسات متتالية)
                  </label>
                  <input
                    id="recent-dropout-input"
                    type="number"
                    min={2}
                    max={15}
                    value={draftSettings.recentDropoutSessions}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        recentDropoutSessions: Math.max(
                          2,
                          Math.min(15, Number(e.target.value) || 2)
                        ),
                      }))
                    }
                    className="w-20 min-h-[38px] px-2.5 text-center text-xs font-black tabular-nums rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-teal-600 focus:outline-hidden"
                  />
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  يُحدّد الطالب الذي غاب آخر N جلسات متتالية بغض النظر عن نسبة حضوره الكلية.
                </p>
              </div>

              {/* Frequent Absence Default Threshold */}
              <div className="space-y-1.5 pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="frequent-absence-input"
                    className="text-xs font-extrabold text-slate-800"
                  >
                    عتبة «غياب متكرر» الافتراضية
                  </label>
                  <input
                    id="frequent-absence-input"
                    type="number"
                    min={1}
                    max={30}
                    value={draftSettings.frequentAbsenceThreshold}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        frequentAbsenceThreshold: Math.max(
                          1,
                          Math.min(30, Number(e.target.value) || 1)
                        ),
                      }))
                    }
                    className="w-20 min-h-[38px] px-2.5 text-center text-xs font-black tabular-nums rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-teal-600 focus:outline-hidden"
                  />
                </div>
              </div>

              {/* Excused Policy */}
              <div className="space-y-2 pt-3 border-t border-slate-100">
                <span className="text-xs font-extrabold text-slate-800 block">
                  سياسة احتساب الغياب «بعذر (معتذر)»
                </span>
                <div className="space-y-1.5">
                  {(
                    [
                      {
                        value: 'exclude' as ExcusedPolicy,
                        title: 'استبعاد من البسط والمقام (افتراضي)',
                        desc: 'لا يؤثر «معتذر» على النسبة ويُعرض عدده منفصلاً.',
                      },
                      {
                        value: 'present' as ExcusedPolicy,
                        title: 'احتساب كحضور',
                        desc: 'يُضاف «معتذر» إلى أيام الحضور وإجمالي الجلسات.',
                      },
                      {
                        value: 'absent' as ExcusedPolicy,
                        title: 'احتساب كغياب',
                        desc: 'يُضاف «معتذر» إلى المقام فقط مثل الغياب.',
                      },
                    ] as const
                  ).map((opt) => {
                    const checked = draftSettings.excusedPolicy === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            excusedPolicy: opt.value,
                          }))
                        }
                        className={`w-full text-right p-2.5 rounded-xl border transition-colors cursor-pointer flex items-start gap-2.5 ${
                          checked
                            ? 'bg-teal-50/70 border-teal-400'
                            : 'bg-slate-50/60 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            checked
                              ? 'border-teal-700 bg-teal-700 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {checked && <Check className="w-2.5 h-2.5" />}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-extrabold text-slate-900">
                            {opt.title}
                          </span>
                          <span className="block text-[11px] text-slate-500 mt-0.5">
                            {opt.desc}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setDraftSettings(DEFAULT_ATTENDANCE_SETTINGS)}
                className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>الافتراضي</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSettingsModalOpen(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={handleSaveSettings}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold cursor-pointer shadow-xs"
                >
                  حفظ الإعدادات
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation with Count Badges on Exams & Redemptions */}
      <BottomNav
        role="supervisor"
        activeTab={activeTab}
        onTabChange={(t) => setActiveTab(t as SupervisorTab)}
        badges={{
          redemptions: activeRedemptionRequests.length,
          exam_requests: activeExamNominations.length,
        }}
      />
    </div>
  );
};
