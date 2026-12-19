import React, { useState, useRef, useEffect } from 'react';
import { Reward, User } from '../../types';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import { useToast } from '../../context/ToastContext';
import { ConfirmationModal } from '../common/ConfirmationModal';
import { RewardVisual } from '../common/RewardVisual';
import {
  Gift,
  Plus,
  Edit2,
  Trash2,
  X,
  Upload,
  Image as ImageIcon,
  MoreVertical,
  Search,
} from 'lucide-react';

interface RewardsManagementProps {
  adminUser: User;
  onUpdate: () => void;
}

const EMOJI_PRESETS = ['🎮', '📱', '🎁', '⚽', '🎧', '⌚', '🚲', '📖', '💵', '🏆', '🍫', '🎒'];

function compressImageToDataUrl(file: File, maxDim = 420, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('تعذر معالجة الصورة في المتصفح'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error('الملف المحدد ليس صورة صالحة'));
      img.src = reader.result as string;
    };
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
    reader.readAsDataURL(file);
  });
}

export const RewardsManagement: React.FC<RewardsManagementProps> = ({ adminUser, onUpdate }) => {
  const [rewards, setRewards] = useState<Reward[]>(() => repository.getRewards());
  const [search, setSearch] = useState('');
  const [editingReward, setEditingReward] = useState<Reward | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Reward | null>(null);

  // Per-card / per-row ⋮ overflow menu
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const openMenuRef = useRef<HTMLDivElement>(null);

  const filteredRewards = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rewards;
    return rewards.filter((r) => {
      const hay = `${r.title} ${r.category || ''} ${r.description || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [rewards, search]);

  useEffect(() => {
    return subscribeToDataChanges(() => {
      setRewards(repository.getRewards());
    });
  }, []);

  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = (e: MouseEvent) => {
      if (openMenuRef.current && !openMenuRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [openMenuId]);

  // Form states
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [pointsCost, setPointsCost] = useState(100);
  const [category, setCategory] = useState('جوائز تقنية');
  const [imageEmoji, setImageEmoji] = useState('🎁');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [totalQuantity, setTotalQuantity] = useState(10);
  const [remainingQuantity, setRemainingQuantity] = useState(10);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { showToast } = useToast();

  const handleOpenAdd = () => {
    setTitle('');
    setDescription('');
    setPointsCost(150);
    setCategory('جوائز تقنية');
    setImageEmoji('🎁');
    setImageUrl('');
    setTotalQuantity(10);
    setRemainingQuantity(10);
    setEditingReward(null);
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (r: Reward) => {
    setTitle(r.title);
    setDescription(r.description);
    setPointsCost(r.costPoints);
    setCategory(r.category || 'عام');
    setImageEmoji(r.emoji);
    setImageUrl(r.imageUrl || '');
    setTotalQuantity(r.totalQuantity);
    setRemainingQuantity(r.remainingQuantity);
    setEditingReward(r);
    setIsAddModalOpen(false);
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('الرجاء اختيار ملف صورة (JPG, PNG, WEBP)', 'error');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      showToast('حجم الصورة كبير جداً (الحد الأقصى 6 ميجابايت)', 'error');
      return;
    }
    setIsUploadingImage(true);
    try {
      const compressed = await compressImageToDataUrl(file, 420, 0.78);
      if (compressed.length > 260_000) {
        const smaller = await compressImageToDataUrl(file, 300, 0.65);
        setImageUrl(smaller);
      } else {
        setImageUrl(compressed);
      }
      showToast('تم تجهيز صورة المنتج بنجاح', 'success');
    } catch (err: any) {
      showToast(err?.message || 'تعذر معالجة الصورة', 'error');
    } finally {
      setIsUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || pointsCost <= 0) {
      showToast('الرجاء إدخال عنوان صحيح وسعر نقاط أكبر من صفر', 'error');
      return;
    }

    const cleanImageUrl = imageUrl.trim() || undefined;

    if (editingReward) {
      const updated: Reward = {
        ...editingReward,
        title: title.trim(),
        description: description.trim(),
        costPoints: Number(pointsCost),
        category: category.trim() || 'عام',
        emoji: imageEmoji,
        imageUrl: cleanImageUrl,
        totalQuantity: Number(totalQuantity),
        remainingQuantity: Math.min(Number(remainingQuantity), Number(totalQuantity)),
      };
      repository.saveReward(updated, adminUser);
      showToast('تم تحديث بيانات المنتج بنجاح', 'success');
      setEditingReward(null);
    } else {
      const newReward: Reward = {
        id: `rew_${Date.now()}`,
        title: title.trim(),
        description: description.trim(),
        costPoints: Number(pointsCost),
        category: category.trim() || 'عام',
        emoji: imageEmoji,
        imageUrl: cleanImageUrl,
        totalQuantity: Number(totalQuantity),
        remainingQuantity: Number(totalQuantity),
        available: true,
      };
      repository.saveReward(newReward, adminUser);
      showToast('تم إضافة المنتج الجديد للمتجر بنجاح', 'success');
      setIsAddModalOpen(false);
    }

    setRewards(repository.getRewards());
    onUpdate();
  };

  const handleToggleAvailable = (r: Reward) => {
    const updated: Reward = { ...r, available: !r.available };
    repository.saveReward(updated, adminUser);
    showToast(updated.available ? 'تم تفعيل المنتج في المتجر' : 'تم تعطيل المنتج في المتجر', 'info');
    setRewards(repository.getRewards());
    onUpdate();
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    repository.deleteReward(deleteTarget.id, adminUser);
    showToast(`تم حذف المنتج "${deleteTarget.title}"`, 'info');
    setDeleteTarget(null);
    setRewards(repository.getRewards());
    onUpdate();
  };

  return (
    <div className="space-y-3.5">
      {/* Header Row + Simple Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-extrabold text-slate-900">منتجات المتجر</h2>
            <span className="text-xs font-bold text-slate-500 tabular-nums">
              ({filteredRewards.length})
            </span>
          </div>
          <button
            type="button"
            onClick={handleOpenAdd}
            className="sm:hidden min-h-[38px] px-3 rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white font-bold text-xs flex items-center gap-1 shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة</span>
          </button>
        </div>

        <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث في منتجات المتجر..."
              className="w-full pr-8 pl-3 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-hidden focus:border-indigo-600 min-h-[40px]"
            />
          </div>
          <button
            type="button"
            onClick={handleOpenAdd}
            className="hidden sm:flex min-h-[40px] px-3.5 rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white font-bold text-xs items-center gap-1.5 shadow-xs cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة منتج جديد</span>
          </button>
        </div>
      </div>

      {filteredRewards.length === 0 ? (
        <div className="bg-white rounded-2xl p-10 text-center border border-slate-200 text-slate-500 text-xs">
          {rewards.length === 0
            ? 'لا توجد منتجات مضافة في المتجر حالياً.'
            : 'لا توجد منتجات مطابقة للبحث.'}
        </div>
      ) : (
        <>
          {/* Mobile Compact Rows (64px image, name, points, stock, toggle switch, edit, ⋮) */}
          <div className="md:hidden bg-white rounded-2xl border border-slate-200 shadow-2xs divide-y divide-slate-100">
            {filteredRewards.map((reward) => {
              const isOutOfStock = reward.remainingQuantity <= 0;
              const isLowStock =
                !isOutOfStock &&
                (reward.remainingQuantity <= 5 ||
                  (reward.totalQuantity > 0 &&
                    reward.remainingQuantity / reward.totalQuantity <= 0.2));
              const menuOpen = openMenuId === `mobile_${reward.id}`;

              return (
                <div
                  key={reward.id}
                  className={`p-2.5 flex items-center gap-2.5 transition-colors ${
                    !reward.available ? 'bg-slate-50/75' : ''
                  }`}
                >
                  {/* 64px Image */}
                  <div className={`shrink-0 ${!reward.available ? 'opacity-60' : ''}`}>
                    <RewardVisual
                      imageUrl={reward.imageUrl}
                      emoji={reward.emoji}
                      alt={reward.title}
                      className="w-16 h-16 rounded-xl bg-slate-50 border border-slate-100"
                      emojiClassName="text-2xl"
                    />
                  </div>

                  {/* Name, Points & Stock */}
                  <div className={`flex-1 min-w-0 space-y-1 ${!reward.available ? 'opacity-70' : ''}`}>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h3 className="text-xs font-extrabold text-slate-900 truncate">
                        {reward.title}
                      </h3>
                      {!reward.available && (
                        <span className="px-1.5 py-0.5 rounded-md bg-slate-200/80 text-slate-700 text-[10px] font-bold shrink-0">
                          غير متاح
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                      <span className="font-black text-teal-800 tabular-nums font-mono" dir="ltr">
                        {reward.costPoints}{' '}
                        <span className="font-sans font-bold text-[10px] text-slate-500">نقطة</span>
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span
                        className={`font-bold tabular-nums ${
                          isOutOfStock
                            ? 'text-slate-400'
                            : isLowStock
                            ? 'text-amber-700'
                            : 'text-slate-600'
                        }`}
                      >
                        المخزون {reward.remainingQuantity}/{reward.totalQuantity}
                      </span>
                    </div>
                  </div>

                  {/* Inline Controls: Toggle Switch + Edit + ⋮ Delete */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={reward.available}
                      aria-label={reward.available ? `تعطيل ${reward.title}` : `تفعيل ${reward.title}`}
                      onClick={() => handleToggleAvailable(reward)}
                      dir="ltr"
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        reward.available ? 'bg-indigo-900' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                          reward.available ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenEdit(reward)}
                      aria-label={`تعديل ${reward.title}`}
                      className="w-9 h-9 rounded-xl text-slate-600 hover:text-indigo-900 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>

                    <div className="relative" ref={menuOpen ? openMenuRef : undefined}>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenMenuId((prev) =>
                            prev === `mobile_${reward.id}` ? null : `mobile_${reward.id}`
                          )
                        }
                        aria-label={`خيارات ${reward.title}`}
                        aria-expanded={menuOpen}
                        aria-haspopup="menu"
                        className="w-9 h-9 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                      {menuOpen && (
                        <div
                          role="menu"
                          className="absolute left-0 mt-1 w-36 bg-white rounded-xl border border-slate-200 shadow-lg py-1 z-30 text-right animate-fade-in"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              setDeleteTarget(reward);
                            }}
                            className="w-full px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>حذف المنتج</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Rewards Grid — 2–4 compact cards per row */}
          <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {filteredRewards.map((reward) => {
              const isOutOfStock = reward.remainingQuantity <= 0;
              const isLowStock =
                !isOutOfStock &&
                (reward.remainingQuantity <= 5 ||
                  (reward.totalQuantity > 0 &&
                    reward.remainingQuantity / reward.totalQuantity <= 0.2));
              const menuOpen = openMenuId === reward.id;

            return (
              <div
                key={reward.id}
                className={`bg-white rounded-2xl p-3.5 border shadow-2xs flex flex-col justify-between transition-all relative ${
                  !reward.available
                    ? 'border-slate-200 bg-slate-50/70'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                {/* Top row: Category / Disabled Tag + ⋮ Menu */}
                <div className="flex items-center justify-between gap-1.5 mb-2.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[11px] font-semibold text-slate-500 truncate">
                      {reward.category}
                    </span>
                    {!reward.available && (
                      <span className="px-1.5 py-0.5 rounded-md bg-slate-200/80 text-slate-700 text-[10px] font-bold shrink-0">
                        غير متاح
                      </span>
                    )}
                  </div>

                  {/* ⋮ Overflow Menu (Delete inside ⋮ only) */}
                  <div className="relative shrink-0" ref={menuOpen ? openMenuRef : undefined}>
                    <button
                      type="button"
                      onClick={() => setOpenMenuId((prev) => (prev === reward.id ? null : reward.id))}
                      aria-label={`خيارات ${reward.title}`}
                      aria-expanded={menuOpen}
                      aria-haspopup="menu"
                      className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                    {menuOpen && (
                      <div
                        role="menu"
                        className="absolute left-0 mt-1 w-36 bg-white rounded-xl border border-slate-200 shadow-lg py-1 z-30 text-right animate-fade-in"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuId(null);
                            handleOpenEdit(reward);
                          }}
                          className="w-full px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5 text-indigo-700" />
                          <span>تعديل</span>
                        </button>
                        <div className="my-1 border-t border-slate-100" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuId(null);
                            setDeleteTarget(reward);
                          }}
                          className="w-full px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                          <span>حذف المنتج</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Compact Image + Title */}
                <div className={!reward.available ? 'opacity-65' : ''}>
                  <div className="w-full flex justify-center mb-2.5">
                    <RewardVisual
                      imageUrl={reward.imageUrl}
                      emoji={reward.emoji}
                      alt={reward.title}
                      className="w-24 h-24 rounded-xl bg-slate-50 border border-slate-100"
                      emojiClassName="text-4xl"
                    />
                  </div>

                  <h3 className="text-xs font-extrabold text-slate-900 leading-snug line-clamp-1">
                    {reward.title}
                  </h3>
                  {reward.description?.trim() && (
                    <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2 leading-relaxed">
                      {reward.description.trim()}
                    </p>
                  )}
                </div>

                {/* Price & Stock Row */}
                <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                  <span className="font-black text-teal-800 tabular-nums font-mono" dir="ltr">
                    {reward.costPoints} <span className="font-sans font-bold text-[10px] text-slate-500">نقطة</span>
                  </span>

                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold tabular-nums border ${
                      isOutOfStock
                        ? 'bg-slate-100 text-slate-500 border-slate-200'
                        : isLowStock
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    المخزون: {reward.remainingQuantity}/{reward.totalQuantity}
                  </span>
                </div>

                {/* Footer Controls: Edit + Availability Toggle Switch */}
                <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(reward)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-[11px] border border-slate-200 flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <Edit2 className="w-3 h-3" />
                    <span>تعديل</span>
                  </button>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-500">
                      الاسترداد
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={reward.available}
                      aria-label={reward.available ? `تعطيل ${reward.title}` : `تفعيل ${reward.title}`}
                      onClick={() => handleToggleAvailable(reward)}
                      dir="ltr"
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-indigo-500 focus:ring-offset-1 ${
                        reward.available ? 'bg-indigo-900' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                          reward.available ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Add / Edit Modal */}
      {(isAddModalOpen || editingReward) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden text-right p-5 animate-scale-up max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2">
                <Gift className="w-5 h-5 text-indigo-800" />
                <h3 className="text-base font-bold text-slate-900">
                  {editingReward ? 'تعديل منتج المتجر' : 'إضافة منتج جديد للمتجر'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsAddModalOpen(false);
                  setEditingReward(null);
                }}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-3.5">
              {/* Product Image Upload Section */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  صورة المنتج (اختياري — تُعرض بدلاً من الرمز)
                </label>
                <div className="flex items-center gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <RewardVisual
                    imageUrl={imageUrl}
                    emoji={imageEmoji}
                    alt={title || 'معاينة المنتج'}
                    className="w-20 h-20 rounded-xl shadow-xs shrink-0"
                    emojiClassName="text-3xl"
                  />
                  <div className="flex-1 min-w-0 space-y-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleImageFileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={isUploadingImage}
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full py-2 px-3 rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {isUploadingImage
                          ? 'جارٍ معالجة الصورة...'
                          : imageUrl
                          ? 'تغيير صورة المنتج'
                          : 'رفع صورة من الجهاز'}
                      </span>
                    </button>
                    {imageUrl ? (
                      <button
                        type="button"
                        onClick={() => setImageUrl('')}
                        className="w-full py-1.5 px-3 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        إزالة الصورة والعودة للرمز
                      </button>
                    ) : (
                      <p className="text-[10px] text-slate-500 flex items-center gap-1">
                        <ImageIcon className="w-3 h-3 shrink-0" />
                        <span>يدعم JPG / PNG / WEBP ويُضغط تلقائياً</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">اسم المنتج / الجائزة</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 focus:outline-hidden"
                  placeholder="مثال: بطاقة مكتبة جرير 50 ريال"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">الوصف</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 focus:outline-hidden resize-none"
                  placeholder="وصف مختصر يظهر للطلاب..."
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">السعر (بالنقاط)</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={pointsCost}
                    onChange={(e) => setPointsCost(Number(e.target.value))}
                    dir="ltr"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 focus:outline-hidden text-center"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الفئة</label>
                  <input
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 focus:outline-hidden"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الكمية الكلية</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={totalQuantity}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setTotalQuantity(val);
                      if (!editingReward) setRemainingQuantity(val);
                    }}
                    dir="ltr"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 focus:outline-hidden text-center"
                  />
                </div>
                {editingReward && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">الكمية المتبقية</label>
                    <input
                      type="number"
                      min="0"
                      max={totalQuantity}
                      required
                      value={remainingQuantity}
                      onChange={(e) => setRemainingQuantity(Number(e.target.value))}
                      dir="ltr"
                      className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 focus:outline-hidden text-center"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  الرمز التعبيري الاحتياطي
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {EMOJI_PRESETS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setImageEmoji(em)}
                      className={`w-9 h-9 rounded-lg text-lg flex items-center justify-center border transition-all cursor-pointer ${
                        imageEmoji === em
                          ? 'bg-indigo-100 border-indigo-500 scale-105'
                          : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {em}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white font-bold text-sm cursor-pointer"
                >
                  حفظ المنتج
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsAddModalOpen(false);
                    setEditingReward(null);
                  }}
                  className="px-4 min-h-[44px] rounded-xl bg-slate-100 text-slate-600 font-medium text-sm hover:bg-slate-200 cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmationModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="تأكيد حذف المنتج"
        message={`هل أنت متأكد من حذف «${deleteTarget?.title}» نهائياً من متجر الجوائز؟`}
        confirmText="نعم، حذف المنتج"
        type="danger"
        imageUrl={deleteTarget?.imageUrl}
        iconEmoji={deleteTarget?.emoji}
      />
    </div>
  );
};
