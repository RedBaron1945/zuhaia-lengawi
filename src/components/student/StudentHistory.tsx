import React, { useState, useEffect } from 'react';
import { repository } from '../../services/storageService';
import {
  Clock,
  Gift,
  ChevronDown,
  ChevronUp,
  Sparkles,
} from 'lucide-react';
import { groupTransactionsByDay, DailyPointsGroup } from '../../utils/pointUtils';
import { RedemptionStatusTracker } from './RedemptionStatusTracker';

interface StudentHistoryProps {
  studentId: string;
}

export const StudentHistory: React.FC<StudentHistoryProps> = ({ studentId }) => {
  const [activeTab, setActiveTab] = useState<'points' | 'rewards'>('points');
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);

  useEffect(() => {
    void repository.refreshStudentRedemptions(false);
  }, [studentId]);

  const student = repository.getStudentById(studentId);
  const transactions = repository.getTransactions({ studentId });
  const redemptionRequests = repository.getRedemptionRequests({ studentId });
  const evaluations = repository.getEvaluationsHistory(studentId);
  const dailyGroups = groupTransactionsByDay(transactions, evaluations, student?.currentPoints);
  const recordedDaysCount = dailyGroups.filter((g) => !g.isOpeningBalance).length;
  const ledgerBalance = student?.currentPoints ?? (dailyGroups[0]?.cumulativePointsSoFar ?? 0);
  const isFullHistoryLoaded = repository.isFullLedgerLoaded();

  const handleLoadFullHistory = async () => {
    if (isLoadingOlder || isFullHistoryLoaded) return;
    setIsLoadingOlder(true);
    try {
      await repository.loadFullLedgerHistory();
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const toggleDayExpanded = (dateKey: string) => {
    setExpandedDays((prev) => ({
      ...prev,
      [dateKey]: !prev[dateKey],
    }));
  };

  // Helper colors and formatters
  const getPointsColor = (points: number) => {
    if (points > 0) return 'text-emerald-600';
    if (points < 0) return 'text-rose-600';
    return 'text-slate-400';
  };

  const formatPoints = (points: number) => {
    if (points > 0) return `+${points}`;
    return `${points}`;
  };

  const getCriteriaStatusColor = (points: number) => {
    if (points === 2) return 'text-emerald-600';
    if (points === 1) return 'text-amber-600';
    return 'text-slate-400';
  };

  return (
    <div className="space-y-4">
      {/* Sub tabs: سجل النقاط / سجل المكافآت */}
      <div className="flex bg-slate-200/80 p-1 rounded-2xl">
        <button
          onClick={() => setActiveTab('points')}
          className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 ${
            activeTab === 'points'
              ? 'bg-white text-teal-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Clock className="w-4 h-4 text-teal-700" />
          <span>
            سجل النقاط ({recordedDaysCount}{' '}
            {recordedDaysCount === 1 ? 'يوم' : recordedDaysCount > 10 ? 'يوماً' : 'أيام'})
          </span>
        </button>
        <button
          onClick={() => setActiveTab('rewards')}
          className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 ${
            activeTab === 'rewards'
              ? 'bg-white text-teal-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Gift className="w-4 h-4 text-amber-600" />
          <span>سجل المتجر ({redemptionRequests.length})</span>
        </button>
      </div>

      {/* Content */}
      {activeTab === 'points' ? (
        <div className="space-y-3">
          {/* Main Cumulative Points Balance Banner */}
          <div className="bg-gradient-to-br from-teal-900 via-teal-800 to-emerald-950 rounded-3xl p-4 sm:p-5 text-white shadow-lg border border-teal-700/50 relative overflow-hidden">
            <div className="absolute -left-8 -bottom-8 w-36 h-36 rounded-full bg-teal-500/10 pointer-events-none" />
            <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-teal-200 text-xs font-bold mb-1">
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span>الرصيد التراكمي الإجمالي</span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl sm:text-4xl font-black tracking-tight text-white tabular-nums drop-shadow-sm">
                    {ledgerBalance}
                  </span>
                  <span className="text-sm font-bold text-teal-200">نقطة تراكمية</span>
                </div>
                <p className="text-[11px] text-teal-100/90 font-medium mt-1 leading-relaxed">
                  يُحتسب رصيدك بشكل تراكمي يجمع حصاد الأيام الماضية والحالية (مثلاً: الأحد +5 والأربعاء +10 = 15 نقطة)، وتجد سجل كل يوم بالتفصيل أدناه.
                </p>
              </div>

              <div className="flex items-center gap-2 sm:self-center shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-teal-700/50">
                <div className="bg-white/10 backdrop-blur-xs rounded-2xl px-3.5 py-2 text-center border border-white/15">
                  <span className="text-[10px] text-teal-200 block font-semibold">سجل الأيام</span>
                  <span className="text-base font-black text-white tabular-nums">
                    {recordedDaysCount} {recordedDaysCount === 1 ? 'يوم' : 'أيام'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {dailyGroups.length === 0 ? (
            <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 text-slate-500">
              لا توجد نقاط مسجلة حتى الآن.
            </div>
          ) : (
            dailyGroups.map((group: DailyPointsGroup) => {
              const isExpanded = !!expandedDays[group.dateKey];

              // Lookup evaluation authoritative record if available
              const evalRecord = repository.getEvaluationForStudentAndDate(studentId, group.dateKey);

              let criteriaList: Array<{
                key: string;
                label: string;
                level: string;
                points: number;
              }> = [];

              if (evalRecord) {
                const attPoints =
                  evalRecord.attendancePoints ??
                  (evalRecord.attendance === 'early' ? 2 : evalRecord.attendance === 'late' ? 1 : 0);
                const attLevel =
                  evalRecord.attendance === 'early'
                    ? 'حضور مبكر'
                    : evalRecord.attendance === 'late'
                    ? 'حضور متأخر'
                    : 'غائب';

                const memPoints = evalRecord.memorizationScore ?? 0;
                const memLevel = memPoints === 2 ? 'متقن' : memPoints === 1 ? 'جزئي' : 'لم يحفظ';

                const revPoints = evalRecord.revisionScore ?? 0;
                const revLevel = revPoints === 2 ? 'متقنة' : revPoints === 1 ? 'جزئية' : 'لم يراجع';

                const disPoints = evalRecord.disciplineScore ?? 0;
                const disLevel = disPoints === 2 ? 'منضبط' : disPoints === 1 ? 'وسط' : 'مخالف';

                const uniPoints = evalRecord.uniformScore ?? 0;
                const uniLevel = uniPoints === 2 ? 'ملتزم' : uniPoints === 1 ? 'تنبيه' : 'مخالف';

                criteriaList = [
                  { key: 'attendance', label: 'الحضور', level: attLevel, points: attPoints },
                  { key: 'memorization', label: 'الحفظ', level: memLevel, points: memPoints },
                  { key: 'revision', label: 'المراجعة', level: revLevel, points: revPoints },
                  { key: 'discipline', label: 'الانضباط', level: disLevel, points: disPoints },
                  { key: 'uniform', label: 'الزي', level: uniLevel, points: uniPoints },
                ];
              } else if (group.evaluationBreakdown && group.evaluationBreakdown.length > 0) {
                criteriaList = group.evaluationBreakdown.map((item) => ({
                  key: item.key,
                  label: item.label,
                  level: item.level,
                  points: item.points,
                }));
              }

              const evalScore =
                evalRecord?.totalPoints ??
                group.evaluationTotal ??
                (criteriaList.length > 0 ? criteriaList.reduce((sum, c) => sum + c.points, 0) : null);

              const additionalTxs = group.additionalTransactions || [];
              const additionalTotal = additionalTxs.reduce(
                (sum, tx) => sum + (Number(tx.amount) || 0),
                0
              );

              // Concise summary line under the header: «التقييم 5/10 · عمليات إضافية +10»
              const summaryParts: string[] = [];
              if (group.isOpeningBalance) {
                summaryParts.push(group.conciseSummary);
              } else {
                if (criteriaList.length > 0 && evalScore !== null) {
                  summaryParts.push(`التقييم ${evalScore}/10`);
                }
                if (additionalTxs.length > 0) {
                  summaryParts.push(
                    `عمليات إضافية ${additionalTotal >= 0 ? `+${additionalTotal}` : additionalTotal}`
                  );
                }
                if (summaryParts.length === 0) {
                  summaryParts.push(
                    group.conciseSummary ||
                      (group.totalPoints > 0 ? `+${group.totalPoints}` : `${group.totalPoints}`)
                  );
                }
              }
              const summaryLine = summaryParts.join(' · ');

              const dayTitle = group.isOpeningBalance
                ? group.arabicDayName
                : group.dayLabel === 'اليوم'
                ? `اليوم (${group.arabicDayName})`
                : group.dayLabel === 'أمس'
                ? `أمس (${group.arabicDayName})`
                : group.arabicDayName;

              return (
                <div
                  key={group.dateKey}
                  onClick={() => toggleDayExpanded(group.dateKey)}
                  className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-xs hover:border-teal-200 transition-all cursor-pointer select-none"
                >
                  {/* (2) Collapsed State Header: Day name + relative, Hijri date in gray below, Total points + chevron */}
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-black text-slate-900 flex items-center gap-2">
                        <span>{dayTitle}</span>
                        {group.isToday && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-teal-100 text-teal-800">
                            اليوم
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 font-medium tabular-nums mt-0.5">
                        {group.hijriDate}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="flex flex-col items-end">
                        <span
                          dir="ltr"
                          className={`text-base sm:text-lg font-black tabular-nums leading-tight ${getPointsColor(
                            group.totalPoints
                          )}`}
                        >
                          {formatPoints(group.totalPoints)}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border tabular-nums mt-0.5 ${
                            group.cumulativePointsSoFar < 0
                              ? 'text-rose-700 bg-rose-50 border-rose-200/80'
                              : 'text-teal-800 bg-teal-50 border-teal-200/80'
                          }`}
                        >
                          الرصيد التراكمي:{' '}
                          <span dir="ltr" className="inline-block">
                            {group.cumulativePointsSoFar}
                          </span>{' '}
                          ن
                        </span>
                      </div>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                    </div>
                  </div>

                  {/* Summary Line: «التقييم 5/10 · عمليات إضافية +10» */}
                  <div className="text-xs text-slate-500 font-medium mt-1.5">
                    {summaryLine}
                  </div>

                  {/* (3) Expanded State: Two clean sections without nested box frames */}
                  {isExpanded && (
                    <div className="mt-3 pt-3 border-t border-slate-100">
                      {/* Checkpoint banner showing running cumulative balance */}
                      <div
                        className={`flex items-center justify-between text-xs font-bold px-3 py-1.5 rounded-xl border mb-2.5 ${
                          group.cumulativePointsSoFar < 0
                            ? 'bg-rose-50/80 text-rose-900 border-rose-200/80'
                            : 'bg-teal-50/80 text-teal-950 border-teal-200/80'
                        }`}
                      >
                        <span>
                          {group.isOpeningBalance
                            ? group.totalPoints < 0
                              ? 'تسوية رصيد (فرق بين السجل والرصيد الحالي):'
                              : 'رصيد سابق قبل الفترة المعروضة:'
                            : 'الرصيد التراكمي المحقق حتى هذا اليوم:'}
                        </span>
                        <span className="font-black tabular-nums">
                          <span dir="ltr" className="inline-block">
                            {group.cumulativePointsSoFar}
                          </span>{' '}
                          نقطة
                        </span>
                      </div>

                      {/* Section 1: Daily evaluation out of 10 with 5 criteria rows */}
                      {criteriaList.length > 0 && evalScore !== null && (
                        <div>
                          <div className="text-xs font-bold text-slate-700 mb-1.5">
                            التقييم اليومي {evalScore} من 10
                          </div>
                          <div className="divide-y divide-slate-100">
                            {criteriaList.map((item) => (
                              <div
                                key={item.key}
                                className="flex items-center justify-between py-2 text-xs"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-slate-800">{item.label}</span>
                                  <span
                                    className={`text-[11px] font-semibold ${getCriteriaStatusColor(
                                      item.points
                                    )}`}
                                  >
                                    {item.level}
                                  </span>
                                </div>
                                <span
                                  dir="ltr"
                                  className={`font-black tabular-nums text-xs ${getPointsColor(
                                    item.points
                                  )}`}
                                >
                                  {item.points > 0 ? `+${item.points}` : item.points}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Section 2: Additional operations (if any) */}
                      {additionalTxs.length > 0 && (
                        <div
                          className={
                            criteriaList.length > 0 ? 'mt-3.5 pt-3 border-t border-slate-100' : ''
                          }
                        >
                          <div className="text-xs font-bold text-slate-700 mb-1.5">
                            عمليات إضافية{' '}
                            {additionalTotal >= 0 ? `+${additionalTotal}` : additionalTotal}
                          </div>
                          <div className="divide-y divide-slate-100">
                            {additionalTxs.map((tx) => (
                              <div
                                key={tx.id}
                                className="flex items-start justify-between gap-3 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  {(tx.type === 'admin_bonus' || tx.type === 'admin_correction') && (
                                    <span
                                      className={`block text-[10px] font-bold mb-0.5 ${
                                        tx.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                      }`}
                                    >
                                      {tx.amount >= 0 ? 'إضافة إدارية' : 'خصم إداري'}
                                    </span>
                                  )}
                                  <span className="font-medium text-slate-800 leading-relaxed break-words">
                                    {tx.reason}
                                  </span>
                                </div>
                                <span
                                  dir="ltr"
                                  className={`font-black tabular-nums text-xs shrink-0 ${getPointsColor(
                                    tx.amount
                                  )}`}
                                >
                                  {formatPoints(tx.amount)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Fallback if no criteria list but raw transactions exist */}
                      {criteriaList.length === 0 &&
                        additionalTxs.length === 0 &&
                        group.transactions.length > 0 && (
                          <div className="divide-y divide-slate-100">
                            {group.transactions.map((tx) => (
                              <div
                                key={tx.id}
                                className="flex items-start justify-between gap-3 py-2 text-xs"
                              >
                                <span className="font-medium text-slate-800 leading-relaxed break-words">
                                  {tx.reason}
                                </span>
                                <span
                                  dir="ltr"
                                  className={`font-black tabular-nums text-xs shrink-0 ${getPointsColor(
                                    tx.amount
                                  )}`}
                                >
                                  {formatPoints(tx.amount)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                    </div>
                  )}

                  {/* (6) Teacher attribution moved to a small muted gray line at bottom */}
                  {group.teachers.length > 0 && (
                    <div className="text-[11px] text-slate-400 pt-2.5 mt-2.5 border-t border-slate-100">
                      بواسطة: {group.teachers.join('، ')}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {!isFullHistoryLoaded && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={handleLoadFullHistory}
                disabled={isLoadingOlder}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-teal-800 transition-colors cursor-pointer disabled:opacity-50"
              >
                {isLoadingOlder ? 'جارٍ تحميل السجل الأقدم...' : 'عرض السجل الأقدم (أكثر من 35 يوماً)'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {redemptionRequests.length === 0 ? (
            <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 text-slate-500">
              لم تقم بطلب أي مكافأة بعد. استكشف المتجر واستبدل نقاطك! 🎁
            </div>
          ) : (
            redemptionRequests.map((req) => (
              <RedemptionStatusTracker
                key={req.id}
                request={req}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};
