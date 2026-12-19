export type Role = 'student' | 'teacher' | 'supervisor' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  studentId?: string; // Linked student record if role === 'student'
  circleId?: string;  // Linked circle if teacher
  avatar?: string;
  createdAt: string;
}

export type StudentIdType = 'national_id' | 'visit_visa' | 'passport';

export const STUDENT_ID_TYPE_LABELS: Record<StudentIdType, string> = {
  national_id: 'الهوية / الإقامة',
  visit_visa: 'تأشيرة زيارة',
  passport: 'جواز السفر',
};

export const getStudentIdFieldLabel = (idType?: StudentIdType): string => {
  switch (idType) {
    case 'visit_visa':
      return 'رقم تأشيرة الزيارة';
    case 'passport':
      return 'رقم جواز السفر';
    default:
      return 'رقم الهوية / الإقامة';
  }
};

export interface Student {
  id: string;
  name: string;
  email: string;
  circleId: string;
  currentPoints: number; // Denormalized for Firebase Spark efficiency
  level?: string;
  memorizedParts?: number;
  streakDays: number;
  attendanceRate: number; // percentage 0-100
  memorizationRating: 'ممتاز' | 'جيد جداً' | 'جيد' | 'يحتاج متابعة';
  active: boolean;
  phone?: string;
  parentPhone?: string;
  fullNameQuad?: string;
  idType?: StudentIdType;
  nationalId?: string;
  nationality?: string;
  birthDate?: string; // YYYY-MM-DD
  birthPlace?: string;
  age?: number;
  schoolName?: string;
  educationalLevel?: string; // e.g. ابتدائي / متوسط / ثانوي / جامعي
  address?: string;
  guardianName?: string;
  guardianPhone?: string;
  guardianRelation?: string;
  profileCompleted?: boolean;
  lastActivityDate: string;
  consecutiveAbsences: number;
  daysWithoutLog: number;
  attentionReason?: string; // If student needs attention
}

export interface Teacher {
  id: string;
  name: string;
  email: string;
  circleIds: string[];
  phone?: string;
  active: boolean;
}

export interface Circle {
  id: string;
  name: string;
  teacherId: string;
  teacherName: string;
  schedule: string;
  studentCount: number;
  description?: string;
  room?: string;
}

type TransactionType =
  | 'attendance'
  | 'memorization'
  | 'revision'
  | 'task'
  | 'reward_redemption'
  | 'admin_bonus'
  | 'admin_correction'
  | 'refund';

export interface PointTransaction {
  id: string;
  studentId: string;
  studentName: string;
  amount: number; // positive or negative
  type: TransactionType;
  reason: string;
  date: string;
  createdBy: string;
  createdByRole: Role;
  idempotencyKey?: string; // student + date + activity + session to prevent duplicates
}

export interface Reward {
  id: string;
  title: string;
  description: string;
  costPoints: number;
  emoji: string;
  imageUrl?: string;
  totalQuantity: number;
  remainingQuantity: number;
  available: boolean;
  category?: string;
  originalValueSar?: number;
  expiresAt?: string;
}

type RedemptionStatus = 'pending' | 'approved' | 'ready' | 'delivered' | 'rejected';

export interface RedemptionRequest {
  id: string;
  studentId: string;
  studentName: string;
  circleName: string;
  rewardId: string;
  rewardTitle: string;
  rewardCost: number;
  rewardEmoji: string;
  status: RedemptionStatus;
  requestDate: string;
  updatedDate?: string;
  handledBy?: string;
  rejectionReason?: string;
  refunded?: boolean;
}

type AttendanceStatus = 'present' | 'absent' | 'excused';

export interface AttendanceRecord {
  id: string;
  studentId: string;
  studentName: string;
  circleId: string;
  date: string; // YYYY-MM-DD
  session: string; // e.g., 'عصر' or 'مغرب'
  status: AttendanceStatus;
  pointsAwarded: number;
  recordedBy: string;
  timestamp: string;
}

type AttendanceType = 'early' | 'late' | 'absent';

export interface EvaluationRecord {
  id: string;
  studentId: string;
  studentName: string;
  circleId: string;
  date: string; // YYYY-MM-DD
  dayName?: string;
  weekNumber?: number;
  month?: string; // YYYY-MM
  attendance?: AttendanceType;
  attendancePoints?: number; // 2 for early, 1 for late, 0 for absent
  disciplineScore?: number; // 0 - 2
  uniformScore?: number; // 0 - 2
  memorizationScore?: number | any; // 0 - 2 or legacy
  revisionScore?: number | any; // 0 - 2 or legacy
  familyMeetingScore?: number; // 0 - 2
  behaviorScore?: string;
  totalPoints?: number; // out of 10
  pointsAwarded?: number;
  notes?: string;
  recordedBy: string;
  teacherId?: string;
  timestamp: string;
}

