import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  ExamNomination,
  ExamResult,
  EXAM_RESULT_LABELS,
  ExamType,
  EXAM_TYPE_LABELS,
  Student,
  EXAM_BRANCHES,
  formatNominationBranchLabel,
} from '../../types';
import { repository } from '../../services/storageService';
import { useToast } from '../../context/ToastContext';
import { StudentProfileModal } from '../common/StudentProfileModal';
import { ConfirmationModal } from '../common/ConfirmationModal';
import {
  CheckCircle2,
  XCircle,
  Search,
  User,
  AlertCircle,
  RotateCcw,
  X,
  Trash2,
  MoreVertical,
  ArrowDownUp,
  Check,
  Pencil,
  BookOpen,
  Award,
  Calendar,
  Clock,
} from 'lucide-react';

interface ExamRequestsManagerProps {
  supervisorName: string;
  onUpdate?: () => void;
}

type SupervisorExamFilter = 'all' | 'pending' | 'completed' | 'nominated' | 'cancelled';
type DateSortOrder = 'newest' | 'oldest';

export const ExamRequestsManager: React.FC<ExamRequestsManagerProps> = ({
  supervisorName,
  onUpdate,
}) => {
  const { showToast } = useToast();
  const [statusFilter, setStatusFilter] = useState<SupervisorExamFilter>('pending');
  const [examTypeFilter, setExamTypeFilter] = useState<'all' | ExamType>('all');
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [circleFilter, setCircleFilter] = useState<string>('all');
  const [dateSort, setDateSort] = useState<DateSortOrder>('newest');
  const [search, setSearch] = useState('');

  // Multi-select for pending cards
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Card ⋮ overflow menu
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  // Result modal (supports single OR batch completion)
  const [resultTargets, setResultTargets] = useState<ExamNomination[]>([]);
  const [examResultChoice, setExamResultChoice] = useState<ExamResult>('passed');
  const [examResultNote, setExamResultNote] = useState('');

  // Association nomination & appointment modal (اليوم + التاريخ + الوقت نصاً)
  const [nominationTarget, setNominationTarget] = useState<ExamNomination | null>(null);
  const [nominationDayInput, setNominationDayInput] = useState('');
  const [nominationDateInput, setNominationDateInput] = useState('');
  const [nominationTimeInput, setNominationTimeInput] = useState('');

  // Cancellation, Delete & Student Profile modals
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [cancellationTargetId, setCancellationTargetId] = useState<string | null>(null);
  const [cancellationReason, setCancellationReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ExamNomination | null>(null);

  const circles = repository.getCircles();
  const nominations: ExamNomination[] = repository.getExamNominations();

  useEffect(() => {
    void repository.refreshExamNominations(false);
  }, []);

  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenuId(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [openMenuId]);

  const normalizeStatus = (
    n: ExamNomination
  ): 'pending' | 'completed' | 'nominated' | 'cancelled' => {
    if (n.status === 'pending') return 'pending';
    if (n.status === 'nominated') return 'nominated';
    if (n.status === 'cancelled') return 'cancelled';
    return 'completed';
  };

  // Summary counts (4 workflow states + total)
  const counts = useMemo(() => {
    let pending = 0;
    let completed = 0;
    let nominated = 0;
    let cancelled = 0;

    nominations.forEach((n) => {
      const s = normalizeStatus(n);
      if (s === 'pending') pending++;
      else if (s === 'completed') completed++;
      else if (s === 'nominated') nominated++;
      else if (s === 'cancelled') cancelled++;
    });

    return {
      total: nominations.length,
      pending,
      completed,
      nominated,
      cancelled,
    };
  }, [nominations]);

  // Available branches for branch filter dropdown
  const branchOptions = useMemo(() => {
    const set = new Set<string>();
    EXAM_BRANCHES.forEach((b) => set.add(b.title));
    nominations.forEach((n) => {
      const label = formatNominationBranchLabel(n);
      if (label) set.add(label);
    });
    return Array.from(set);
  }, [nominations]);

  // Filter & sort nominations
  const filteredNominations = useMemo(() => {
    const q = search.trim();
    return nominations
      .filter((n) => (circleFilter === 'all' ? true : n.circleId === circleFilter))
      .filter((n) =>
        statusFilter === 'all' ? true : normalizeStatus(n) === statusFilter
      )
      .filter((n) => (examTypeFilter === 'all' ? true : n.examType === examTypeFilter))
      .filter((n) =>
        branchFilter === 'all'
          ? true
          : formatNominationBranchLabel(n) === branchFilter
      )
      .filter((n) => (q ? n.studentName.includes(q) : true))
      .sort((a, b) => {
        const tA = new Date(a.createdAt || a.requestDate).getTime();
        const tB = new Date(b.createdAt || b.requestDate).getTime();
        return dateSort === 'newest' ? tB - tA : tA - tB;
      });
  }, [
    nominations,
    circleFilter,
    statusFilter,
    examTypeFilter,
    branchFilter,
    search,
    dateSort,
  ]);

  const selectablePending = useMemo(
    () => filteredNominations.filter((n) => normalizeStatus(n) === 'pending'),
    [filteredNominations]
  );

  // Drop stale selections whenever filtered pending list changes
  useEffect(() => {
    const validIds = new Set(selectablePending.map((n) => n.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [selectablePending]);

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const allPendingSelected =
    selectablePending.length > 0 && selectedIds.length === selectablePending.length;

  const toggleSelectAllPending = () => {
    if (allPendingSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectablePending.map((n) => n.id));
    }
  };

  const openResultModalForSingle = (nomination: ExamNomination) => {
    setOpenMenuId(null);
    setResultTargets([nomination]);
    setExamResultChoice(nomination.examResult || 'passed');
    setExamResultNote(nomination.examResultNote || '');
  };

  const openResultModalForSelected = () => {
    const targets = selectablePending.filter((n) => selectedIds.includes(n.id));
    if (targets.length === 0) return;
    setResultTargets(targets);
    setExamResultChoice('passed');
    setExamResultNote('');
  };

  const handleConfirmResult = () => {
    if (resultTargets.length === 0) return;
    let successCount = 0;

    resultTargets.forEach((nomination) => {
      const res = repository.updateExamNominationStatus({
        nominationId: nomination.id,
        status: 'completed',
        handledBy: supervisorName || 'مدير المجمع',
        examResult: examResultChoice,
        examResultNote: examResultNote.trim() || undefined,
      });
      if (res.success) successCount++;
    });

    if (successCount > 0) {
      const resultText = EXAM_RESULT_LABELS[examResultChoice];
      showToast(
        resultTargets.length === 1
          ? `تم تسجيل نتيجة ${resultTargets[0].studentName} (${resultText})`
          : `تم تسجيل نتيجة ${successCount} طلاب (${resultText})`,
        'success'
      );
      setResultTargets([]);
      setExamResultNote('');
      setSelectedIds([]);
      onUpdate?.();
    } else {
      showToast('تعذر حفظ نتيجة الاختبار', 'error');
    }
  };

  const openNominationModal = (nomination: ExamNomination) => {
    setOpenMenuId(null);
    setNominationTarget(nomination);
    setNominationDayInput(nomination.nominationDay || '');
    setNominationDateInput(nomination.nominationDate || '');
    setNominationTimeInput(nomination.nominationTime || '');
  };

  const handleConfirmNomination = () => {
    if (!nominationTarget) return;
    const day = nominationDayInput.trim();
    const date = nominationDateInput.trim();
    const time = nominationTimeInput.trim();

    if (!day || !date || !time) {
      showToast('يرجى كتابة اليوم والتاريخ والوقت لتحديد موعد اختبار الجمعية', 'error');
      return;
    }

    const res = repository.updateExamNominationStatus({
      nominationId: nominationTarget.id,
      status: 'nominated',
      handledBy: supervisorName || 'مدير المجمع',
      nominationDay: day,
      nominationDate: date,
      nominationTime: time,
    });

    if (res.success) {
      showToast(
        nominationTarget.status === 'nominated'
          ? `تم تحديث موعد اختبار الجمعية للطالب ${nominationTarget.studentName}`
          : `تم ترشيح ${nominationTarget.studentName} للجمعية وتحديد الموعد`,
        'success'
      );
      setNominationTarget(null);
      setNominationDayInput('');
      setNominationDateInput('');
      setNominationTimeInput('');
      onUpdate?.();
    } else {
      showToast(res.message, 'error');
    }
  };

  const handleConfirmCancel = () => {
    if (!cancellationTargetId) return;

    const res = repository.updateExamNominationStatus({
      nominationId: cancellationTargetId,
      status: 'cancelled',
      handledBy: supervisorName || 'مدير المجمع',
      cancellationReason: cancellationReason.trim() || undefined,
    });

    if (res.success) {
      showToast('تم إلغاء طلب الاختبار', 'info');
      setCancellationTargetId(null);
      setCancellationReason('');
      setSelectedIds((prev) => prev.filter((id) => id !== cancellationTargetId));
      onUpdate?.();
    } else {
      showToast(res.message, 'error');
    }
  };

  const handleRevertToPending = (nominationId: string) => {
    setOpenMenuId(null);
    const res = repository.updateExamNominationStatus({
      nominationId,
      status: 'pending',
      handledBy: supervisorName || 'مدير المجمع',
    });

    if (res.success) {
      showToast('تمت إعادة الطلب إلى بانتظار الاختبار', 'info');
      onUpdate?.();
    } else {
      showToast(res.message, 'error');
    }
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const res = repository.deleteExamNomination(
      deleteTarget.id,
      supervisorName || 'مدير المجمع'
    );
    if (res.success) {
      showToast(res.message, 'info');
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      setDeleteTarget(null);
      onUpdate?.();
    } else {
      showToast(res.message, 'error');
    }
  };

  const handleOpenStudentProfile = (
    studentId: string,
    studentNameFallback: string
  ) => {
    const st = repository.getStudentById(studentId);
    if (st) {
      setSelectedStudent(st);
    } else {
      showToast(`تعذر العثور على بطاقة الطالب ${studentNameFallback}`, 'error');
    }
  };

  const summaryTabs: Array<{
    id: SupervisorExamFilter;
    label: string;
    count: number;
  }> = [
    { id: 'pending', label: 'بانتظار الاختبار', count: counts.pending },
    { id: 'completed', label: 'تم الاختبار', count: counts.completed },
    { id: 'nominated', label: 'تم ترشيحه', count: counts.nominated },
    { id: 'cancelled', label: 'ملغية', count: counts.cancelled },
    { id: 'all', label: 'الكل', count: counts.total },
  ];

  return (
    <div className="space-y-3">
      {/* 1. Status Counter Tabs (Clean neutral surface, zero counts gray) */}
      <div className="grid grid-cols-5 gap-1 bg-white p-1.5 rounded-2xl border border-slate-200/90 shadow-2xs">
        {summaryTabs.map((tab) => {
          const isActive = statusFilter === tab.id;
          const isZero = tab.count === 0;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`py-2 px-1 rounded-xl text-center flex flex-col items-center justify-center transition-colors cursor-pointer ${
                isActive
                  ? 'bg-teal-700 text-white shadow-2xs'
                  : 'bg-slate-50/80 hover:bg-slate-100 text-slate-700'
              }`}
            >
              <span
                className={`block text-[10px] sm:text-[11px] font-bold leading-tight ${
                  isActive ? 'text-teal-50' : 'text-slate-500'
                }`}
              >
                {tab.label}
              </span>
              <span
                className={`block text-base font-black tabular-nums mt-0.5 ${
                  isActive
                    ? isZero
                      ? 'text-teal-200/80'
                      : 'text-white'
                    : isZero
                    ? 'text-slate-400'
                    : 'text-slate-900'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* 2. Search, Branch, Exam Type, Circle & Date Sort Bar */}
      <div className="bg-white rounded-2xl p-2.5 sm:p-3 border border-slate-200/90 shadow-2xs space-y-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم الطالب..."
              className="w-full pr-9 pl-3 py-1.5 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-hidden focus:border-teal-600 min-h-[38px]"
            />
          </div>

          <button
            type="button"
            onClick={() =>
              setDateSort((prev) => (prev === 'newest' ? 'oldest' : 'newest'))
            }
            className="min-h-[38px] px-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
            title="تبديل ترتيب التاريخ"
          >
            <ArrowDownUp className="w-3.5 h-3.5 text-teal-700" />
            <span>{dateSort === 'newest' ? 'الأحدث' : 'الأقدم'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            aria-label="تصفية حسب الفرع"
            className="w-full px-2.5 py-1.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-800 font-bold min-h-[38px] cursor-pointer focus:bg-white focus:outline-hidden focus:border-teal-600"
          >
            <option value="all">كل الفروع</option>
            {branchOptions.map((branch) => (
              <option key={branch} value={branch}>
                {branch}
              </option>
            ))}
          </select>

          <select
            value={examTypeFilter}
            onChange={(e) => setExamTypeFilter(e.target.value as 'all' | ExamType)}
            aria-label="تصفية حسب نوع الاختبار"
            className="w-full px-2.5 py-1.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-800 font-bold min-h-[38px] cursor-pointer focus:bg-white focus:outline-hidden focus:border-teal-600"
          >
            <option value="all">كل أنواع الاختبار</option>
            <option value="trial">{EXAM_TYPE_LABELS.trial}</option>
            <option value="association">{EXAM_TYPE_LABELS.association}</option>
          </select>

          <select
            value={circleFilter}
            onChange={(e) => setCircleFilter(e.target.value)}
            aria-label="تصفية حسب الحلقة"
            className="w-full px-2.5 py-1.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-800 font-bold min-h-[38px] cursor-pointer focus:bg-white focus:outline-hidden focus:border-teal-600"
          >
            <option value="all">جميع الحلقات</option>
            {circles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.teacherName ? `${c.teacherName} · ${c.name}` : c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 3. Multi-Select Bulk Action Bar (when pending requests exist) */}
      {selectablePending.length > 0 && (
        <div className="bg-white rounded-2xl px-3 py-2 border border-slate-200/90 shadow-2xs flex items-center justify-between gap-2 flex-wrap">
          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer min-h-[36px]">
            <input
              type="checkbox"
              checked={allPendingSelected}
              onChange={toggleSelectAllPending}
              className="w-4 h-4 accent-teal-700 rounded-sm cursor-pointer"
            />
            <span>
              {selectedIds.length > 0
                ? `تم تحديد ${selectedIds.length} من ${selectablePending.length}`
                : `تحديد الكل (${selectablePending.length})`}
            </span>
          </label>

          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={openResultModalForSelected}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition-colors"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>تم اختبار المحدّدين ({selectedIds.length})</span>
            </button>
          )}
        </div>
      )}

      {/* 4. Requests List */}
      {filteredNominations.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 text-slate-500 flex flex-col items-center gap-2 shadow-2xs">
          <BookOpen className="w-7 h-7 text-slate-300" />
          <p className="text-xs font-bold text-slate-600">
            لا توجد طلبات اختبار تطابق التصفية الحالية
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredNominations.map((nomination) => {
            const normStatus = normalizeStatus(nomination);
            const isPending = normStatus === 'pending';
            const isCompleted = normStatus === 'completed';
            const isNominated = normStatus === 'nominated';
            const isCancelled = normStatus === 'cancelled';
            const isSelected = selectedIds.includes(nomination.id);
            const isMenuOpen = openMenuId === nomination.id;

            return (
              <div
                key={nomination.id}
                className={`bg-white rounded-2xl p-3.5 border shadow-2xs transition-colors space-y-2.5 ${
                  isSelected
                    ? 'border-teal-500 ring-1 ring-teal-500/20'
                    : isCancelled
                    ? 'border-slate-200/80 opacity-85'
                    : 'border-slate-200/90'
                }`}
              >
                {/* Header: Checkbox (if pending) + Student Info + Status Label + ⋮ Menu */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {isPending && (
                      <label className="pt-0.5 flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectOne(nomination.id)}
                          aria-label={`تحديد ${nomination.studentName}`}
                          className="w-4 h-4 accent-teal-700 rounded-sm cursor-pointer"
                        />
                      </label>
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() =>
                            handleOpenStudentProfile(
                              nomination.studentId,
                              nomination.studentName
                            )
                          }
                          className="text-sm font-black text-slate-900 hover:text-teal-700 hover:underline cursor-pointer text-right"
                        >
                          {nomination.studentName}
                        </button>

                        {/* Compact Result, Association Nomination or Cancelled Indicator */}
                        {(isCompleted || isNominated) && nomination.examResult && (
                          <span
                            className={`text-[11px] font-extrabold px-2 py-0.5 rounded-lg border ${
                              nomination.examResult === 'passed'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-rose-50 text-rose-800 border-rose-200'
                            }`}
                          >
                            {EXAM_RESULT_LABELS[nomination.examResult]}
                          </span>
                        )}
                        {isNominated && (
                          <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-lg border bg-teal-50 text-teal-800 border-teal-200 inline-flex items-center gap-1">
                            <Award className="w-3 h-3" />
                            <span>تم ترشيحه للجمعية</span>
                          </span>
                        )}
                        {isCompleted && !nomination.examResult && (
                          <span className="text-[11px] font-bold text-emerald-700">
                            · تم الاختبار
                          </span>
                        )}
                        {isCancelled && (
                          <span className="text-[11px] font-bold text-rose-600">
                            · ملغي
                          </span>
                        )}
                      </div>

                      <p className="text-[11px] text-slate-500 font-medium mt-0.5 truncate">
                        <span className="font-bold text-slate-700">
                          {nomination.teacherName}
                        </span>{' '}
                        · {nomination.circleName}
                      </p>
                    </div>
                  </div>

                  {/* Direct X Delete Button + Card ⋮ Menu */}
                  <div className="flex items-center gap-1 shrink-0">
                    <div
                      className="relative"
                      ref={isMenuOpen ? menuContainerRef : undefined}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setOpenMenuId((prev) =>
                            prev === nomination.id ? null : nomination.id
                          )
                        }
                        aria-label="خيارات الطلب"
                        aria-expanded={isMenuOpen}
                        className="w-8 h-8 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                    {isMenuOpen && (
                      <div
                        role="menu"
                        className="absolute left-0 mt-1 w-48 bg-white rounded-2xl border border-slate-200 shadow-lg py-1.5 px-1.5 text-right z-30 animate-fade-in"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuId(null);
                            handleOpenStudentProfile(
                              nomination.studentId,
                              nomination.studentName
                            );
                          }}
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                        >
                          <User className="w-3.5 h-3.5 text-teal-700" />
                          <span>بطاقة الطالب</span>
                        </button>

                        {isNominated && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => openNominationModal(nomination)}
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-bold text-teal-800 hover:bg-teal-50 flex items-center gap-2 cursor-pointer"
                          >
                            <Calendar className="w-3.5 h-3.5 text-teal-700" />
                            <span>تعديل موعد الجمعية</span>
                          </button>
                        )}

                        {(isCompleted || isNominated) && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => openResultModalForSingle(nomination)}
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5 text-teal-700" />
                            <span>تعديل النتيجة</span>
                          </button>
                        )}

                        {!isPending && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => handleRevertToPending(nomination.id)}
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                            <span>إعادة للانتظار</span>
                          </button>
                        )}

                        {!isCancelled && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              setCancellationTargetId(nomination.id);
                            }}
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-bold text-amber-800 hover:bg-amber-50 flex items-center gap-2 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5 text-amber-700" />
                            <span>إلغاء الطلب</span>
                          </button>
                        )}

                        <div className="my-1 border-t border-slate-100" />

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuId(null);
                            setDeleteTarget(nomination);
                          }}
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </button>
                      </div>
                    )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuId(null);
                        setDeleteTarget(nomination);
                      }}
                      title="حذف الطلب من السجل"
                      aria-label="حذف الطلب من السجل"
                      className="w-8 h-8 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Metadata Line: Branch · Exam Type · Request Date */}
                <div className="flex items-center justify-between flex-wrap gap-2 text-xs text-slate-600 pt-1.5 border-t border-slate-100">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-extrabold text-slate-900">
                      {formatNominationBranchLabel(nomination)}
                    </span>
                    {nomination.examType && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="font-bold text-teal-800">
                          {EXAM_TYPE_LABELS[nomination.examType]}
                        </span>
                      </>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400 font-medium tabular-nums">
                    {nomination.requestDate}
                  </span>
                </div>

                {/* Optional Teacher Notes / Result Note / Cancellation Reason */}
                {nomination.notes && (
                  <p className="text-[11px] text-slate-600 bg-slate-50 rounded-xl px-2.5 py-1.5">
                    <span className="font-bold text-slate-500">ملاحظة المعلم:</span>{' '}
                    {nomination.notes}
                  </p>
                )}

                {(isCompleted || isNominated) && nomination.examResultNote && (
                  <p className="text-[11px] text-slate-700 bg-emerald-50/50 border border-emerald-100 rounded-xl px-2.5 py-1.5">
                    <span className="font-bold text-emerald-800">ملاحظة الاختبار:</span>{' '}
                    {nomination.examResultNote}
                  </p>
                )}

                {isNominated &&
                  (nomination.nominationDay ||
                    nomination.nominationDate ||
                    nomination.nominationTime) && (
                    <div className="flex items-center justify-between flex-wrap gap-2 bg-teal-50/80 border border-teal-200/80 rounded-xl px-3 py-2 text-xs text-teal-950 font-bold">
                      <div className="flex items-center flex-wrap gap-2">
                        <span className="inline-flex items-center gap-1 text-teal-800 font-black">
                          <Calendar className="w-3.5 h-3.5 shrink-0" />
                          <span>موعد الجمعية:</span>
                        </span>
                        {nomination.nominationDay && (
                          <span>اليوم: {nomination.nominationDay}</span>
                        )}
                        {nomination.nominationDay && nomination.nominationDate && (
                          <span className="text-teal-300">·</span>
                        )}
                        {nomination.nominationDate && (
                          <span className="tabular-nums">
                            التاريخ: {nomination.nominationDate}
                          </span>
                        )}
                        {(nomination.nominationDay || nomination.nominationDate) &&
                          nomination.nominationTime && (
                            <span className="text-teal-300">·</span>
                          )}
                        {nomination.nominationTime && (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                            <span>الوقت: {nomination.nominationTime}</span>
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => openNominationModal(nomination)}
                        className="text-[11px] font-extrabold text-teal-800 hover:text-teal-950 underline cursor-pointer"
                      >
                        تعديل الموعد
                      </button>
                    </div>
                  )}

                {isCancelled && nomination.cancellationReason && (
                  <p className="text-[11px] text-rose-700 bg-rose-50/50 border border-rose-100 rounded-xl px-2.5 py-1.5">
                    <span className="font-bold">سبب الإلغاء:</span>{' '}
                    {nomination.cancellationReason}
                  </p>
                )}

                {/* Primary Green Action Button for Pending Requests */}
                {isPending && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => openResultModalForSingle(nomination)}
                      className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.99] transition-all cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>تم اختبار الطالب</span>
                    </button>
                  </div>
                )}

                {/* Second-Stage Button for Passed Students: ترشيح الطالب للجمعية */}
                {isCompleted && nomination.examResult === 'passed' && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => openNominationModal(nomination)}
                      className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.99] transition-all cursor-pointer"
                    >
                      <Award className="w-4 h-4" />
                      <span>ترشيح الطالب للجمعية</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Exam Result Recording Modal (Single or Multi-Select) */}
      {resultTargets.length > 0 && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 animate-fade-in select-none">
          <div className="bg-white rounded-3xl max-w-sm w-full p-5 space-y-4 text-right shadow-2xl border border-slate-200 animate-scale-up">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2 text-emerald-800 font-black text-sm">
                <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-700" />
                <span>
                  {resultTargets.length === 1
                    ? 'تسجيل نتيجة الاختبار'
                    : `تسجيل نتيجة ${resultTargets.length} طلاب`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setResultTargets([])}
                className="w-8 h-8 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {resultTargets.length === 1 ? (
              <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3 text-xs space-y-0.5">
                <div className="font-black text-slate-900">
                  {resultTargets[0].studentName}
                </div>
                <div className="text-slate-600 font-bold">
                  {formatNominationBranchLabel(resultTargets[0])}
                  {resultTargets[0].examType
                    ? ` · ${EXAM_TYPE_LABELS[resultTargets[0].examType]}`
                    : ''}
                </div>
              </div>
            ) : (
              <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3 text-xs text-slate-700 font-bold">
                سيتم تطبيق النتيجة المختارة على {resultTargets.length} طلبات محددة.
              </div>
            )}

            {/* Result Choice: اجتاز / لم يجتز */}
            <div className="space-y-1.5">
              <span className="block text-xs font-extrabold text-slate-700">
                النتيجة
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setExamResultChoice('passed')}
                  className={`min-h-[44px] rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    examResultChoice === 'passed'
                      ? 'bg-emerald-700 text-white border-emerald-800 shadow-2xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Check className="w-4 h-4" />
                  <span>اجتاز</span>
                </button>

                <button
                  type="button"
                  onClick={() => setExamResultChoice('failed')}
                  className={`min-h-[44px] rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    examResultChoice === 'failed'
                      ? 'bg-rose-600 text-white border-rose-700 shadow-2xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <X className="w-4 h-4" />
                  <span>لم يجتز</span>
                </button>
              </div>
            </div>

            {/* Optional Note */}
            <div className="space-y-1.5">
              <label className="block text-xs font-extrabold text-slate-700">
                ملاحظة (اختياري)
              </label>
              <textarea
                value={examResultNote}
                onChange={(e) => setExamResultNote(e.target.value)}
                placeholder="مثال: تلاوة متقنة، أو يحتاج مراجعة أواخر الجزء..."
                maxLength={500}
                className="w-full p-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-hidden focus:border-emerald-600 min-h-[72px]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setResultTargets([])}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="button"
                onClick={handleConfirmResult}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black cursor-pointer shadow-xs active:scale-95"
              >
                حفظ النتيجة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Association Nomination & Text Appointment Modal (اليوم + التاريخ + الوقت) */}
      {nominationTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 animate-fade-in select-none">
          <div className="bg-white rounded-3xl max-w-sm w-full p-5 space-y-4 text-right shadow-2xl border border-slate-200 animate-scale-up">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2 text-teal-800 font-black text-sm">
                <Award className="w-5 h-5 shrink-0 text-teal-700" />
                <span>
                  {nominationTarget.status === 'nominated'
                    ? 'تعديل موعد اختبار الجمعية'
                    : 'ترشيح الطالب للجمعية'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setNominationTarget(null)}
                className="w-8 h-8 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3 text-xs space-y-0.5">
              <div className="font-black text-slate-900">
                {nominationTarget.studentName}
              </div>
              <div className="text-slate-600 font-bold">
                {formatNominationBranchLabel(nominationTarget)}
                {nominationTarget.examType
                  ? ` · ${EXAM_TYPE_LABELS[nominationTarget.examType]}`
                  : ''}
              </div>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  اليوم
                </label>
                <input
                  type="text"
                  value={nominationDayInput}
                  onChange={(e) => setNominationDayInput(e.target.value)}
                  placeholder="مثال: الثلاثاء"
                  maxLength={60}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-hidden focus:border-teal-600 min-h-[40px]"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  التاريخ
                </label>
                <input
                  type="text"
                  value={nominationDateInput}
                  onChange={(e) => setNominationDateInput(e.target.value)}
                  placeholder="مثال: 1448/06/20 أو 2026/12/20"
                  maxLength={60}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-hidden focus:border-teal-600 min-h-[40px]"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  الوقت
                </label>
                <input
                  type="text"
                  value={nominationTimeInput}
                  onChange={(e) => setNominationTimeInput(e.target.value)}
                  placeholder="مثال: 4:30 عصراً"
                  maxLength={60}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-hidden focus:border-teal-600 min-h-[40px]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNominationTarget(null)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="button"
                onClick={handleConfirmNomination}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-black cursor-pointer shadow-xs active:scale-95"
              >
                اعتماد الترشيح وحفظ الموعد
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancellation Confirmation Dialog */}
      {cancellationTargetId && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 animate-fade-in select-none">
          <div className="bg-white rounded-3xl max-w-sm w-full p-5 space-y-4 text-right shadow-2xl border border-slate-200 animate-scale-up">
            <div className="flex items-center gap-2 text-rose-700 font-black text-sm">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span>تأكيد إلغاء طلب الاختبار</span>
            </div>

            <textarea
              value={cancellationReason}
              onChange={(e) => setCancellationReason(e.target.value)}
              placeholder="سبب الإلغاء (اختياري)..."
              className="w-full p-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-hidden focus:border-rose-500 min-h-[64px]"
            />

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setCancellationTargetId(null);
                  setCancellationReason('');
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer shadow-xs active:scale-95"
              >
                تأكيد الإلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <ConfirmationModal
          isOpen={!!deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
          title="حذف طلب الاختبار"
          message={`هل أنت متأكد من حذف طلب اختبار الطالب (${deleteTarget.studentName}) - ${formatNominationBranchLabel(deleteTarget)} نهائياً من السجل؟`}
          confirmText="نعم، حذف"
          cancelText="إلغاء"
          type="danger"
        />
      )}

      {/* Student Profile Modal */}
      {selectedStudent && (
        <StudentProfileModal
          student={selectedStudent}
          onClose={() => setSelectedStudent(null)}
        />
      )}
    </div>
  );
};
