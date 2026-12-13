import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Student,
  Circle,
  ExamNomination,
  ExamNominationStatus,
  ExamType,
  EXAM_TYPE_LABELS,
  ExamBranchOption,
  EXAM_BRANCHES,
  getBranchById,
  formatNominationBranchLabel,
} from '../../types';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import { useToast } from '../../context/ToastContext';
import {
  X,
  Award,
  Search,
  Check,
  Send,
  Pencil,
  Plus,
  Sparkles,
  MessageSquare,
  ChevronLeft,
  Trash2,
  ClipboardList,
} from 'lucide-react';
import { ExamNominationStatusTracker } from './ExamNominationStatusTracker';

interface ExamNominationModalProps {
  isOpen: boolean;
  onClose: () => void;
  students: Student[];
  circle: Circle;
  circles?: Circle[];
}

interface StudentNominationDraft {
  selected: boolean;
  branchId: string | null;
  examType: ExamType | null;
  notes: string;
}

const NOORANIA_BRANCHES = EXAM_BRANCHES.filter((b) => b.group === 'noorania');
const QURAN_BRANCHES = EXAM_BRANCHES.filter((b) => b.group !== 'noorania');
const EXAM_TYPE_OPTIONS: Array<{ id: ExamType; label: string }> = [
  { id: 'trial', label: EXAM_TYPE_LABELS.trial },
  { id: 'association', label: EXAM_TYPE_LABELS.association },
];

function getExamTypeBadgeClass(examType: ExamType): string {
  return examType === 'association'
    ? 'text-teal-900 bg-teal-100/80 border-teal-300'
    : 'text-sky-900 bg-sky-50 border-sky-200';
}

function formatArabicParts(count: number): string {
  if (count === 1) return 'جزء واحد';
  if (count === 2) return 'جزءان';
  if (count >= 3 && count <= 10) return `${count} أجزاء`;
  return `${count} جزءاً`;
}

function formatArabicNominees(count: number): string {
  if (count === 1) return 'مرشح واحد';
  if (count === 2) return 'مرشحان';
  if (count >= 3 && count <= 10) return `${count} مرشحين`;
  return `${count} مرشحاً`;
}

function formatMissingDetailsPrompt(
  missingCount: number,
  hasMissingBranch: boolean,
  hasMissingType: boolean
): string {
  const phrase =
    hasMissingBranch && hasMissingType
      ? 'الفرع ونوع الاختبار'
      : hasMissingBranch
      ? 'الفرع'
      : 'نوع الاختبار';

  if (missingCount === 1) return `اختر ${phrase} للطالب`;
  if (missingCount === 2) return `اختر ${phrase} لطالبين`;
  if (missingCount >= 3 && missingCount <= 10) return `اختر ${phrase} لـ ${missingCount} طلاب`;
  return `اختر ${phrase} لـ ${missingCount} طالباً`;
}

function getNominationStatusLabel(status: ExamNominationStatus): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'nominated':
      return {
        label: 'تم ترشيحه للجمعية',
        badgeClass: 'text-emerald-800 bg-emerald-50 border-emerald-200',
      };
    case 'completed':
      return {
        label: 'تم الاختبار',
        badgeClass: 'text-sky-800 bg-sky-50 border-sky-200',
      };
    case 'cancelled':
      return {
        label: 'ملغي',
        badgeClass: 'text-rose-800 bg-rose-50 border-rose-200',
      };
    default:
      return {
        label: 'تم الإرسال',
        badgeClass: 'text-amber-800 bg-amber-50 border-amber-200',
      };
  }
}

function parseMemorizedPartsFromStudent(
  student: Student,
  completedNominations: ExamNomination[]
): {
  memorizedParts: number | null;
  suggestedBranch: ExamBranchOption | null;
} {
  let parts: number | null = null;

  if (typeof student.memorizedParts === 'number' && !Number.isNaN(student.memorizedParts)) {
    parts = Math.max(0, Math.min(30, Math.floor(student.memorizedParts)));
  } else if (student.level) {
    const levelText = student.level.trim();
    const numMatch = levelText.match(/\d+/);
    if (numMatch) {
      parts = Math.max(0, Math.min(30, parseInt(numMatch[0], 10)));
    } else if (levelText.includes('جزءان') || levelText.includes('جزأين') || levelText.includes('جزئين')) {
      parts = 2;
    } else if (levelText.includes('جزء')) {
      parts = 1;
    }
  }

  const completedQuranParts = completedNominations
    .filter((n) => {
      const isNoorania = NOORANIA_BRANCHES.some((b) => b.title === n.partsDescription);
      return !isNoorania && n.partsCount > 0;
    })
    .map((n) => n.partsCount);

  if (completedQuranParts.length > 0) {
    const maxCompleted = Math.max(...completedQuranParts);
    parts = parts === null ? maxCompleted : Math.max(parts, maxCompleted);
  }

  if (parts === null) {
    if (student.level && student.level.includes('نوراني')) {
      return {
        memorizedParts: null,
        suggestedBranch: NOORANIA_BRANCHES[0] || null,
      };
    }
    return { memorizedParts: null, suggestedBranch: null };
  }

  if (parts <= 0) {
    return { memorizedParts: 0, suggestedBranch: null };
  }

  const alreadyCompletedExact = completedQuranParts.includes(parts);
  const candidate = alreadyCompletedExact
    ? QURAN_BRANCHES.find((b) => b.partsCount > parts!) || QURAN_BRANCHES[QURAN_BRANCHES.length - 1]
    : QURAN_BRANCHES.find((b) => b.partsCount >= parts!) || QURAN_BRANCHES[QURAN_BRANCHES.length - 1];

  return {
    memorizedParts: parts,
    suggestedBranch: candidate || null,
  };
}

