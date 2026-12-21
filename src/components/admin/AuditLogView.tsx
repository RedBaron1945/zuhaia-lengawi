import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AuditLog } from '../../types';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import { useToast } from '../../context/ToastContext';
import { ConfirmationModal } from '../common/ConfirmationModal';
import {
  Clock,
  Award,
  Search,
  Trash2,
  MoreVertical,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  User as UserIcon,
  MessageSquare,
  UserPlus,
  UserMinus,
  UserCog,
  Gift,
  SlidersHorizontal,
  Activity,
  RefreshCw,
} from 'lucide-react';

type AuditFilter = 'all' | 'points' | 'other';

const ROLE_LABELS: Record<string, string> = {
  admin: 'الدعم الفني',
  supervisor: 'المشرف العام',
  teacher: 'معلم',
  student: 'طالب',
};

const isPointAdjustmentLog = (log: AuditLog): boolean => {
  const action = (log.action || '').trim();
  const details = (log.details || '').trim();
  return (
    action.includes('نقاط') ||
    action.includes('إضافة نقاط') ||
    action.includes('خصم نقاط') ||
    action.includes('تصفير') ||
    action.includes('IT') ||
    details.includes('تعديل إداري')
  );
};

const getAuditIconMeta = (
  log: AuditLog,
  title: string,
  isPoints: boolean
): { icon: React.ReactNode; badgeClass: string } => {
  if (isPoints) {
    return {
      icon: <Award className="w-3.5 h-3.5" />,
      badgeClass: 'bg-indigo-50 text-indigo-800 border border-indigo-200/70',
    };
  }

  const combined = `${title} ${log.action || ''}`;

  if (combined.includes('تذكرة') || combined.includes('دعم')) {
    return {
      icon: <MessageSquare className="w-3.5 h-3.5" />,
      badgeClass: 'bg-sky-50 text-sky-700 border border-sky-200/70',
    };
  }

  if (combined.includes('حذف طالب') || combined.includes('إزالة طالب')) {
    return {
      icon: <UserMinus className="w-3.5 h-3.5" />,
      badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200/70',
    };
  }

  if (combined.includes('إضافة طالب') || combined.includes('طالب جديد')) {
    return {
      icon: <UserPlus className="w-3.5 h-3.5" />,
      badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200/70',
    };
  }

  if (log.targetType === 'student' || combined.includes('طالب') || combined.includes('حساب')) {
    return {
      icon: <UserCog className="w-3.5 h-3.5" />,
      badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200/80',
    };
  }

  if (
    log.targetType === 'reward' ||
    combined.includes('منتج') ||
    combined.includes('متجر') ||
    combined.includes('مكافأة') ||
    combined.includes('استرداد')
  ) {
    return {
      icon: <Gift className="w-3.5 h-3.5" />,
      badgeClass: 'bg-amber-50 text-amber-700 border border-amber-200/70',
    };
  }

  if (log.targetType === 'settings' || combined.includes('إعدادات') || combined.includes('قواعد')) {
    return {
      icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
      badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200/80',
    };
  }

  return {
    icon: <Activity className="w-3.5 h-3.5" />,
    badgeClass: 'bg-slate-100 text-slate-600',
  };
};

/**
 * Unifies ticket reply titles to: «رد على تذكرة · [الاسم]» on desktop
 * and short title «رد على تذكرة» with sender name in description on mobile.
 */
