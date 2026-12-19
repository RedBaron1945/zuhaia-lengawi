import React, { useEffect, useState } from 'react';
import { AlertTriangle, Gift } from 'lucide-react';
import { RewardVisual } from './RewardVisual';

interface ConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  type?: 'primary' | 'danger' | 'reward' | 'indigo';
  iconEmoji?: string;
  imageUrl?: string;
  loading?: boolean;
  zIndexClass?: string;
  /** When set, the user must type this exact keyword before confirming */
  confirmKeyword?: string;
  confirmKeywordLabel?: string;
}

export const ConfirmationModal: React.FC<ConfirmationModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = 'تأكيد',
  cancelText = 'إلغاء',
  type = 'primary',
  iconEmoji,
  imageUrl,
  loading = false,
  zIndexClass = 'z-50',
  confirmKeyword,
  confirmKeywordLabel,
}) => {
  const [typedKeyword, setTypedKeyword] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setTypedKeyword('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const isKeywordSatisfied =
    !confirmKeyword || typedKeyword.trim() === confirmKeyword.trim();

  return (
    <div className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in`}>
      <div
        className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden transform transition-all animate-scale-up"
        role="dialog"
        aria-modal="true"
      >
        {/* Header accent strip */}
        <div
          className={`h-2 w-full ${
            type === 'reward'
              ? 'bg-gradient-to-r from-teal-500 via-amber-400 to-amber-500'
              : type === 'danger'
              ? 'bg-gradient-to-r from-rose-500 to-red-600'
              : type === 'indigo'
              ? 'bg-gradient-to-r from-indigo-800 to-indigo-950'
              : 'bg-gradient-to-r from-teal-600 to-teal-800'
          }`}
        />

        <div className="p-6 text-center">
          {/* Icon / Image / Emoji badge */}
          {imageUrl ? (
            <div className="mx-auto mb-4 flex justify-center">
              <RewardVisual
                imageUrl={imageUrl}
                emoji={iconEmoji}
                alt={title}
                className="w-36 h-36 sm:w-40 sm:h-40 rounded-2xl shadow-sm"
                emojiClassName="text-5xl"
              />
            </div>
          ) : (
            <div
              className={`mx-auto mb-4 w-14 h-14 rounded-2xl border flex items-center justify-center shadow-inner text-2xl ${
                type === 'danger'
                  ? 'bg-rose-50 border-rose-100'
                  : type === 'indigo'
                  ? 'bg-indigo-50 border-indigo-100'
                  : 'bg-amber-50 border-amber-100'
              }`}
            >
              {iconEmoji ? (
                <span>{iconEmoji}</span>
              ) : type === 'reward' ? (
                <Gift className="w-7 h-7 text-amber-600" />
              ) : type === 'danger' ? (
                <AlertTriangle className="w-7 h-7 text-rose-600" />
              ) : (
                <span className="text-2xl">✨</span>
              )}
            </div>
          )}

          <h3 className="text-lg font-bold text-slate-900 mb-2">{title}</h3>
          <p className="text-sm text-slate-600 whitespace-pre-line leading-relaxed mb-5">
            {message}
          </p>

          {confirmKeyword && (
            <div className="mb-5 text-right space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">
                {confirmKeywordLabel || `اكتب «${confirmKeyword}» لتأكيد التنفيذ:`}
              </label>
              <input
                type="text"
                value={typedKeyword}
                onChange={(e) => setTypedKeyword(e.target.value)}
                placeholder={confirmKeyword}
                autoFocus
                className="w-full px-3.5 py-2.5 text-sm font-bold rounded-xl border border-slate-300 bg-slate-50 focus:bg-white focus:border-rose-500 focus:outline-hidden text-slate-900 text-center"
              />
            </div>
          )}

          {/* Action buttons (big touch-friendly targets min 44px) */}
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={onConfirm}
              disabled={loading || !isKeywordSatisfied}
              className={`w-full min-h-[46px] rounded-xl font-bold text-sm transition-all shadow-md active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer ${
                type === 'danger'
                  ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-600/20'
                  : type === 'indigo'
                  ? 'bg-indigo-900 hover:bg-indigo-950 text-white shadow-indigo-900/20'
                  : 'bg-teal-700 hover:bg-teal-800 text-white shadow-teal-700/20'
              } disabled:opacity-45 disabled:cursor-not-allowed`}
            >
              {loading ? 'جارٍ التنفيذ...' : confirmText}
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="w-full min-h-[42px] rounded-xl font-medium text-sm text-slate-600 hover:bg-slate-100 transition-colors border border-slate-200 cursor-pointer"
            >
              {cancelText}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
