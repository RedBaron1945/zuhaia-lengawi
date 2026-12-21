import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ErrorLog, ErrorLogSource, User } from '../../types';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import { getErrorGroupKey, isErrorLogUnseen } from '../../services/adminNotifications';
import { useToast } from '../../context/ToastContext';
import { ConfirmationModal } from '../common/ConfirmationModal';
import {
  CheckCircle2,
  Trash2,
  RefreshCw,
  Search,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  MoreVertical,
} from 'lucide-react';

interface ErrorLogsViewProps {
  adminUser: User;
  focusedErrorId?: string | null;
  onClearFocusedError?: () => void;
}

const SOURCE_LABELS: Record<ErrorLogSource, string> = {
  firestore: 'Firestore',
  auth: 'Auth',
  runtime: 'Runtime',
  promise: 'Promise',
  react: 'React',
  network: 'Network',
};

const ROLE_LABELS: Record<string, string> = {
  student: 'طالب',
  teacher: 'معلم',
  supervisor: 'المشرف العام',
  admin: 'الدعم الفني',
};

const formatDateTime = (iso: string) => {
  try {
    return new Date(iso).toLocaleString('ar-SA-u-nu-latn', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
};

const getDisplayErrorUrl = (rawUrl?: string): string | null => {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed === '/') return null;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      const path = `${parsed.pathname || '/'}${parsed.search || ''}${parsed.hash || ''}`;
      return path === '/' ? null : path;
    }
  } catch {
    // ignore malformed URL
  }
  return trimmed;
};

interface GroupedErrorItem {
  groupKey: string;
  latest: ErrorLog;
  logs: ErrorLog[];
  count: number;
  resolved: boolean;
  hasUnseen: boolean;
  unseenIds: string[];
  source: ErrorLogSource;
  affectedUsers: string[];
}

