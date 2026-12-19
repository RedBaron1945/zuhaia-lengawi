import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Student, StudentIdType, STUDENT_ID_TYPE_LABELS, getStudentIdFieldLabel, Circle, User } from '../../types';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import { useToast } from '../../context/ToastContext';
import { PointsAdjustmentModal } from './PointsAdjustmentModal';
import { StudentPointsLogModal } from '../common/StudentPointsLogModal';
import { WhatsAppIcon } from '../common/WhatsAppIcon';
import { calculateAge } from '../../utils/dateUtils';
import {
  Users,
  Plus,
  Edit2,
  Trash2,
  Power,
  Search,
  Award,
  X,
  Eye,
  CreditCard,
  GraduationCap,
  Check,
  MoreVertical,
  AlertCircle,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronRight,
  ChevronLeft,
  LifeBuoy,
  CalendarDays,
  KeyRound,
  Copy,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
} from 'lucide-react';
import {
  isValidStudentIdFormat,
  stripInvisibleDirectionChars,
} from '../../utils/studentPasteParser';

import { hasMissingStudentData } from '../../utils/studentDataUtils';

export interface PendingTicketStudentAction {
  ticketId: string;
  type: 'add' | 'delete';
  studentName: string;
}

interface StudentsManagementProps {
  adminUser: User;
  onUpdate: () => void;
  onNavigateToAuditLog?: () => void;
  pendingTicketAction?: PendingTicketStudentAction | null;
  onTicketActionComplete?: (ticketId: string) => void;
  onCancelTicketAction?: () => void;
}

type SortKey = 'name' | 'points';
type SortDir = 'asc' | 'desc';

const PAGE_SIZE = 25;

const normalizeArabicText = (text: string): string =>
  text
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .toLowerCase();

const formatWhatsAppHref = (phone: string): string => {
  let normalized = phone.replace(/\D/g, '');
  if (normalized.startsWith('00')) {
    normalized = normalized.slice(2);
  }
  if (normalized.startsWith('05') && normalized.length === 10) {
    normalized = `966${normalized.slice(1)}`;
  } else if (normalized.startsWith('5') && normalized.length === 9) {
    normalized = `966${normalized}`;
  }
  return `https://wa.me/${normalized}`;
};