export interface PointRules {
  attendanceEarly: number; // 2
  attendanceLate: number;  // 1
  attendanceAbsent: number; // 0
  disciplineMax: number;   // 2
  uniformMax: number;      // 2
  memorizationMax: number; // 2
  revisionMax: number;     // 2
  // Legacy compatibility
  attendance?: number;
  memorizationFull?: number;
  memorizationPartial?: number;
  revisionFull?: number;
  revisionPartial?: number;
  taskBonus?: number;
  excellenceBonus?: number;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: Role;
  action: string;
  details: string;
  targetType: 'student' | 'reward' | 'point' | 'teacher' | 'circle' | 'settings' | 'redemption';
  targetId?: string;
  timestamp: string;
}

export interface Achievement {
  id: string;
  code: string;
  title: string;
  description: string;
  icon: string;
  requiredPoints?: number;
  requiredStreak?: number;
  unlockedAt?: string;
  currentValue?: number;
}

export interface StudentAttendanceStats {
  presentDays: number;
  absentDays: number;
  excusedDays: number;
  totalSessions: number;
  attendanceRate: number; // percentage 0-100
  hasRecords: boolean;
  streakDays: number;
  maxStreakDays: number;
  consecutiveAbsences: number;
}

export type ExamNominationStatus = 'pending' | 'completed' | 'nominated' | 'cancelled';
export type ExamType = 'trial' | 'association';
export type ExamResult = 'passed' | 'failed';

export const EXAM_TYPE_LABELS: Record<ExamType, string> = {
  trial: 'اختبار تجريبي',
  association: 'اختبار جمعية',
};

export const EXAM_RESULT_LABELS: Record<ExamResult, string> = {
  passed: 'اجتاز',
  failed: 'لم يجتز',
};

export interface ExamBranchOption {
  id: string;
  branchNumber: number;
  partsCount: number;
  branchName: string;
  title: string;
  partsText: string;
  group?: 'noorania' | 'quran';
}

export const EXAM_BRANCHES: ExamBranchOption[] = [
  { id: 'noorania_qaida', branchNumber: 0, partsCount: 1, branchName: 'القاعدة النورانية', title: 'القاعدة النورانية', partsText: 'القاعدة النورانية', group: 'noorania' },
  { id: 'noorania_naba_recitation', branchNumber: 0, partsCount: 1, branchName: 'تلاوة جزء النبأ', title: 'تلاوة جزء النبأ', partsText: 'تلاوة جزء النبأ', group: 'noorania' },
  { id: 'noorania_duha_to_nas', branchNumber: 0, partsCount: 1, branchName: 'حفظ الضحى للناس', title: 'حفظ الضحى للناس', partsText: 'حفظ الضحى للناس', group: 'noorania' },
  { id: 'branch_1', branchNumber: 1, partsCount: 1, branchName: 'الفرع الأول', title: 'الفرع الأول (جزء واحد)', partsText: 'جزء واحد', group: 'quran' },
  { id: 'branch_2', branchNumber: 2, partsCount: 2, branchName: 'الفرع الثاني', title: 'الفرع الثاني (جزءان)', partsText: 'جزءان', group: 'quran' },
  { id: 'branch_3', branchNumber: 3, partsCount: 3, branchName: 'الفرع الثالث', title: 'الفرع الثالث (3 أجزاء)', partsText: '3 أجزاء', group: 'quran' },
  { id: 'branch_4', branchNumber: 4, partsCount: 5, branchName: 'الفرع الرابع', title: 'الفرع الرابع (5 أجزاء)', partsText: '5 أجزاء', group: 'quran' },
  { id: 'branch_5', branchNumber: 5, partsCount: 10, branchName: 'الفرع الخامس', title: 'الفرع الخامس (10 أجزاء)', partsText: '10 أجزاء', group: 'quran' },
  { id: 'branch_6', branchNumber: 6, partsCount: 13, branchName: 'الفرع السادس', title: 'الفرع السادس (13 جزءاً)', partsText: '13 جزءاً', group: 'quran' },
  { id: 'branch_7', branchNumber: 7, partsCount: 15, branchName: 'الفرع السابع', title: 'الفرع السابع (15 جزءاً)', partsText: '15 جزءاً', group: 'quran' },
  { id: 'branch_8', branchNumber: 8, partsCount: 20, branchName: 'الفرع الثامن', title: 'الفرع الثامن (20 جزءاً)', partsText: '20 جزءاً', group: 'quran' },
  { id: 'branch_9', branchNumber: 9, partsCount: 25, branchName: 'الفرع التاسع', title: 'الفرع التاسع (25 جزءاً)', partsText: '25 جزءاً', group: 'quran' },
  { id: 'branch_10', branchNumber: 10, partsCount: 30, branchName: 'الفرع العاشر', title: 'الفرع العاشر (30 جزءاً)', partsText: '30 جزءاً', group: 'quran' },
];

export const getBranchById = (id: string): ExamBranchOption => {
  return EXAM_BRANCHES.find((b) => b.id === id) || EXAM_BRANCHES.find((b) => b.id === 'branch_1') || EXAM_BRANCHES[0];
};