export const ErrorLogsView: React.FC<ErrorLogsViewProps> = ({
  adminUser,
  focusedErrorId,
  onClearFocusedError,
}) => {
  const [logs, setLogs] = useState<ErrorLog[]>(() => repository.getErrorLogs());
  const [statusFilter, setStatusFilter] = useState<'open' | 'resolved' | 'all'>('open');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMoreLogs, setHasMoreLogs] = useState<boolean>(() =>
    repository.hasMoreErrorLogs()
  );

  // Overflow ⋮ menus & confirmation modals
  const [toolbarMenuOpen, setToolbarMenuOpen] = useState(false);
  const [openRowMenuKey, setOpenRowMenuKey] = useState<string | null>(null);
  const toolbarMenuRef = useRef<HTMLDivElement>(null);
  const rowMenuRef = useRef<HTMLDivElement>(null);

  const [confirmAction, setConfirmAction] = useState<
    | { type: 'delete_group'; group: GroupedErrorItem }
    | { type: 'clear_resolved' }
    | { type: 'clear_all' }
    | null
  >(null);
  const [isConfirmLoading, setIsConfirmLoading] = useState(false);
  const [resolvingGroupKey, setResolvingGroupKey] = useState<string | null>(null);

  const { showToast } = useToast();

  useEffect(() => {
    let active = true;
    const unsub = subscribeToDataChanges(() => {
      if (!active) return;
      setLogs(repository.getErrorLogs());
      setHasMoreLogs(repository.hasMoreErrorLogs());
    });
    setIsRefreshing(true);
    void repository
      .refreshErrorLogs(false)
      .finally(() => {
        if (!active) return;
        setLogs(repository.getErrorLogs());
        setHasMoreLogs(repository.hasMoreErrorLogs());
        setIsRefreshing(false);
      });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    if (!toolbarMenuOpen && !openRowMenuKey) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        toolbarMenuOpen &&
        toolbarMenuRef.current &&
        !toolbarMenuRef.current.contains(e.target as Node)
      ) {
        setToolbarMenuOpen(false);
      }
      if (
        openRowMenuKey &&
        rowMenuRef.current &&
        !rowMenuRef.current.contains(e.target as Node)
      ) {
        setOpenRowMenuKey(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setToolbarMenuOpen(false);
        setOpenRowMenuKey(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [toolbarMenuOpen, openRowMenuKey]);

  const openCount = useMemo(
    () => logs.filter((l) => l.status !== 'resolved').length,
    [logs]
  );
  const resolvedCount = useMemo(
    () => logs.filter((l) => l.status === 'resolved').length,
    [logs]
  );

  const groupedErrors = useMemo<GroupedErrorItem[]>(() => {
    const q = search.trim().toLowerCase();
    const filtered = logs.filter((log) => {
      const isResolved = log.status === 'resolved';
      if (statusFilter === 'open' && isResolved) return false;
      if (statusFilter === 'resolved' && !isResolved) return false;
      if (sourceFilter !== 'all' && log.source !== sourceFilter) return false;
      if (q) {
        const hay = `${log.message} ${log.code || ''} ${log.userName || ''} ${log.url || ''} ${log.stack || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const map = new Map<string, ErrorLog[]>();
    filtered.forEach((log) => {
      const isResolved = log.status === 'resolved';
      const key = `${getErrorGroupKey(log)}::${isResolved ? '1' : '0'}`;
      const bucket = map.get(key);
      if (bucket) {
        bucket.push(log);
      } else {
        map.set(key, [log]);
      }
    });

    const result: GroupedErrorItem[] = [];
    map.forEach((bucket, groupKey) => {
      const sorted = [...bucket].sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );
      const unseenIds = sorted.filter((l) => isErrorLogUnseen(l)).map((l) => l.id);
      const users = Array.from(
        new Set(sorted.map((l) => (l.userName || '').trim()).filter(Boolean))
      );
      result.push({
        groupKey,
        latest: sorted[0],
        logs: sorted,
        count: sorted.length,
        resolved: sorted[0].status === 'resolved',
        hasUnseen: unseenIds.length > 0,
        unseenIds,
        source: sorted[0].source,
        affectedUsers: users,
      });
    });

    // Unseen groups first, then newest timestamp
    return result.sort((a, b) => {
      if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
      return (
        new Date(b.latest.timestamp).getTime() - new Date(a.latest.timestamp).getTime()
      );
    });
  }, [logs, statusFilter, sourceFilter, search]);

  // Focus & expand specific error group when navigated from Bell / Toast
  useEffect(() => {
    if (!focusedErrorId) return;
    const matchLog = logs.find((l) => l.id === focusedErrorId);
    if (matchLog) {
      const isResolved = matchLog.status === 'resolved';
      setStatusFilter(isResolved ? 'resolved' : 'open');
      setSourceFilter('all');
      setSearch('');
      const key = `${getErrorGroupKey(matchLog)}::${isResolved ? '1' : '0'}`;
      setExpandedKeys((prev) => ({ ...prev, [key]: true }));

      const sameGroupIds = logs
        .filter(
          (l) =>
            getErrorGroupKey(l) === getErrorGroupKey(matchLog) &&
            isErrorLogUnseen(l)
        )
        .map((l) => l.id);
      if (sameGroupIds.length > 0) {
        void repository.markErrorLogsSeen(sameGroupIds);
      }
    }
    onClearFocusedError?.();
  }, [focusedErrorId, logs, onClearFocusedError]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await repository.refreshErrorLogs(true);
      setLogs(repository.getErrorLogs());
      setHasMoreLogs(repository.hasMoreErrorLogs());
      showToast('تم تحديث سجلات الأخطاء من الخادم', 'success');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleLoadMore = async () => {
    if (isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const res = await repository.loadOlderErrorLogs();
      setLogs(repository.getErrorLogs());
      setHasMoreLogs(res.hasMore);
      if (res.loadedCount === 0) {
        showToast('لا توجد سجلات أقدم على الخادم', 'info');
      }
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleToggleResolveGroup = async (group: GroupedErrorItem) => {
    if (resolvingGroupKey === group.groupKey) return;
    const nextStatus = group.resolved ? 'open' : 'resolved';
    setResolvingGroupKey(group.groupKey);
    try {
      const res = await repository.updateErrorLogGroupStatus(
        group.latest,
        nextStatus,
        adminUser.name,
        group.logs.map((item) => item.id)
      );
      setLogs(repository.getErrorLogs());
      showToast(res.message, res.success ? 'success' : 'error');
    } finally {
      setResolvingGroupKey((prev) => (prev === group.groupKey ? null : prev));
    }
  };

  const handleExecuteConfirm = async () => {
    if (!confirmAction || isConfirmLoading) return;
    setIsConfirmLoading(true);
    try {
      if (confirmAction.type === 'delete_group') {
        await Promise.all(
          confirmAction.group.logs.map((item) => repository.deleteErrorLog(item.id))
        );
        setLogs(repository.getErrorLogs());
        showToast(
          confirmAction.group.count > 1
            ? `تم حذف ${confirmAction.group.count} سجلات مطابقة`
            : 'تم حذف سجل الخطأ',
          'info'
        );
      } else if (confirmAction.type === 'clear_resolved') {
        const res = await repository.clearErrorLogs('resolved');
        setLogs(repository.getErrorLogs());
        showToast(res.message, res.success ? 'success' : 'error');
      } else if (confirmAction.type === 'clear_all') {
        const res = await repository.clearErrorLogs('all');
        setLogs(repository.getErrorLogs());
        showToast(res.message, res.success ? 'success' : 'error');
      }
      setConfirmAction(null);
    } finally {
      setIsConfirmLoading(false);
    }
  };

  const toggleExpandGroup = (group: GroupedErrorItem) => {
    const willExpand = !expandedKeys[group.groupKey];
    setExpandedKeys((prev) => ({ ...prev, [group.groupKey]: willExpand }));
    if (willExpand && group.unseenIds.length > 0) {
      void repository.markErrorLogsSeen(group.unseenIds).then(() => {
        setLogs(repository.getErrorLogs());
      });
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Summary & Filter Strip: Mobile Full-Width Search Row + Select & ⋮ Row (No Orphan Wrap) */}
      <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-2xs flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
        <div className="grid grid-cols-3 md:inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 w-full md:w-auto">
          <button
            type="button"
            onClick={() => setStatusFilter('open')}
            className={`px-2.5 md:px-3 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'open'
                ? 'bg-indigo-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            <span>مفتوحة</span>
            <span
              className={`font-mono font-black tabular-nums text-[11px] ${
                statusFilter === 'open'
                  ? openCount > 0
                    ? 'text-rose-200'
                    : 'text-indigo-200'
                  : openCount > 0
                  ? 'text-rose-600'
                  : 'text-slate-400'
              }`}
            >
              ({openCount})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('resolved')}
            className={`px-2.5 md:px-3 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'resolved'
                ? 'bg-indigo-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            <span>محلولة</span>
            <span
              className={`font-mono font-black tabular-nums text-[11px] ${
                statusFilter === 'resolved'
                  ? 'text-indigo-200'
                  : resolvedCount > 0
                  ? 'text-slate-600'
                  : 'text-slate-400'
              }`}
            >
              ({resolvedCount})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`px-2.5 md:px-3 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'all'
                ? 'bg-indigo-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            <span>الكل</span>
            <span
              className={`font-mono font-black tabular-nums text-[11px] ${
                statusFilter === 'all'
                  ? 'text-indigo-200'
                  : logs.length > 0
                  ? 'text-slate-600'
                  : 'text-slate-400'
              }`}
            >
              ({logs.length})
            </span>
          </button>
        </div>

        {/* Search (Row 1 full width on mobile) + Source Select & ⋮ Menu (Row 2 nowrap on mobile) */}
        <div className="flex flex-col md:flex-row md:items-center gap-2 w-full md:w-auto md:justify-end">
          <div className="relative w-full md:w-52">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث في الأخطاء..."
              className="w-full pr-8 pl-3 py-2 md:py-1.5 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 focus:outline-hidden min-h-[40px] md:min-h-[36px]"
            />
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto flex-nowrap">
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              aria-label="تصفية حسب النوع"
              className="flex-1 md:flex-initial min-w-0 px-3 md:px-2.5 py-2 md:py-1.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-700 min-h-[40px] md:min-h-[36px] cursor-pointer"
            >
              <option value="all">كل الأنواع</option>
              {Object.entries(SOURCE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>

            {/* ⋮ Overflow Menu (Refresh + Clear Resolved + Clear All inside ⋮) */}
            <div className="relative shrink-0" ref={toolbarMenuRef}>
              <button
                type="button"
                onClick={() => setToolbarMenuOpen((prev) => !prev)}
                aria-label="خيارات تحديث ومسح السجلات"
                aria-expanded={toolbarMenuOpen}
                aria-haspopup="menu"
                className="w-10 h-10 md:w-9 md:h-9 rounded-xl bg-white hover:bg-slate-50 text-slate-500 hover:text-slate-800 border border-slate-200 flex items-center justify-center transition-colors cursor-pointer"
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              {toolbarMenuOpen && (
                <div
                  role="menu"
                  className="absolute left-0 mt-1.5 w-48 bg-white rounded-xl border border-slate-200 shadow-lg py-1 z-30 text-right animate-fade-in"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isRefreshing}
                    onClick={() => {
                      setToolbarMenuOpen(false);
                      void handleRefresh();
                    }}
                    className="w-full px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-indigo-700 ${isRefreshing ? 'animate-spin' : ''}`} />
                    <span>تحديث السجلات</span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={resolvedCount === 0}
                    onClick={() => {
                      setToolbarMenuOpen(false);
                      setConfirmAction({ type: 'clear_resolved' });
                    }}
                    className="w-full px-3.5 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:text-slate-400 disabled:hover:bg-transparent disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>مسح المحلولة ({resolvedCount})</span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={logs.length === 0}
                    onClick={() => {
                      setToolbarMenuOpen(false);
                      setConfirmAction({ type: 'clear_all' });
                    }}
                    className="w-full px-3.5 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:text-slate-400 disabled:hover:bg-transparent disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>مسح الكل ({logs.length})</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Grouped Errors List (English errors, red edge bar + «جديد» when unseen, ×N counter) */}
      {groupedErrors.length === 0 ? (
        <div className="bg-white rounded-2xl p-10 text-center border border-slate-200 shadow-2xs space-y-2">
          <CheckCircle2 className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700">
            {isRefreshing && logs.length === 0
              ? 'جارٍ تحميل سجلات الأخطاء...'
              : statusFilter === 'open'
              ? 'لا توجد أخطاء مفتوحة حالياً ✓'
              : 'لا توجد سجلات مطابقة'}
          </p>
          <p className="text-xs text-slate-500">
            أي خطأ يواجه المستخدمين يتم رصده وتجميعه هنا تلقائياً.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs divide-y divide-slate-100 overflow-hidden">
          {groupedErrors.map((group) => {
            const log = group.latest;
            const isExpanded = Boolean(expandedKeys[group.groupKey]);
            const isRowMenuOpen = openRowMenuKey === group.groupKey;

            return (
              <div
                key={group.groupKey}
                className={`p-3.5 transition-colors border-r-4 ${
                  group.hasUnseen
                    ? 'border-r-rose-500 bg-rose-50/25 hover:bg-rose-50/40'
                    : group.resolved
                    ? 'border-r-transparent bg-slate-50/50'
                    : 'border-r-transparent hover:bg-slate-50/50'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    {/* Header Row: Type + Status (gray for resolved) + «جديد» if unseen + ×N counter */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        dir="ltr"
                        className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200"
                      >
                        {SOURCE_LABELS[group.source] || group.source}
                      </span>

                      {group.resolved ? (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">
                          محلول
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                          مفتوح
                        </span>
                      )}

                      {group.hasUnseen && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-600 text-white">
                          جديد
                        </span>
                      )}

                      {group.count > 1 && (
                        <span
                          dir="ltr"
                          className="px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-900 border border-indigo-200 text-[10px] font-mono font-black tabular-nums"
                          title={`تكرر هذا الخطأ ${group.count} مرات`}
                        >
                          ×{group.count}
                        </span>
                      )}

                      <span className="text-[11px] text-slate-400 tabular-nums mr-auto sm:mr-1">
                        {formatDateTime(log.timestamp)}
                      </span>
                    </div>

                    {/* English Error Message (Clickable to expand & mark seen=true) */}
                    <button
                      type="button"
                      onClick={() => toggleExpandGroup(group)}
                      aria-expanded={isExpanded}
                      className="w-full text-left cursor-pointer group"
                    >
                      <p
                        dir="ltr"
                        className={`text-xs font-mono break-words text-left rounded-lg px-2.5 py-1.5 border transition-colors ${
                          group.hasUnseen
                            ? 'bg-white border-rose-200/80 text-slate-950 font-bold'
                            : 'bg-slate-50 border-slate-200/70 text-slate-700 font-medium group-hover:bg-white'
                        }`}
                      >
                        {log.code ? `[${log.code}] ` : ''}
                        {log.message}
                      </p>
                    </button>

                    {/* Concise Meta Line */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      {group.affectedUsers.length > 0 && (
                        <span>
                          المستخدم:{' '}
                          <strong className="text-slate-700">
                            {group.affectedUsers.slice(0, 2).join('، ')}
                            {group.affectedUsers.length > 2
                              ? ` (+${group.affectedUsers.length - 2})`
                              : ''}
                          </strong>
                          {log.userRole ? ` (${ROLE_LABELS[log.userRole] || log.userRole})` : ''}
                        </span>
                      )}
                      {(() => {
                        const displayUrl = getDisplayErrorUrl(log.url);
                        if (!displayUrl) return null;
                        return (
                          <span>
                            الصفحة:{' '}
                            <span dir="ltr" className="font-mono text-slate-600">
                              {displayUrl}
                            </span>
                          </span>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => toggleExpandGroup(group)}
                        className="inline-flex items-center gap-0.5 text-indigo-800 hover:text-indigo-950 font-bold cursor-pointer"
                      >
                        <span>{isExpanded ? 'إخفاء التفاصيل' : 'تفاصيل تقنية'}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Right Actions: Resolve/Reopen + ⋮ Overflow Menu */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={resolvingGroupKey === group.groupKey}
                      onClick={() => handleToggleResolveGroup(group)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-wait ${
                        group.resolved
                          ? 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                          : 'bg-indigo-900 hover:bg-indigo-950 text-white'
                      }`}
                    >
                      {group.resolved ? (
                        <>
                          <RotateCcw className="w-3 h-3" />
                          <span>إعادة فتح</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3 h-3" />
                          <span>تم الحل</span>
                        </>
                      )}
                    </button>

                    <div
                      className="relative"
                      ref={isRowMenuOpen ? rowMenuRef : undefined}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setOpenRowMenuKey((prev) =>
                            prev === group.groupKey ? null : group.groupKey
                          )
                        }
                        aria-label="خيارات السجل"
                        aria-expanded={isRowMenuOpen}
                        aria-haspopup="menu"
                        className="w-10 h-10 md:w-8 md:h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {isRowMenuOpen && (
                        <div
                          role="menu"
                          className="absolute left-0 mt-1 w-40 bg-white rounded-xl border border-slate-200 shadow-lg py-1 z-30 text-right animate-fade-in"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenRowMenuKey(null);
                              setConfirmAction({ type: 'delete_group', group });
                            }}
                            className="w-full px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>
                              {group.count > 1 ? `حذف (${group.count})` : 'حذف السجل'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Expanded Technical Details (English) */}
                {isExpanded && (
                  <div className="mt-3 pt-3 border-t border-slate-100 space-y-2 text-[11px] animate-fade-in">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-500">
                      {log.code && (
                        <span>
                          Code:{' '}
                          <code dir="ltr" className="font-mono text-slate-700 font-bold">
                            {log.code}
                          </code>
                        </span>
                      )}
                      <span>
                        Severity:{' '}
                        <code dir="ltr" className="font-mono text-slate-700 font-bold">
                          {log.severity}
                        </code>
                      </span>
                      {group.count > 1 && (
                        <span>
                          أول حدوث:{' '}
                          <span className="tabular-nums text-slate-700">
                            {formatDateTime(group.logs[group.logs.length - 1].timestamp)}
                          </span>
                        </span>
                      )}
                    </div>

                    {log.context && (
                      <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                        <p className="font-bold text-slate-600 mb-1" dir="ltr">
                          Context:
                        </p>
                        <pre
                          dir="ltr"
                          className="text-[10px] font-mono text-slate-700 whitespace-pre-wrap break-all max-h-36 overflow-y-auto"
                        >
                          {log.context}
                        </pre>
                      </div>
                    )}

                    {log.stack && (
                      <div className="bg-slate-900 rounded-xl p-2.5 border border-slate-800">
                        <p className="font-bold text-slate-300 mb-1" dir="ltr">
                          Stack Trace:
                        </p>
                        <pre
                          dir="ltr"
                          className="text-[10px] font-mono text-amber-200/90 whitespace-pre-wrap break-all max-h-48 overflow-y-auto"
                        >
                          {log.stack}
                        </pre>
                      </div>
                    )}

                    {log.userAgent && (
                      <p dir="ltr" className="text-[10px] text-slate-400 break-all font-mono">
                        UA: {log.userAgent}
                      </p>
                    )}

                    {group.resolved && log.resolvedBy && (
                      <p className="text-[11px] text-slate-500 font-medium">
                        تم الحل بواسطة {log.resolvedBy}
                        {log.resolvedAt ? ` · ${formatDateTime(log.resolvedAt)}` : ''}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Load Older Logs Button (Hidden when no more logs exist) */}
      {hasMoreLogs && logs.length > 0 && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={handleLoadMore}
            disabled={isLoadingMore}
            className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-indigo-900 border border-slate-200 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
          >
            {isLoadingMore ? 'جارٍ تحميل سجلات أقدم...' : 'تحميل سجلات أقدم'}
          </button>
        </div>
      )}

      {/* Confirmation Modal for Delete / Clear */}
      <ConfirmationModal
        isOpen={!!confirmAction}
        onClose={() => {
          if (!isConfirmLoading) setConfirmAction(null);
        }}
        onConfirm={handleExecuteConfirm}
        title={
          confirmAction?.type === 'clear_all'
            ? 'مسح جميع سجلات الأخطاء'
            : confirmAction?.type === 'clear_resolved'
            ? 'مسح السجلات المحلولة'
            : 'حذف سجل الخطأ'
        }
        message={
          confirmAction?.type === 'clear_all'
            ? `هل أنت متأكد من حذف جميع سجلات الأخطاء (${logs.length}) نهائياً؟`
            : confirmAction?.type === 'clear_resolved'
            ? `هل أنت متأكد من حذف جميع السجلات المحلولة (${resolvedCount})؟`
            : confirmAction?.type === 'delete_group' && confirmAction.group.count > 1
            ? `هل أنت متأكد من حذف هذا الخطأ مع جميع تكراراته (${confirmAction.group.count}) نهائياً؟`
            : 'هل أنت متأكد من حذف سجل الخطأ هذا نهائياً؟'
        }
        confirmText="نعم، تأكيد الحذف"
        type="danger"
        loading={isConfirmLoading}
      />
    </div>
  );
};
