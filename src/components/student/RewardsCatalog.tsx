import React, { useState, useEffect } from 'react';
import { RedemptionRequest, Reward, Student } from '../../types';
import { repository } from '../../services/storageService';
import { ConfirmationModal } from '../common/ConfirmationModal';
import { RewardVisual } from '../common/RewardVisual';
import { RedemptionStatusTracker } from './RedemptionStatusTracker';
import { useToast } from '../../context/ToastContext';
import { ShoppingBag, ChevronDown, ChevronUp } from 'lucide-react';

interface RewardsCatalogProps {
  student: Student;
  onRedeemSuccess?: () => void;
}

const getDismissedStorageKey = (studentId: string) =>
  `dismissed_redemption_trackers_${studentId}`;

const loadDismissedIds = (studentId: string): string[] => {
  try {
    const raw = localStorage.getItem(getDismissedStorageKey(studentId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
};

export const RewardsCatalog: React.FC<RewardsCatalogProps> = ({ student, onRedeemSuccess }) => {
  const [selectedReward, setSelectedReward] = useState<Reward | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isRedeeming, setIsRedeeming] = useState(false);
  const [showAllRedemptions, setShowAllRedemptions] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => loadDismissedIds(student.id));
  const { showToast } = useToast();

  useEffect(() => {
    setDismissedIds(loadDismissedIds(student.id));
  }, [student.id]);

  useEffect(() => {
    void repository.refreshRewards(false);
    void repository.refreshStudentRedemptions(false);
  }, []);

  // Read live values on render (parent StudentView subscribes to repository updates)
  const rewards = repository.getRewards();
  const studentRedemptions = repository.getRedemptionRequests({ studentId: student.id });

  const sortedRedemptions = [...studentRedemptions].sort((a, b) => {
    const timeA = new Date(a.updatedDate || a.requestDate || 0).getTime();
    const timeB = new Date(b.updatedDate || b.requestDate || 0).getTime();
    return timeB - timeA;
  });

  const dismissedSet = new Set(dismissedIds);
  const trackerRedemptions = sortedRedemptions.filter(
    (r) => !(dismissedSet.has(r.id) && (r.status === 'delivered' || r.status === 'rejected'))
  );

  const activeRedemptions = trackerRedemptions.filter(
    (r) => r.status === 'pending' || r.status === 'approved' || r.status === 'ready'
  );
  const completedOrRejectedRedemptions = trackerRedemptions.filter(
    (r) => r.status === 'delivered' || r.status === 'rejected'
  );

  // Show all active requests + latest completed/rejected request if no active ones (or when expanded)
  const visibleRedemptions = showAllRedemptions
    ? trackerRedemptions
    : activeRedemptions.length > 0
    ? activeRedemptions
    : trackerRedemptions.slice(0, 1);

  const hiddenCount = trackerRedemptions.length - visibleRedemptions.length;

  const handleDismissTracker = (req: RedemptionRequest) => {
    if (req.status !== 'delivered' && req.status !== 'rejected') return;
    setDismissedIds((prev) => {
      if (prev.includes(req.id)) return prev;
      const next = [...prev, req.id];
      try {
        localStorage.setItem(getDismissedStorageKey(student.id), JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
    showToast('تم إغلاق النافذة مع الاحتفاظ بالطلب في سجل المتجر.', 'info');
  };

  const handleOpenRedeem = (reward: Reward) => {
    if (isRedeeming) return;
    if (reward.remainingQuantity <= 0) {
      showToast('عذراً، نفدت كمية هذه المكافأة حالياً.', 'error');
      return;
    }
    if (student.currentPoints < reward.costPoints) {
      showToast(
        `عفواً، رصيدك (${student.currentPoints} نقطة) لا يكفي لاسترداد هذه المكافأة (${reward.costPoints} نقطة).`,
        'error'
      );
      return;
    }
    setSelectedReward(reward);
    setIsModalOpen(true);
  };

  const handleConfirmRedeem = async () => {
    if (!selectedReward || isRedeeming) return;
    setIsRedeeming(true);
    try {
      const result = await repository.createRedemptionRequest(student.id, selectedReward.id);

      if (result.success) {
        showToast(result.message, 'success');
        setIsModalOpen(false);
        setSelectedReward(null);
        if (onRedeemSuccess) onRedeemSuccess();
      } else {
        showToast(result.message, 'error');
        setIsModalOpen(false);
        setSelectedReward(null);
      }
    } finally {
      setIsRedeeming(false);
    }
  };

  const availableRewards = rewards.filter((r) => r.available);

  return (
    <div className="space-y-6">
      {/* Redeemed Reward Status Tracking Section */}
      {trackerRedemptions.length > 0 && (
        <section aria-label="حالة طلبات المتجر" className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">متابعة حالة طلبات المتجر</h3>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {activeRedemptions.length > 0
                  ? `${activeRedemptions.length} ${
                      activeRedemptions.length === 1 ? 'طلب قيد المتابعة' : 'طلبات قيد المتابعة'
                    }`
                  : `إجمالي الطلبات: ${trackerRedemptions.length}`}
              </p>
            </div>

            {(hiddenCount > 0 || (showAllRedemptions && trackerRedemptions.length > 1 && completedOrRejectedRedemptions.length > 0)) && (
              <button
                type="button"
                onClick={() => setShowAllRedemptions((prev) => !prev)}
                className="min-h-[40px] px-3 rounded-xl text-xs font-bold text-teal-800 hover:bg-teal-50 border border-slate-200 bg-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>
                  {showAllRedemptions
                    ? 'إخفاء الطلبات السابقة'
                    : `عرض جميع الطلبات (${trackerRedemptions.length})`}
                </span>
                {showAllRedemptions ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
            )}
          </div>

          <div className="space-y-3">
            {visibleRedemptions.map((req) => (
              <RedemptionStatusTracker
                key={req.id}
                request={req}
                onDismiss={
                  req.status === 'delivered' || req.status === 'rejected'
                    ? handleDismissTracker
                    : undefined
                }
              />
            ))}
          </div>
        </section>
      )}

      {/* Rewards Grid */}
      <section aria-label="المتجر" className="space-y-3">
        {trackerRedemptions.length > 0 && (
          <div className="px-1">
            <h3 className="text-sm font-extrabold text-slate-900">المعروض في المتجر</h3>
          </div>
        )}

        {availableRewards.length === 0 ? (
          <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-xs text-center">
            <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center text-2xl mx-auto mb-3">
              🎁
            </div>
            <h4 className="text-sm font-extrabold text-slate-800 mb-1">لا توجد مكافآت معروضة حالياً</h4>
            <p className="text-xs text-slate-500 font-medium">
              سيتم إضافة مكافآت وجوائز تحفيزية مميزة قريباً بإذن الله!
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {availableRewards.map((reward) => {
              const isOutOfStock = reward.remainingQuantity <= 0;
              const isLowStock = !isOutOfStock && reward.remainingQuantity <= 2;
              const canAfford = !isOutOfStock && student.currentPoints >= reward.costPoints;

              return (
                <div
                  key={reward.id}
                  className={`bg-white rounded-2xl p-4 border transition-all flex flex-col justify-between ${
                    canAfford
                      ? 'border-slate-200 shadow-sm hover:shadow-md hover:border-teal-300'
                      : 'border-slate-200/60 opacity-80'
                  }`}
                >
                  <div>
                    {/* Centered Large Reward Showcase & Points Cost */}
                    <div className="flex flex-col items-center text-center mb-3">
                      <RewardVisual
                        imageUrl={reward.imageUrl}
                        emoji={reward.emoji}
                        alt={reward.title}
                        className="w-44 h-44 sm:w-48 sm:h-48 rounded-2xl shadow-sm"
                        emojiClassName="text-6xl"
                      />
                      <div className="mt-2.5 flex items-baseline justify-center gap-1 tabular-nums">
                        <span className="text-lg font-black text-teal-900">
                          {reward.costPoints}
                        </span>
                        <span className="text-xs font-bold text-slate-500">نقطة</span>
                      </div>
                      <h4 className="text-sm font-extrabold text-slate-900 mt-1.5">
                        {reward.title}
                      </h4>
                      {reward.description && (
                        <p className="text-xs text-slate-500 leading-relaxed mt-1 line-clamp-2">
                          {reward.description}
                        </p>
                      )}

                      {/* Remaining stock indicator (never reveals total quantity) */}
                      {!isOutOfStock && (
                        <div className="mt-2.5 w-full flex justify-center">
                          {isLowStock ? (
                            <div className="w-full rounded-xl bg-red-50 border border-red-200 px-2.5 py-1.5 text-center">
                              <p className="text-xs font-black text-red-600 tabular-nums leading-snug">
                                🔥 متبقي {reward.remainingQuantity} — أسرع قبل نفاد الكمية!
                              </p>
                            </div>
                          ) : (
                            <span className="inline-flex items-center justify-center rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1 text-[11px] font-bold text-slate-600 tabular-nums">
                              متبقي {reward.remainingQuantity}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Points deficit notice if not enough points */}
                    {!isOutOfStock && !canAfford && (
                      <div className="flex items-center justify-center text-[11px] mb-3 pt-2 border-t border-slate-100">
                        <span className="text-amber-700 font-semibold">
                          ينقصك {reward.costPoints - student.currentPoints} نقطة
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Action Button */}
                  <button
                    type="button"
                    onClick={() => handleOpenRedeem(reward)}
                    disabled={!canAfford || isRedeeming}
                    className={`w-full min-h-[44px] rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-1.5 shadow-xs ${
                      canAfford
                        ? 'bg-teal-700 hover:bg-teal-800 text-white active:scale-[0.98] cursor-pointer disabled:opacity-60'
                        : 'bg-slate-100 text-slate-400 cursor-not-allowed border border-slate-200'
                    }`}
                  >
                    {isOutOfStock ? (
                      <span>نفدت الكمية</span>
                    ) : canAfford ? (
                      <>
                        <ShoppingBag className="w-4 h-4" />
                        <span>استرداد المكافأة</span>
                      </>
                    ) : (
                      <span>نقاطك غير كافية</span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Confirmation Modal */}
      {selectedReward && (
        <ConfirmationModal
          isOpen={isModalOpen}
          onClose={() => {
            if (!isRedeeming) setIsModalOpen(false);
          }}
          onConfirm={handleConfirmRedeem}
          title="🎁 استرداد المكافأة"
          message={`هل أنت متأكد من استرداد ${selectedReward.title}؟\nسيتم خصم ${selectedReward.costPoints} نقطة من رصيدك الحالي (${student.currentPoints} نقطة) فوراً، ولا تُسترجع إلا إذا ألغى المشرف الطلب.`}
          confirmText="تأكيد الاسترداد"
          cancelText="إلغاء"
          type="reward"
          loading={isRedeeming}
          iconEmoji={selectedReward.emoji}
          imageUrl={selectedReward.imageUrl}
        />
      )}
    </div>
  );
};
