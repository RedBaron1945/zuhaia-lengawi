import { Student } from '../types';

export const hasMissingStudentData = (student: Student): boolean => {
  const hasGuardianPhone = Boolean((student.guardianPhone || student.parentPhone || '').trim());
  const hasNationalId = Boolean((student.nationalId || '').trim());
  return !student.profileCompleted || !hasGuardianPhone || !hasNationalId;
};

export const getMissingStudentDataLabels = (student: Student): string[] => {
  const missing: string[] = [];
  const hasGuardianPhone = Boolean((student.guardianPhone || student.parentPhone || '').trim());
  const hasNationalId = Boolean((student.nationalId || '').trim());

  if (!hasNationalId) missing.push('رقم الهوية / الإقامة');
  if (!hasGuardianPhone) missing.push('جوال ولي الأمر');
  if (!student.profileCompleted && missing.length === 0) {
    missing.push('استكمال الملف الشخصي');
  } else if (!student.profileCompleted) {
    missing.push('بقية بيانات الملف');
  }
  return missing;
};

export const getMissingStudentDataTooltip = (student: Student): string => {
  const missing = getMissingStudentDataLabels(student);
  if (missing.length === 0) return 'بيانات الطالب مكتملة';
  return `بيانات ناقصة: ${missing.join('، ')}`;
};

