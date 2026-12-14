import React, { useState, useEffect, useRef } from 'react';
import { Reward, User } from '../../types';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import { useToast } from '../../context/ToastContext';
import { ConfirmationModal } from '../common/ConfirmationModal';
import { RewardVisual } from '../common/RewardVisual';
import { prepareRewardImage } from '../../utils/rewardImage';
import { Plus, Edit2, Trash2, Power, X, ImagePlus, Upload, Loader2 } from 'lucide-react';

interface RewardsManagementProps {
  adminUser: User;
  onUpdate: () => void;
}

export const RewardsManagement: React.FC<RewardsManagementProps> = ({ adminUser, onUpdate }) => {
  const [rewards, setRewards] = useState<Reward[]>(() => repository.getRewards());
  const [editingReward, setEditingReward] = useState<Reward | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<Reward | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const unsub = subscribeToDataChanges(() => {
      setRewards(repository.getRewards());
    });
    void repository.refreshRewards(false);
    return unsub;
  }, []);

  // Form states
  const [draftRewardId, setDraftRewardId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [costPoints, setCostPoints] = useState(100);
  const [emoji, setEmoji] = useState('🎁');
  const [imageUrl, setImageUrl] = useState('');
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [showFallbackEmoji, setShowFallbackEmoji] = useState(false);
  const [totalQuantity, setTotalQuantity] = useState(50);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const { showToast } = useToast();

  const handleOpenAdd = () => {
    setDraftRewardId(`reward_${Date.now().toString(36)}`);
    setTitle('');
    setDescription('');
    setCostPoints(100);
    setEmoji('🎁');
    setImageUrl('');
    setShowFallbackEmoji(false);
    setTotalQuantity(50);
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (r: Reward) => {
    setEditingReward(r);
    setDraftRewardId(r.id);
    setTitle(r.title || '');
    setDescription(r.description || '');
    setCostPoints(Number.isFinite(Number(r.costPoints)) ? Number(r.costPoints) : 0);
    setEmoji(r.emoji || '🎁');
    setImageUrl(r.imageUrl || '');
    setShowFallbackEmoji(false);
    const safeTotal = Number.isFinite(Number(r.totalQuantity))
      ? Number(r.totalQuantity)
      : Number.isFinite(Number(r.remainingQuantity))
      ? Number(r.remainingQuantity)
      : 1;
    setTotalQuantity(safeTotal);
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsProcessingImage(true);
    try {
      const targetId = editingReward?.id || draftRewardId || `reward_${Date.now().toString(36)}`;
      const result = await prepareRewardImage(file, targetId);
      setImageUrl(result.imageUrl);
      setShowFallbackEmoji(false);
    } catch (err: any) {
      showToast(err?.message || 'تعذر تجهيز الصورة المختارة', 'error');
    } finally {
      setIsProcessingImage(false);
    }
  };

  const handleSaveReward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || isProcessingImage) return;
    if (!title.trim()) {
      showToast('الرجاء إدخال اسم المكافأة', 'error');
      return;
    }

    const safeTotal = Math.max(1, Number.isFinite(totalQuantity) ? totalQuantity : 1);
    const safeCost = Math.max(0, Number.isFinite(costPoints) ? costPoints : 0);
    const cleanImageUrl = imageUrl.trim() || undefined;

    setIsSaving(true);
    try {
      if (editingReward) {
        const existingRemaining = Number.isFinite(Number(editingReward.remainingQuantity))
          ? Number(editingReward.remainingQuantity)
          : safeTotal;
        const updated: Reward = {
          ...editingReward,
          title: title.trim(),
          description: description.trim(),
          costPoints: safeCost,
          emoji: emoji.trim() || '🎁',
          imageUrl: cleanImageUrl,
          totalQuantity: safeTotal,
          remainingQuantity: Math.min(existingRemaining, safeTotal),
        };
        const res = await repository.saveRewardAsync(updated, adminUser);
        if (res.success) {
          showToast(res.message, 'success');
          setEditingReward(null);
          setRewards(repository.getRewards());
          onUpdate();
        } else {
          showToast(res.message, 'error');
        }
      } else {
        const newReward: Reward = {
          id: draftRewardId || `reward_${Date.now().toString(36)}`,
          title: title.trim(),
          description: description.trim(),
          costPoints: safeCost,
          emoji: emoji.trim() || '🎁',
          imageUrl: cleanImageUrl,
          totalQuantity: safeTotal,
          remainingQuantity: safeTotal,
          available: true,
        };
        const res = await repository.saveRewardAsync(newReward, adminUser);
        if (res.success) {
          showToast(res.message, 'success');
          setIsAddModalOpen(false);
          setRewards(repository.getRewards());
          onUpdate();
        } else {
          showToast(res.message, 'error');
        }
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleAvailable = (r: Reward) => {
    repository.toggleRewardAvailable(r.id, adminUser);
    showToast(r.available ? `تم تعطيل استرداد ${r.title}` : `تم تفعيل استرداد ${r.title}`, 'info');
    setRewards(repository.getRewards());
    onUpdate();
  };

  const handleConfirmDelete = () => {
    if (!deleteCandidate) return;
    repository.deleteReward(deleteCandidate.id, adminUser);
    showToast('تم حذف المكافأة', 'info');
    setDeleteCandidate(null);
    setRewards(repository.getRewards());
    onUpdate();
  };

  return (
    <div className="space-y-3">
      {/* Top action row */}
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-extrabold text-slate-800">عناصر المتجر</h3>
        <button
          onClick={handleOpenAdd}
          className="min-h-[40px] px-3.5 rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة مكافأة جديدة</span>
        </button>
      </div>

      {/* Rewards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {rewards.map((reward) => (
          <div
            key={reward.id}
            className={`bg-white rounded-2xl p-4 border transition-all flex flex-col justify-between shadow-xs ${
              reward.available ? 'border-slate-200' : 'border-slate-200 bg-slate-50/70 opacity-60'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2 text-[11px] pb-2.5 mb-3 border-b border-slate-100 tabular-nums">
                <span className="text-slate-500 font-semibold">
                  المتبقي: {reward.remainingQuantity} / {reward.totalQuantity}
                </span>
                <span
                  className={`font-extrabold ${
                    reward.available ? 'text-teal-700' : 'text-slate-500'
                  }`}
                >
                  {reward.available ? 'متاح للاسترداد' : 'معطل'}
                </span>
              </div>

              <div className="flex flex-col items-center text-center mb-3">
                <RewardVisual
                  imageUrl={reward.imageUrl}
                  emoji={reward.emoji}
                  alt={reward.title}
                  className="w-40 h-40 sm:w-44 sm:h-44 rounded-2xl shadow-sm"
                  emojiClassName="text-6xl"
                />
                <div className="mt-2.5 flex items-baseline justify-center gap-1 tabular-nums">
                  <span className="text-base font-black text-teal-800">{reward.costPoints}</span>
                  <span className="text-xs font-bold text-slate-500">نقطة</span>
                </div>
                <h4 className="text-sm font-extrabold text-slate-900 mt-1.5 leading-snug break-words">
                  {reward.title}
                </h4>
                {reward.description && (
                  <p className="text-xs text-slate-500 leading-relaxed mt-1 line-clamp-2">
                    {reward.description}
                  </p>
                )}
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
              <button
                onClick={() => handleToggleAvailable(reward)}
                className={`text-xs font-bold px-3 py-1.5 rounded-lg border min-h-[36px] flex items-center gap-1 cursor-pointer ${
                  reward.available
                    ? 'border-amber-300 text-amber-800 bg-amber-50 hover:bg-amber-100'
                    : 'border-teal-300 text-teal-800 bg-teal-50 hover:bg-teal-100'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                <span>{reward.available ? 'تعطيل الاسترداد' : 'تفعيل'}</span>
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => handleOpenEdit(reward)}
                  className="px-2.5 py-1.5 text-indigo-700 hover:text-indigo-900 bg-indigo-50/70 hover:bg-indigo-100 border border-indigo-100 rounded-lg min-h-[34px] flex items-center gap-1 text-xs font-bold cursor-pointer transition-colors"
                  title="تعديل المكافأة"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>تعديل</span>
                </button>
                <button
                  onClick={() => setDeleteCandidate(reward)}
                  className="px-2.5 py-1.5 text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg min-h-[34px] flex items-center gap-1 text-xs font-bold cursor-pointer transition-colors"
                  title="حذف المكافأة"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف</span>
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Add / Edit Reward Modal */}
      {(isAddModalOpen || editingReward) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden text-right p-5 animate-scale-up max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
              <h3 className="text-sm font-extrabold text-slate-900">
                {editingReward ? 'تعديل المكافأة' : 'إضافة مكافأة جديدة'}
              </h3>
              <button
                onClick={() => {
                  setIsAddModalOpen(false);
                  setEditingReward(null);
                }}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveReward} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">اسم المكافأة</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="مثال: كوبون شاورما"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>

              {/* Reward Image Picker from Device */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">صورة المكافأة</label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleImageFileChange}
                  className="hidden"
                />

                {imageUrl ? (
                  <div className="flex flex-col items-center gap-3 p-3 rounded-2xl border border-slate-200 bg-slate-50/70">
                    <RewardVisual
                      imageUrl={imageUrl}
                      emoji={emoji}
                      alt={title || 'صورة المكافأة'}
                      className="w-32 h-32 rounded-2xl shadow-sm"
                      emojiClassName="text-5xl"
                    />
                    <div className="w-full grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isProcessingImage}
                        onClick={() => fileInputRef.current?.click()}
                        className="min-h-[40px] px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
                      >
                        {isProcessingImage ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        <span>{isProcessingImage ? 'جاري التجهيز...' : 'تغيير الصورة'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isProcessingImage}
                        onClick={() => setImageUrl('')}
                        className="min-h-[40px] px-3 rounded-xl text-rose-600 bg-white hover:bg-rose-50 border border-rose-200 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>إزالة الصورة</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={isProcessingImage}
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full min-h-[92px] px-4 py-3 rounded-2xl border-2 border-dashed border-slate-300 hover:border-teal-600 bg-slate-50/70 hover:bg-teal-50/40 flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {isProcessingImage ? (
                        <>
                          <Loader2 className="w-6 h-6 text-teal-700 animate-spin" />
                          <span className="text-xs font-bold text-teal-800">جاري تجهيز الصورة...</span>
                        </>
                      ) : (
                        <>
                          <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-teal-700 flex items-center justify-center shadow-2xs">
                            <ImagePlus className="w-5 h-5" />
                          </div>
                          <span className="text-xs font-extrabold text-slate-800">
                            اختيار صورة من الجهاز
                          </span>
                          <span className="text-[11px] text-slate-500">
                            PNG أو JPG أو WebP · يتم ضغطها تلقائياً
                          </span>
                        </>
                      )}
                    </button>

                    <div className="flex items-center justify-between px-1">
                      <button
                        type="button"
                        onClick={() => setShowFallbackEmoji((prev) => !prev)}
                        className="text-[11px] font-bold text-slate-500 hover:text-slate-700 cursor-pointer"
                      >
                        {showFallbackEmoji
                          ? 'إخفاء الرمز الاحتياطي'
                          : `رمز احتياطي عند عدم وجود صورة (${emoji || '🎁'})`}
                      </button>
                    </div>

                    {showFallbackEmoji && (
                      <div className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200">
                        <input
                          type="text"
                          value={emoji}
                          onChange={(e) => setEmoji(e.target.value)}
                          className="w-12 px-2 py-1.5 text-base text-center rounded-lg border border-slate-200 bg-white"
                        />
                        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                          {['🎁', '🌯', '🍦', '📖', '🛍️', '⚽', '🎢', '🍔', '⭐'].map((em) => (
                            <button
                              type="button"
                              key={em}
                              onClick={() => setEmoji(em)}
                              className={`w-8 h-8 rounded-lg border flex items-center justify-center text-base shrink-0 cursor-pointer ${
                                emoji === em
                                  ? 'border-teal-600 bg-teal-50'
                                  : 'border-slate-200 bg-white hover:bg-slate-100'
                              }`}
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">السعر بالنقاط</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={costPoints}
                    onChange={(e) => setCostPoints(parseInt(e.target.value) || 0)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الكمية الإجمالية</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={totalQuantity}
                    onChange={(e) => setTotalQuantity(parseInt(e.target.value) || 0)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">وصف المكافأة والشروط</label>
                <textarea
                  rows={3}
                  maxLength={3000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="وصف موجز للمكافأة ومكان استبدالها..."
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSaving || isProcessingImage}
                  className="w-full min-h-[44px] rounded-xl bg-indigo-900 hover:bg-indigo-950 disabled:opacity-60 text-white font-bold text-xs shadow-md cursor-pointer"
                >
                  {isSaving
                    ? 'جاري الحفظ...'
                    : editingReward
                    ? 'حفظ تعديلات المكافأة'
                    : 'إضافة المكافأة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      {deleteCandidate && (
        <ConfirmationModal
          isOpen={!!deleteCandidate}
          onClose={() => setDeleteCandidate(null)}
          onConfirm={handleConfirmDelete}
          title="حذف المكافأة"
          message={`هل أنت متأكد من حذف مكافأة (${deleteCandidate.title})؟`}
          confirmText="حذف"
          cancelText="إلغاء"
          type="danger"
        />
      )}
    </div>
  );
};
