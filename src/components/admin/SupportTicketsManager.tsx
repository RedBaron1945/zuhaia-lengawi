import React, { useState, useEffect, useMemo, useRef } from 'react';
import { SupportTicket, SupportMessage, User } from '../../types';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import {
  getTicketLatestActivityIso,
  isTicketAdminUnread,
  isTicketNewReply,
} from '../../services/adminNotifications';
import { useToast } from '../../context/ToastContext';
import { ConfirmationModal } from '../common/ConfirmationModal';
import { SendSupportMessageModal } from './SendSupportMessageModal';
import { PendingTicketStudentAction } from './StudentsManagement';
import { WhatsAppIcon } from '../common/WhatsAppIcon';
import {
  LifeBuoy,
  Clock,
  CheckCircle2,
  Trash2,
  Phone,
  User as UserIcon,
  MessageSquare,
  Send,
  MailCheck,
  MailOpen,
  UserPlus,
  UserMinus,
  ChevronDown,
  ChevronUp,
  Megaphone,
  Users,
  Eye,
  MoreVertical,
  RotateCcw,
} from 'lucide-react';

interface SupportTicketsManagerProps {
  adminUser: User;
  focusedTicketId?: string | null;
  onClearFocusedTicket?: () => void;
  onExecuteTicketAction?: (action: PendingTicketStudentAction) => void;
}

const ROLE_LABELS: Record<string, string> = {
  student: 'طالب',
  teacher: 'معلم',
  supervisor: 'المشرف العام',
  admin: 'الدعم الفني',
  guest: 'زائر',
};

const detectStudentActionFromMessage = (
  message: string
): { type: 'add' | 'delete'; studentName: string } | null => {
  const clean = (message || '').trim();
  if (!clean) return null;

  const isDelete = /(?:حذف|إزالة|ازالة|شطب)\s+(?:الطالب|طالب)/.test(clean);
  const isAdd = /(?:إضافة|اضافة|تسجيل)\s+(?:الطالب|طالب)/.test(clean);
  if (!isDelete && !isAdd) return null;

  const nameMatch = clean.match(
    /(?:الطالب|طالب)\s*(?:[:：\-]|\s)\s*([^\n،,.()]{3,60})/
  );
  const studentName = nameMatch ? nameMatch[1].trim() : '';
  return {
    type: isDelete ? 'delete' : 'add',
    studentName,
  };
};