export const StudentsManagement: React.FC<StudentsManagementProps> = ({
  adminUser,
  onUpdate,
  onNavigateToAuditLog,
  pendingTicketAction,
  onTicketActionComplete,
  onCancelTicketAction,
}) => {
  const [students, setStudents] = useState<Student[]>(() => repository.getStudents());
  const [circles, setCircles] = useState<Circle[]>(() => repository.getCircles());
  const [search, setSearch] = useState('');
  const [circleFilter, setCircleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [dataFilter, setDataFilter] = useState<'all' | 'incomplete' | 'complete'>('all');
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [currentPage, setCurrentPage] = useState(1);

  // Active ticket execution tracking
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);

  // Overflow ⋮ dropdown menu state
  const [menuAnchor, setMenuAnchor] = useState<{
    student: Student;
    top: number;
    left: number;
  } | null>(null);
  const menuPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsub = subscribeToDataChanges(() => {
      setStudents(repository.getStudents());
      setCircles(repository.getCircles());
    });
    return unsub;
  }, []);

  // Modals state
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [inspectingStudent, setInspectingStudent] = useState<Student | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
  const [pointsAdjustStudent, setPointsAdjustStudent] = useState<Student | null>(null);
  const [pointsLogStudent, setPointsLogStudent] = useState<Student | null>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<Student | null>(null);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [isDeletingStudent, setIsDeletingStudent] = useState(false);

  // Add/Edit Student Form State
  const [showOptionalDetails, setShowOptionalDetails] = useState(false);
  const [formUid, setFormUid] = useState('');
  const [isEditingUid, setIsEditingUid] = useState(false);
  const [isSavingStudent, setIsSavingStudent] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);

  const [formName, setFormName] = useState('');
  const [formFullNameQuad, setFormFullNameQuad] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formCircleId, setFormCircleId] = useState(circles[0]?.id || 'circle_1');
  const [formIdType, setFormIdType] = useState<StudentIdType>('national_id');
  const [formNationalId, setFormNationalId] = useState('');
  const [formNationality, setFormNationality] = useState('');
  const [formBirthDate, setFormBirthDate] = useState('');
  const [formBirthPlace, setFormBirthPlace] = useState('');
  const [formSchoolName, setFormSchoolName] = useState('');
  const [formEducationalLevel, setFormEducationalLevel] = useState('');

  const parseAddress = (addr?: string) => {
    if (!addr) return { city: '', district: '', street: '' };
    const parts = addr.split(/\s*[-–—]\s*/);
    return {
      city: parts[0] || '',
      district: parts[1] || '',
      street: parts.slice(2).join(' - ') || '',
    };
  };

  const [formAddressCity, setFormAddressCity] = useState('');
  const [formAddressDistrict, setFormAddressDistrict] = useState('');
  const [formAddressStreet, setFormAddressStreet] = useState('');
  const [formGuardianName, setFormGuardianName] = useState('');
  const [formGuardianRelation, setFormGuardianRelation] = useState('');
  const [formGuardianPhone, setFormGuardianPhone] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formProfileCompleted, setFormProfileCompleted] = useState(false);

  const { showToast } = useToast();

  // Computed Age in Edit Form
  const formComputedAge = useMemo(() => calculateAge(formBirthDate), [formBirthDate]);

  const teachers = useMemo(() => repository.getTeachers(), [circles]);

  const circleInfoMap = useMemo(() => {
    const map = new Map<string, { name: string; teacherName: string }>();
    circles.forEach((c) => {
      let teacherName = (c.teacherName || '').trim();
      if (!teacherName) {
        const matched = teachers.find(
          (t) =>
            t.id === c.teacherId ||
            (Array.isArray(t.circleIds) && t.circleIds.includes(c.id))
        );
        teacherName = matched?.name?.trim() || '';
      }
      map.set(c.id, { name: c.name, teacherName });
    });
    return map;
  }, [circles, teachers]);

  const teacherFilterOptions = useMemo(() => {
    const byTeacherKey = new Map<
      string,
      { key: string; teacherName: string; circleIds: Set<string> }
    >();
    circles.forEach((c) => {
      const teacherName = (c.teacherName || '').trim() || c.name;
      const key = (c.teacherId || teacherName).trim();
      const existing = byTeacherKey.get(key);
      if (existing) {
        existing.circleIds.add(c.id);
      } else {
        byTeacherKey.set(key, {
          key,
          teacherName,
          circleIds: new Set([c.id]),
        });
      }
    });
    return Array.from(byTeacherKey.values());
  }, [circles]);

  const selectedFilterCircleIds = useMemo(() => {
    if (circleFilter === 'all') return null;
    const match = teacherFilterOptions.find((opt) => opt.key === circleFilter);
    return match ? match.circleIds : null;
  }, [circleFilter, teacherFilterOptions]);

  // Close ⋮ menu on outside click, escape, or scroll
  useEffect(() => {
    if (!menuAnchor) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuPopoverRef.current && !menuPopoverRef.current.contains(e.target as Node)) {
        setMenuAnchor(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuAnchor(null);
    };
    const handleScroll = () => setMenuAnchor(null);

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [menuAnchor]);

  const resetForm = useCallback((prefillName = '') => {
    const defaultCircleId = repository.getCircles()[0]?.id || 'circle_othman';
    setShowOptionalDetails(false);
    setFormUid('');
    setIsEditingUid(false);
    setIsSavingStudent(false);
    setCopiedUid(false);
    setFormName(prefillName);
    setFormFullNameQuad(prefillName);
    setFormEmail('');
    setFormCircleId(defaultCircleId);
    setFormIdType('national_id');
    setFormNationalId('');
    setFormNationality('');
    setFormBirthDate('');
    setFormBirthPlace('');
    setFormSchoolName('');
    setFormEducationalLevel('');
    setFormAddressCity('');
    setFormAddressDistrict('');
    setFormAddressStreet('');
    setFormGuardianName('');
    setFormGuardianRelation('');
    setFormGuardianPhone('');
    setFormPhone('');
    setFormProfileCompleted(false);
  }, []);

  // Handle incoming "تنفيذ" action from SupportTicketsManager
  useEffect(() => {
    if (!pendingTicketAction) return;
    setActiveTicketId(pendingTicketAction.ticketId);

    if (pendingTicketAction.type === 'add') {
      setEditingStudent(null);
      resetForm(pendingTicketAction.studentName);
      setIsAddModalOpen(true);
    } else if (pendingTicketAction.type === 'delete') {
      const targetNorm = normalizeArabicText(pendingTicketAction.studentName);
      setSearch(pendingTicketAction.studentName);
      setCurrentPage(1);

      const allStudents = repository.getStudents();
      const exactMatches = allStudents.filter(
        (s) =>
          normalizeArabicText(s.name) === targetNorm ||
          normalizeArabicText(s.fullNameQuad || '') === targetNorm
      );
      const partialMatches =
        exactMatches.length > 0
          ? exactMatches
          : allStudents.filter((s) => {
              const n1 = normalizeArabicText(s.name);
              const n2 = normalizeArabicText(s.fullNameQuad || '');
              return (
                (targetNorm && (n1.includes(targetNorm) || n2.includes(targetNorm))) ||
                (n1 && targetNorm.includes(n1))
              );
            });

      if (partialMatches.length === 1) {
        setDeleteConfirmInput('');
        setDeleteCandidate(partialMatches[0]);
      } else if (partialMatches.length > 1) {
        showToast('وُجد أكثر من طالب مطابق للاسم، اختر الطالب المطلوب حذفه من القائمة.', 'info');
      } else {
        setSearch('');
        showToast(
          `لم يتم العثور تلقائياً على الطالب "${pendingTicketAction.studentName}"؛ ابحث عنه يدوياً لتنفيذ الحذف.`,
          'info'
        );
      }
    }
  }, [pendingTicketAction, resetForm, showToast]);

  const handleOpenAdd = () => {
    setActiveTicketId(null);
    resetForm('');
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (s: Student) => {
    setIsAddModalOpen(false);
    setShowOptionalDetails(true);
    setCopiedUid(false);
    setIsSavingStudent(false);
    setEditingStudent(s);
    setFormUid(s.id || '');
    setIsEditingUid((s.id || '').startsWith('student_'));
    setFormName(s.name || '');
    setFormFullNameQuad(s.fullNameQuad || s.name || '');
    setFormEmail(s.email || '');
    setFormCircleId(s.circleId);
    setFormIdType(s.idType || 'national_id');
    setFormNationalId(s.nationalId || '');
    setFormNationality(s.nationality || '');
    setFormBirthDate(s.birthDate || '');
    setFormBirthPlace(s.birthPlace || '');
    setFormSchoolName(s.schoolName || '');
    setFormEducationalLevel(s.educationalLevel || '');
    const addrParts = parseAddress(s.address);
    setFormAddressCity(addrParts.city);
    setFormAddressDistrict(addrParts.district);
    setFormAddressStreet(addrParts.street);
    setFormGuardianName(s.guardianName || '');
    setFormGuardianRelation(s.guardianRelation || '');
    setFormGuardianPhone(s.guardianPhone || s.parentPhone || '');
    setFormPhone(s.phone || '');
    setFormProfileCompleted(Boolean(s.profileCompleted));
  };

  const trimmedFormUid = stripInvisibleDirectionChars(formUid).trim();
  const isFormUidFormatValid = !trimmedFormUid || isValidStudentIdFormat(trimmedFormUid);
  const duplicateUidStudent = useMemo(() => {
    if (!trimmedFormUid) return null;
    return (
      students.find(
        (s) => s.id === trimmedFormUid && (!editingStudent || s.id !== editingStudent.id)
      ) || null
    );
  }, [editingStudent, trimmedFormUid, students]);

  const handleCopyStudentUid = async (uid: string) => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 1800);
    } catch {
      showToast('تعذر النسخ التلقائي، يمكنك تحديد المعرّف ونسخه يدوياً.', 'info');
    }
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingStudent) return;
    if (!formName.trim()) {
      showToast('الرجاء إدخال اسم الطالب', 'error');
      return;
    }

    if (!isFormUidFormatValid) {
      showToast('معرّف Firebase UID يجب أن يحتوي على أحرف إنجليزية وأرقام فقط دون مسافات.', 'error');
      return;
    }
    if (duplicateUidStudent) {
      showToast(`هذا المعرّف مسجّل مسبقاً للطالب (${duplicateUidStudent.name}).`, 'error');
      return;
    }

    const compiledAddress = [
      formAddressCity.trim(),
      formAddressDistrict.trim(),
      formAddressStreet.trim(),
    ]
      .filter(Boolean)
      .join(' - ');

    setIsSavingStudent(true);
    try {
      if (editingStudent) {
        const targetId = isEditingUid && trimmedFormUid ? trimmedFormUid : editingStudent.id;
        const previousId = targetId !== editingStudent.id ? editingStudent.id : undefined;
        const updated: Student = {
          ...editingStudent,
          id: targetId,
          name: formName.trim().slice(0, 200),
          fullNameQuad: (formFullNameQuad.trim() || formName.trim()).slice(0, 240),
          email: formEmail.trim().slice(0, 200),
          circleId: formCircleId,
          idType: formIdType,
          nationalId: formNationalId.trim().slice(0, 120),
          nationality: formNationality.trim().slice(0, 80),
          birthDate: formBirthDate.slice(0, 40),
          birthPlace: formBirthPlace.trim().slice(0, 120),
          age: formComputedAge ?? editingStudent.age,
          schoolName: formSchoolName.trim().slice(0, 200),
          educationalLevel: formEducationalLevel.trim().slice(0, 80),
          address: compiledAddress.slice(0, 300),
          guardianName: formGuardianName.trim().slice(0, 200),
          guardianRelation: formGuardianRelation.trim().slice(0, 60),
          guardianPhone: formGuardianPhone.trim().slice(0, 40),
          parentPhone: formGuardianPhone.trim().slice(0, 40),
          phone: (formPhone.trim() || '').slice(0, 40),
          profileCompleted: formProfileCompleted,
        };
        const res = await repository.saveStudentAsync(updated, adminUser, previousId);
        showToast(res.message, res.firestoreSynced ? 'success' : 'error');
        if (res.firestoreSynced) {
          setEditingStudent(null);
        }
      } else {
        const assignedId = trimmedFormUid || `student_${Date.now().toString(36)}`;
        const newStudent: Student = {
          id: assignedId,
          name: formName.trim().slice(0, 200),
          fullNameQuad: (formFullNameQuad.trim() || formName.trim()).slice(0, 240),
          email: formEmail.trim().slice(0, 200),
          circleId: formCircleId,
          currentPoints: 0,
          streakDays: 0,
          attendanceRate: 0,
          memorizationRating: 'ممتاز',
          active: true,
          idType: formIdType,
          nationalId: formNationalId.trim().slice(0, 120),
          nationality: formNationality.trim().slice(0, 80),
          birthDate: formBirthDate.slice(0, 40),
          birthPlace: formBirthPlace.trim().slice(0, 120),
          ...(formComputedAge !== null ? { age: formComputedAge } : {}),
          schoolName: formSchoolName.trim().slice(0, 200),
          educationalLevel: formEducationalLevel.trim().slice(0, 80),
          address: compiledAddress.slice(0, 300),
          guardianName: formGuardianName.trim().slice(0, 200),
          guardianRelation: formGuardianRelation.trim().slice(0, 60),
          guardianPhone: formGuardianPhone.trim().slice(0, 40),
          parentPhone: formGuardianPhone.trim().slice(0, 40),
          phone: (formPhone.trim() || '').slice(0, 40),
          profileCompleted: formProfileCompleted,
          lastActivityDate: new Date().toISOString().split('T')[0],
          consecutiveAbsences: 0,
          daysWithoutLog: 0,
        };
        const res = await repository.saveStudentAsync(newStudent, adminUser);
        showToast(res.message, res.firestoreSynced ? 'success' : 'error');
        if (res.firestoreSynced) {
          setIsAddModalOpen(false);
          if (activeTicketId) {
            onTicketActionComplete?.(activeTicketId);
            setActiveTicketId(null);
          }
        }
      }

      setStudents(repository.getStudents());
      onUpdate();
    } finally {
      setIsSavingStudent(false);
    }
  };

  const handleToggleActive = (s: Student) => {
    const res = repository.toggleStudentActive(s.id, adminUser);
    showToast(res.active ? `تم تفعيل حساب ${s.name}` : `تم تعطيل حساب ${s.name}`, 'info');
    setStudents(repository.getStudents());
    onUpdate();
  };

  const openDeleteDialog = (student: Student) => {
    setDeleteConfirmInput('');
    setIsDeletingStudent(false);
    setDeleteCandidate(student);
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteCandidate || isDeletingStudent) return;
    if (deleteConfirmInput.trim() !== deleteCandidate.name.trim()) {
      showToast('يجب كتابة اسم الطالب مطابقاً لتأكيد الحذف النهائي.', 'error');
      return;
    }

    setIsDeletingStudent(true);
    try {
      const res = await repository.deleteStudentAsync(deleteCandidate.id, adminUser);
      showToast(res.message, res.firestoreSynced ? 'success' : 'error');
      if (res.firestoreSynced) {
        setDeleteCandidate(null);
        setDeleteConfirmInput('');
        setStudents(repository.getStudents());
        onUpdate();

        if (activeTicketId) {
          onTicketActionComplete?.(activeTicketId);
          setActiveTicketId(null);
        }
      }
    } finally {
      setIsDeletingStudent(false);
    }
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'points' ? 'desc' : 'asc');
    }
    setCurrentPage(1);
  };

  const openRowMenu = (e: React.MouseEvent<HTMLButtonElement>, student: Student) => {
    e.stopPropagation();
    if (menuAnchor?.student.id === student.id) {
      setMenuAnchor(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 196;
    const menuHeight = 200;
    const openUpward = rect.bottom + menuHeight > window.innerHeight - 16;
    const top = openUpward ? Math.max(12, rect.top - menuHeight - 6) : rect.bottom + 6;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuWidth - 12));
    setMenuAnchor({ student, top, left });
  };

  // Reset page to 1 when filters/search change
  useEffect(() => {
    setCurrentPage(1);
  }, [search, circleFilter, statusFilter, dataFilter]);

  const filteredAndSortedStudents = useMemo(() => {
    const q = search.trim();
    const filtered = students.filter((s) => {
      if (statusFilter === 'active' && !s.active) return false;
      if (statusFilter === 'inactive' && s.active) return false;
      if (circleFilter !== 'all') {
        if (!selectedFilterCircleIds || !selectedFilterCircleIds.has(s.circleId)) return false;
      }
      if (dataFilter === 'incomplete' && !hasMissingStudentData(s)) return false;
      if (dataFilter === 'complete' && hasMissingStudentData(s)) return false;
      if (q) {
        const matchName = s.name.includes(q);
        const matchQuad = Boolean(s.fullNameQuad && s.fullNameQuad.includes(q));
        const matchId = Boolean(s.nationalId && s.nationalId.includes(q));
        if (!matchName && !matchQuad && !matchId) return false;
      }
      return true;
    });

    if (!sortKey) return filtered;

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'name') {
        cmp = a.name.localeCompare(b.name, 'ar');
      } else if (sortKey === 'points') {
        cmp = a.currentPoints - b.currentPoints;
      }
      const primaryCmp = sortDir === 'asc' ? cmp : -cmp;
      if (primaryCmp !== 0) return primaryCmp;
      return a.name.localeCompare(b.name, 'ar');
    });
  }, [students, statusFilter, circleFilter, selectedFilterCircleIds, dataFilter, search, sortKey, sortDir]);

  const duplicateNameKeys = useMemo(() => {
    const counts = new Map<string, number>();
    students.forEach((s) => {
      const key = normalizeArabicText(s.name);
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    });
    const dups = new Set<string>();
    counts.forEach((count, key) => {
      if (count > 1) dups.add(key);
    });
    return dups;
  }, [students]);

  const activeStudentsCount = useMemo(
    () => students.filter((s) => s.active).length,
    [students]
  );

  const incompleteStudentsCount = useMemo(
    () => students.filter((s) => hasMissingStudentData(s)).length,
    [students]
  );

  const totalCount = filteredAndSortedStudents.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * PAGE_SIZE;
  const paginatedStudents = filteredAndSortedStudents.slice(startIndex, startIndex + PAGE_SIZE);
  const rangeStart = totalCount === 0 ? 0 : startIndex + 1;
  const rangeEnd = Math.min(startIndex + PAGE_SIZE, totalCount);

  const pageNumbers = useMemo(() => {
    const pages: Array<number | 'ellipsis'> = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
      return pages;
    }
    pages.push(1);
    if (safePage > 3) pages.push('ellipsis');
    const start = Math.max(2, safePage - 1);
    const end = Math.min(totalPages - 1, safePage + 1);
    for (let i = start; i <= end; i++) pages.push(i);
    if (safePage < totalPages - 2) pages.push('ellipsis');
    pages.push(totalPages);
    return pages;
  }, [safePage, totalPages]);

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-indigo-800" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-indigo-800" />
    );
  };

  return (
    <div className="space-y-3">
      {/* Pending Support Ticket Action Banner */}
      {activeTicketId && (
        <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-indigo-950 font-bold">
            <LifeBuoy className="w-4 h-4 text-indigo-700 shrink-0" />
            <span>
              وضع تنفيذ تذكرة دعم: سيتم إغلاق التذكرة تلقائياً فور إتمام الإجراء
              {pendingTicketAction?.studentName ? ` (${pendingTicketAction.studentName})` : ''}.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setActiveTicketId(null);
              onCancelTicketAction?.();
            }}
            className="text-indigo-700 hover:text-indigo-950 font-bold shrink-0 cursor-pointer"
          >
            إلغاء الربط
          </button>
        </div>
      )}

      {/* Mobile Single-Row Search + Filters Sheet Trigger + Missing Data Chip */}
      <div className="md:hidden space-y-2">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم الطالب أو الهوية..."
              className="w-full pr-9 pl-3 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-hidden focus:border-indigo-600 min-h-[42px]"
            />
          </div>
          {(() => {
            const activeSheetFilters =
              (circleFilter !== 'all' ? 1 : 0) +
              (statusFilter !== 'all' ? 1 : 0) +
              (sortKey !== null ? 1 : 0);
            return (
              <button
                type="button"
                onClick={() => setIsFilterSheetOpen(true)}
                className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                  activeSheetFilters > 0
                    ? 'bg-indigo-900 text-white border-indigo-900 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>فلاتر</span>
                {activeSheetFilters > 0 && (
                  <span
                    dir="ltr"
                    className="px-1.5 py-0.2 rounded-md bg-white/20 text-white text-[10px] font-mono font-black tabular-nums"
                  >
                    {activeSheetFilters}
                  </span>
                )}
              </button>
            );
          })()}
        </div>

        {/* Mobile Counter (Single Counter Only) + Visible Missing Data Filter Badge */}
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-xs font-extrabold text-slate-800 tabular-nums">
            {activeStudentsCount} نشط من {students.length}
          </span>

          <button
            type="button"
            onClick={() =>
              setDataFilter((prev) => (prev === 'incomplete' ? 'all' : 'incomplete'))
            }
            aria-pressed={dataFilter === 'incomplete'}
            className={`min-h-[34px] px-2.5 py-1 rounded-xl text-[11px] font-bold border inline-flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
              dataFilter === 'incomplete'
                ? 'bg-indigo-900 text-white border-indigo-900 shadow-xs'
                : incompleteStudentsCount > 0
                ? 'bg-amber-50/90 text-amber-800 border-amber-200 hover:bg-amber-100/70'
                : 'bg-white text-slate-400 border-slate-200'
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="tabular-nums">بيانات ناقصة ({incompleteStudentsCount})</span>
          </button>
        </div>
      </div>

      {/* Desktop Top action & filter row */}
      <div className="hidden md:flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-1 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم الطالب أو الاسم الرباعي أو الهوية..."
              className="w-full pr-9 pl-3 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-hidden focus:border-indigo-600 min-h-[40px]"
            />
          </div>
          <select
            value={circleFilter}
            onChange={(e) => setCircleFilter(e.target.value)}
            aria-label="تصفية حسب المعلم"
            className="px-3 py-2 text-xs rounded-xl bg-white border border-slate-200 text-slate-700 min-h-[40px] cursor-pointer"
          >
            <option value="all">كل الحلقات</option>
            {teacherFilterOptions.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.teacherName}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            aria-label="تصفية حسب الحالة"
            className="px-3 py-2 text-xs rounded-xl bg-white border border-slate-200 text-slate-700 min-h-[40px] cursor-pointer"
          >
            <option value="all">كل الحالات</option>
            <option value="active">النشطين فقط</option>
            <option value="inactive">غير النشطين فقط</option>
          </select>
          <button
            type="button"
            onClick={() =>
              setDataFilter((prev) => (prev === 'incomplete' ? 'all' : 'incomplete'))
            }
            aria-pressed={dataFilter === 'incomplete'}
            className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              dataFilter === 'incomplete'
                ? 'bg-indigo-900 text-white border-indigo-900 shadow-xs'
                : incompleteStudentsCount > 0
                ? 'bg-amber-50/80 text-amber-800 border-amber-200 hover:bg-amber-100/70'
                : 'bg-white text-slate-400 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="tabular-nums">بيانات ناقصة ({incompleteStudentsCount})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={handleOpenAdd}
          className="min-h-[40px] px-3.5 rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة طالب جديد</span>
        </button>
      </div>

      {/* Desktop Results Counter */}
      <div className="hidden md:flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-0.5">
        <div className="flex flex-wrap items-center gap-2 tabular-nums">
          <span className="font-extrabold text-slate-800">
            {activeStudentsCount} نشط من {students.length}
          </span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span className="text-slate-500 font-medium">
            عرض {rangeStart}–{rangeEnd} من {totalCount}
          </span>
        </div>
        {(search || circleFilter !== 'all' || statusFilter !== 'all' || dataFilter !== 'all') && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setCircleFilter('all');
              setStatusFilter('all');
              setDataFilter('all');
            }}
            className="text-indigo-800 hover:text-indigo-950 font-bold cursor-pointer"
          >
            إعادة ضبط الفلاتر
          </button>
        )}
      </div>

      {/* Empty State */}
      {totalCount === 0 ? (
        <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 text-slate-500 text-xs space-y-2">
          <p className="font-bold text-slate-700">لا يوجد طلاب يطابقون معايير البحث أو التصفية.</p>
        </div>
      ) : (
        <>
          {/* Desktop Table (52px row height, sortable headers) */}
          <div className="hidden md:block bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold text-slate-600">
                  <th className="py-2.5 px-4">
                    <button
                      type="button"
                      onClick={() => handleSort('name')}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 cursor-pointer"
                    >
                      <span>الطالب</span>
                      {renderSortIcon('name')}
                    </button>
                  </th>
                  <th className="py-2.5 px-3">المعلم والحلقة</th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => handleSort('points')}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 cursor-pointer"
                    >
                      <span>النقاط</span>
                      {renderSortIcon('points')}
                    </button>
                  </th>
                  <th className="py-2.5 px-2 w-12 text-center">
                    <span className="sr-only">الإجراءات</span>
                    <MoreVertical className="w-4 h-4 text-slate-400 inline-block" aria-hidden="true" />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {paginatedStudents.map((student) => {
                  const circleInfo = circleInfoMap.get(student.circleId);
                  const incomplete = hasMissingStudentData(student);
                  const isZero = student.currentPoints === 0;
                  const isDuplicateName = duplicateNameKeys.has(normalizeArabicText(student.name));

                  return (
                    <tr
                      key={student.id}
                      onClick={() => setInspectingStudent(student)}
                      className={`h-[52px] hover:bg-slate-50/90 transition-colors cursor-pointer ${
                        !student.active ? 'bg-slate-50/60 opacity-75' : ''
                      }`}
                    >
                      {/* الطالب */}
                      <td className="px-4 py-1.5 max-w-[260px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 font-extrabold flex items-center justify-center text-xs shrink-0">
                            {student.name.charAt(0)}
                          </div>
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-extrabold text-slate-900 truncate">
                              {student.name}
                            </span>
                            {!student.active && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 shrink-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                                <span>غير نشط</span>
                              </span>
                            )}
                            {isDuplicateName && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-[10px] font-mono font-bold text-rose-700 shrink-0"
                                title={`مكرر — UID: ${student.id}`}
                                dir="ltr"
                              >
                                {student.id.slice(0, 8)}…
                              </span>
                            )}
                            {incomplete && (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 shrink-0"
                                title="بيانات الطالب ناقصة"
                              >
                                <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                <span>بيانات ناقصة</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* المعلم والحلقة */}
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        {circleInfo?.teacherName ? (
                          <>
                            <div className="text-xs font-bold text-slate-800 leading-snug">
                              {circleInfo.teacherName}
                            </div>
                            <div className="text-[10px] text-slate-500 font-medium mt-0.5">
                              {circleInfo.name}
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-600 font-medium">
                            {circleInfo?.name || '—'}
                          </span>
                        )}
                      </td>

                      {/* النقاط (بدون كلمة "نقطة" — الأصفار رمادي) */}
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-black tabular-nums font-mono ${
                            isZero
                              ? 'text-slate-400 bg-transparent'
                              : 'text-teal-800 bg-teal-50 border border-teal-200'
                          }`}
                          dir="ltr"
                        >
                          {student.currentPoints}
                        </span>
                      </td>

                      {/* ⋮ Menu */}
                      <td className="px-2 py-1.5 text-center">
                        <button
                          type="button"
                          onClick={(e) => openRowMenu(e, student)}
                          aria-label={`إجراءات ${student.name}`}
                          aria-expanded={menuAnchor?.student.id === student.id}
                          className="w-9 h-9 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile 2-Line Compact Cards */}
          <div className="md:hidden space-y-2">
            {paginatedStudents.map((student) => {
              const circleInfo = circleInfoMap.get(student.circleId);
              const guardianPhone = (student.guardianPhone || student.parentPhone || '').trim();
              const whatsappHref = guardianPhone ? formatWhatsAppHref(guardianPhone) : '';
              const incomplete = hasMissingStudentData(student);
              const isZero = student.currentPoints === 0;
              const isDuplicateName = duplicateNameKeys.has(normalizeArabicText(student.name));

              return (
                <div
                  key={student.id}
                  onClick={() => setInspectingStudent(student)}
                  className={`bg-white rounded-xl px-3.5 py-2.5 border border-slate-200 shadow-2xs cursor-pointer active:bg-slate-50 transition-colors ${
                    !student.active ? 'bg-slate-50/70 opacity-75' : ''
                  }`}
                >
                  {/* Line 1: Name (+ missing data / inactive) + Points + 40px ⋮ */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-extrabold text-slate-900 truncate">
                        {student.name}
                      </span>
                      {isDuplicateName && (
                        <span
                          className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-[10px] font-mono font-bold text-rose-700 shrink-0"
                          title={`مكرر — UID: ${student.id}`}
                          dir="ltr"
                        >
                          {student.id.slice(0, 8)}…
                        </span>
                      )}
                      {incomplete && (
                        <span
                          className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-700 shrink-0"
                          title="بيانات ناقصة"
                        >
                          <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                          <span>بيانات ناقصة</span>
                        </span>
                      )}
                      {!student.active && (
                        <span className="text-[11px] font-bold text-slate-500 shrink-0">
                          · غير نشط
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`text-xs font-black tabular-nums font-mono px-2 py-0.5 rounded-lg ${
                          isZero
                            ? 'text-slate-400'
                            : 'text-teal-800 bg-teal-50 border border-teal-200'
                        }`}
                        dir="ltr"
                      >
                        {student.currentPoints}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => openRowMenu(e, student)}
                        aria-label={`إجراءات ${student.name}`}
                        className="w-10 h-10 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Line 2: Teacher + Circle (+ Guardian Phone as WhatsApp link) */}
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 mt-0.5">
                    {circleInfo?.teacherName ? (
                      <>
                        <span className="text-[11px] font-bold text-slate-700">
                          {circleInfo.teacherName}
                        </span>
                        <span className="text-[10px] text-slate-500 font-medium">
                          · {circleInfo.name}
                        </span>
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-500 font-medium">
                        {circleInfo?.name || '—'}
                      </span>
                    )}
                    {guardianPhone && (
                      <>
                        <span className="text-[11px] text-slate-300">·</span>
                        <a
                          href={whatsappHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          dir="ltr"
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-900 hover:underline tabular-nums font-mono py-0.5"
                          aria-label={`مراسلة ولي أمر ${student.name} عبر واتساب`}
                        >
                          <WhatsAppIcon className="w-3.5 h-3.5 text-[#25D366] shrink-0" />
                          <span>{guardianPhone}</span>
                        </a>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Numbered Pagination (25 rows/page) */}
          {totalPages > 1 && (
            <nav
              aria-label="ترقيم صفحات الطلاب"
              className="flex flex-wrap items-center justify-between gap-2 pt-1.5"
            >
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
                <span>السابق</span>
              </button>

              <div className="flex items-center gap-1">
                {pageNumbers.map((item, idx) =>
                  item === 'ellipsis' ? (
                    <span
                      key={`ellipsis-${idx}`}
                      className="px-1.5 text-xs font-bold text-slate-400 select-none"
                    >
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setCurrentPage(item)}
                      aria-current={item === safePage ? 'page' : undefined}
                      className={`min-w-[34px] h-[34px] px-2 rounded-lg text-xs font-bold tabular-nums font-mono transition-colors cursor-pointer ${
                        item === safePage
                          ? 'bg-indigo-900 text-white shadow-xs'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      {item}
                    </button>
                  )
                )}
              </div>

              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer"
              >
                <span>التالي</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </nav>
          )}
        </>
      )}

      {/* Mobile Floating "+" Action Button to Add Student */}
      <button
        type="button"
        onClick={handleOpenAdd}
        aria-label="إضافة طالب جديد"
        className="md:hidden fixed bottom-20 left-4 z-30 w-14 h-14 rounded-2xl bg-indigo-900 hover:bg-indigo-950 active:scale-95 text-white shadow-lg shadow-indigo-950/25 flex items-center justify-center transition-transform cursor-pointer"
      >
        <Plus className="w-6 h-6" />
      </button>

      {/* Mobile Filters & Sort Bottom Sheet */}
      {isFilterSheetOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 flex items-end bg-slate-950/55 backdrop-blur-xs animate-fade-in"
          onClick={() => setIsFilterSheetOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="تصفية وترتيب الطلاب"
            onClick={(e) => e.stopPropagation()}
            className="w-full bg-white rounded-t-3xl border-t border-slate-200 shadow-2xl px-4 pt-2 pb-6 space-y-4 max-h-[82vh] overflow-y-auto text-right"
          >
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto my-1.5" />

            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-indigo-800" />
                <h3 className="text-sm font-extrabold text-slate-900">تصفية وترتيب الطلاب</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsFilterSheetOpen(false)}
                aria-label="إغلاق"
                className="w-9 h-9 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Circles / Teacher Filter */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">الحلقة / المعلم</label>
              <select
                value={circleFilter}
                onChange={(e) => setCircleFilter(e.target.value)}
                className="w-full px-3 py-2.5 text-xs font-semibold rounded-xl bg-slate-50 border border-slate-200 text-slate-800 min-h-[44px]"
              >
                <option value="all">كل الحلقات</option>
                {teacherFilterOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.teacherName}
                  </option>
                ))}
              </select>
            </div>

            {/* Status Filter */}
            <div className="space-y-1.5">
              <span className="block text-xs font-bold text-slate-700">الحالة</span>
              <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
                {(
                  [
                    { value: 'all', label: 'الكل' },
                    { value: 'active', label: 'النشطون' },
                    { value: 'inactive', label: 'غير النشطين' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setStatusFilter(opt.value)}
                    className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      statusFilter === opt.value
                        ? 'bg-indigo-900 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Sort Options */}
            <div className="space-y-1.5">
              <span className="block text-xs font-bold text-slate-700">الترتيب</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { key: null, dir: 'asc' as SortDir, label: 'الافتراضي' },
                    { key: 'name' as SortKey, dir: 'asc' as SortDir, label: 'الاسم (أ ← ي)' },
                    { key: 'name' as SortKey, dir: 'desc' as SortDir, label: 'الاسم (ي ← أ)' },
                    { key: 'points' as SortKey, dir: 'desc' as SortDir, label: 'الأعلى نقاطاً' },
                    { key: 'points' as SortKey, dir: 'asc' as SortDir, label: 'الأقل نقاطاً' },
                  ] as const
                ).map((opt) => {
                  const active =
                    sortKey === opt.key && (opt.key === null || sortDir === opt.dir);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => {
                        setSortKey(opt.key);
                        setSortDir(opt.dir);
                      }}
                      className={`min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-indigo-900 text-white border-indigo-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sheet Footer */}
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsFilterSheetOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white font-bold text-xs cursor-pointer"
              >
                عرض النتائج ({totalCount})
              </button>
              {(circleFilter !== 'all' || statusFilter !== 'all' || sortKey !== null) && (
                <button
                  type="button"
                  onClick={() => {
                    setCircleFilter('all');
                    setStatusFilter('all');
                    setSortKey(null);
                    setSortDir('asc');
                  }}
                  className="px-4 min-h-[44px] rounded-xl bg-slate-100 text-slate-700 font-bold text-xs hover:bg-slate-200 cursor-pointer"
                >
                  إعادة ضبط
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating ⋮ Action Menu (Fixed Viewport Position to prevent clipping) */}
      {menuAnchor && (
        <div
          ref={menuPopoverRef}
          role="menu"
          style={{ top: menuAnchor.top, left: menuAnchor.left }}
          className="fixed z-50 w-48 bg-white rounded-2xl border border-slate-200 shadow-xl py-1.5 text-right animate-fade-in"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const s = menuAnchor.student;
              setMenuAnchor(null);
              handleOpenEdit(s);
            }}
            className="w-full px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
          >
            <Edit2 className="w-3.5 h-3.5 text-indigo-600" />
            <span>تعديل</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const s = menuAnchor.student;
              setMenuAnchor(null);
              setPointsLogStudent(s);
            }}
            className="w-full px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
          >
            <CalendarDays className="w-3.5 h-3.5 text-teal-700" />
            <span>سجل النقاط</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const s = menuAnchor.student;
              setMenuAnchor(null);
              setPointsAdjustStudent(s);
            }}
            className="w-full px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
          >
            <Award className="w-3.5 h-3.5 text-indigo-700" />
            <span>تعديل النقاط (IT)</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const s = menuAnchor.student;
              setMenuAnchor(null);
              handleToggleActive(s);
            }}
            className="w-full px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
          >
            <Power className={`w-3.5 h-3.5 ${menuAnchor.student.active ? 'text-amber-600' : 'text-emerald-600'}`} />
            <span>{menuAnchor.student.active ? 'تعطيل الحساب' : 'تفعيل الحساب'}</span>
          </button>

          <div className="my-1 border-t border-slate-100" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const s = menuAnchor.student;
              setMenuAnchor(null);
              openDeleteDialog(s);
            }}
            className="w-full px-3.5 py-2.5 text-xs font-extrabold text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
            <span>حذف</span>
          </button>
        </div>
      )}

      {/* Full Student Detail Card Inspection Modal for Technical Support */}
      {inspectingStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden text-right p-5 animate-scale-up max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-900 flex items-center justify-center font-black">
                  <Eye className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    بطاقة الطالب: {inspectingStudent.name}
                  </h3>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {(() => {
                      const info = circleInfoMap.get(inspectingStudent.circleId);
                      if (!info) return '—';
                      return info.teacherName ? `${info.teacherName} · ${info.name}` : info.name;
                    })()}{' '}
                    · الرصيد: {inspectingStudent.currentPoints} نقطة
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectingStudent(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto space-y-3 py-3 text-xs">
              {/* Profile Completion Status */}
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="font-bold text-slate-700">حالة تعبئة البيانات:</span>
                {!hasMissingStudentData(inspectingStudent) ? (
                  <span className="text-emerald-700 font-extrabold inline-flex items-center gap-1">
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>مكتملة</span>
                  </span>
                ) : (
                  <span className="text-amber-700 font-extrabold inline-flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                    <span>بيانات ناقصة</span>
                  </span>
                )}
              </div>

              {/* 1. البيانات الشخصية */}
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                <h5 className="font-black text-indigo-950 flex items-center gap-1.5 border-b border-slate-200 pb-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-indigo-700" />
                  <span>البيانات الشخصية والهوية</span>
                </h5>
                <div className="space-y-1.5">
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500 font-medium">اسم الطالب الرباعي:</span>
                    <span className="font-bold text-slate-900">
                      {inspectingStudent.fullNameQuad || inspectingStudent.name}
                    </span>
                  </div>
                  {inspectingStudent.nationalId && (
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-slate-500 font-medium">
                        {getStudentIdFieldLabel(inspectingStudent.idType)}:
                      </span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {inspectingStudent.nationalId}
                      </span>
                    </div>
                  )}
                  {inspectingStudent.nationality && (
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-slate-500 font-medium">الجنسية:</span>
                      <span className="font-bold text-slate-900">
                        {inspectingStudent.nationality}
                      </span>
                    </div>
                  )}
                  {inspectingStudent.birthDate && (
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-slate-500 font-medium">تاريخ الميلاد:</span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {inspectingStudent.birthDate}
                      </span>
                    </div>
                  )}
                  {(() => {
                    const calculated = inspectingStudent.birthDate
                      ? calculateAge(inspectingStudent.birthDate)
                      : inspectingStudent.age;
                    return calculated ? (
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500 font-medium">العمر:</span>
                        <span className="font-extrabold text-teal-800 tabular-nums">
                          {calculated} سنة
                        </span>
                      </div>
                    ) : null;
                  })()}
                  {inspectingStudent.birthPlace && (
                    <div className="flex justify-between py-1">
                      <span className="text-slate-500 font-medium">مكان الميلاد:</span>
                      <span className="font-bold text-slate-900">
                        {inspectingStudent.birthPlace}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* 2. البيانات الدراسية والسكن */}
              {(inspectingStudent.schoolName || inspectingStudent.educationalLevel || inspectingStudent.address) && (
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  <h5 className="font-black text-indigo-950 flex items-center gap-1.5 border-b border-slate-200 pb-1.5">
                    <GraduationCap className="w-3.5 h-3.5 text-indigo-700" />
                    <span>البيانات الدراسية والسكن</span>
                  </h5>
                  <div className="space-y-1.5">
                    {inspectingStudent.schoolName && (
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500 font-medium">المدرسة:</span>
                        <span className="font-bold text-slate-900">{inspectingStudent.schoolName}</span>
                      </div>
                    )}
                    {inspectingStudent.educationalLevel && (
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500 font-medium">المرحلة الدراسية:</span>
                        <span className="font-bold text-slate-900">{inspectingStudent.educationalLevel}</span>
                      </div>
                    )}
                    {inspectingStudent.address && (
                      <div className="flex justify-between py-1">
                        <span className="text-slate-500 font-medium">عنوان الطالب:</span>
                        <span className="font-bold text-slate-900">{inspectingStudent.address}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 3. بيانات ولي الأمر والتواصل */}
              {(inspectingStudent.guardianName ||
                inspectingStudent.guardianRelation ||
                inspectingStudent.guardianPhone ||
                inspectingStudent.parentPhone ||
                inspectingStudent.phone) && (
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  <h5 className="font-black text-indigo-950 flex items-center gap-1.5 border-b border-slate-200 pb-1.5">
                    <Users className="w-3.5 h-3.5 text-indigo-700" />
                    <span>بيانات ولي الأمر والتواصل</span>
                  </h5>
                  <div className="space-y-1.5">
                    {inspectingStudent.guardianName && (
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500 font-medium">اسم ولي الأمر:</span>
                        <span className="font-bold text-slate-900">{inspectingStudent.guardianName}</span>
                      </div>
                    )}
                    {inspectingStudent.guardianRelation && (
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500 font-medium">صلة القرابة:</span>
                        <span className="font-bold text-slate-900">{inspectingStudent.guardianRelation}</span>
                      </div>
                    )}
                    {(inspectingStudent.guardianPhone || inspectingStudent.parentPhone) && (
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500 font-medium">جوال ولي الأمر:</span>
                        <span className="font-extrabold text-teal-900 tabular-nums" dir="ltr">
                          {inspectingStudent.guardianPhone || inspectingStudent.parentPhone}
                        </span>
                      </div>
                    )}
                    {inspectingStudent.phone && (
                      <div className="flex justify-between py-1">
                        <span className="text-slate-500 font-medium">جوال الطالب:</span>
                        <span className="font-bold text-slate-900 tabular-nums" dir="ltr">
                          {inspectingStudent.phone}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => setInspectingStudent(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                إغلاق
              </button>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setPointsLogStudent(inspectingStudent)}
                  className="px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer shadow-2xs transition-colors"
                >
                  <CalendarDays className="w-3.5 h-3.5" />
                  <span>سجل النقاط</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const s = inspectingStudent;
                    setInspectingStudent(null);
                    setPointsAdjustStudent(s);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-800 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>تعديل النقاط (IT)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const s = inspectingStudent;
                    setInspectingStudent(null);
                    handleOpenEdit(s);
                  }}
                  className="px-4 py-2 rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>تعديل البيانات</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Student Modal for Technical Support */}
      {(isAddModalOpen || editingStudent) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div
            className="w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden text-right p-4 sm:p-5 animate-scale-up max-h-[92vh] flex flex-col"
            role="dialog"
            aria-modal="true"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-black text-slate-900">
                  {editingStudent ? 'تعديل وتصحيح بيانات الطالب' : 'إضافة طالب جديد'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                  {editingStudent
                    ? editingStudent.name
                    : activeTicketId
                    ? 'مرتبط بتذكرة دعم · ستُغلق التذكرة تلقائياً بعد الحفظ'
                    : 'أضف الطالب بمعرّف UID لربط حسابه بالحلقة والدخول مباشرة'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsAddModalOpen(false);
                  setEditingStudent(null);
                }}
                className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveStudent} className="space-y-3 overflow-y-auto flex-1 pr-0.5 pl-0.5">
                {/* Edit Mode: UID Row with Copy & Link/Relink option */}
                {editingStudent && (
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-2">
                        <KeyRound className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span className="text-slate-500 font-bold shrink-0">UID:</span>
                        <span className="font-mono text-[11px] font-bold text-slate-800 truncate" dir="ltr">
                          {editingStudent.id}
                        </span>
                        {editingStudent.id.startsWith('student_') && (
                          <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md shrink-0">
                            غير مرتبط للدخول
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setIsEditingUid((prev) => !prev);
                            if (isEditingUid) {
                              setFormUid(editingStudent.id || '');
                            } else if (editingStudent.id.startsWith('student_')) {
                              setFormUid('');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-[11px] font-bold text-indigo-800 cursor-pointer"
                        >
                          <span>{isEditingUid ? 'إلغاء تغيير UID' : 'ربط / تعديل UID'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyStudentUid(editingStudent.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                        >
                          {copiedUid ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedUid ? 'تم النسخ' : 'نسخ'}</span>
                        </button>
                      </div>
                    </div>

                    {isEditingUid && (
                      <div>
                        <input
                          type="text"
                          dir="ltr"
                          value={formUid}
                          onChange={(e) => setFormUid(stripInvisibleDirectionChars(e.target.value))}
                          placeholder="الصق معرّف Firebase UID الصحيح هنا"
                          className={`w-full px-3 py-2 text-xs font-mono rounded-xl border bg-white focus:outline-hidden min-h-[38px] text-left ${
                            !isFormUidFormatValid || duplicateUidStudent
                              ? 'border-rose-400 focus:border-rose-600'
                              : 'border-indigo-300 focus:border-indigo-700'
                          }`}
                        />
                        {!isFormUidFormatValid ? (
                          <p className="text-[11px] font-bold text-rose-600 mt-1">
                            صيغة الـ UID غير صالحة: استخدم أحرفاً إنجليزية وأرقاماً فقط دون مسافات.
                          </p>
                        ) : duplicateUidStudent ? (
                          <p className="text-[11px] font-bold text-rose-600 mt-1">
                            هذا المعرّف مسجّل مسبقاً للطالب: {duplicateUidStudent.name}
                          </p>
                        ) : trimmedFormUid && trimmedFormUid !== editingStudent.id ? (
                          <p className="text-[11px] font-medium text-emerald-700 mt-1">
                            سيتم نقل بيانات الطالب وسجلاته وربط حساب دخوله بالمعرّف الجديد عند الحفظ.
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>
                )}

                {/* Essential Core Fields (Name, Circle, UID) */}
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1">
                      اسم الطالب <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder="مثال: عبدالمحسن فلاته"
                      className="w-full px-3 py-2.5 text-xs font-bold rounded-xl border border-slate-200 bg-white focus:outline-hidden focus:border-indigo-700 min-h-[42px]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1">
                      الحلقة التابع لها <span className="text-rose-600">*</span>
                    </label>
                    <select
                      value={formCircleId}
                      onChange={(e) => setFormCircleId(e.target.value)}
                      className="w-full px-3 py-2.5 text-xs font-bold rounded-xl border border-slate-200 bg-white focus:outline-hidden focus:border-indigo-700 min-h-[42px]"
                    >
                      {circles.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.teacherName}
                        </option>
                      ))}
                    </select>
                  </div>

                  {!editingStudent && (
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-bold text-slate-800 mb-1">
                        <KeyRound className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                        <span>معرّف Firebase (UID)</span>
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={formUid}
                        onChange={(e) => setFormUid(stripInvisibleDirectionChars(e.target.value))}
                        placeholder="aov19OEotRWlPsLXrQQh5yC97zC3"
                        className={`w-full px-3 py-2.5 text-xs font-mono rounded-xl border bg-white focus:outline-hidden min-h-[42px] text-left ${
                          !isFormUidFormatValid || duplicateUidStudent
                            ? 'border-rose-400 focus:border-rose-600'
                            : 'border-slate-200 focus:border-indigo-700'
                        }`}
                      />
                      {!isFormUidFormatValid ? (
                        <p className="text-[11px] font-bold text-rose-600 mt-1">
                          صيغة الـ UID غير صالحة: استخدم أحرفاً إنجليزية وأرقاماً فقط دون مسافات.
                        </p>
                      ) : duplicateUidStudent ? (
                        <p className="text-[11px] font-bold text-rose-600 mt-1">
                          هذا المعرّف مسجّل مسبقاً للطالب: {duplicateUidStudent.name}
                        </p>
                      ) : trimmedFormUid ? (
                        <p className="text-[11px] font-medium text-emerald-700 mt-1">
                          سيُربط الطالب بحلقته وحساب دخوله في قاعدة البيانات مباشرة بهذا الـ UID.
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-500 mt-1">
                          اختياري: الصق الـ UID لتمكين الطالب من تسجيل الدخول، أو اتركه فارغاً لإنشاء معرّف داخلي.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Collapsible Toggle for Optional Extended Profile Fields (Collapsed by default in Add mode) */}
                {!editingStudent && (
                  <button
                    type="button"
                    onClick={() => setShowOptionalDetails((prev) => !prev)}
                    className="w-full py-2.5 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center justify-between cursor-pointer transition-colors"
                  >
                    <span>بيانات تفصيلية اختيارية (الهوية، المدرسة، ولي الأمر)</span>
                    {showOptionalDetails ? (
                      <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                    )}
                  </button>
                )}

                {(editingStudent || showOptionalDetails) && (
                  <div className="space-y-3 pt-1">
                    {/* القسم 1: البيانات الشخصية والهوية */}
                    <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/90 space-y-2.5">
                      <h4 className="text-xs font-black text-indigo-950 flex items-center gap-1 border-b border-slate-200/80 pb-1.5">
                        <CreditCard className="w-3.5 h-3.5 text-indigo-700" />
                        <span>البيانات الشخصية والهوية</span>
                      </h4>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">اسم الطالب الرباعي</label>
                          <input
                            type="text"
                            value={formFullNameQuad}
                            onChange={(e) => setFormFullNameQuad(e.target.value)}
                            placeholder="مثال: عبدالمحسن ... فلاته"
                            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">البريد الإلكتروني</label>
                          <input
                            type="email"
                            dir="ltr"
                            value={formEmail}
                            onChange={(e) => setFormEmail(e.target.value)}
                            placeholder="student@example.com"
                            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-left"
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">نوع الوثيقة</label>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(['national_id', 'visit_visa', 'passport'] as StudentIdType[]).map((typeOption) => (
                              <button
                                key={typeOption}
                                type="button"
                                onClick={() => {
                                  setFormIdType(typeOption);
                                  if (typeOption === 'national_id') {
                                    setFormNationalId((prev) =>
                                      prev
                                        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
                                        .replace(/\D/g, '')
                                        .slice(0, 10)
                                    );
                                  }
                                }}
                                className={`py-1.5 px-2 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                                  formIdType === typeOption
                                    ? 'bg-indigo-900 text-white border-indigo-900'
                                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                {STUDENT_ID_TYPE_LABELS[typeOption]}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                              {getStudentIdFieldLabel(formIdType)}
                            </label>
                            {formIdType === 'national_id' ? (
                              <input
                                type="tel"
                                dir="rtl"
                                inputMode="numeric"
                                maxLength={10}
                                value={formNationalId}
                                onChange={(e) =>
                                  setFormNationalId(
                                    e.target.value
                                      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
                                      .replace(/\D/g, '')
                                      .slice(0, 10)
                                  )
                                }
                                placeholder="10 أرقام فقط"
                                className="w-full px-3 py-2 text-xs text-right rounded-xl border border-slate-200 bg-white font-bold tabular-nums"
                              />
                            ) : (
                              <input
                                type="text"
                                value={formNationalId}
                                onChange={(e) => setFormNationalId(e.target.value)}
                                placeholder={
                                  formIdType === 'visit_visa'
                                    ? 'أدخل رقم تأشيرة الزيارة'
                                    : 'أدخل رقم جواز السفر'
                                }
                                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-bold tabular-nums"
                              />
                            )}
                          </div>

                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">الجنسية</label>
                            <input
                              type="text"
                              value={formNationality}
                              onChange={(e) => setFormNationality(e.target.value)}
                              placeholder="سعودي"
                              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                            />
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-bold text-slate-700 mb-1">تاريخ الميلاد</label>
                          <input
                            type="date"
                            value={formBirthDate}
                            onChange={(e) => setFormBirthDate(e.target.value)}
                            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">العمر المحسوب</label>
                          <div className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-teal-50 text-teal-900 font-extrabold min-h-[38px] flex items-center justify-center tabular-nums">
                            {formComputedAge !== null ? `${formComputedAge} سنة` : 'تلقائي'}
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">مكان الميلاد</label>
                        <input
                          type="text"
                          value={formBirthPlace}
                          onChange={(e) => setFormBirthPlace(e.target.value)}
                          placeholder="مثال: مكة المكرمة، جدة..."
                          className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                        />
                      </div>
                    </div>

                    {/* القسم 2: البيانات الدراسية والسكن */}
                    <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/90 space-y-2.5">
                      <h4 className="text-xs font-black text-indigo-950 flex items-center gap-1 border-b border-slate-200/80 pb-1.5">
                        <GraduationCap className="w-3.5 h-3.5 text-indigo-700" />
                        <span>البيانات الدراسية والسكن</span>
                      </h4>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">المرحلة الدراسية</label>
                          <select
                            value={formEducationalLevel}
                            onChange={(e) => setFormEducationalLevel(e.target.value)}
                            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                          >
                            <option value="">— اختر المرحلة الدراسية —</option>
                            <option value="ابتدائي">ابتدائي</option>
                            <option value="متوسط">متوسط</option>
                            <option value="ثانوي">ثانوي</option>
                            <option value="جامعي">جامعي</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">المدرسة التي يدرس بها</label>
                          <input
                            type="text"
                            value={formSchoolName}
                            onChange={(e) => setFormSchoolName(e.target.value)}
                            placeholder="اسم المدرسة"
                            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">عنوان الطالب</label>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-slate-100/70 p-2 rounded-xl border border-slate-200">
                          <div>
                            <span className="block text-[10px] font-bold text-slate-500 mb-0.5">1. المدينة</span>
                            <input
                              type="text"
                              value={formAddressCity}
                              onChange={(e) => setFormAddressCity(e.target.value)}
                              placeholder="مثال: جدة"
                              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                            />
                          </div>
                          <div>
                            <span className="block text-[10px] font-bold text-slate-500 mb-0.5">2. الحي</span>
                            <input
                              type="text"
                              value={formAddressDistrict}
                              onChange={(e) => setFormAddressDistrict(e.target.value)}
                              placeholder="مثال: حي الروضة"
                              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                            />
                          </div>
                          <div>
                            <span className="block text-[10px] font-bold text-slate-500 mb-0.5">3. الشارع</span>
                            <input
                              type="text"
                              value={formAddressStreet}
                              onChange={(e) => setFormAddressStreet(e.target.value)}
                              placeholder="مثال: شارع صاري"
                              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* القسم 3: بيانات ولي الأمر والتواصل */}
                    <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/90 space-y-2.5">
                      <h4 className="text-xs font-black text-indigo-950 flex items-center gap-1 border-b border-slate-200/80 pb-1.5">
                        <Users className="w-3.5 h-3.5 text-indigo-700" />
                        <span>بيانات ولي الأمر والتواصل</span>
                      </h4>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">اسم ولي الأمر</label>
                          <input
                            type="text"
                            value={formGuardianName}
                            onChange={(e) => setFormGuardianName(e.target.value)}
                            placeholder="اسم ولي الأمر"
                            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">صلة القرابة</label>
                          <input
                            type="text"
                            value={formGuardianRelation}
                            onChange={(e) => setFormGuardianRelation(e.target.value)}
                            placeholder="أب / أم / أخ..."
                            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">هاتف ولي الأمر للتواصل</label>
                          <input
                            type="tel"
                            value={formGuardianPhone}
                            onChange={(e) => setFormGuardianPhone(e.target.value)}
                            placeholder="05xxxxxxxx"
                            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-bold tabular-nums"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">جوال الطالب (اختياري)</label>
                          <input
                            type="tel"
                            value={formPhone}
                            onChange={(e) => setFormPhone(e.target.value)}
                            placeholder="05xxxxxxxx"
                            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white tabular-nums"
                          />
                        </div>
                      </div>

                      {/* اكتمال الملف الرسمي */}
                      <div className="pt-1">
                        <label className="flex items-center gap-2 p-2 rounded-xl bg-white border border-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={formProfileCompleted}
                            onChange={(e) => setFormProfileCompleted(e.target.checked)}
                            className="w-4 h-4 text-indigo-600 rounded-sm"
                          />
                          <span className="text-xs font-bold text-slate-800">
                            اعتماد اكتمال البيانات الرسمية للطالب
                          </span>
                        </label>
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddModalOpen(false);
                      setEditingStudent(null);
                    }}
                    className="px-4 py-2.5 min-h-[42px] text-xs font-bold rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingStudent || !isFormUidFormatValid || Boolean(duplicateUidStudent)}
                    className="px-5 py-2.5 min-h-[42px] rounded-xl bg-indigo-900 hover:bg-indigo-950 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold text-xs shadow-sm cursor-pointer disabled:cursor-not-allowed"
                  >
                    {isSavingStudent
                      ? 'جارٍ الحفظ والربط...'
                      : editingStudent
                      ? 'حفظ التعديلات'
                      : 'إضافة الطالب'}
                  </button>
                </div>
              </form>
          </div>
        </div>
      )}

      {/* Points Adjustment Modal */}
      {pointsAdjustStudent && (
        <PointsAdjustmentModal
          isOpen={!!pointsAdjustStudent}
          onClose={() => setPointsAdjustStudent(null)}
          student={pointsAdjustStudent}
          adminUser={adminUser}
          onSuccess={() => {
            setStudents(repository.getStudents());
            onUpdate();
          }}
          onNavigateToAuditLog={onNavigateToAuditLog}
        />
      )}

      {/* Daily Student Points Log Modal (Day Cards) */}
      <StudentPointsLogModal
        student={pointsLogStudent}
        onClose={() => setPointsLogStudent(null)}
      />

      {/* Typed-Name Delete Confirmation Modal */}
      {deleteCandidate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div
            className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-scale-up text-right"
            role="dialog"
            aria-modal="true"
          >
            <div className="h-2 w-full bg-gradient-to-r from-rose-500 to-red-600" />
            <form onSubmit={handleConfirmDelete} className="p-5 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">تأكيد حذف الطالب نهائياً</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    إجراء غير قابل للتراجع ويُسجَّل في سجل التدقيق
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 text-xs text-rose-950 space-y-1.5">
                <p className="font-bold">للمتابعة، اكتب اسم الطالب التالي كما هو تماماً:</p>
                <p className="font-black text-sm select-all text-rose-700">{deleteCandidate.name}</p>
                <p className="text-[11px] text-slate-600 font-mono select-all" dir="ltr">
                  UID: {deleteCandidate.id}
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  اكتب اسم الطالب للتأكيد:
                </label>
                <input
                  type="text"
                  value={deleteConfirmInput}
                  onChange={(e) => setDeleteConfirmInput(e.target.value)}
                  disabled={isDeletingStudent}
                  placeholder={deleteCandidate.name}
                  className="w-full px-3 py-2.5 text-xs font-bold rounded-xl border border-slate-300 focus:outline-hidden focus:border-rose-600 bg-white disabled:opacity-60"
                />
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="submit"
                  disabled={isDeletingStudent || deleteConfirmInput.trim() !== deleteCandidate.name.trim()}
                  className="w-full min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold text-xs transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {isDeletingStudent ? 'جارٍ الحذف النهائي من قاعدة البيانات...' : 'حذف الطالب نهائياً'}
                </button>
                <button
                  type="button"
                  disabled={isDeletingStudent}
                  onClick={() => {
                    setDeleteCandidate(null);
                    setDeleteConfirmInput('');
                  }}
                  className="w-full min-h-[42px] rounded-xl font-bold text-xs text-slate-600 hover:bg-slate-100 border border-slate-200 cursor-pointer disabled:opacity-50"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
