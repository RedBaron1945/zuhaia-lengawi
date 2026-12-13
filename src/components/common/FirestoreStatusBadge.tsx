import React from 'react';
import { WifiOff } from 'lucide-react';
import { useFirestoreSyncStatus } from '../../hooks/useFirestoreSyncStatus';

interface FirestoreStatusBadgeProps {
  compact?: boolean;
  onlyWhenDisconnected?: boolean;
}

export const FirestoreStatusBadge: React.FC<FirestoreStatusBadgeProps> = ({
  onlyWhenDisconnected = true,
}) => {
  const { status } = useFirestoreSyncStatus();

  if (onlyWhenDisconnected && status !== 'offline' && status !== 'error') {
    return null;
  }

  const label =
    status === 'offline'
      ? 'غير متصل'
      : status === 'error'
      ? 'انقطع الاتصال'
      : status === 'syncing'
      ? 'جارٍ المزامنة'
      : 'متصل';

  const isDisconnected = status === 'offline' || status === 'error';

  return (
    <div className="relative inline-flex text-right shrink-0">
      <div
        className={`flex items-center gap-1 px-2 py-1 rounded-lg border select-none ${
          isDisconnected
            ? 'bg-rose-50 text-rose-800 border-rose-200'
            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
        }`}
        title={`حالة الاتصال: ${label}`}
        role="status"
      >
        {isDisconnected ? (
          <WifiOff className="w-3.5 h-3.5 text-rose-600 shrink-0" />
        ) : (
          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
        )}
        <span className="text-[11px] font-bold leading-tight whitespace-nowrap">
          {label}
        </span>
      </div>
    </div>
  );
};