const getFirstLine = (text: string): string => {
  const first = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return first || text.trim() || '—';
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

const formatWhatsAppLink = (phone: string, senderName: string) => {
  const digits = phone.replace(/\D/g, '');
  let normalized = digits;
  if (normalized.startsWith('05')) {
    normalized = `966${normalized.slice(1)}`;
  } else if (normalized.startsWith('5') && normalized.length === 9) {
    normalized = `966${normalized}`;
  }
  const text = encodeURIComponent(
    `السلام عليكم أخي ${senderName}، معك الدعم الفني لحلقات زهية لنجاوي بخصوص تذكرتك...`
  );
  return `https://wa.me/${normalized}?text=${text}`;
};

/**
 * Sorting priority:
 * 0 = جديدة (new ticket)
 * 1 = رد جديد (unread user reply)
 * 2 = قيد المعالجة (in progress / read)
 * 3 = مغلقة (resolved)
 */
const getTicketSortRank = (ticket: SupportTicket): number => {
  if (ticket.status === 'resolved') return 3;
  if (isTicketNewReply(ticket)) return 1;
  if (ticket.status === 'new' || isTicketAdminUnread(ticket)) return 0;
  return 2;
};

export const SupportTicketsManager: React.FC<SupportTicketsManagerProps> = ({
  adminUser,
  focusedTicketId,
  onClearFocusedTicket,
  onExecuteTicketAction,
}) => {
  const [section, setSection] = useState<'tickets' | 'sent_messages'>('tickets');
  const [ticketTab, setTicketTab] = useState<'open' | 'closed'>('open');
  const [tickets, setTickets] = useState<SupportTicket[]>(() =>
    repository.getSupportTickets()
  );
  const [sentMessages, setSentMessages] = useState<SupportMessage[]>(() =>
    repository.getSupportMessages()
  );
  const [expandedTicketIds, setExpandedTicketIds] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<SupportTicket | null>(null);
  const [isDeletingTicket, setIsDeletingTicket] = useState(false);
  const [deleteMsgTarget, setDeleteMsgTarget] = useState<SupportMessage | null>(null);
  const [isDeletingMsg, setIsDeletingMsg] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [isSendModalOpen, setIsSendModalOpen] = useState(false);
  const [expandedReadMsgId, setExpandedReadMsgId] = useState<string | null>(null);

  // Overflow ⋮ menu (shared for tickets & sent messages)
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const openMenuRef = useRef<HTMLDivElement>(null);

  const { showToast } = useToast();

  useEffect(() => {
    const sync = () => {
      setTickets(repository.getSupportTickets());
      setSentMessages(repository.getSupportMessages());
    };
    const unsub = subscribeToDataChanges(sync);
    return unsub;
  }, []);

  useEffect(() => {
    if (section !== 'sent_messages') return;
    let active = true;
    void repository.refreshAdminSupportMessages(false).then(() => {
      if (!active) return;
      setSentMessages(repository.getSupportMessages());
    });
    return () => {
      active = false;
    };
  }, [section]);

  // Focus & expand specific ticket when navigated from Bell / Toast
  useEffect(() => {
    if (!focusedTicketId) return;
    const match = tickets.find((t) => t.id === focusedTicketId);
    if (match) {
      setSection('tickets');
      setTicketTab(match.status === 'resolved' ? 'closed' : 'open');
      setExpandedTicketIds((prev) => ({ ...prev, [match.id]: true }));
      if (isTicketAdminUnread(match)) {
        repository.markSupportTicketAdminRead(match.id);
      }
    }
    onClearFocusedTicket?.();
  }, [focusedTicketId, tickets, onClearFocusedTicket]);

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

  const sortedTickets = useMemo(() => {
    return [...tickets].sort((a, b) => {
      const rankDiff = getTicketSortRank(a) - getTicketSortRank(b);
      if (rankDiff !== 0) return rankDiff;
      return getTicketLatestActivityIso(b).localeCompare(getTicketLatestActivityIso(a));
    });
  }, [tickets]);

  const openTickets = useMemo(
    () => sortedTickets.filter((t) => t.status !== 'resolved'),
    [sortedTickets]
  );
  const closedTickets = useMemo(
    () => sortedTickets.filter((t) => t.status === 'resolved'),
    [sortedTickets]
  );
  const unreadTicketsCount = useMemo(
    () => tickets.filter((t) => isTicketAdminUnread(t)).length,
    [tickets]
  );

  const visibleTickets = ticketTab === 'open' ? openTickets : closedTickets;

  const toggleExpandTicket = (ticket: SupportTicket) => {
    const willExpand = !expandedTicketIds[ticket.id];
    setExpandedTicketIds((prev) => ({ ...prev, [ticket.id]: willExpand }));
    if (willExpand && isTicketAdminUnread(ticket)) {
      repository.markSupportTicketAdminRead(ticket.id);
      setTickets(repository.getSupportTickets());
    }
  };

  const handleStatusChange = (id: string, status: SupportTicket['status']) => {
    repository.updateSupportTicket(id, { status });
    setTickets(repository.getSupportTickets());
    showToast(
      status === 'resolved'
        ? 'تم إغلاق التذكرة ونقلها إلى تبويب المغلقة'
        : status === 'in_progress'
        ? 'تم تحديث حالة التذكرة إلى قيد المعالجة'
        : 'تم تحديث حالة التذكرة',
      'success'
    );
  };

  const handleSendReply = (ticket: SupportTicket, closeAfterReply: boolean) => {
    const text = (replyDrafts[ticket.id] || '').trim();
    if (!text) {
      showToast('الرجاء كتابة نص الرد أولاً', 'error');
      return;
    }

    const res = repository.replyToSupportTicket({
      ticketId: ticket.id,
      message: text,
      senderName: adminUser.name,
      senderRole: 'admin',
      markResolved: closeAfterReply,
    });

    if (res.success) {
      setReplyDrafts((prev) => ({ ...prev, [ticket.id]: '' }));
      setTickets(repository.getSupportTickets());
      showToast(
        closeAfterReply
          ? 'تم إرسال الرد وإغلاق التذكرة'
          : 'تم إرسال الرد لصندوق وارد المرسل بنجاح',
        'success'
      );
    } else {
      showToast(res.message, 'error');
    }
  };

  const handleConfirmPermanentDelete = async () => {
    if (!deleteTarget || isDeletingTicket) return;
    setIsDeletingTicket(true);
    try {
      const targetId = deleteTarget.id;
      const res = await repository.closeSupportTicket(targetId);
      if (res.success) {
        setReplyDrafts((prev) => {
          const next = { ...prev };
          delete next[targetId];
          return next;
        });
        setTickets(repository.getSupportTickets());
        setDeleteTarget(null);
        showToast('تم حذف التذكرة نهائياً', 'info');
      } else {
        showToast(res.message, 'error');
      }
    } finally {
      setIsDeletingTicket(false);
    }
  };

  const handleConfirmDeleteSentMessage = async () => {
    if (!deleteMsgTarget || isDeletingMsg) return;
    setIsDeletingMsg(true);
    try {
      const res = await repository.deleteSupportMessage(deleteMsgTarget.id);
      if (res.success) {
        setSentMessages(repository.getSupportMessages());
        setDeleteMsgTarget(null);
        showToast(res.message, 'info');
      } else {
        showToast(res.message, 'error');
      }
    } finally {
      setIsDeletingMsg(false);
    }
  };

  const getTicketReplies = (ticket: SupportTicket) => {
    if (Array.isArray(ticket.replies) && ticket.replies.length > 0) {
      return ticket.replies;
    }
    if (ticket.adminReply) {
      return [
        {
          id: `legacy_${ticket.id}`,
          message: ticket.adminReply,
          senderName: ticket.adminReplyBy || 'الدعم الفني',
          senderRole: 'admin' as const,
          createdAt: ticket.adminReplyAt || ticket.createdAt,
        },
      ];
    }
    return [];
  };

  const getAudienceLabel = (msg: SupportMessage): string => {
    if (msg.audienceType === 'custom') {
      if (msg.recipientNames && msg.recipientNames.length > 0) {
        const preview = msg.recipientNames.slice(0, 2).join('، ');
        const extra = msg.recipientNames.length > 2 ? ` (+${msg.recipientNames.length - 2})` : '';
        return `محددون · ${preview}${extra}`;
      }
      return 'مستلمون محددون';
    }
    if (msg.audienceType === 'teachers') return 'جميع المعلمين';
    if (msg.audienceType === 'students') return 'جميع الطلاب';
    if (msg.audienceType === 'supervisors') return 'المشرف العام';
    return 'الجميع (المشرف، المعلمون، الطلاب)';
  };

  return (
    <div className="space-y-3.5">
      {/* Mobile Compact Toolbar: Single Open/Closed Filter + ⋮ Menu (Sent Messages & Send Message) */}
      <div className="md:hidden bg-white rounded-2xl p-2.5 border border-slate-200 shadow-2xs flex items-center justify-between gap-2">
        {section === 'tickets' ? (
          <div className="flex-1 grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setTicketTab('open')}
              className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                ticketTab === 'open'
                  ? 'bg-indigo-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <span>مفتوحة</span>
              <span
                className={`text-[11px] font-black tabular-nums ${
                  ticketTab === 'open'
                    ? 'text-indigo-200'
                    : openTickets.length > 0
                    ? 'text-slate-700'
                    : 'text-slate-400'
                }`}
              >
                ({openTickets.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTicketTab('closed')}
              className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                ticketTab === 'closed'
                  ? 'bg-indigo-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <span>مغلقة</span>
              <span
                className={`text-[11px] font-black tabular-nums ${
                  ticketTab === 'closed'
                    ? 'text-indigo-200'
                    : closedTickets.length > 0
                    ? 'text-slate-600'
                    : 'text-slate-400'
                }`}
              >
                ({closedTickets.length})
              </span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setSection('tickets')}
              className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <LifeBuoy className="w-3.5 h-3.5 text-indigo-800" />
              <span>التذاكر</span>
            </button>
            <span className="text-xs font-extrabold text-slate-800 truncate tabular-nums">
              الرسائل المرسلة ({sentMessages.length})
            </span>
          </div>
        )}

        {/* Mobile Toolbar ⋮ Overflow Menu */}
        <div
          className="relative shrink-0"
          ref={openMenuId === 'mobile_toolbar' ? openMenuRef : undefined}
        >
          <button
            type="button"
            onClick={() =>
              setOpenMenuId((prev) => (prev === 'mobile_toolbar' ? null : 'mobile_toolbar'))
            }
            aria-label="خيارات الدعم والرسائل"
            aria-expanded={openMenuId === 'mobile_toolbar'}
            aria-haspopup="menu"
            className="w-10 h-10 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 flex items-center justify-center transition-colors cursor-pointer"
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          {openMenuId === 'mobile_toolbar' && (
            <div
              role="menu"
              className="absolute left-0 mt-1.5 w-48 bg-white rounded-xl border border-slate-200 shadow-lg py-1 z-30 text-right animate-fade-in"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenuId(null);
                  setIsSendModalOpen(true);
                }}
                className="w-full px-3.5 py-2.5 text-xs font-bold text-indigo-900 hover:bg-indigo-50 flex items-center gap-2 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 text-indigo-700" />
                <span>إرسال رسالة جديدة</span>
              </button>
              <div className="my-1 border-t border-slate-100" />
              {section === 'tickets' ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenuId(null);
                    setSection('sent_messages');
                  }}
                  className="w-full px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Megaphone className="w-3.5 h-3.5 text-slate-500" />
                    <span>الرسائل المرسلة</span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {sentMessages.length}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenuId(null);
                    setSection('tickets');
                  }}
                  className="w-full px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                >
                  <LifeBuoy className="w-3.5 h-3.5 text-slate-500" />
                  <span>العودة للتذاكر الواردة</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Desktop Top Toolbar: Section Switcher + Open/Closed Sub-tabs + Send Message CTA */}
      <div className="hidden md:flex bg-white rounded-2xl p-3 border border-slate-200 shadow-2xs flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Primary Section Toggle (Unified Active Color: bg-indigo-900 text-white) */}
          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setSection('tickets')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                section === 'tickets'
                  ? 'bg-indigo-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <LifeBuoy className="w-3.5 h-3.5" />
              <span>التذاكر الواردة</span>
              {unreadTicketsCount > 0 && (
                <span
                  dir="ltr"
                  className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-black tabular-nums bg-amber-500 text-white"
                >
                  {unreadTicketsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSection('sent_messages')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                section === 'sent_messages'
                  ? 'bg-indigo-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <Megaphone className="w-3.5 h-3.5" />
              <span>الرسائل المرسلة</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums ${
                  section === 'sent_messages'
                    ? 'bg-white/20 text-white'
                    : sentMessages.length > 0
                    ? 'bg-slate-200 text-slate-600'
                    : 'bg-slate-200 text-slate-400'
                }`}
              >
                {sentMessages.length}
              </span>
            </button>
          </div>

          {/* Open / Closed Tabs (Default: مفتوحة) */}
          {section === 'tickets' && (
            <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setTicketTab('open')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  ticketTab === 'open'
                    ? 'bg-indigo-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <span>مفتوحة</span>
                <span
                  className={`text-[11px] font-black tabular-nums ${
                    ticketTab === 'open'
                      ? 'text-indigo-200'
                      : openTickets.length > 0
                      ? 'text-slate-700'
                      : 'text-slate-400'
                  }`}
                >
                  ({openTickets.length})
                </span>
              </button>

              <button
                type="button"
                onClick={() => setTicketTab('closed')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  ticketTab === 'closed'
                    ? 'bg-indigo-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <span>مغلقة</span>
                <span
                  className={`text-[11px] font-black tabular-nums ${
                    ticketTab === 'closed'
                      ? 'text-indigo-200'
                      : closedTickets.length > 0
                      ? 'text-slate-600'
                      : 'text-slate-400'
                  }`}
                >
                  ({closedTickets.length})
                </span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsSendModalOpen(true)}
          className="min-h-[38px] px-3.5 py-2 rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
        >
          <Send className="w-3.5 h-3.5" />
          <span>إرسال رسالة</span>
        </button>
      </div>

      {/* SECTION 1: Support Tickets List (Collapsed 1-line cards by default) */}
      {section === 'tickets' &&
        (visibleTickets.length === 0 ? (
          <div className="bg-white rounded-2xl p-10 text-center border border-slate-200 shadow-2xs">
            <LifeBuoy className="w-10 h-10 text-slate-300 mx-auto mb-2.5" />
            <p className="text-sm font-bold text-slate-700">
              {ticketTab === 'open' ? 'لا توجد تذاكر مفتوحة ✓' : 'لا توجد تذاكر مغلقة'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {ticketTab === 'open'
                ? 'ستظهر هنا فور وصول أي تذكرة جديدة أو رد من المستخدمين.'
                : 'التذاكر التي يتم إغلاقها ستظهر هنا للرجوع إليها.'}
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs divide-y divide-slate-100">
            {visibleTickets.map((ticket) => {
              const isExpanded = Boolean(expandedTicketIds[ticket.id]);
              const isClosed = ticket.status === 'resolved';
              const isUnread = !isClosed && isTicketAdminUnread(ticket);
              const isNewReply = !isClosed && isTicketNewReply(ticket);
              const isMenuOpen = openMenuId === `ticket_${ticket.id}`;
              const replies = getTicketReplies(ticket);
              const hasSupportReply = replies.some((r) => r.senderRole === 'admin');
              const draft = replyDrafts[ticket.id] || '';
              const firstLine = getFirstLine(ticket.message);
              const categoryLabel = ticket.ticketType || 'أخرى..';
              const detectedAction = detectStudentActionFromMessage(ticket.message);
              const senderRoleLabel = ticket.senderRole
                ? ROLE_LABELS[ticket.senderRole] || ticket.senderRole
                : 'مستخدم';

              // Badge logic: NO «مغلقة» badge on closed rows; «جديدة» or «رد جديد» when unread; «قيد المعالجة» when read open
              const statusBadge = isClosed ? null : isNewReply ? (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
                  رد جديد
                </span>
              ) : isUnread || ticket.status === 'new' ? (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                  جديدة
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                  قيد المعالجة
                </span>
              );

              return (
                <div
                  key={ticket.id}
                  className={`transition-colors ${
                    isExpanded
                      ? 'bg-slate-50/50'
                      : isUnread
                      ? 'bg-blue-50/30 hover:bg-blue-50/50'
                      : 'hover:bg-slate-50/70'
                  }`}
                >
                  {/* Collapsed 1-Line Summary Row: Unread Blue Dot, Name, Category, First Line, Status */}
                  <div className="flex items-center gap-2 px-3.5 py-2.5">
                    <button
                      type="button"
                      onClick={() => toggleExpandTicket(ticket)}
                      aria-expanded={isExpanded}
                      className="flex-1 min-w-0 flex items-center gap-2.5 text-right cursor-pointer"
                    >
                      <span className="text-slate-400 shrink-0">
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </span>

                      {isUnread && (
                        <span
                          className="w-2 h-2 rounded-full bg-blue-600 shrink-0"
                          aria-label="غير مقروءة"
                        />
                      )}

                      {/* Name */}
                      <span
                        className={`text-xs whitespace-nowrap shrink-0 max-w-[160px] truncate ${
                          isUnread
                            ? 'font-black text-slate-950'
                            : 'font-bold text-slate-800'
                        }`}
                      >
                        {ticket.senderName}
                      </span>

                      {/* Category */}
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200/80 text-[10px] font-bold whitespace-nowrap shrink-0">
                        {categoryLabel}
                      </span>

                      {/* First Line of Message */}
                      <span
                        className={`flex-1 min-w-0 text-xs truncate ${
                          isUnread ? 'font-bold text-slate-900' : 'text-slate-600'
                        }`}
                      >
                        {firstLine}
                      </span>

                      {/* Status Badge (omitted for closed rows) */}
                      {statusBadge}
                    </button>

                    {/* ⋮ Overflow Menu (Permanent Delete inside ⋮ only) */}
                    <div
                      className="relative shrink-0"
                      ref={isMenuOpen ? openMenuRef : undefined}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuId((prev) =>
                            prev === `ticket_${ticket.id}` ? null : `ticket_${ticket.id}`
                          );
                        }}
                        aria-label={`خيارات تذكرة ${ticket.senderName}`}
                        aria-expanded={isMenuOpen}
                        aria-haspopup="menu"
                        className="w-10 h-10 md:w-8 md:h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {isMenuOpen && (
                        <div
                          role="menu"
                          className="absolute left-0 mt-1 w-44 bg-white rounded-xl border border-slate-200 shadow-lg py-1 z-30 text-right animate-fade-in"
                        >
                          {!isClosed ? (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                handleStatusChange(ticket.id, 'resolved');
                              }}
                              className="w-full px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-indigo-700" />
                              <span>إغلاق التذكرة</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                handleStatusChange(ticket.id, 'in_progress');
                              }}
                              className="w-full px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-indigo-700" />
                              <span>إعادة فتح التذكرة</span>
                            </button>
                          )}
                          <div className="my-1 border-t border-slate-100" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              setDeleteTarget(ticket);
                            }}
                            className="w-full px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>حذف التذكرة نهائياً</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Expanded Ticket Body */}
                  {isExpanded && (
                    <div className="px-4 pb-4 pt-1 border-t border-slate-100/80 space-y-3 animate-fade-in">
                      {/* Meta Info Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1.5">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="inline-flex items-center gap-1 font-bold text-slate-700">
                            <UserIcon className="w-3.5 h-3.5 text-slate-400" />
                            {senderRoleLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3 text-slate-400" />
                            {formatDateTime(ticket.createdAt)}
                          </span>
                          {ticket.senderPhone && (
                            <span className="inline-flex items-center gap-2" dir="ltr">
                              <a
                                href={`tel:${ticket.senderPhone.replace(/[^\d+]/g, '')}`}
                                className="inline-flex items-center gap-1 font-mono font-bold text-indigo-800 hover:underline"
                              >
                                <Phone className="w-3 h-3 text-indigo-600" />
                                {ticket.senderPhone}
                              </a>
                              <a
                                href={formatWhatsAppLink(ticket.senderPhone, ticket.senderName)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-bold"
                                dir="rtl"
                              >
                                <WhatsAppIcon className="w-3 h-3 text-[#25D366]" />
                                <span>واتساب</span>
                              </a>
                            </span>
                          )}
                        </div>

                        {/* Unified Non-Red Ticket Actions */}
                        <div className="flex items-center gap-1.5">
                          {!isClosed ? (
                            <>
                              {ticket.status === 'new' && (
                                <button
                                  type="button"
                                  onClick={() => handleStatusChange(ticket.id, 'in_progress')}
                                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-[11px] font-bold transition-colors cursor-pointer"
                                >
                                  قيد المعالجة
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleStatusChange(ticket.id, 'resolved')}
                                className="px-3 py-1 rounded-lg bg-indigo-900 hover:bg-indigo-950 text-white text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>إغلاق التذكرة</span>
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleStatusChange(ticket.id, 'in_progress')}
                              className="px-3 py-1 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>إعادة فتح التذكرة</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Full Message */}
                      <div className="bg-white rounded-xl p-3 border border-slate-200/90 text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                        {ticket.message}
                      </div>

                      {/* Execute Student Add / Delete CTA */}
                      {onExecuteTicketAction && !isClosed && detectedAction && (
                        <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200">
                          <div className="min-w-0">
                            <p className="text-[11px] font-extrabold text-indigo-950">
                              {detectedAction.type === 'add'
                                ? 'إجراء سريع: إضافة الطالب المطلوب'
                                : 'إجراء سريع: حذف الطالب المطلوب'}
                            </p>
                            {detectedAction.studentName && (
                              <p className="text-[11px] text-indigo-800 font-bold truncate mt-0.5">
                                الطالب: {detectedAction.studentName}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onExecuteTicketAction({
                                ticketId: ticket.id,
                                type: detectedAction.type,
                                studentName: detectedAction.studentName,
                              })
                            }
                            className="px-3 py-1.5 rounded-lg bg-indigo-900 hover:bg-indigo-950 text-white text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                          >
                            {detectedAction.type === 'add' ? (
                              <>
                                <UserPlus className="w-3.5 h-3.5" />
                                <span>تنفيذ الإضافة</span>
                              </>
                            ) : (
                              <>
                                <UserMinus className="w-3.5 h-3.5" />
                                <span>تنفيذ الحذف</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}

                      {/* Reply Thread */}
                      {replies.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-[11px] text-slate-500">
                            <span className="font-bold flex items-center gap-1 text-slate-700">
                              <MessageSquare className="w-3.5 h-3.5 text-indigo-700" />
                              المحادثة ({replies.length})
                            </span>
                            {hasSupportReply && (
                              <span
                                className={`inline-flex items-center gap-1 font-bold ${
                                  ticket.unreadByUser ? 'text-amber-700' : 'text-slate-500'
                                }`}
                              >
                                {ticket.unreadByUser ? (
                                  <>
                                    <MailCheck className="w-3.5 h-3.5" />
                                    <span>لم يقرأ المرسل الرد بعد</span>
                                  </>
                                ) : (
                                  <>
                                    <MailOpen className="w-3.5 h-3.5" />
                                    <span>تمت القراءة</span>
                                  </>
                                )}
                              </span>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            {replies.map((reply) => {
                              const isSupport = reply.senderRole === 'admin';
                              return (
                                <div
                                  key={reply.id}
                                  className={`rounded-xl p-2.5 border text-xs ${
                                    isSupport
                                      ? 'bg-indigo-50/70 border-indigo-200/80 text-indigo-950'
                                      : 'bg-white border-slate-200 text-slate-800'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2 mb-1 text-[10px]">
                                    <span className="font-extrabold">
                                      {isSupport ? 'الدعم الفني' : reply.senderName}
                                    </span>
                                    <span className="text-slate-400 tabular-nums">
                                      {formatDateTime(reply.createdAt)}
                                    </span>
                                  </div>
                                  <p className="leading-relaxed whitespace-pre-wrap">
                                    {reply.message}
                                  </p>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Reply Composer */}
                      <div className="bg-white rounded-xl p-2.5 border border-slate-200 space-y-2">
                        <textarea
                          rows={2}
                          value={draft}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [ticket.id]: e.target.value,
                            }))
                          }
                          placeholder="اكتب رد الدعم الفني ليصل مباشرة لصندوق وارد المرسل..."
                          className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 focus:outline-hidden resize-none"
                        />
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => handleSendReply(ticket, false)}
                            disabled={!draft.trim()}
                            className="px-3 py-1.5 rounded-lg bg-indigo-900 hover:bg-indigo-950 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>إرسال الرد</span>
                          </button>
                          {!isClosed && (
                            <button
                              type="button"
                              onClick={() => handleSendReply(ticket, true)}
                              disabled={!draft.trim()}
                              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>إرسال وإغلاق التذكرة</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}

      {/* SECTION 2: Sent Outbound Support Messages */}
      {section === 'sent_messages' &&
        (sentMessages.length === 0 ? (
          <div className="bg-white rounded-2xl p-10 text-center border border-slate-200 shadow-2xs space-y-2.5">
            <Megaphone className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">
              لم تُرسل أي رسائل من الدعم الفني بعد
            </p>
            <p className="text-xs text-slate-500">
              يمكنك إرسال رسالة فردية أو جماعية للمعلمين أو الطلاب أو المشرف العام مع تتبّع القراءة.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {sentMessages.map((msg) => {
              const reads = repository.getSupportMessageReads(msg.id);
              const totalTarget = msg.recipientCount || 0;
              const readCount = reads.length;
              const isReadsExpanded = expandedReadMsgId === msg.id;
              const isMenuOpen = openMenuId === `msg_${msg.id}`;

              return (
                <div
                  key={msg.id}
                  className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h4 className="text-xs font-extrabold text-slate-900">
                          {msg.title || 'رسالة من الدعم الفني'}
                        </h4>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold inline-flex items-center gap-1">
                          <Users className="w-3 h-3" />
                          <span>{getAudienceLabel(msg)}</span>
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        {formatDateTime(msg.createdAt)} · المرسل: {msg.senderName}
                      </p>
                    </div>

                    {/* ⋮ Overflow Menu for Sent Message Delete */}
                    <div
                      className="relative shrink-0"
                      ref={isMenuOpen ? openMenuRef : undefined}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setOpenMenuId((prev) =>
                            prev === `msg_${msg.id}` ? null : `msg_${msg.id}`
                          )
                        }
                        aria-label="خيارات الرسالة"
                        aria-expanded={isMenuOpen}
                        aria-haspopup="menu"
                        className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {isMenuOpen && (
                        <div
                          role="menu"
                          className="absolute left-0 mt-1 w-36 bg-white rounded-xl border border-slate-200 shadow-lg py-1 z-30 text-right animate-fade-in"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              setDeleteMsgTarget(msg);
                            }}
                            className="w-full px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>حذف الرسالة</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-slate-700 bg-slate-50 rounded-xl p-3 border border-slate-100 whitespace-pre-wrap leading-relaxed">
                    {msg.body}
                  </p>

                  <div className="flex items-center justify-between pt-1 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 text-slate-600 font-bold tabular-nums">
                      <Eye className="w-3.5 h-3.5 text-indigo-700" />
                      <span>
                        قرأها: {readCount}
                        {totalTarget > 0 ? ` من ${totalTarget}` : ''}
                      </span>
                    </span>

                    {readCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedReadMsgId(isReadsExpanded ? null : msg.id)
                        }
                        className="text-indigo-800 hover:text-indigo-950 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <span>{isReadsExpanded ? 'إخفاء القارئين' : 'عرض القارئين'}</span>
                        {isReadsExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>

                  {isReadsExpanded && reads.length > 0 && (
                    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/80 space-y-1">
                      {reads.map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center justify-between text-[11px] py-1 border-b border-slate-100 last:border-b-0"
                        >
                          <span className="font-bold text-slate-700">
                            {r.userName}{' '}
                            <span className="text-slate-400 font-normal">
                              ({ROLE_LABELS[r.userRole] || r.userRole})
                            </span>
                          </span>
                          <span className="text-slate-400 tabular-nums">
                            {formatDateTime(r.readAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}

      {/* Send Outbound Support Message Modal */}
      <SendSupportMessageModal
        isOpen={isSendModalOpen}
        onClose={() => setIsSendModalOpen(false)}
        onSent={() => {
          setSentMessages(repository.getSupportMessages());
          setSection('sent_messages');
        }}
      />

      {/* Permanent Delete Ticket Confirmation Modal */}
      <ConfirmationModal
        isOpen={!!deleteTarget}
        onClose={() => {
          if (!isDeletingTicket) setDeleteTarget(null);
        }}
        onConfirm={handleConfirmPermanentDelete}
        title="حذف التذكرة نهائياً"
        message={`هل أنت متأكد من حذف تذكرة «${deleteTarget?.senderName}» نهائياً مع كافة الردود؟ لا يمكن التراجع عن هذا الإجراء.`}
        confirmText="نعم، حذف نهائياً"
        type="danger"
        loading={isDeletingTicket}
      />

      {/* Delete Sent Support Message Confirmation Modal */}
      <ConfirmationModal
        isOpen={!!deleteMsgTarget}
        onClose={() => {
          if (!isDeletingMsg) setDeleteMsgTarget(null);
        }}
        onConfirm={handleConfirmDeleteSentMessage}
        title="حذف الرسالة المرسلة"
        message={`هل تريد حذف الرسالة «${deleteMsgTarget?.title || 'رسالة من الدعم الفني'}» من صندوق وارد المستلمين وسجلات القراءة؟`}
        confirmText="نعم، حذف الرسالة"
        type="danger"
        loading={isDeletingMsg}
      />
    </div>
  );
};
