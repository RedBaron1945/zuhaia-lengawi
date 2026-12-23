import { PointTransaction, EvaluationRecord } from '../types';
import { getHijriParts, formatISODate, getArabicDayName } from './dateUtils';

export function formatOfficialActorName(name?: string | null, role?: string): string {
  const trimmed = (name || '').trim();
  if (
    role === 'admin' ||
    trimmed.includes('بسيل') ||
    trimmed.startsWith('الدعم الفني (')
  ) {
    return 'الدعم الفني';
  }
  return trimmed;
}

interface DailyPointsChip {
  label: string;
  amount: number;
  type: string;
  badgeClass: string;
}

interface EvaluationCriterionDetail {
  key: 'attendance' | 'memorization' | 'revision' | 'discipline' | 'uniform';
  label: string;
  level: string;
  points: number;
  maxPoints: number;
  statusBadgeClass: string;
}

export interface DailyPointsGroup {
  dateKey: string; // YYYY-MM-DD
  dayLabel: string; // "اليوم" | "أمس" | "الخميس"
  arabicDayName: string; // "الخميس"
  hijriDate: string; // "18 ربيع الآخر 1448 هـ"
  fullDisplayDate: string; // "اليوم (الخميس) · 18 ربيع الآخر 1448 هـ"
  isToday: boolean;
  isYesterday: boolean;
  totalPoints: number;
  positivePoints: number;
  negativePoints: number;
  transactions: PointTransaction[];
  chips: DailyPointsChip[];
  conciseSummary: string;
  teachers: string[];
  evaluationBreakdown?: EvaluationCriterionDetail[];
  evaluationTotal?: number;
  additionalTransactions: PointTransaction[];
  cumulativePointsSoFar: number; // Running cumulative total points up to this day
  isOpeningBalance?: boolean; // Carryover balance entry when authoritative balance exceeds logged transactions
}

/**
 * Parses daily evaluation string to extract structured ratings for each criterion:
 * e.g. "حضور مبكر (2ن)، انضباط 1ن، زي 0ن، حفظ 1ن، مراجعة 1ن"
 */
function parseEvaluationBreakdown(reasonText: string): EvaluationCriterionDetail[] | undefined {
  if (!reasonText || (!reasonText.includes('تقييم يوم') && !reasonText.includes('حضور'))) {
    return undefined;
  }

  // Attendance
  let attPoints = 0;
  let attLevel = 'غائب';
  let attBadge = 'bg-rose-50 text-rose-800 border-rose-200';

  if (reasonText.includes('مبكر') || reasonText.includes('حضور مبكر (2ن)')) {
    attPoints = 2;
    attLevel = 'حضور مبكر';
    attBadge = 'bg-emerald-50 text-emerald-800 border-emerald-200';
  } else if (reasonText.includes('متأخر') || reasonText.includes('حضور متأخر (1ن)')) {
    attPoints = 1;
    attLevel = 'حضور متأخر';
    attBadge = 'bg-amber-50 text-amber-800 border-amber-200';
  }

  // Memorization
  const memMatch = reasonText.match(/حفظ\s*(\d+)ن/);
  const memPoints = memMatch ? parseInt(memMatch[1], 10) : 0;
  const memLevel = memPoints === 2 ? 'متقن' : memPoints === 1 ? 'جزئي' : 'لم يحفظ';
  const memBadge =
    memPoints === 2
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : memPoints === 1
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : 'bg-slate-100 text-slate-700 border-slate-200';

  // Revision
  const revMatch = reasonText.match(/مراجعة\s*(\d+)ن/);
  const revPoints = revMatch ? parseInt(revMatch[1], 10) : 0;
  const revLevel = revPoints === 2 ? 'متقنة' : revPoints === 1 ? 'جزئية' : 'لم يراجع';
  const revBadge =
    revPoints === 2
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : revPoints === 1
      ? 'bg-blue-50 text-blue-800 border-blue-200'
      : 'bg-slate-100 text-slate-700 border-slate-200';

  // Discipline
  const disMatch = reasonText.match(/انضباط\s*(\d+)ن/);
  const disPoints = disMatch ? parseInt(disMatch[1], 10) : 0;
  const disLevel = disPoints === 2 ? 'منضبط' : disPoints === 1 ? 'وسط' : 'مخالف';
  const disBadge =
    disPoints === 2
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : disPoints === 1
      ? 'bg-purple-50 text-purple-800 border-purple-200'
      : 'bg-slate-100 text-slate-700 border-slate-200';

  // Uniform
  const uniMatch = reasonText.match(/زي\s*(\d+)ن/);
  const uniPoints = uniMatch ? parseInt(uniMatch[1], 10) : 0;
  const uniLevel = uniPoints === 2 ? 'ملتزم' : uniPoints === 1 ? 'تنبيه' : 'مخالف';
  const uniBadge =
    uniPoints === 2
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : uniPoints === 1
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : 'bg-slate-100 text-slate-700 border-slate-200';

  return [
    {
      key: 'attendance',
      label: 'الحضور',
      level: attLevel,
      points: attPoints,
      maxPoints: 2,
      statusBadgeClass: attBadge,
    },
    {
      key: 'memorization',
      label: 'الحفظ',
      level: memLevel,
      points: memPoints,
      maxPoints: 2,
      statusBadgeClass: memBadge,
    },
    {
      key: 'revision',
      label: 'المراجعة',
      level: revLevel,
      points: revPoints,
      maxPoints: 2,
      statusBadgeClass: revBadge,
    },
    {
      key: 'discipline',
      label: 'الانضباط',
      level: disLevel,
      points: disPoints,
      maxPoints: 2,
      statusBadgeClass: disBadge,
    },
    {
      key: 'uniform',
      label: 'الزي',
      level: uniLevel,
      points: uniPoints,
      maxPoints: 2,
      statusBadgeClass: uniBadge,
    },
  ];
}