const normalizeAuditPresentation = (
  log: AuditLog
): {
  title: string;
  shortTitle: string;
  fullDetails: string;
  previewDetails: string;
  mobilePreviewDetails: string;
  uids: string[];
} => {
  let title = (log.action || '').trim();
  let fullDetails = (log.details || '').trim();
  let ticketSenderName = '';

  // Normalize legacy & new ticket reply entries
  if (title.startsWith('رد على تذكرة ·')) {
    ticketSenderName = title.replace(/^رد على تذكرة\s*·\s*/, '').trim();
  } else if (title.includes('الرد على تذكرة') || title.includes('رد على تذكرة')) {
    const match = fullDetails.match(/^رد على تذكرة\s+([^:：]+)\s*[:：]\s*([\s\S]*)$/);
    if (match) {
      ticketSenderName = match[1].trim();
      title = `رد على تذكرة · ${ticketSenderName}`;
      fullDetails = match[2].trim() || fullDetails;
    } else if (!title.includes('·')) {
      title = 'رد على تذكرة · مستخدم';
      ticketSenderName = 'مستخدم';
    }
  }

  const isTicketReply =
    title.startsWith('رد على تذكرة') ||
    title.includes('الرد على تذكرة');
  const shortTitle = isTicketReply ? 'رد على تذكرة' : title;

  // Extract UIDs (Firebase UIDs >= 20 chars or prefixed entity IDs) + targetId
  const uidSet = new Set<string>();
  if (log.targetId && log.targetId.trim()) {
    uidSet.add(log.targetId.trim());
  }
  const uidPattern = /\b(?:student_[A-Za-z0-9_-]+|ticket_[A-Za-z0-9_-]+|rew_[A-Za-z0-9_-]+|[A-Za-z0-9]{20,})\b/g;
  let m: RegExpExecArray | null;
  while ((m = uidPattern.exec(fullDetails)) !== null) {
    uidSet.add(m[0]);
  }

  // Build clean preview without raw UID clutter
  const cleanPreview = fullDetails
    .replace(/\(\s*(?:UID|ID|المعرف|المعرّف)?\s*[:：]?\s*[A-Za-z0-9_-]{12,}\s*\)/gi, '')
    .replace(/\b(?:UID|ID)\s*[:：]\s*[A-Za-z0-9_-]{12,}/gi, '')
    .replace(/\b(?:student_[A-Za-z0-9_-]+|ticket_[A-Za-z0-9_-]+|rew_[A-Za-z0-9_-]+|[A-Za-z0-9]{20,})\b/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([،,.؛:])/g, '$1')
    .trim();

  const previewDetails = cleanPreview || fullDetails;
  const mobilePreviewDetails =
    isTicketReply && ticketSenderName
      ? previewDetails && !previewDetails.startsWith(ticketSenderName)
        ? `${ticketSenderName}: ${previewDetails}`
        : previewDetails || ticketSenderName
      : previewDetails;

  return {
    title,
    shortTitle,
    fullDetails,
    previewDetails,
    mobilePreviewDetails,
    uids: Array.from(uidSet),
  };
};