const getBranchByPartsCount = (count: number): ExamBranchOption => {
  return (
    EXAM_BRANCHES.find((b) => b.group !== 'noorania' && b.partsCount === count) || {
      id: `custom_${count}`,
      branchNumber: 0,
      partsCount: count,
      branchName: `اختبار ${count} أجزاء`,
      title: `اختبار ${count} أجزاء`,
      partsText: `${count} أجزاء`,
    }
  );
};

export const formatNominationBranchLabel = (nomination: {
  partsCount: number;
  partsDescription?: string;
}): string => {
  const desc = nomination.partsDescription?.trim();
  if (desc) {
    const exact = EXAM_BRANCHES.find((b) => b.title === desc || b.branchName === desc);
    if (exact) return exact.title;
    // Normalize legacy format like "الفرع الثالث - 3 أجزاء" to "الفرع الثالث (3 أجزاء)"
    const byBranchPrefix = EXAM_BRANCHES.find(
      (b) => b.group === 'quran' && desc.startsWith(b.branchName)
    );
    if (byBranchPrefix) return byBranchPrefix.title;
    return desc;
  }
  return getBranchByPartsCount(nomination.partsCount).title;
};

export interface ExamNomination {
  id: string;
  studentId: string;
  studentName: string;
  circleId: string;
  circleName: string;
  teacherId: string;
  teacherName: string;
  partsCount: number; // e.g. 1, 2, 3, 5, 10, 13, 15, 20, 25, 30
  partsDescription?: string; // e.g., 'الفرع الأول (جزء واحد)'
  examType?: ExamType; // 'trial' (اختبار تجريبي) | 'association' (اختبار جمعية)
  notes?: string;
  status: ExamNominationStatus;
  requestDate: string; // YYYY-MM-DD
  createdAt: string; // ISO string
  updatedAt?: string;
  completedAt?: string;
  examResult?: ExamResult; // 'passed' (اجتاز) | 'failed' (لم يجتز)
  examResultNote?: string; // ملاحظة اختيارية عند تسجيل نتيجة الاختبار
  nominatedAt?: string; // ISO string when supervisor records final nomination
  nominationDay?: string; // اليوم e.g. 'الثلاثاء'
  nominationDate?: string; // التاريخ e.g. '2026-12-15'
  nominationTime?: string; // الوقت e.g. '04:30 م'
  handledBy?: string; // e.g. 'مدير المجمع'
  cancellationReason?: string;
}

export type SupportTicketType = 'مشكلة' | 'اقتراح' | 'استفسار' | 'أخرى..';
export type SupportTicketPriority = 'high' | 'medium' | 'low';

export interface SupportTicketReply {
  id: string;
  message: string;
  senderName: string;
  senderRole: Role;
  createdAt: string; // ISO string
}

export interface SupportTicket {
  id: string;
  ticketType: SupportTicketType;
  priority: SupportTicketPriority;
  message: string;
  senderName: string;
  senderRole?: Role | 'guest';
  senderPhone?: string;
  senderEmail?: string;
  senderId?: string;
  createdAt: string; // ISO string
  status: 'new' | 'in_progress' | 'resolved';
  adminReply?: string;
  adminReplyAt?: string;
  adminReplyBy?: string;
  replies?: SupportTicketReply[];
  unreadByUser?: boolean;
  userLastReadAt?: string;
  adminUnread?: boolean;
  lastMessageBy?: 'user' | 'support';
}

export type SupportMessageAudience = 'all' | 'teachers' | 'students' | 'supervisors' | 'custom';

export interface SupportMessage {
  id: string;
  title?: string;
  body: string;
  audienceType: SupportMessageAudience;
  /**
   * Keys matched by Firestore array-contains-any queries and security rules:
   * 'all' | 'role:teacher' | 'role:student' | 'role:supervisor' | 'user:<uid>'
   */
  targetKeys: string[];
  /** Display names of custom recipients (or summary labels) */
  recipientNames?: string[];
  recipientCount: number;
  senderId: string;
  senderName: string;
  createdAt: string; // ISO string
}

export interface SupportMessageRead {
  id: string; // `${messageId}__${userId}`
  messageId: string;
  userId: string;
  userName: string;
  userRole: Role;
  readAt: string; // ISO string
}

export type ErrorLogSource = 'runtime' | 'promise' | 'react' | 'firestore' | 'network' | 'auth';
export type ErrorLogSeverity = 'error' | 'warning';
export type ErrorLogStatus = 'open' | 'resolved';

export interface ErrorLog {
  id: string;
  source: ErrorLogSource;
  severity: ErrorLogSeverity;
  message: string;
  code?: string;
  stack?: string;
  context?: string;
  url?: string;
  userId?: string;
  userName?: string;
  userRole?: Role | 'guest';
  userAgent?: string;
  status: ErrorLogStatus;
  seen?: boolean;
  resolvedAt?: string;
  resolvedBy?: string;
  timestamp: string; // ISO string
}