/**
 * Groups raw point transactions by day so that points earned throughout
 * the day appear as a single consolidated, concise record.
 */
export function groupTransactionsByDay(
  transactions: PointTransaction[],
  evaluations?: EvaluationRecord[],
  authoritativeBalance?: number
): DailyPointsGroup[] {
  const map = new Map<string, PointTransaction[]>();
  const seenTxIds = new Set<string>();

  const isDailyEvalTx = (t: PointTransaction) =>
    t.type !== 'admin_bonus' &&
    t.type !== 'admin_correction' &&
    t.type !== 'reward_redemption' &&
    t.type !== 'refund' &&
    t.type !== 'attendance' &&
    Boolean(
      t.idempotencyKey?.includes('daily_eval') ||
        t.id?.includes('eval') ||
        t.reason?.startsWith('تقييم يوم')
    );

  (transactions || []).forEach((tx) => {
    if (tx.id && seenTxIds.has(tx.id)) return;
    if (tx.id) seenTxIds.add(tx.id);
    if (tx.reason?.startsWith('إلغاء وحذف تقييم يوم')) return;

    let key = tx.date;
    if (!key) {
      key = formatISODate(new Date());
    } else if (key.includes('T')) {
      key = key.split('T')[0];
    }
    const list = map.get(key) || [];
    // Prevent duplicate daily evaluation transactions on the same day
    if (isDailyEvalTx(tx) && list.some(isDailyEvalTx)) {
      return;
    }
    list.push(tx);
    map.set(key, list);
  });

  // If evaluation records are provided, guarantee that every evaluated date includes its evaluation
  // even when other transactions (e.g., admin bonus or reward redemption) already exist on that date.
  // When duplicate evaluation records exist on the same date, prefer higher points then latest timestamp.
  if (evaluations && evaluations.length > 0) {
    const bestEvalByDate = new Map<string, EvaluationRecord>();
    evaluations.forEach((e) => {
      if (!e.date) return;
      const key = e.date.includes('T') ? e.date.split('T')[0] : e.date;
      const existing = bestEvalByDate.get(key);
      if (!existing) {
        bestEvalByDate.set(key, e);
        return;
      }
      const existingPts = typeof existing.totalPoints === 'number' ? existing.totalPoints : existing.pointsAwarded || 0;
      const nextPts = typeof e.totalPoints === 'number' ? e.totalPoints : e.pointsAwarded || 0;
      if (nextPts > existingPts || (nextPts === existingPts && (e.timestamp || '') > (existing.timestamp || ''))) {
        bestEvalByDate.set(key, e);
      }
    });

    bestEvalByDate.forEach((e, key) => {
      const list = map.get(key) || [];
      const hasEvalForDay = list.some(isDailyEvalTx);
      const totalPts = typeof e.totalPoints === 'number' ? e.totalPoints : e.pointsAwarded || 0;
      if (!hasEvalForDay && totalPts > 0) {
        const accurateDay = e.dayName || getArabicDayName(key);
        const att =
          e.attendance === 'early'
            ? 'مبكر (2ن)'
            : e.attendance === 'late'
            ? 'متأخر (1ن)'
            : 'غائب (0ن)';
        const synthReason = `تقييم يوم ${accurateDay} (${key}): حضور ${att}، حفظ ${e.memorizationScore || 0}ن، مراجعة ${e.revisionScore || 0}ن، انضباط ${e.disciplineScore || 0}ن، زي ${e.uniformScore || 0}ن`;
        const synthTx: PointTransaction = {
          id: `synth_eval_${e.id || key}`,
          studentId: e.studentId,
          studentName: e.studentName || '',
          amount: totalPts,
          type: 'memorization',
          reason: synthReason,
          date: key,
          createdBy: e.recordedBy || 'المعلم',
          createdByRole: 'teacher',
          idempotencyKey: `daily_eval_${e.studentId}_${key}`,
        };
        list.push(synthTx);
        map.set(key, list);
      } else if (!hasEvalForDay && list.length === 0) {
        // Still show 0-point absent evaluation day if no transactions exist on that date
        const synthTx: PointTransaction = {
          id: `synth_eval_${e.id || key}`,
          studentId: e.studentId,
          studentName: e.studentName || '',
          amount: totalPts,
          type: 'memorization',
          reason: e.notes
            ? `تقييم يوم ${e.dayName || getArabicDayName(key)} (${key}): ${e.notes}`
            : `تقييم يوم ${e.dayName || getArabicDayName(key)} (${key})`,
          date: key,
          createdBy: e.recordedBy || 'المعلم',
          createdByRole: 'teacher',
          idempotencyKey: `daily_eval_${e.studentId}_${key}`,
        };
        map.set(key, [synthTx]);
      }
    });
  }

  const now = new Date();
  const todayKey = formatISODate(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = formatISODate(yesterday);

  const groups: DailyPointsGroup[] = [];

  map.forEach((txList, dateKey) => {
    let totalPoints = 0;
    let positivePoints = 0;
    let negativePoints = 0;

    txList.forEach((tx) => {
      const amt = Number(tx.amount) || 0;
      totalPoints += amt;
      if (amt > 0) positivePoints += amt;
      else negativePoints += amt;
    });

    const isToday = dateKey === todayKey;
    const isYesterday = dateKey === yesterdayKey;

    // Use getArabicDayName to guarantee mathematical accuracy regardless of client timezone
    const arabicDayName = getArabicDayName(dateKey);

    let dateObj: Date;
    try {
      const [y, m, d] = dateKey.split('-').map(Number);
      dateObj = new Date(y, m - 1, d);
    } catch {
      dateObj = new Date();
    }
    const hijri = getHijriParts(dateObj);

    let dayLabel: string = arabicDayName;
    if (isToday) dayLabel = 'اليوم';
    else if (isYesterday) dayLabel = 'أمس';

    const fullDisplayDate = isToday
      ? `اليوم (${arabicDayName}) · ${hijri.full}`
      : isYesterday
      ? `أمس (${arabicDayName}) · ${hijri.full}`
      : `${arabicDayName} · ${hijri.full}`;

    // Find any daily evaluation transaction in this day's list
    const evalTx = txList.find(
      (t) => t.reason?.startsWith('تقييم يوم') || t.idempotencyKey?.includes('daily_eval')
    );
    const evaluationBreakdown = evalTx ? parseEvaluationBreakdown(evalTx.reason) : undefined;
    const evaluationTotal = evalTx ? evalTx.amount : undefined;

    // Non-evaluation transactions (e.g. reward redemptions, extra bonuses)
    const additionalTransactions = txList.filter(
      (t) => t !== evalTx && !t.reason?.startsWith('تقييم يوم')
    );

    // Aggregating categories into concise chips
    const catMap: Record<string, { label: string; amount: number; type: string; badgeClass: string }> = {};

    if (evaluationBreakdown) {
      evaluationBreakdown.forEach((item) => {
        catMap[item.label] = {
          label: item.label,
          amount: item.points,
          type: item.key,
          badgeClass: item.statusBadgeClass,
        };
      });
      // Add other transactions to chips
      additionalTransactions.forEach((tx) => {
        const amt = Number(tx.amount) || 0;
        let label = 'إضافي';
        let badgeClass = 'bg-slate-100 text-slate-700 border-slate-200';
        if (tx.type === 'reward_redemption') {
          label = 'استبدال مكافأة';
          badgeClass = 'bg-rose-50 text-rose-800 border-rose-200';
        } else if (tx.type === 'refund') {
          label = 'استرجاع نقاط';
          badgeClass = 'bg-teal-50 text-teal-800 border-teal-200';
        } else if (tx.type === 'admin_bonus') {
          label = 'إضافة إدارية';
          badgeClass = 'bg-emerald-50 text-emerald-800 border-emerald-200';
        } else if (tx.type === 'admin_correction') {
          label = amt >= 0 ? 'تعديل إداري' : 'خصم إداري';
          badgeClass =
            amt >= 0
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200';
        }
        if (!catMap[label]) {
          catMap[label] = { label, amount: 0, type: tx.type, badgeClass };
        }
        catMap[label].amount += amt;
      });
    } else {
      txList.forEach((tx) => {
        const amt = Number(tx.amount) || 0;
        let label = 'أخرى';
        let type = tx.type as string;
        let badgeClass = 'bg-slate-100 text-slate-700 border-slate-200';

        if (tx.type === 'attendance') {
          label = 'حضور';
          badgeClass = 'bg-teal-50 text-teal-800 border-teal-200';
        } else if (tx.type === 'memorization') {
          label = 'حفظ';
          badgeClass = 'bg-emerald-50 text-emerald-800 border-emerald-200';
        } else if (tx.type === 'revision') {
          label = 'مراجعة';
          badgeClass = 'bg-blue-50 text-blue-800 border-blue-200';
        } else if (tx.type === 'reward_redemption') {
          label = 'استبدال مكافأة';
          badgeClass = 'bg-rose-50 text-rose-800 border-rose-200';
        } else if (tx.type === 'refund') {
          label = 'استرجاع نقاط';
          badgeClass = 'bg-teal-50 text-teal-800 border-teal-200';
        } else if (tx.type === 'admin_bonus') {
          label = 'إضافة إدارية';
          badgeClass = 'bg-emerald-50 text-emerald-800 border-emerald-200';
        } else if (tx.type === 'admin_correction') {
          label = amt >= 0 ? 'تعديل إداري' : 'خصم إداري';
          badgeClass =
            amt >= 0
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200';
        }
        if (!catMap[label]) {
          catMap[label] = { label, amount: 0, type, badgeClass };
        }
        catMap[label].amount += amt;
      });
    }

    const chips = Object.values(catMap);

    // Build clean concise one-line summary (surfaces written admin adjustment reasons to the student)
    const adminTxSummaries = additionalTransactions
      .filter((t) => t.type === 'admin_bonus' || t.type === 'admin_correction')
      .map((t) => {
        const amt = Number(t.amount) || 0;
        const sign = amt > 0 ? `+${amt}` : `${amt}`;
        const cleanReason = (t.reason || '').trim();
        return cleanReason ? `${cleanReason} (${sign})` : `${amt >= 0 ? 'إضافة إدارية' : 'خصم إداري'} (${sign})`;
      });

    let conciseSummary = '';
    if (evaluationBreakdown) {
      const evalPts = evaluationTotal ?? evaluationBreakdown.reduce((s, c) => s + c.points, 0);
      const addPts = additionalTransactions.reduce((s, t) => s + (Number(t.amount) || 0), 0);
      const parts: string[] = [`التقييم ${evalPts}/10`];
      if (adminTxSummaries.length > 0) {
        parts.push(adminTxSummaries.join(' · '));
      } else if (additionalTransactions.length > 0) {
        parts.push(`عمليات إضافية ${addPts >= 0 ? `+${addPts}` : addPts}`);
      }
      conciseSummary = parts.join(' · ');
    } else if (adminTxSummaries.length > 0 && adminTxSummaries.length === txList.length) {
      conciseSummary = adminTxSummaries.join(' · ');
    } else {
      const chipSummaries: string[] = [];
      chips.forEach((c) => {
        if (c.type === 'admin_bonus' || c.type === 'admin_correction') return;
        const sign = c.amount > 0 ? `+${c.amount}` : `${c.amount}`;
        chipSummaries.push(`${c.label} (${sign})`);
      });
      const combined = [...chipSummaries, ...adminTxSummaries];
      conciseSummary =
        combined.length > 0 ? combined.join(' · ') : txList[0]?.reason || 'سجل نقاط اليوم';
    }

    // Unique list of teachers/creators (official display masks admin personal name as الدعم الفني)
    const teachers = Array.from(
      new Set(
        txList
          .map((t) => formatOfficialActorName(t.createdBy, t.createdByRole))
          .filter((name): name is string => Boolean(name && name.trim()))
      )
    );

    groups.push({
      dateKey,
      dayLabel,
      arabicDayName,
      hijriDate: hijri.full,
      fullDisplayDate,
      isToday,
      isYesterday,
      totalPoints,
      positivePoints,
      negativePoints,
      transactions: txList,
      chips,
      conciseSummary,
      teachers,
      evaluationBreakdown,
      evaluationTotal,
      additionalTransactions,
      cumulativePointsSoFar: 0,
    });
  });

  // 1. Sort chronologically (oldest first)
  groups.sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  const hasAuthoritative =
    typeof authoritativeBalance === 'number' && Number.isFinite(authoritativeBalance);

  if (hasAuthoritative) {
    // Compute running cumulative balance strictly from newest day to oldest day
    // without clamping intermediate or negative values to 0.
    let daysSum = 0;
    groups.forEach((g) => {
      daysSum += g.totalPoints;
    });

    if (groups.length > 0) {
      groups[groups.length - 1].cumulativePointsSoFar = authoritativeBalance;
      for (let i = groups.length - 2; i >= 0; i--) {
        groups[i].cumulativePointsSoFar =
          groups[i + 1].cumulativePointsSoFar - groups[i + 1].totalPoints;
      }
    }

    const opening = authoritativeBalance - daysSum;

    if (opening !== 0) {
      const isPositive = opening > 0;
      const title = isPositive ? 'رصيد سابق' : 'تسوية رصيد';
      const subtitle = isPositive
        ? 'نقاط مكتسبة قبل الفترة المعروضة'
        : 'فرق بين السجل والرصيد الحالي';
      const txType: PointTransaction['type'] = isPositive ? 'admin_bonus' : 'admin_correction';
      const badgeClass = isPositive
        ? 'bg-teal-50 text-teal-800 border-teal-200'
        : 'bg-rose-50 text-rose-800 border-rose-200';

      const carryoverTx: PointTransaction = {
        id: 'tx_opening_balance',
        studentId: groups[0]?.transactions[0]?.studentId || '',
        studentName: groups[0]?.transactions[0]?.studentName || '',
        amount: opening,
        type: txType,
        reason: subtitle,
        date: '0000-00-00',
        createdBy: 'النظام',
        createdByRole: 'admin',
      };

      groups.unshift({
        dateKey: '0000-00-00',
        dayLabel: title,
        arabicDayName: title,
        hijriDate: subtitle,
        fullDisplayDate: `${title} · ${subtitle}`,
        isToday: false,
        isYesterday: false,
        totalPoints: opening,
        positivePoints: isPositive ? opening : 0,
        negativePoints: isPositive ? 0 : opening,
        transactions: [carryoverTx],
        chips: [
          {
            label: title,
            amount: opening,
            type: txType,
            badgeClass,
          },
        ],
        conciseSummary: subtitle,
        teachers: ['النظام'],
        additionalTransactions: [carryoverTx],
        cumulativePointsSoFar: opening,
        isOpeningBalance: true,
      });
    }
  } else {
    // Legacy pure-ledger behavior when authoritativeBalance is not supplied:
    // accumulate oldest -> newest starting from 0.
    let runningCumulative = 0;
    groups.forEach((g) => {
      runningCumulative += g.totalPoints;
      g.cumulativePointsSoFar = Math.max(0, runningCumulative);
    });
  }

  // 2. Sort newest day first for clean timeline display (opening row '0000-00-00' always stays at the bottom)
  groups.sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  return groups;
}
