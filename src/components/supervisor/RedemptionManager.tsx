import React, { useState, useMemo, useRef, useEffect } from 'react';
import { RedemptionRequest } from '../../types';
import { repository } from '../../services/storageService';
import { useToast } from '../../context/ToastContext';
import {
  Check,
  X,
  PackageCheck,
  AlertCircle,
  Calendar,
  Gift,
  ChevronDown,
  Trash2,
  Ban,
  Loader2,
  Package,
} from 'lucide-react';
import { RewardVisual } from '../common/RewardVisual';
import { formatHijriDateTime } from '../../utils/dateUtils';

interface RedemptionManagerProps {
  onUpdate?: () => void;
  supervisorName: string;
}

type RedemptionFilter =
  | 'pending'
  | 'approved'
  | 'ready'
  | 'delivered'
  | 'rejected'
  | 'all';

export const RedemptionManager: React.FC<RedemptionManagerProps> = ({
  onUpdate,
  supervisorName,
}) => {
  const [filter, setFilter] = useState<RedemptionFilter>('pending');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const [selectedReq, setSelectedReq] = useState<RedemptionRequest | null>(null);
  const [deleteConfirmReq, setDeleteConfirmReq] =
    useState<RedemptionRequest | null>(null);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState(
    'نفاد الكوبونات لدى المتجر حالياً'
  );
  const [refundPoints, setRefundPoints] = useState(true);
  const [deleteRefundPoints, setDeleteRefundPoints] = useState(true);
  const [loadingArchive, setLoadingArchive] = useState(false);
  const { showToast } = useToast();

  useEffect(() => {
    void repository.refreshRewards(false);
  }, []);

  const allRequests = repository.getRedemptionRequests();
  const rawRewards = repository.getRewards();
  const rewards = useMemo(() => {
    const demandByReward = new Map<string, number>();
    allRequests.forEach((req) => {
      if (req.status === 'rejected') return;
      demandByReward.set(req.rewardId, (demandByReward.get(req.rewardId) || 0) + 1);
    });

    return [...rawRewards].sort((a, b) => {
      const remA = Math.max(0, Number(a.remainingQuantity) || 0);
      const remB = Math.max(0, Number(b.remainingQuantity) || 0);
      if (remA !== remB) return remA - remB;

      const demandA = demandByReward.get(a.id) || 0;
      const demandB = demandByReward.get(b.id) || 0;
      if (demandA !== demandB) return demandB - demandA;

      const usedA = Math.max(0, (Number(a.totalQuantity) || 0) - remA);
      const usedB = Math.max(0, (Number(b.totalQuantity) || 0) - remB);
      return usedB - usedA;
    });
  }, [rawRewards, allRequests]);

  const stockSummary = useMemo(() => {
    let totalRemaining = 0;
    let outOfStockCount = 0;
    rewards.forEach((r) => {
      const rem = Math.max(0, Number(r.remainingQuantity) || 0);
      totalRemaining += rem;
      if (rem <= 0) outOfStockCount++;
    });
    return { totalRemaining, outOfStockCount };
  }, [rewards]);

  useEffect(() => {
    if (repository.isAllRedemptionsLoaded()) return;
    let active = true;
    setLoadingArchive(true);
    void repository.loadAllRedemptions(false).finally(() => {
      if (active) setLoadingArchive(false);
    });
    return () => {
      active = false;
    };
  }, [allRequests.length]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        moreMenuRef.current &&
        !moreMenuRef.current.contains(e.target as Node)
      ) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [moreMenuOpen]);

  const statusCounts = useMemo(() => {
    const counts = {
      all: allRequests.length,
      pending: 0,
      approved: 0,
      ready: 0,
      delivered: 0,
      rejected: 0,
    };
    allRequests.forEach((r) => {
      if (r.status in counts) {
        counts[r.status]++;
      }
    });
    return counts;
  }, [allRequests]);

  const requests = useMemo(() => {
    if (filter === 'all') return allRequests;
    return allRequests.filter((r) => r.status === filter);
  }, [allRequests, filter]);

  const handleApprove = (req: RedemptionRequest) => {
    const res = repository.updateRedemptionStatus({
      requestId: req.id,
      status: 'approved',
      handledBy: supervisorName,
    });
    if (res.success) {
      showToast(
        `تمت الموافقة وجاري تجهيز طلب ${req.rewardTitle} للطالب ${req.studentName}`,
        'success'
      );
      onUpdate?.();
    }
  };

  const handleMarkReady = (req: RedemptionRequest) => {
    const res = repository.updateRedemptionStatus({
      requestId: req.id,
      status: 'ready',
      handledBy: supervisorName,
    });
    if (res.success) {
      showToast(
        `تم تحديث طلب ${req.rewardTitle} إلى جاهز للاستلام للطالب ${req.studentName}`,
        'success'
      );
      onUpdate?.();
    }
  };

  const handleDeliver = (req: RedemptionRequest) => {
    const res = repository.updateRedemptionStatus({
      requestId: req.id,
      status: 'delivered',
      handledBy: supervisorName,
    });
    if (res.success) {
      showToast(
        `تم تسليم المكافأة (${req.rewardTitle}) للطالب ${req.studentName}`,
        'success'
      );
      onUpdate?.();
    }
  };

  const handleOpenReject = (req: RedemptionRequest) => {
    setSelectedReq(req);
    setRejectReason(
      req.status === 'pending'
        ? 'نفاد الكوبونات لدى المتجر حالياً'
        : 'تم إلغاء الطلب من قبل المشرف العام'
    );
    // Default to refunding points for undelivered requests; let supervisor opt in for already-delivered ones
    setRefundPoints(req.status !== 'delivered' && !req.refunded);
    setRejectModalOpen(true);
  };

  const handleOpenDelete = (req: RedemptionRequest) => {
    const isUndeliveredUnrefunded =
      (req.status === 'pending' ||
        req.status === 'approved' ||
        req.status === 'ready') &&
      !req.refunded;
    setDeleteRefundPoints(isUndeliveredUnrefunded);
    setDeleteConfirmReq(req);
  };

  const handleConfirmReject = () => {
    if (!selectedReq) return;

    const res = repository.updateRedemptionStatus({
      requestId: selectedReq.id,
      status: 'rejected',
      handledBy: supervisorName,
      rejectionReason: rejectReason,
      refundPoints,
    });

    if (res.success) {
      showToast(
        `تم إلغاء الطلب${
          refundPoints
            ? ` وإعادة ${selectedReq.rewardCost} نقطة للسجل`
            : ' بدون إعادة نقاط'
        }`,
        'info'
      );
      setRejectModalOpen(false);
      setSelectedReq(null);
      onUpdate?.();
    }
  };

  const handleConfirmDelete = () => {
    if (!deleteConfirmReq) return;
    const res = repository.deleteRedemptionRequest(
      deleteConfirmReq.id,
      supervisorName,
      deleteRefundPoints
    );
    if (res.success) {
      showToast(res.message, 'info');
      setDeleteConfirmReq(null);
      setDeleteRefundPoints(true);
      onUpdate?.();
    }
  };

  const primaryChips: Array<{ id: RedemptionFilter; label: string; count: number }> = [
    { id: 'pending', label: 'معلقة', count: statusCounts.pending },
    { id: 'approved', label: 'جاري التجهيز', count: statusCounts.approved },
    { id: 'ready', label: 'جاهز للاستلام', count: statusCounts.ready },
    { id: 'delivered', label: 'مسلّمة', count: statusCounts.delivered },
  ];

  const isMoreActive = filter === 'rejected' || filter === 'all';
  const moreLabel =
    filter === 'rejected'
      ? 'مرفوضة'
      : filter === 'all'
      ? 'الكل'
      : 'المزيد';
  const moreActiveCount =
    filter === 'rejected'
      ? statusCounts.rejected
      : filter === 'all'
      ? statusCounts.all
      : statusCounts.rejected;

  const emptyMessageByFilter: Record<RedemptionFilter, string> = {
    pending: 'لا توجد مطالبات معلقة حالياً',
    approved: 'لا توجد مطالبات قيد التجهيز حالياً',
    ready: 'لا توجد مطالبات جاهزة للاستلام حالياً',
    delivered: 'لا توجد مطالبات مسلّمة بعد',
    rejected: 'لا توجد مطالبات مرفوضة',
    all: 'لا توجد مطالبات مسجلة حتى الآن',
  };

  return (
    <div className="space-y-3">
      {/* Status Chips: معلقة · جاري التجهيز · جاهز للاستلام · مسلّمة + المزيد (مرفوضة / الكل) — zero counts hidden */}
      <div className="flex items-center gap-1.5 flex-wrap bg-white p-2 rounded-2xl border border-slate-200/90 shadow-2xs">
        {primaryChips.map((chip) => {
          const active = filter === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilter(chip.id)}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-teal-700 text-white shadow-2xs'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span>{chip.label}</span>
              {chip.count > 0 && (
                <span
                  className={`tabular-nums text-[11px] font-black ${
                    active ? 'text-teal-100' : 'text-slate-500'
                  }`}
                >
                  {chip.count}
                </span>
              )}
            </button>
          );
        })}

        {/* Overflow «المزيد» containing مرفوضة & الكل */}
        <div className="relative" ref={moreMenuRef}>
          <button
            type="button"
            onClick={() => setMoreMenuOpen((prev) => !prev)}
            className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
              isMoreActive
                ? 'bg-teal-700 text-white shadow-2xs'
                : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
            aria-expanded={moreMenuOpen}
            aria-haspopup="menu"
          >
            <span>{moreLabel}</span>
            {moreActiveCount > 0 && (
              <span
                className={`tabular-nums text-[11px] font-black ${
                  isMoreActive ? 'text-teal-100' : 'text-slate-500'
                }`}
              >
                {moreActiveCount}
              </span>
            )}
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {moreMenuOpen && (
            <div
              role="menu"
              className="absolute left-0 mt-1.5 w-44 bg-white rounded-2xl border border-slate-200 shadow-lg py-1.5 px-1.5 text-right z-30 animate-fade-in"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setFilter('rejected');
                  setMoreMenuOpen(false);
                }}
                className={`w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer ${
                  filter === 'rejected'
                    ? 'bg-teal-50 text-teal-900'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>مرفوضة</span>
                {statusCounts.rejected > 0 && (
                  <span className="tabular-nums text-[11px] font-black text-slate-500">
                    {statusCounts.rejected}
                  </span>
                )}
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setFilter('all');
                  setMoreMenuOpen(false);
                }}
                className={`w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer ${
                  filter === 'all'
                    ? 'bg-teal-50 text-teal-900'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>الكل</span>
                {statusCounts.all > 0 && (
                  <span className="tabular-nums text-[11px] font-black text-slate-500">
                    {statusCounts.all}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>
      </div>

      {loadingArchive && (
        <div className="flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-teal-50/70 border border-teal-200/70 text-teal-800 text-xs font-bold">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>جاري تحميل باقي سجل المطالبات...</span>
        </div>
      )}

      {/* Requests List / Clean Single-Line Empty State */}
      {requests.length === 0 ? (
        <div className="bg-white rounded-2xl py-10 px-6 text-center border border-slate-200/90 flex flex-col items-center justify-center gap-2.5 shadow-2xs">
          <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
            <Gift className="w-5 h-5" />
          </div>
          <p className="text-xs sm:text-sm font-bold text-slate-500">
            {emptyMessageByFilter[filter]}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {requests.map((req) => {
            const reward = repository.getRewardById(req.rewardId);
            return (
              <div
                key={req.id}
                className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs flex flex-col gap-3 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <RewardVisual
                      imageUrl={reward?.imageUrl}
                      emoji={req.rewardEmoji}
                      alt={req.rewardTitle}
                      className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl"
                      emojiClassName="text-2xl sm:text-3xl"
                    />
                    <div className="min-w-0">
                      <h4 className="text-sm font-black text-slate-900 truncate">
                        {req.studentName}
                      </h4>
                      <div className="flex items-center gap-1.5 flex-wrap text-xs mt-0.5">
                        <span className="font-black text-teal-800 tabular-nums">
                          {req.rewardCost} نقطة
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-bold text-slate-700 truncate">
                          {req.rewardTitle}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-400 mt-0.5">
                        <span className="truncate">{req.circleName}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 tabular-nums text-slate-500 font-medium">
                          <Calendar className="w-3 h-3 text-slate-400" />
                          <span>
                            {req.requestDate
                              ? formatHijriDateTime(req.requestDate)
                              : 'غير مسجل'}
                          </span>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Direct X Button to Delete from Log */}
                  <button
                    type="button"
                    onClick={() => handleOpenDelete(req)}
                    title="حذف الطلب من السجل"
                    aria-label="حذف الطلب من السجل"
                    className="w-8 h-8 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Action Buttons based on status (cancellation available across all delivery stages) */}
                <div className="flex items-center gap-2 pt-2 border-t border-slate-100 flex-wrap">
                  {req.status === 'pending' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleApprove(req)}
                        className="flex-1 min-h-[44px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                        <span>قبول الطلب</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenReject(req)}
                        className="min-h-[44px] px-4 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>إلغاء الطلب</span>
                      </button>
                    </>
                  )}

                  {req.status === 'approved' && (
                    <div className="flex items-center gap-2 w-full flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleMarkReady(req)}
                        className="flex-1 min-w-[130px] min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <PackageCheck className="w-4 h-4" />
                        <span>جاهز للاستلام</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeliver(req)}
                        className="min-h-[44px] px-3.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                      >
                        <Check className="w-4 h-4" />
                        <span>تم التسليم</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenReject(req)}
                        className="min-h-[44px] px-3.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>إلغاء الطلب</span>
                      </button>
                    </div>
                  )}

                  {req.status === 'ready' && (
                    <div className="flex items-center gap-2 w-full flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleDeliver(req)}
                        className="flex-1 min-w-[160px] min-h-[44px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <PackageCheck className="w-4 h-4" />
                        <span>تأكيد التسليم للطالب</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenReject(req)}
                        className="min-h-[44px] px-4 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>إلغاء الطلب</span>
                      </button>
                    </div>
                  )}

                  {req.status === 'delivered' && (
                    <div className="flex items-center justify-between gap-2 w-full flex-wrap">
                      <div className="text-xs text-slate-500 font-medium">
                        المشرف المسلّم: {req.handledBy || supervisorName}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenReject(req)}
                        className="min-h-[36px] px-3 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>إلغاء الطلب</span>
                      </button>
                    </div>
                  )}

                  {req.status === 'rejected' && (
                    <div className="text-xs text-slate-500 font-medium">
                      سبب الإلغاء / الرفض: {req.rejectionReason || '—'}{' '}
                      {req.refunded && (
                        <span className="text-emerald-700 font-bold">
                          (تمت إعادة النقاط)
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Store Products & Available Stock */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden mt-4">
        <div className="px-3.5 sm:px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200/80 text-teal-700 flex items-center justify-center shrink-0">
              <Package className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-black text-slate-900 leading-tight">
                المنتجات والمخزون المتوفر
              </h3>
              <p className="text-[11px] text-slate-500 font-semibold tabular-nums mt-0.5 flex items-center gap-1.5 flex-wrap">
                <span>{rewards.length} منتج</span>
                <span className="text-slate-300">·</span>
                <span>المتوفر {stockSummary.totalRemaining} قطعة</span>
                {stockSummary.outOfStockCount > 0 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-rose-600 font-bold">
                      {stockSummary.outOfStockCount} نفد
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>
        </div>

        {rewards.length === 0 ? (
          <div className="py-8 px-4 text-center text-xs font-bold text-slate-400">
            لا توجد منتجات مسجلة في المتجر حالياً
          </div>
        ) : (
          <>
            {/* Mobile-First Stacked List (zero horizontal scroll, full product names) */}
            <div className="sm:hidden divide-y divide-slate-100">
              {rewards.map((reward) => {
                const remaining = Math.max(0, Number(reward.remainingQuantity) || 0);
                const total = Math.max(0, Number(reward.totalQuantity) || 0);
                const ratio = total > 0 ? Math.min(100, Math.round((remaining / total) * 100)) : 0;
                const isOutOfStock = remaining <= 0;
                const isLowStock = !isOutOfStock && remaining <= 2;

                const statusLabel = !reward.available
                  ? 'غير متاح'
                  : isOutOfStock
                  ? 'نفد المخزون'
                  : isLowStock
                  ? 'كمية محدودة'
                  : 'متوفر';

                const statusTextClass = !reward.available
                  ? 'text-slate-500'
                  : isOutOfStock
                  ? 'text-rose-600'
                  : isLowStock
                  ? 'text-amber-600'
                  : 'text-emerald-700';

                const barColorClass = !reward.available
                  ? 'bg-slate-300'
                  : isOutOfStock
                  ? 'bg-rose-400'
                  : isLowStock
                  ? 'bg-amber-500'
                  : 'bg-teal-600';

                return (
                  <div key={reward.id} className="px-3.5 py-3 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <RewardVisual
                          imageUrl={reward.imageUrl}
                          emoji={reward.emoji}
                          alt={reward.title}
                          className="w-11 h-11 rounded-xl shrink-0"
                          emojiClassName="text-xl"
                        />
                        <div className="min-w-0 flex-1">
                          <h4 className="text-[13px] font-black text-slate-900 leading-snug line-clamp-2">
                            {reward.title}
                          </h4>
                          <div className="flex items-center gap-1.5 flex-wrap text-[11px] mt-0.5 tabular-nums">
                            <span className="font-bold text-teal-800">
                              {reward.costPoints} نقطة
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className={`font-extrabold ${statusTextClass}`}>
                              {statusLabel}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-left shrink-0 pl-0.5 tabular-nums">
                        <div className="leading-none">
                          <span
                            className={`text-base font-black ${
                              isOutOfStock
                                ? 'text-rose-600'
                                : isLowStock
                                ? 'text-amber-600'
                                : 'text-slate-900'
                            }`}
                          >
                            {remaining}
                          </span>
                          <span className="text-[11px] font-bold text-slate-400">
                            {' '}
                            / {total}
                          </span>
                        </div>
                        <span className="block text-[10px] font-semibold text-slate-400 mt-0.5">
                          متبقي
                        </span>
                      </div>
                    </div>

                    {/* Subtle visual stock bar */}
                    <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${barColorClass}`}
                        style={{ width: `${ratio}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop & Tablet Table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-right text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-extrabold text-slate-500">
                    <th className="py-2.5 px-4">المنتج</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">النقاط</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">المتوفر</th>
                    <th className="py-2.5 px-4 text-center whitespace-nowrap">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rewards.map((reward) => {
                    const remaining = Math.max(0, Number(reward.remainingQuantity) || 0);
                    const total = Math.max(0, Number(reward.totalQuantity) || 0);
                    const isOutOfStock = remaining <= 0;
                    const isLowStock = !isOutOfStock && remaining <= 2;

                    return (
                      <tr
                        key={reward.id}
                        className="hover:bg-slate-50/60 transition-colors"
                      >
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <RewardVisual
                              imageUrl={reward.imageUrl}
                              emoji={reward.emoji}
                              alt={reward.title}
                              className="w-9 h-9 rounded-xl shrink-0"
                              emojiClassName="text-lg"
                            />
                            <span className="font-extrabold text-slate-800 truncate">
                              {reward.title}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap font-bold text-teal-800 tabular-nums">
                          {reward.costPoints} نقطة
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap tabular-nums">
                          <span
                            className={`font-black ${
                              isOutOfStock
                                ? 'text-rose-600'
                                : isLowStock
                                ? 'text-amber-600'
                                : 'text-slate-800'
                            }`}
                          >
                            {remaining}
                          </span>
                          <span className="text-slate-400 font-semibold text-[11px]">
                            {' '}
                            / {total}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-center whitespace-nowrap">
                          {!reward.available ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-extrabold bg-slate-100 text-slate-600">
                              غير متاح
                            </span>
                          ) : isOutOfStock ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200/70">
                              نفد المخزون
                            </span>
                          ) : isLowStock ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-extrabold bg-amber-50 text-amber-700 border border-amber-200/70">
                              كمية محدودة
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                              متوفر
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Reject with Refund points Modal */}
      {selectedReq && rejectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden text-right p-5 animate-scale-up space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 text-rose-600" />
              <span>إلغاء طلب المكافأة</span>
            </h3>

            <p className="text-xs text-slate-600">
              أنت على وشك إلغاء طلب {selectedReq.rewardTitle} للطالب{' '}
              {selectedReq.studentName}.
            </p>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                سبب الإلغاء / الرفض
              </label>
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-hidden focus:border-rose-500"
              />
            </div>

            {!selectedReq.refunded && (
              <label className="flex items-start gap-2 p-3 bg-teal-50 border border-teal-200 rounded-xl cursor-pointer">
                <input
                  type="checkbox"
                  checked={refundPoints}
                  onChange={(e) => setRefundPoints(e.target.checked)}
                  className="w-4 h-4 accent-teal-700 rounded-sm mt-0.5 shrink-0"
                />
                <div>
                  <div className="text-xs font-bold text-teal-900">
                    إعادة النقاط ({selectedReq.rewardCost} نقطة) للسجل
                  </div>
                  <div className="text-[11px] text-teal-800/80 mt-0.5 leading-relaxed">
                    {selectedReq.status === 'delivered'
                      ? 'فعّل هذا الخيار فقط إذا لم يستلم الطالب المكافأة فعلياً وتريد إعادة النقاط لرصيده.'
                      : 'تعكس عملية الخصم الأصلية فقط ليعود الطالب لرصيده الفعلي بدون أي زيادة إضافية.'}
                  </div>
                </div>
              </label>
            )}

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={handleConfirmReject}
                className="w-full min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer"
              >
                تأكيد إلغاء الطلب
              </button>
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="w-full min-h-[40px] rounded-xl border border-slate-200 text-slate-600 font-medium text-xs hover:bg-slate-50 cursor-pointer"
              >
                تراجع
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmReq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden text-right p-5 animate-scale-up space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <Trash2 className="w-4 h-4 text-rose-600" />
              <span>حذف المطالبة من السجل</span>
            </h3>

            <p className="text-xs text-slate-600 leading-relaxed">
              هل أنت متأكد من حذف مطالبة ({deleteConfirmReq.rewardTitle}) للطالب (
              {deleteConfirmReq.studentName}) نهائياً؟
            </p>

            {(deleteConfirmReq.status === 'pending' ||
              deleteConfirmReq.status === 'approved' ||
              deleteConfirmReq.status === 'ready') &&
              !deleteConfirmReq.refunded && (
                <label className="flex items-start gap-2 p-3 bg-teal-50 border border-teal-200 rounded-xl cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteRefundPoints}
                    onChange={(e) => setDeleteRefundPoints(e.target.checked)}
                    className="w-4 h-4 accent-teal-700 rounded-sm mt-0.5 shrink-0"
                  />
                  <div>
                    <div className="text-xs font-bold text-teal-900">
                      إعادة النقاط ({deleteConfirmReq.rewardCost} نقطة) للسجل
                    </div>
                    <div className="text-[11px] text-teal-800/80 mt-0.5 leading-relaxed">
                      تعكس عملية الخصم الأصلية في السجل ليعود الطالب لرصيده الفعلي فقط (يمكنك إلغاء التحديد لحذف الطلب دون إضافة نقاط).
                    </div>
                  </div>
                </label>
              )}

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="w-full min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer"
              >
                نعم، حذف
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeleteConfirmReq(null);
                  setDeleteRefundPoints(true);
                }}
                className="w-full min-h-[40px] rounded-xl border border-slate-200 text-slate-600 font-medium text-xs hover:bg-slate-50 cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
