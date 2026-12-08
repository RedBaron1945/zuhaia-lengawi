import { Student } from '../types';

export const hasMissingStudentData = (student: Student): boolean => {
  const hasGuardianPhone = Boolean((student.guardianPhone || student.parentPhone || '').trim());
  const hasNationalId = Boolean((student.nationalId || '').trim());
  return !student.profileCompleted || !hasGuardianPhone || !hasNationalId;
};
