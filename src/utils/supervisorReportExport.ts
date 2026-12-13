import { Circle, Student } from '../types';
import { repository } from '../services/storageService';
import {
  AttendanceStatusTier,
  buildAttendanceRecordIndex,
  computeCircleAttendanceMetrics,
  computeUnifiedStudentAttendance,
  getAttendanceSettings,
} from './attendanceThresholds';
import { formatISODate, RECORDING_START_DATE } from './dateUtils';

export type StatsPeriod = 'week' | 'month' | 'all';

export interface RankingPresetFilter {
  /** Multi-select non-overlapping tiers: [] means 'all' */
  tiers?: AttendanceStatusTier[];
  circleId?: string;
  period?: StatsPeriod;
  key: number;
}

export function getPeriodBounds(period: StatsPeriod): {
  minDate: string;
  maxDate: string;
  prevMinDate?: string;
  prevMaxDate?: string;
  label: string;
} {
  const todayStr = formatISODate(new Date());
  const today = new Date(todayStr + 'T12:00:00');
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;

  if (period === 'week') {
    const start = new Date(today);
    start.setDate(start.getDate() - 6);
    const prevEnd = new Date(start);
    prevEnd.setDate(prevEnd.getDate() - 1);
    const prevStart = new Date(prevEnd);
    prevStart.setDate(prevStart.getDate() - 6);
    return {
      minDate: fmt(start),
      maxDate: todayStr,
      prevMinDate: fmt(prevStart),
      prevMaxDate: fmt(prevEnd),
      label: 'آخر أسبوع',
    };
  }

  if (period === 'month') {
    const start = new Date(today);
    start.setDate(start.getDate() - 29);
    const prevEnd = new Date(start);
    prevEnd.setDate(prevEnd.getDate() - 1);
    const prevStart = new Date(prevEnd);
    prevStart.setDate(prevStart.getDate() - 29);
    return {
      minDate: fmt(start),
      maxDate: todayStr,
      prevMinDate: fmt(prevStart),
      prevMaxDate: fmt(prevEnd),
      label: 'آخر شهر',
    };
  }

  return {
    minDate: RECORDING_START_DATE,
    maxDate: todayStr,
    label: 'كل الفترة',
  };
}

export function exportSupervisorReportCsv(params: {
  students: Student[];
  circles: Circle[];
  period?: StatsPeriod;
}): void {
  const period = params.period ?? 'all';
  const bounds = getPeriodBounds(period);
  const settings = getAttendanceSettings();
  const evals = repository.getEvaluationsHistory();
  const attendance = repository.getAttendanceHistory();
  const activeStudents = params.students.filter((s) => s.active);

  const index = buildAttendanceRecordIndex(
    evals,
    attendance,
    period === 'all' ? undefined : bounds.minDate,
    bounds.maxDate
  );

  const metricsMap = new Map(
    activeStudents.map((s) => [
      s.id,
      computeUnifiedStudentAttendance(s.id, index, { settings }),
    ])
  );

  const circleRows = params.circles.map((circle) => {
    const cStudents = activeStudents.filter((s) => s.circleId === circle.id);
    const cMetrics = computeCircleAttendanceMetrics(
      cStudents,
      metricsMap,
      settings
    );
    const totalPts = cStudents.reduce((acc, s) => acc + s.currentPoints, 0);

    return {
      name: circle.name,
      teacherName: circle.teacherName,
      studentCount: cStudents.length,
      rateLabel: cMetrics.hasRecords ? `${cMetrics.attendanceRate}%` : 'جديد',
      statusLabel: cMetrics.statusMeta.label,
      followUpCount: cMetrics.followUpCount + cMetrics.interventionCount,
      newCount: cMetrics.newCount,
      totalPts,
    };
  });

  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    return `"${str.replace(/"/g, '""')}"`;
  };

  const headers = [
    'اسم الحلقة',
    'المعلم',
    'عدد الطلاب النشطين',
    `نسبة الحضور (${bounds.label})`,
    'الحالة',
    'طلاب المتابعة والتدخل (<85%)',
    'طلاب جدد',
    'إجمالي النقاط',
  ];

  const rows = circleRows.map((c) => [
    escapeCsv(c.name),
    escapeCsv(c.teacherName),
    escapeCsv(c.studentCount),
    escapeCsv(c.rateLabel),
    escapeCsv(c.statusLabel),
    escapeCsv(c.followUpCount),
    escapeCsv(c.newCount),
    escapeCsv(c.totalPts),
  ]);

  const csvContent =
    '\uFEFF' +
    [headers.map(escapeCsv).join(','), ...rows.map((r) => r.join(','))].join(
      '\n'
    );
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `تقرير-المجمع-${period}-${formatISODate(new Date())}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