export const ExamNominationModal: React.FC<ExamNominationModalProps> = ({
  isOpen,
  onClose,
  students,
  circle,
  circles,
}) => {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<'nominate' | 'status'>('nominate');
  const [statusFilter, setStatusFilter] = useState<'all' | ExamNominationStatus>('all');
  const [search, setSearch] = useState('');
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, StudentNominationDraft>>({});
  const [branchSheetStudentId, setBranchSheetStudentId] = useState<string | null>(null);
  const [sheetBranchId, setSheetBranchId] = useState<string | null>(null);
  const [sheetExamType, setSheetExamType] = useState<ExamType | null>(null);
  const [sheetNotes, setSheetNotes] = useState('');
  const [applyToAllSelected, setApplyToAllSelected] = useState(false);
  const [showSheetNoteInput, setShowSheetNoteInput] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);
  const sheetBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsub = subscribeToDataChanges(() => {
      setDataVersion((v) => v + 1);
    });
    return unsub;
  }, []);

  // Scroll bottom sheet to top (showing «النورانية» first) whenever opened
  useEffect(() => {
    if (branchSheetStudentId && sheetBodyRef.current) {
      sheetBodyRef.current.scrollTop = 0;
    }
  }, [branchSheetStudentId]);

  const effectiveCircles = useMemo(
    () => (circles && circles.length > 0 ? circles : [circle]),
    [circles, circle]
  );

  const activeStudents = useMemo(
    () => (students || []).filter((s) => s.active),
    [students]
  );

  const nominationsByStudent = useMemo(() => {
    const all = repository.getExamNominations();
    const latestMap = new Map<string, ExamNomination>();
    const completedMap = new Map<string, ExamNomination[]>();
    const circleIdSet = new Set(effectiveCircles.map((c) => c.id));
    const studentIdSet = new Set(activeStudents.map((s) => s.id));
    const sentList: ExamNomination[] = [];

    for (const nom of all) {
      if (!latestMap.has(nom.studentId)) {
        latestMap.set(nom.studentId, nom);
      }
      if (nom.status === 'completed' || nom.status === 'nominated') {
        const list = completedMap.get(nom.studentId) || [];
        list.push(nom);
        completedMap.set(nom.studentId, list);
      }
      if (circleIdSet.has(nom.circleId) || studentIdSet.has(nom.studentId)) {
        sentList.push(nom);
      }
    }

    sentList.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return { latestMap, completedMap, sentList };
  }, [dataVersion, isOpen, effectiveCircles, activeStudents]);

  const filteredSentNominations = useMemo(() => {
    if (statusFilter === 'all') return nominationsByStudent.sentList;
    return nominationsByStudent.sentList.filter((n) => n.status === statusFilter);
  }, [nominationsByStudent.sentList, statusFilter]);

  const studentMemoInfo = useMemo(() => {
    const map = new Map<
      string,
      { memorizedParts: number | null; suggestedBranch: ExamBranchOption | null }
    >();
    for (const s of activeStudents) {
      const completed = nominationsByStudent.completedMap.get(s.id) || [];
      map.set(s.id, parseMemorizedPartsFromStudent(s, completed));
    }
    return map;
  }, [activeStudents, nominationsByStudent]);

  const selectedStudents = useMemo(
    () =>
      activeStudents.filter(
        (s) => !nominationsByStudent.latestMap.has(s.id) && drafts[s.id]?.selected
      ),
    [activeStudents, drafts, nominationsByStudent]
  );

  const missingBranchCount = useMemo(
    () => selectedStudents.filter((s) => !drafts[s.id]?.branchId).length,
    [selectedStudents, drafts]
  );

  const missingExamTypeCount = useMemo(
    () => selectedStudents.filter((s) => !drafts[s.id]?.examType).length,
    [selectedStudents, drafts]
  );

  const incompleteCount = useMemo(
    () =>
      selectedStudents.filter(
        (s) => !drafts[s.id]?.branchId || !drafts[s.id]?.examType
      ).length,
    [selectedStudents, drafts]
  );

  const hasAnyChosenDetail = useMemo(
    () =>
      selectedStudents.some((s) =>
        Boolean(drafts[s.id]?.branchId || drafts[s.id]?.examType)
      ),
    [selectedStudents, drafts]
  );

  const canSubmit = selectedStudents.length > 0 && incompleteCount === 0 && !isSubmitting;
  const showSearch = activeStudents.length > 10;

  const filteredStudents = useMemo(() => {
    let list = activeStudents;
    if (showSelectedOnly) {
      list = list.filter(
        (s) => !nominationsByStudent.latestMap.has(s.id) && drafts[s.id]?.selected
      );
    }
    if (showSearch && search.trim()) {
      const q = search.trim();
      list = list.filter((s) => s.name.includes(q));
    }
    return list;
  }, [activeStudents, showSelectedOnly, showSearch, search, drafts, nominationsByStudent]);

  useEffect(() => {
    if (showSelectedOnly && selectedStudents.length === 0) {
      setShowSelectedOnly(false);
    }
  }, [showSelectedOnly, selectedStudents.length]);

  if (!isOpen) return null;

  const handleToggleSelect = (studentId: string) => {
    if (nominationsByStudent.latestMap.has(studentId)) return;

    setDrafts((prev) => {
      const current = prev[studentId];
      if (current?.selected) {
        return {
          ...prev,
          [studentId]: {
            ...current,
            selected: false,
          },
        };
      }
      return {
        ...prev,
        [studentId]: {
          selected: true,
          branchId: current?.branchId ?? null,
          examType: current?.examType ?? null,
          notes: current?.notes ?? '',
        },
      };
    });
  };

  const handleOpenBranchSheet = (studentId: string) => {
    const existing = drafts[studentId];
    setSheetBranchId(existing?.branchId ?? null);
    setSheetExamType(existing?.examType ?? null);
    setSheetNotes(existing?.notes ?? '');
    setApplyToAllSelected(false);
    setShowSheetNoteInput(Boolean(existing?.notes?.trim()));
    setBranchSheetStudentId(studentId);
  };

  const handleCloseBranchSheet = () => {
    setBranchSheetStudentId(null);
    setSheetBranchId(null);
    setSheetExamType(null);
    setSheetNotes('');
    setApplyToAllSelected(false);
  };

  const handlePickExamTypeInSheet = (examType: ExamType) => {
    setSheetExamType((prev) => (prev === examType ? null : examType));
  };

  const handlePickBranchInSheet = (branchId: string) => {
    setSheetBranchId((prev) => (prev === branchId ? null : branchId));
  };

  const handleConfirmSheet = () => {
    if (!branchSheetStudentId || !sheetBranchId || !sheetExamType) return;

    const branch = getBranchById(sheetBranchId);

    if (applyToAllSelected && selectedStudents.length > 1) {
      setDrafts((prev) => {
        const next = { ...prev };
        selectedStudents.forEach((s) => {
          next[s.id] = {
            ...(next[s.id] || { selected: true, branchId: null, examType: null, notes: '' }),
            selected: true,
            branchId: sheetBranchId,
            examType: sheetExamType,
            ...(s.id === branchSheetStudentId ? { notes: sheetNotes } : {}),
          };
        });
        return next;
      });
      showToast(
        `تم تطبيق «${branch.title} · ${EXAM_TYPE_LABELS[sheetExamType]}» على جميع المحدّدين`,
        'info'
      );
      handleCloseBranchSheet();
      return;
    }

    setDrafts((prev) => ({
      ...prev,
      [branchSheetStudentId]: {
        ...(prev[branchSheetStudentId] || {
          selected: true,
          branchId: null,
          examType: null,
          notes: '',
        }),
        selected: true,
        branchId: sheetBranchId,
        examType: sheetExamType,
        notes: sheetNotes,
      },
    }));
    handleCloseBranchSheet();
  };

  const handleRequestClearSelection = () => {
    if (hasAnyChosenDetail) {
      setShowClearConfirm(true);
    } else {
      setDrafts({});
      setShowSelectedOnly(false);
    }
  };

  const handleConfirmClearSelection = () => {
    setDrafts({});
    setShowSelectedOnly(false);
    setShowClearConfirm(false);
  };

  const handleOpenConfirm = () => {
    if (!canSubmit) return;
    setShowConfirmModal(true);
  };

  const handleConfirmSubmit = () => {
    if (!canSubmit) return;
    setIsSubmitting(true);

    try {
      const nominations = selectedStudents.map((s) => {
        const d = drafts[s.id];
        const branch = getBranchById(d.branchId!);
        const studentCircle = effectiveCircles.find((c) => c.id === s.circleId) || circle;

        return {
          studentId: s.id,
          studentName: s.name,
          circleId: studentCircle.id,
          circleName: studentCircle.name,
          teacherId: studentCircle.teacherId,
          teacherName: studentCircle.teacherName,
          partsCount: branch.partsCount,
          partsDescription: branch.title,
          examType: d.examType || undefined,
          notes: d?.notes?.trim() || undefined,
        };
      });

      const res = repository.createExamNominations(nominations);

      if (res.success) {
        showToast('تم إرسال الترشيح ✓', 'success');
        setDrafts({});
        setShowConfirmModal(false);
        onClose();
      } else {
        showToast(res.message, 'error');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeSheetStudent = branchSheetStudentId
    ? activeStudents.find((s) => s.id === branchSheetStudentId) || null
    : null;
  const activeSheetMemo = branchSheetStudentId ? studentMemoInfo.get(branchSheetStudentId) : undefined;
  const canConfirmSheet = Boolean(sheetBranchId && sheetExamType);
  const showToolbarBar = showSearch || selectedStudents.length > 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-3 animate-fade-in select-none overscroll-contain">
      <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-xl w-full max-h-[92dvh] flex flex-col border border-slate-200 shadow-2xl overflow-hidden text-right overscroll-contain">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-gradient-to-l from-teal-50/70 via-white to-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-teal-700 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Award className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-black text-slate-900 leading-snug">
                ترشيح للاختبار القرآني
              </h3>
              <p className="text-[11px] text-slate-500 font-medium break-words leading-snug">
                {effectiveCircles.map((c) => c.name).join(' · ')} · المعلم: {circle.teacherName}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-[44px] h-[44px] min-w-[44px] min-h-[44px] rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer shrink-0 -ml-1"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5 stroke-[2.2]" />
          </button>
        </div>

        {/* Mode Switcher: ترشيح جديد vs الاستعلام عن الحالة */}
        <div className="px-3.5 py-2 border-b border-slate-100 bg-slate-50/80 grid grid-cols-2 gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('nominate')}
            className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'nominate'
                ? 'bg-teal-700 text-white shadow-2xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Award className="w-4 h-4 shrink-0" />
            <span>ترشيح الطلاب</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('status')}
            className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer tabular-nums ${
              activeTab === 'status'
                ? 'bg-teal-700 text-white shadow-2xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <ClipboardList className="w-4 h-4 shrink-0" />
            <span>الاستعلام عن الحالة</span>
            {nominationsByStudent.sentList.length > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10.5px] font-black leading-none ${
                  activeTab === 'status'
                    ? 'bg-white/20 text-white'
                    : 'bg-teal-50 text-teal-800 border border-teal-200'
                }`}
              >
                {nominationsByStudent.sentList.length}
              </span>
            )}
          </button>
        </div>

        {activeTab === 'status' ? (
          <>
            {/* Status Filter Chips */}
            {nominationsByStudent.sentList.length > 0 && (
              <div className="px-3.5 py-2 border-b border-slate-100 bg-white flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                {(
                  [
                    { id: 'all', label: `الكل (${nominationsByStudent.sentList.length})` },
                    { id: 'pending', label: 'تم الإرسال' },
                    { id: 'completed', label: 'تم الاختبار' },
                    { id: 'nominated', label: 'تم ترشيحه للجمعية' },
                  ] as Array<{ id: 'all' | ExamNominationStatus; label: string }>
                ).map((chip) => {
                  const isActive = statusFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setStatusFilter(chip.id)}
                      className={`px-3 min-h-[34px] rounded-xl text-xs font-extrabold border transition-all whitespace-nowrap cursor-pointer shrink-0 ${
                        isActive
                          ? 'bg-teal-700 text-white border-teal-700 shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Sent Nominations Tracker List */}
            <div className="flex-1 overflow-y-auto overscroll-contain no-scrollbar p-3 sm:p-4 space-y-3 bg-slate-50/50">
              {filteredSentNominations.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                    <ClipboardList className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-black text-slate-800">
                      {nominationsByStudent.sentList.length === 0
                        ? 'لا توجد طلبات ترشيح مرسلة بعد'
                        : 'لا توجد طلبات ضمن هذه الحالة'}
                    </p>
                    <p className="text-xs text-slate-500 font-medium">
                      {nominationsByStudent.sentList.length === 0
                        ? 'بعد إرسال ترشيح الطلاب، يمكنك متابعة مراحل الطلب هنا خطوة بخطوة.'
                        : 'جرّب اختيار تصفية أخرى لعرض جميع الطلبات المرسلة.'}
                    </p>
                  </div>
                  {nominationsByStudent.sentList.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('nominate')}
                      className="px-4 min-h-[40px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-black cursor-pointer transition-colors"
                    >
                      ترشيح طلاب الآن
                    </button>
                  )}
                </div>
              ) : (
                filteredSentNominations.map((nom) => (
                  <ExamNominationStatusTracker key={nom.id} nomination={nom} />
                ))
              )}
            </div>

            {/* Footer for Status Tab */}
            <div className="px-4 py-3 border-t border-slate-100 bg-white shrink-0 pb-safe">
              <button
                type="button"
                onClick={onClose}
                className="w-full min-h-[44px] rounded-xl text-sm font-black text-slate-700 bg-slate-100 hover:bg-slate-200 cursor-pointer transition-colors"
              >
                إغلاق
              </button>
            </div>
          </>
        ) : (
          <>
        {/* Search (only if > 10 students) + Filter Chip «مرشحون (N)» (hidden at 0) + Enlarged «مسح» */}
        {showToolbarBar && (
          <div className="px-3.5 py-2.5 border-b border-slate-100 bg-slate-50/70 space-y-2 shrink-0">
            {showSearch && (
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث باسم الطالب..."
                  className="w-full pr-9 pl-8 py-2 text-[15px] rounded-xl bg-white border border-slate-200 focus:outline-hidden focus:border-teal-600 h-[40px]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                    aria-label="مسح البحث"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {selectedStudents.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowSelectedOnly((prev) => !prev)}
                  className={`px-3.5 min-h-[40px] rounded-xl text-xs font-extrabold border transition-all tabular-nums cursor-pointer ${
                    showSelectedOnly
                      ? 'bg-teal-700 text-white border-teal-700 shadow-2xs'
                      : 'bg-white text-teal-900 border-teal-300 hover:bg-teal-50'
                  }`}
                >
                  مرشحون ({selectedStudents.length})
                </button>

                <button
                  type="button"
                  onClick={handleRequestClearSelection}
                  className="px-3.5 min-h-[40px] rounded-xl text-xs font-extrabold text-rose-700 bg-rose-50/80 hover:bg-rose-100 border border-rose-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 active:scale-95"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>مسح</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Students List (overscroll-contain + hidden scrollbar) */}
        <div className="flex-1 overflow-y-auto overscroll-contain no-scrollbar p-3 sm:p-4 space-y-2">
          <p className="text-xs font-bold text-slate-500 px-1 pb-0.5">
            حدّد الطلاب المرشحين
          </p>

          {filteredStudents.length === 0 ? (
            <div className="text-center py-8 text-xs text-slate-400 font-medium">
              {showSelectedOnly
                ? 'لم يتم تحديد أي طالب بعد.'
                : 'لا يوجد طلاب يطابقون البحث.'}
            </div>
          ) : (
            filteredStudents.map((student) => {
              const prevNomination = nominationsByStudent.latestMap.get(student.id);
              const memo = studentMemoInfo.get(student.id) || {
                memorizedParts: null,
                suggestedBranch: null,
              };

              // Previously nominated student — disabled row with branch & status
              if (prevNomination) {
                const statusInfo = getNominationStatusLabel(prevNomination.status);
                const prevBranchLabel = formatNominationBranchLabel(prevNomination);

                return (
                  <div
                    key={student.id}
                    aria-disabled="true"
                    className="rounded-2xl border border-slate-200/80 bg-slate-50/90 p-3 opacity-80 cursor-not-allowed"
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="w-5 h-5 mt-0.5 rounded-lg border border-slate-300 bg-slate-200/80 flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3 text-slate-500 stroke-[2.8]" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <h4 className="text-[13.5px] sm:text-sm font-extrabold text-slate-600 leading-snug break-words">
                          {student.name}
                        </h4>
                        <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-bold text-slate-500 leading-snug">
                          <span>مرشّح سابقاً</span>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-700">{prevBranchLabel}</span>
                          {prevNomination.examType && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span
                                className={`px-1.5 py-0.5 rounded-md border text-[10.5px] font-extrabold ${getExamTypeBadgeClass(
                                  prevNomination.examType
                                )}`}
                              >
                                {EXAM_TYPE_LABELS[prevNomination.examType]}
                              </span>
                            </>
                          )}
                          <span className="text-slate-300">·</span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md border text-[10.5px] font-extrabold ${statusInfo.badgeClass}`}
                          >
                            {statusInfo.label}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              }

              const draft = drafts[student.id];
              const isSelected = Boolean(draft?.selected);
              const chosenBranch = draft?.branchId ? getBranchById(draft.branchId) : null;
              const chosenExamType = draft?.examType ?? null;
              const memorizedLine =
                memo.memorizedParts !== null && memo.memorizedParts > 0
                  ? `يحفظ ${formatArabicParts(memo.memorizedParts)}`
                  : student.level?.trim() || null;

              // Selected row WITH chosen branch AND examType: compact «الاسم · الفرع الثالث (3 أجزاء) · اختبار جمعية ✎»
              if (isSelected && chosenBranch && chosenExamType) {
                return (
                  <div
                    key={student.id}
                    className="rounded-2xl border border-teal-300 bg-teal-50/35 px-3 py-2.5 shadow-2xs transition-all"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => handleToggleSelect(student.id)}
                          className="w-5 h-5 rounded-lg border bg-teal-700 border-teal-700 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                          aria-label={`إلغاء ترشيح ${student.name}`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenBranchSheet(student.id)}
                          className="min-w-0 flex-1 text-right cursor-pointer"
                        >
                          <div className="text-[13.5px] sm:text-sm font-black text-slate-900 leading-snug break-words flex items-center gap-1.5 flex-wrap">
                            <span>{student.name}</span>
                            <span className="text-teal-600 font-bold">·</span>
                            <span className="text-teal-800">{chosenBranch.title}</span>
                            <span
                              className={`px-2 py-0.5 rounded-lg border text-[11px] font-extrabold ${getExamTypeBadgeClass(
                                chosenExamType
                              )}`}
                            >
                              {EXAM_TYPE_LABELS[chosenExamType]}
                            </span>
                          </div>
                          {draft.notes.trim() && (
                            <div className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-slate-600 truncate">
                              <MessageSquare className="w-3 h-3 text-teal-600 shrink-0" />
                              <span className="truncate">{draft.notes.trim()}</span>
                            </div>
                          )}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleOpenBranchSheet(student.id)}
                        className="w-10 h-10 rounded-xl text-teal-700 hover:bg-teal-100/80 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                        aria-label={`تعديل تفاصيل اختبار ${student.name}`}
                        title="تعديل الفرع ونوع الاختبار"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              }

              const missingBtnLabel =
                !chosenBranch && !chosenExamType
                  ? 'اختر الفرع والنوع'
                  : !chosenBranch
                  ? 'اختر الفرع'
                  : 'اختر نوع الاختبار';

              // Unselected row OR selected row awaiting branch / examType
              return (
                <div
                  key={student.id}
                  className={`rounded-2xl border transition-all px-3 py-2.5 ${
                    isSelected
                      ? 'bg-teal-50/30 border-teal-500 shadow-2xs ring-1 ring-teal-500/15'
                      : 'bg-white border-slate-200/90 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleToggleSelect(student.id)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-right cursor-pointer min-h-[36px]"
                    >
                      <div
                        className={`w-5 h-5 rounded-lg border flex items-center justify-center transition-all shrink-0 ${
                          isSelected
                            ? 'bg-teal-700 border-teal-700 text-white'
                            : 'bg-white border-slate-300 text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <h4 className="text-[13.5px] sm:text-sm font-black text-slate-900 leading-snug break-words">
                          {student.name}
                        </h4>
                        {isSelected && (chosenBranch || chosenExamType) ? (
                          <div className="text-[11px] font-bold text-teal-800 leading-snug mt-0.5 flex items-center gap-1.5 flex-wrap">
                            {chosenBranch && <span>{chosenBranch.title}</span>}
                            {chosenExamType && (
                              <span
                                className={`px-1.5 py-0.5 rounded-md border text-[10.5px] font-extrabold ${getExamTypeBadgeClass(
                                  chosenExamType
                                )}`}
                              >
                                {EXAM_TYPE_LABELS[chosenExamType]}
                              </span>
                            )}
                          </div>
                        ) : (
                          (memorizedLine || effectiveCircles.length > 1) && (
                            <div className="text-[11px] font-medium text-slate-500 leading-snug mt-0.5 flex items-center gap-1.5 flex-wrap">
                              {memorizedLine && <span>{memorizedLine}</span>}
                              {memorizedLine && effectiveCircles.length > 1 && (
                                <span className="text-slate-300">·</span>
                              )}
                              {effectiveCircles.length > 1 && (
                                <span>
                                  {effectiveCircles.find((c) => c.id === student.circleId)?.name ||
                                    circle.name}
                                </span>
                              )}
                            </div>
                          )
                        )}
                      </div>
                    </button>

                    {isSelected && (!chosenBranch || !chosenExamType) && (
                      <button
                        type="button"
                        onClick={() => handleOpenBranchSheet(student.id)}
                        className="px-3 min-h-[38px] rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer active:scale-95 transition-all"
                      >
                        <span>{missingBtnLabel}</span>
                        <ChevronLeft className="w-4 h-4 text-amber-800 shrink-0" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-100 bg-white space-y-2.5 shrink-0 pb-safe">
          <div className="text-[13px] leading-snug tabular-nums">
            {selectedStudents.length === 0 ? (
              <span className="font-bold text-slate-600">حدد طالباً للمتابعة</span>
            ) : incompleteCount > 0 ? (
              <span className="font-extrabold text-amber-900">
                {formatMissingDetailsPrompt(
                  incompleteCount,
                  missingBranchCount > 0,
                  missingExamTypeCount > 0
                )}
              </span>
            ) : (
              <span className="font-extrabold text-teal-900">
                {formatArabicNominees(selectedStudents.length)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleOpenConfirm}
              disabled={!canSubmit}
              className={`flex-1 min-h-[44px] px-4 rounded-xl text-sm font-black flex items-center justify-center gap-2 transition-all ${
                canSubmit
                  ? 'bg-teal-700 hover:bg-teal-800 text-white shadow-sm active:scale-[0.98] cursor-pointer'
                  : 'bg-slate-200 text-slate-700 border border-slate-300 cursor-not-allowed'
              }`}
            >
              <Send className="w-4 h-4" />
              <span>إرسال الترشيح</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="px-3 min-h-[44px] rounded-xl text-[13px] font-bold text-slate-700 hover:text-slate-950 hover:bg-slate-100 cursor-pointer transition-colors shrink-0"
            >
              إلغاء
            </button>
          </div>
        </div>
          </>
        )}
      </div>

      {/* Bottom Sheet for Branch Selection */}
      {activeSheetStudent && (
        <div className="fixed inset-0 z-[58] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in overscroll-contain">
          <div
            className="absolute inset-0"
            onClick={handleCloseBranchSheet}
            aria-hidden="true"
          />

          <div className="relative z-10 bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[88dvh] flex flex-col border border-slate-200 shadow-2xl overflow-hidden text-right overscroll-contain">
            {/* Sheet Header: Student Name + «تطبيق على جميع المحدّدين» Checkbox */}
            <div className="px-4 pt-3 pb-3 border-b border-slate-100 bg-white space-y-2.5 shrink-0">
              <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto sm:hidden" />

              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <span className="block text-[11px] font-bold text-teal-700">
                    اختيار نوع وفرع الاختبار
                  </span>
                  <h4 className="text-sm sm:text-base font-black text-slate-900 leading-snug break-words mt-0.5">
                    {activeSheetStudent.name}
                  </h4>
                </div>

                <button
                  type="button"
                  onClick={handleCloseBranchSheet}
                  className="w-[44px] h-[44px] min-w-[44px] min-h-[44px] rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center cursor-pointer shrink-0 -ml-1 -mt-1"
                  aria-label="إغلاق اختيار تفاصيل الاختبار"
                >
                  <X className="w-5 h-5 stroke-[2.2]" />
                </button>
              </div>

              {/* Apply-to-all checkbox in sheet header */}
              <label
                className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border transition-colors ${
                  selectedStudents.length > 1
                    ? applyToAllSelected
                      ? 'bg-teal-50 border-teal-400 cursor-pointer'
                      : 'bg-slate-50 border-slate-200 hover:border-teal-300 cursor-pointer'
                    : 'bg-slate-50/70 border-slate-200/70 opacity-60 cursor-not-allowed'
                }`}
              >
                <input
                  type="checkbox"
                  checked={applyToAllSelected && selectedStudents.length > 1}
                  disabled={selectedStudents.length <= 1}
                  onChange={(e) => setApplyToAllSelected(e.target.checked)}
                  className="w-4 h-4 accent-teal-700 rounded cursor-pointer disabled:cursor-not-allowed"
                />
                <span className="text-xs font-extrabold text-slate-800">
                  تطبيق على جميع المحدّدين
                  {selectedStudents.length > 1 ? ` (${selectedStudents.length})` : ''}
                </span>
              </label>
            </div>

            {/* Sheet Scrollable Body (starts at top with «نوع الاختبار» then «النورانية») */}
            <div
              ref={sheetBodyRef}
              className="flex-1 overflow-y-auto overscroll-contain no-scrollbar p-4 space-y-4"
            >
              {/* Exam Type Selector: اختبار تجريبي أم اختبار جمعية */}
              <div
                className={`space-y-2 rounded-2xl p-3 border transition-colors ${
                  sheetBranchId && !sheetExamType
                    ? 'bg-amber-50/70 border-amber-300'
                    : 'bg-slate-50/70 border-slate-200/80'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="block text-xs font-extrabold text-slate-800">
                    نوع الاختبار
                  </span>
                  {sheetBranchId && !sheetExamType && (
                    <span className="text-[11px] font-extrabold text-amber-900">
                      اختر نوع الاختبار للإكمال
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {EXAM_TYPE_OPTIONS.map((opt) => {
                    const isPicked = sheetExamType === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handlePickExamTypeInSheet(opt.id)}
                        className={`px-3 min-h-[46px] rounded-xl text-xs font-black transition-all cursor-pointer active:scale-[0.98] flex items-center justify-between gap-2 ${
                          isPicked
                            ? 'bg-teal-50 text-teal-950 border-2 border-teal-700 shadow-2xs'
                            : 'bg-white text-slate-800 border border-slate-200 hover:border-teal-400 hover:bg-teal-50/40'
                        }`}
                        aria-pressed={isPicked}
                      >
                        <span>{opt.label}</span>
                        {isPicked && (
                          <span className="w-5 h-5 rounded-full bg-teal-700 text-white flex items-center justify-center shrink-0">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Auto-suggestion (if student memorization data is available) */}
              {activeSheetMemo?.suggestedBranch && (
                <div className="flex items-center justify-between gap-2 bg-teal-50/90 border border-teal-200 rounded-xl px-3 py-2.5">
                  <span className="text-xs font-extrabold text-teal-950 flex items-center gap-1.5 min-w-0">
                    <Sparkles className="w-4 h-4 text-teal-700 shrink-0" />
                    <span className="break-words">
                      مقترح: {activeSheetMemo.suggestedBranch.title}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setSheetBranchId(activeSheetMemo.suggestedBranch!.id)}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-black shrink-0 cursor-pointer active:scale-95 transition-all"
                  >
                    اعتماد
                  </button>
                </div>
              )}

              {/* Group 1: النورانية */}
              <div className="space-y-2">
                <span className="block text-xs font-extrabold text-slate-700">
                  النورانية
                </span>
                <div className="flex items-center gap-2 flex-wrap">
                  {NOORANIA_BRANCHES.map((b) => {
                    const isPicked = sheetBranchId === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => handlePickBranchInSheet(b.id)}
                        className={`px-3.5 min-h-[42px] rounded-xl text-xs font-extrabold transition-all cursor-pointer active:scale-95 inline-flex items-center gap-1.5 ${
                          isPicked
                            ? 'bg-teal-50 text-teal-950 border-2 border-teal-700 shadow-2xs'
                            : 'bg-white text-slate-800 border border-slate-200 hover:border-teal-400 hover:bg-teal-50/40'
                        }`}
                        aria-pressed={isPicked}
                      >
                        {isPicked && (
                          <Check className="w-4 h-4 text-teal-700 stroke-[3] shrink-0" />
                        )}
                        <span>{b.title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Group 2: فروع القرآن الكريم (2-column grid of 10 two-line tiles) */}
              <div className="space-y-2">
                <span className="block text-xs font-extrabold text-slate-700">
                  فروع القرآن الكريم
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {QURAN_BRANCHES.map((b) => {
                    const isPicked = sheetBranchId === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => handlePickBranchInSheet(b.id)}
                        className={`px-3 py-2.5 rounded-xl text-right transition-all cursor-pointer active:scale-[0.98] flex items-center justify-between gap-2 ${
                          isPicked
                            ? 'bg-teal-50 border-2 border-teal-700 shadow-2xs'
                            : 'bg-white border border-slate-200 hover:border-teal-400 hover:bg-teal-50/40'
                        }`}
                        aria-pressed={isPicked}
                      >
                        <div className="min-w-0">
                          <span
                            className={`block text-xs font-black leading-snug ${
                              isPicked ? 'text-teal-950' : 'text-slate-900'
                            }`}
                          >
                            {b.branchName}
                          </span>
                          <span className="block text-[11px] font-medium text-slate-500 leading-snug mt-0.5 tabular-nums">
                            {b.partsText}
                          </span>
                        </div>
                        {isPicked && (
                          <span className="w-5 h-5 rounded-full bg-teal-700 text-white flex items-center justify-center shrink-0">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Supervisor Note inside Sheet */}
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <button
                  type="button"
                  onClick={() => setShowSheetNoteInput((prev) => !prev)}
                  className="text-xs font-bold text-slate-600 hover:text-teal-800 inline-flex items-center gap-1 py-1 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>ملاحظة للمشرف (اختياري)</span>
                </button>

                {showSheetNoteInput && (
                  <input
                    type="text"
                    value={sheetNotes}
                    onChange={(e) => setSheetNotes(e.target.value)}
                    placeholder="مثال: من البقرة إلى النساء"
                    className="w-full px-3 py-2.5 text-xs rounded-xl bg-white border border-slate-300 focus:outline-hidden focus:border-teal-600 focus:ring-2 focus:ring-teal-100 text-slate-800"
                  />
                )}
              </div>
            </div>

            {/* Sheet Sticky Footer with Explicit Confirm Button */}
            <div className="px-4 py-3 border-t border-slate-100 bg-white space-y-2 shrink-0 pb-safe">
              <div className="text-xs leading-snug">
                {canConfirmSheet ? (
                  <span className="font-extrabold text-teal-900">
                    {getBranchById(sheetBranchId!).title} · {EXAM_TYPE_LABELS[sheetExamType!]}
                  </span>
                ) : !sheetExamType && !sheetBranchId ? (
                  <span className="font-bold text-slate-600">
                    اختر نوع الاختبار والفرع للمتابعة
                  </span>
                ) : !sheetExamType ? (
                  <span className="font-extrabold text-amber-900">
                    اختر نوع الاختبار للمتابعة
                  </span>
                ) : (
                  <span className="font-extrabold text-amber-900">
                    اختر فرع الاختبار للمتابعة
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleConfirmSheet}
                  disabled={!canConfirmSheet}
                  className={`flex-1 min-h-[44px] px-4 rounded-xl text-sm font-black flex items-center justify-center gap-1.5 transition-all ${
                    canConfirmSheet
                      ? 'bg-teal-700 hover:bg-teal-800 text-white shadow-sm active:scale-[0.98] cursor-pointer'
                      : 'bg-slate-200 text-slate-700 border border-slate-300 cursor-not-allowed'
                  }`}
                >
                  <Check className="w-4 h-4 stroke-[2.8]" />
                  <span>تأكيد</span>
                </button>

                <button
                  type="button"
                  onClick={handleCloseBranchSheet}
                  className="px-3 min-h-[44px] rounded-xl text-[13px] font-bold text-slate-700 hover:text-slate-950 hover:bg-slate-100 cursor-pointer transition-colors shrink-0"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for «مسح» when branches are already chosen */}
      {showClearConfirm && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in overscroll-contain">
          <div className="bg-white rounded-3xl max-w-sm w-full border border-slate-200 shadow-2xl overflow-hidden text-right p-5 space-y-4">
            <div className="space-y-1.5">
              <h4 className="text-sm sm:text-base font-black text-slate-900">
                مسح جميع التحديدات؟
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed font-medium">
                سيتم إلغاء تحديد الطلاب المحدّدين ({selectedStudents.length}) والفروع التي اخترتها لهم.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleConfirmClearSelection}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer active:scale-95 transition-all"
              >
                نعم، مسح الكل
              </button>
              <button
                type="button"
                onClick={() => setShowClearConfirm(false)}
                className="px-4 min-h-[42px] rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer transition-colors"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal Listing Students & Branches Before Submitting */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in overscroll-contain">
          <div className="bg-white rounded-3xl max-w-md w-full max-h-[85dvh] flex flex-col border border-slate-200 shadow-2xl overflow-hidden text-right">
            <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
              <h4 className="text-sm sm:text-base font-black text-slate-900">
                تأكيد إرسال الترشيح ({selectedStudents.length})
              </h4>
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="w-[44px] h-[44px] min-w-[44px] min-h-[44px] rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center cursor-pointer -ml-1"
                aria-label="إغلاق التأكيد"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain no-scrollbar p-4 space-y-2">
              <p className="text-xs font-medium text-slate-600 mb-2">
                راجع قائمة الطلاب والفروع المختارة قبل الإرسال للمشرف العام:
              </p>

              {selectedStudents.map((s, idx) => {
                const d = drafts[s.id];
                const branch = d?.branchId ? getBranchById(d.branchId) : null;
                const examType = d?.examType ?? null;
                return (
                  <div
                    key={s.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-extrabold text-slate-900 break-words">
                        {idx + 1}. {s.name}
                      </span>
                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        <span className="font-black text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-lg">
                          {branch?.title}
                        </span>
                        {examType && (
                          <span
                            className={`font-extrabold border px-2 py-0.5 rounded-lg text-[11px] ${getExamTypeBadgeClass(
                              examType
                            )}`}
                          >
                            {EXAM_TYPE_LABELS[examType]}
                          </span>
                        )}
                      </div>
                    </div>
                    {d?.notes?.trim() && (
                      <p className="text-[11px] text-slate-600 font-medium">
                        ملاحظة: {d.notes.trim()}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="px-4 py-3 border-t border-slate-100 bg-white flex items-center gap-2">
              <button
                type="button"
                onClick={handleConfirmSubmit}
                disabled={isSubmitting}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-black flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60"
              >
                <Check className="w-4 h-4 stroke-[2.8]" />
                <span>تأكيد الإرسال</span>
              </button>
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                disabled={isSubmitting}
                className="px-3 min-h-[44px] rounded-xl text-[13px] font-bold text-slate-700 hover:text-slate-950 hover:bg-slate-100 cursor-pointer transition-colors shrink-0"
              >
                رجوع
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