const getLocalDateKey = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const formatDateGroupHeading = (dateKey: string): string => {
  if (dateKey === 'unknown') return 'تاريخ غير محدد';
  const today = new Date();
  const todayKey = getLocalDateKey(today.toISOString());
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const yesterdayKey = getLocalDateKey(yesterday.toISOString());

  const [y, m, d] = dateKey.split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const formatted = target.toLocaleDateString('ar-SA-u-nu-latn', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  if (dateKey === todayKey) return `اليوم · ${formatted}`;
  if (dateKey === yesterdayKey) return `أمس · ${formatted}`;
  return formatted;
};

const formatTimeOnly = (iso: string): string => {
  try {
    return new Date(iso).toLocaleTimeString('ar-SA-u-nu-latn', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
};

export const AuditLogView: React.FC = () => {
  const [logs, setLogs] = useState<AuditLog[]>(() => repository.getAuditLogs());
  const [filter, setFilter] = useState<AuditFilter>('all');
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedUid, setCopiedUid] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmClearOthers, setConfirmClearOthers] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMoreLogs, setHasMoreLogs] = useState<boolean>(() =>
    repository.hasMoreAuditLogs()
  );
  const menuRef = useRef<HTMLDivElement>(null);
  const { showToast } = useToast();

  useEffect(() => {
    let active = true;
    const unsub = subscribeToDataChanges(() => {
      if (!active) return;
      setLogs(repository.getAuditLogs());
      setHasMoreLogs(repository.hasMoreAuditLogs());
    });
    setIsRefreshing(true);
    void repository
      .refreshAuditLogs(false)
      .finally(() => {
        if (!active) return;
        setLogs(repository.getAuditLogs());
        setHasMoreLogs(repository.hasMoreAuditLogs());
        setIsRefreshing(false);
      });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const pointsLogsCount = useMemo(
    () => logs.filter((l) => isPointAdjustmentLog(l)).length,
    [logs]
  );
  const otherLogsCount = logs.length - pointsLogsCount;

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((log) => {
      const isPoints = isPointAdjustmentLog(log);
      if (filter === 'points' && !isPoints) return false;
      if (filter === 'other' && isPoints) return false;
      if (q) {
        const hay = `${log.action} ${log.details} ${log.actorName} ${log.targetId || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, filter, search]);

  const groupedByDate = useMemo(() => {
    const groups: Array<{ dateKey: string; heading: string; items: AuditLog[] }> = [];
    const map = new Map<string, AuditLog[]>();

    filteredLogs.forEach((log) => {
      const key = getLocalDateKey(log.timestamp);
      const list = map.get(key);
      if (list) {
        list.push(log);
      } else {
        map.set(key, [log]);
      }
    });

    map.forEach((items, dateKey) => {
      groups.push({
        dateKey,
        heading: formatDateGroupHeading(dateKey),
        items,
      });
    });

    return groups;
  }, [filteredLogs]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopyUid = async (uid: string) => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedUid(uid);
      setTimeout(() => setCopiedUid((cur) => (cur === uid ? null : cur)), 1800);
      showToast('تم نسخ المعرّف', 'success');
    } catch {
      showToast('تعذر النسخ التلقائي', 'info');
    }
  };

  const handleRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await repository.refreshAuditLogs(true);
      setLogs(repository.getAuditLogs());
      setHasMoreLogs(repository.hasMoreAuditLogs());
      showToast('تم تحديث سجل العمليات', 'success');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleLoadMore = async () => {
    if (isLoadingMore || !hasMoreLogs) return;
    setIsLoadingMore(true);
    try {
      const res = await repository.loadOlderAuditLogs();
      setLogs(repository.getAuditLogs());
      setHasMoreLogs(repository.hasMoreAuditLogs());
      if (res.loadedCount === 0 && !res.hasMore) {
        showToast('لا توجد سجلات أقدم', 'info');
      }
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleConfirmClearOtherLogs = async () => {
    if (isClearing) return;
    setIsClearing(true);
    try {
      const otherLogs = repository.getAuditLogs().filter((l) => !isPointAdjustmentLog(l));
      otherLogs.forEach((l) => {
        repository.deleteAuditLog(l.id);
      });
      setLogs(repository.getAuditLogs());
      setHasMoreLogs(repository.hasMoreAuditLogs());
      setConfirmClearOthers(false);
      showToast(`تم مسح ${otherLogs.length} سجل من السجلات الأخرى مع الإبقاء على سجلات النقاط`, 'success');
    } finally {
      setIsClearing(false);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Compact Toolbar: Unified Active Tabs + Search + ⋮ Menu */}
      <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              filter === 'all'
                ? 'bg-indigo-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            الكل{' '}
            <span
              className={`tabular-nums ${
                filter === 'all'
                  ? 'text-indigo-200'
                  : logs.length === 0
                  ? 'text-slate-400'
                  : 'text-slate-500'
              }`}
            >
              ({logs.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilter('points')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              filter === 'points'
                ? 'bg-indigo-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            <span>عمليات النقاط</span>
            <span
              className={`tabular-nums ${
                filter === 'points'
                  ? 'text-indigo-200'
                  : pointsLogsCount === 0
                  ? 'text-slate-400'
                  : 'text-slate-500'
              }`}
            >
              ({pointsLogsCount})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilter('other')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              filter === 'other'
                ? 'bg-indigo-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            سجلات أخرى{' '}
            <span
              className={`tabular-nums ${
                filter === 'other'
                  ? 'text-indigo-200'
                  : otherLogsCount === 0
                  ? 'text-slate-400'
                  : 'text-slate-500'
              }`}
            >
              ({otherLogsCount})
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث في السجل أو اسم المنفّذ..."
              className="w-full pr-8 pl-3 py-1.5 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 focus:outline-hidden min-h-[36px]"
            />
          </div>

          {/* ⋮ Overflow Menu for Bulk Clear (with typed confirmation) */}
          <div className="relative shrink-0" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="خيارات سجل العمليات"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-colors cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute left-0 mt-1.5 w-52 bg-white rounded-xl border border-slate-200 shadow-lg py-1 z-30 text-right animate-fade-in"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={isRefreshing}
                  onClick={() => {
                    setMenuOpen(false);
                    void handleRefresh();
                  }}
                  className="w-full px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:text-slate-400 flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                  <span>تحديث السجل</span>
                </button>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  role="menuitem"
                  disabled={otherLogsCount === 0}
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirmClearOthers(true);
                  }}
                  className="w-full px-3.5 py-2.5 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:text-slate-400 disabled:hover:bg-transparent disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>مسح السجلات الأخرى ({otherLogsCount})</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Date-Grouped Audit Log List */}
      {groupedByDate.length === 0 ? (
        <div className="bg-white rounded-2xl p-10 text-center border border-slate-200 text-slate-500 text-xs">
          {isRefreshing && logs.length === 0
            ? 'جارٍ تحميل سجل العمليات...'
            : logs.length === 0
            ? 'لا توجد عمليات مسجلة في السجل بعد.'
            : 'لا توجد سجلات مطابقة لمعايير البحث أو التصفية.'}
        </div>
      ) : (
        <div className="space-y-3">
          {groupedByDate.map((group) => (
            <section
              key={group.dateKey}
              className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden"
            >
              {/* Date Group Header */}
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-200/80 flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-slate-700">
                  {group.heading}
                </span>
                <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                  {group.items.length} عملية
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {group.items.map((log) => {
                  const isPoints = isPointAdjustmentLog(log);
                  const isExpanded = Boolean(expandedIds[log.id]);
                  const {
                    title,
                    shortTitle,
                    fullDetails,
                    previewDetails,
                    mobilePreviewDetails,
                    uids,
                  } = normalizeAuditPresentation(log);
                  const actorRoleLabel = ROLE_LABELS[log.actorRole] || log.actorRole;
                  const actorName = (log.actorName || '').trim() || actorRoleLabel;

                  return (
                    <div
                      key={log.id}
                      className={`transition-colors ${
                        isExpanded ? 'bg-slate-50/60' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      {/* Main Clickable Row (No per-row ✕ delete button) */}
                      <button
                        type="button"
                        onClick={() => toggleExpand(log.id)}
                        aria-expanded={isExpanded}
                        className="w-full px-4 py-2.5 text-right flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          {(() => {
                            const iconMeta = getAuditIconMeta(log, title, isPoints);
                            return (
                              <div
                                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${iconMeta.badgeClass}`}
                              >
                                {iconMeta.icon}
                              </div>
                            );
                          })()}

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="text-xs font-extrabold text-slate-900">
                                <span className="md:hidden">{shortTitle}</span>
                                <span className="hidden md:inline">{title}</span>
                              </span>
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                                <UserIcon className="w-3 h-3 text-slate-400" />
                                <span>{actorName}</span>
                                {actorName !== actorRoleLabel && (
                                  <span className="text-slate-400">· {actorRoleLabel}</span>
                                )}
                              </span>
                            </div>

                            {!isExpanded && (
                              <>
                                <p className="md:hidden text-xs text-slate-600 truncate mt-0.5">
                                  {mobilePreviewDetails}
                                </p>
                                <p className="hidden md:block text-xs text-slate-600 truncate mt-0.5">
                                  {previewDetails}
                                </p>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="text-[11px] text-slate-400 tabular-nums inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            <span>{formatTimeOnly(log.timestamp)}</span>
                          </span>
                          <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-indigo-800">
                            <span>تفاصيل</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </span>
                        </div>
                      </button>

                      {/* Expanded Details Panel: Full Description + Hidden UID(s) with Copy */}
                      {isExpanded && (
                        <div className="px-4 pb-3.5 pr-13 space-y-2.5 animate-fade-in">
                          <div className="bg-white rounded-xl p-3 border border-slate-200 text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                            {fullDetails}
                          </div>

                          {uids.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2">
                              {uids.map((uid) => (
                                <div
                                  key={uid}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px]"
                                >
                                  <span className="text-slate-500 font-bold">UID:</span>
                                  <code
                                    dir="ltr"
                                    className="font-mono text-slate-700 select-all"
                                  >
                                    {uid}
                                  </code>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleCopyUid(uid);
                                    }}
                                    className="px-1.5 py-0.5 rounded-md bg-white hover:bg-indigo-50 text-indigo-800 border border-slate-200 font-bold text-[10px] inline-flex items-center gap-1 transition-colors cursor-pointer"
                                  >
                                    {copiedUid === uid ? (
                                      <>
                                        <Check className="w-3 h-3 text-emerald-600" />
                                        <span>تم</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        <span>نسخ</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}

          {hasMoreLogs && logs.length > 0 && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={isLoadingMore}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                {isLoadingMore ? 'جارٍ تحميل سجلات أقدم...' : 'تحميل سجلات أقدم'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Typed Confirmation Modal for Clearing Other Audit Logs */}
      <ConfirmationModal
        isOpen={confirmClearOthers}
        onClose={() => {
          if (!isClearing) setConfirmClearOthers(false);
        }}
        onConfirm={handleConfirmClearOtherLogs}
        title="مسح السجلات الأخرى"
        message={`سيتم حذف ${otherLogsCount} سجل من السجلات الإدارية الأخرى نهائياً، مع الإبقاء على سجلات عمليات النقاط محفوظة بالكامل.`}
        confirmText="تأكيد المسح النهائي"
        type="danger"
        loading={isClearing}
        confirmKeyword="مسح"
        confirmKeywordLabel="اكتب كلمة «مسح» لتأكيد حذف السجلات الأخرى:"
      />
    </div>
  );
};
