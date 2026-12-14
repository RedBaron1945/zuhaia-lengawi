import React from 'react';
import {
  ExamNomination,
  EXAM_TYPE_LABELS,
  formatNominationBranchLabel,
} from '../../types';
import { Check, X, Award, Calendar, Clock } from 'lucide-react';
import { formatHijriDate } from '../../utils/dateUtils';
import { formatOfficialActorName } from '../../utils/pointUtils';

interface ExamNominationStatusTrackerProps {
  nomination: ExamNomination;
}

interface TrackerStep {
  key: 'pending' | 'completed' | 'nominated';
  label: string;
}

const TRACKER_STEPS: TrackerStep[] = [
  { key: 'pending', label: 'تم إرسال الطلب للمشرف العام' },
  { key: 'completed', label: 'تم اختبار الطالب' },
  { key: 'nominated', label: 'تم ترشيحه للجمعية' },
];

function formatArabicNominationTime(rawTime?: string): string {
  if (!rawTime) return '';
  const trimmed = rawTime.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return trimmed;
  let hours = parseInt(match[1], 10);
  const minutes = match[2];
  if (Number.isNaN(hours)) return trimmed;
  const period = hours >= 12 ? 'مساءً' : 'صباحاً';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${hours}:${minutes} ${period}`;
}

function formatNominationDateDisplay(rawDate?: string): string {
  if (!rawDate) return '';
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-');
    return `${y}/${m}/${d}`;
  }
  return trimmed;
}

function getStatusPresentation(nomination: ExamNomination): {
  activeStepIndex: number;
  title: string;
  subtitle: string;
  progressWidthPercent: number;
  isCancelled: boolean;
  isFailed: boolean;
  isFinalNominated: boolean;
} {
  switch (nomination.status) {
    case 'pending':
      return {
        activeStepIndex: 0,
        title: 'تم إرسال الطلب للمشرف العام',
        subtitle: 'تم استلام طلب الترشيح وهو الآن بانتظار اختبار الطالب من المشرف العام',
        progressWidthPercent: 18,
        isCancelled: false,
        isFailed: false,
        isFinalNominated: false,
      };
    case 'completed': {
      const isFailed = nomination.examResult === 'failed';
      const resultSuffix =
        nomination.examResult === 'passed'
          ? ' — اجتاز'
          : isFailed
          ? ' — لم يجتز'
          : '';
      const defaultSubtitle =
        nomination.examResult === 'passed'
          ? 'اجتاز الطالب الاختبار بنجاح وبانتظار ترشيحه للجمعية وتحديد الموعد'
          : isFailed
          ? 'لم يجتز الطالب الاختبار'
          : nomination.handledBy
          ? `تم اختبار الطالب بواسطة ${formatOfficialActorName(nomination.handledBy)}`
          : 'تم تسجيل نتيجة الاختبار من المشرف العام';
      return {
        activeStepIndex: 1,
        title: `تم اختبار الطالب${resultSuffix}`,
        subtitle: nomination.examResultNote || defaultSubtitle,
        progressWidthPercent: 50,
        isCancelled: false,
        isFailed,
        isFinalNominated: false,
      };
    }
    case 'nominated':
      return {
        activeStepIndex: 2,
        title: 'تم ترشيحه للجمعية',
        subtitle: nomination.handledBy
          ? `تم اعتماد ترشيح الطالب للجمعية وتحديد الموعد بواسطة ${formatOfficialActorName(nomination.handledBy)}`
          : 'تم اعتماد ترشيح الطالب للجمعية وتحديد موعد الاختبار',
        progressWidthPercent: 100,
        isCancelled: false,
        isFailed: false,
        isFinalNominated: true,
      };
    case 'cancelled':
      return {
        activeStepIndex: 0,
        title: 'تم إلغاء الطلب',
        subtitle: nomination.cancellationReason || 'تم إلغاء طلب الترشيح للاختبار',
        progressWidthPercent: 0,
        isCancelled: true,
        isFailed: false,
        isFinalNominated: false,
      };
  }
}

export const ExamNominationStatusTracker: React.FC<ExamNominationStatusTrackerProps> = ({
  nomination,
}) => {
  const presentation = getStatusPresentation(nomination);
  const branchLabel = formatNominationBranchLabel(nomination);

  const metaParts: string[] = [branchLabel];
  if (nomination.requestDate) {
    const parsedDate = new Date(nomination.requestDate);
    if (!Number.isNaN(parsedDate.getTime())) {
      metaParts.push(formatHijriDate(parsedDate));
    } else {
      metaParts.push(nomination.requestDate);
    }
  }
  if (nomination.handledBy) {
    metaParts.push(`المشرف: ${formatOfficialActorName(nomination.handledBy)}`);
  }

  const hasScheduleDetails = Boolean(
    nomination.nominationDay || nomination.nominationDate || nomination.nominationTime
  );

  return (
    <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-xs transition-colors">
      {/* Top Student & Branch Info Row */}
      <div className="flex items-start justify-between gap-2.5 pb-3.5 border-b border-slate-100">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
              presentation.isCancelled || presentation.isFailed
                ? 'bg-rose-50 border-rose-200 text-rose-600'
                : presentation.isFinalNominated
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-teal-50 border-teal-200 text-teal-700'
            }`}
          >
            <Award className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h4 className="text-sm font-black text-slate-900 leading-snug break-words">
                {nomination.studentName}
              </h4>
              {nomination.examType && (
                <span
                  className={`px-2 py-0.5 rounded-md border text-[10.5px] font-extrabold shrink-0 ${
                    nomination.examType === 'association'
                      ? 'text-teal-900 bg-teal-50 border-teal-300'
                      : 'text-sky-900 bg-sky-50 border-sky-200'
                  }`}
                >
                  {EXAM_TYPE_LABELS[nomination.examType]}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums leading-snug break-words">
              {metaParts.join(' · ')}
            </p>
          </div>
        </div>
      </div>

      {/* Centered Current Stage Headline & Subtitle (matching RedemptionStatusTracker layout) */}
      <div className="text-center pt-4 pb-5 px-2">
        <h5
          className={`text-base sm:text-lg font-extrabold tracking-tight ${
            presentation.isCancelled || presentation.isFailed
              ? 'text-rose-700'
              : presentation.isFinalNominated
              ? 'text-emerald-700'
              : 'text-slate-900'
          }`}
        >
          {presentation.title}
        </h5>
        <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed max-w-md mx-auto">
          {presentation.subtitle}
        </p>

        {/* Nomination Schedule Details recorded by Supervisor (اليوم · التاريخ · الوقت) */}
        {presentation.isFinalNominated && hasScheduleDetails && (
          <div className="mt-3.5 inline-flex flex-wrap items-center justify-center gap-2 bg-emerald-50/90 border border-emerald-200 rounded-xl px-3.5 py-2 text-xs text-emerald-950 font-bold">
            {nomination.nominationDay && (
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>اليوم: {nomination.nominationDay}</span>
              </span>
            )}
            {nomination.nominationDay && nomination.nominationDate && (
              <span className="text-emerald-300">·</span>
            )}
            {nomination.nominationDate && (
              <span className="tabular-nums">
                التاريخ: {formatNominationDateDisplay(nomination.nominationDate)}
              </span>
            )}
            {(nomination.nominationDay || nomination.nominationDate) && nomination.nominationTime && (
              <span className="text-emerald-300">·</span>
            )}
            {nomination.nominationTime && (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>الوقت: {formatArabicNominationTime(nomination.nominationTime)}</span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* 3-Step Horizontal RTL Progress Track (matching RedemptionStatusTracker) */}
      <div className="relative pb-1" dir="rtl">
        {/* Track Line Layer spanning from center of first column (16.66%) to center of last column (16.66%) */}
        <div
          aria-hidden="true"
          className="absolute top-3.5 left-[16.66%] right-[16.66%] h-1.5 bg-slate-200 rounded-full overflow-hidden"
        >
          {!presentation.isCancelled && (
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                presentation.isFailed
                  ? 'bg-rose-600'
                  : presentation.isFinalNominated
                  ? 'bg-emerald-700'
                  : 'bg-sky-700'
              }`}
              style={{ width: `${presentation.progressWidthPercent}%` }}
            />
          )}
        </div>

        {/* Step Nodes & Labels */}
        <div className="relative z-10 grid grid-cols-3 gap-1.5">
          {TRACKER_STEPS.map((step, index) => {
            const isFirstCancelled = presentation.isCancelled && index === 0;
            const isFailedExamStep = presentation.isFailed && index === 1;
            const isDoneOrCurrent =
              !presentation.isCancelled && index <= presentation.activeStepIndex;
            const isCurrent =
              !presentation.isCancelled && index === presentation.activeStepIndex;

            const circleClass = isFirstCancelled
              ? 'bg-rose-600 border-rose-600 text-white'
              : isDoneOrCurrent
              ? presentation.isFailed
                ? 'bg-rose-600 border-rose-600 text-white'
                : presentation.isFinalNominated
                ? 'bg-emerald-700 border-emerald-700 text-white'
                : 'bg-sky-700 border-sky-700 text-white'
              : 'bg-white border-2 border-slate-300 text-transparent';

            const labelText = isFirstCancelled ? 'تم الإلغاء' : step.label;

            return (
              <div key={step.key} className="flex flex-col items-center text-center">
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors shadow-2xs ${circleClass}`}
                >
                  {isFirstCancelled || isFailedExamStep ? (
                    <X className="w-3.5 h-3.5 stroke-[2.75]" />
                  ) : isDoneOrCurrent ? (
                    <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                  ) : null}
                </div>
                <span
                  className={`mt-2 text-[11px] sm:text-xs leading-snug px-0.5 ${
                    isFirstCancelled || isFailedExamStep
                      ? 'font-extrabold text-rose-700'
                      : isCurrent
                      ? 'font-extrabold text-slate-900'
                      : isDoneOrCurrent
                      ? 'font-semibold text-slate-700'
                      : 'font-medium text-slate-500'
                  }`}
                >
                  {labelText}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {nomination.status === 'nominated' && nomination.examResultNote && (
        <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] text-emerald-800 font-medium">
          <span className="font-bold">ملاحظة الاختبار:</span>{' '}
          <span>{nomination.examResultNote}</span>
        </div>
      )}

      {nomination.notes && (
        <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] text-slate-600 font-medium">
          <span className="font-bold text-slate-500">ملاحظة المعلم:</span>{' '}
          <span>{nomination.notes}</span>
        </div>
      )}
    </div>
  );
};
