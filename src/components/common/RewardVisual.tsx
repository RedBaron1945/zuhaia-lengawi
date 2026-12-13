import React, { useState, useEffect } from 'react';
import { Gift } from 'lucide-react';

interface RewardVisualProps {
  imageUrl?: string | null;
  emoji?: string;
  alt: string;
  className?: string;
  emojiClassName?: string;
}

export const RewardVisual: React.FC<RewardVisualProps> = ({
  imageUrl,
  emoji,
  alt,
  className = 'w-12 h-12 rounded-xl',
  emojiClassName = 'text-2xl',
}) => {
  const [hasError, setHasError] = useState(false);
  const trimmedUrl = typeof imageUrl === 'string' ? imageUrl.trim() : '';

  useEffect(() => {
    setHasError(false);
  }, [trimmedUrl]);

  if (trimmedUrl && !hasError) {
    return (
      <div
        className={`relative overflow-hidden bg-slate-100 border border-slate-200/80 shrink-0 ${className}`}
      >
        <img
          src={trimmedUrl}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          onError={() => setHasError(true)}
          className="w-full h-full object-cover block"
        />
      </div>
    );
  }

  return (
    <div
      className={`bg-amber-50 border border-amber-200/70 flex items-center justify-center shrink-0 ${className} ${emojiClassName}`}
    >
      {emoji ? (
        <span aria-hidden="true">{emoji}</span>
      ) : (
        <Gift className="w-1/2 h-1/2 text-amber-600" aria-hidden="true" />
      )}
    </div>
  );
};
