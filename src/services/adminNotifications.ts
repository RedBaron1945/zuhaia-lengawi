import { ErrorLog, SupportTicket } from '../types';

const SOUND_PREF_KEY = 'tartil_admin_notif_sound_v1';

type AdminNotificationKind = 'new_ticket' | 'ticket_reply' | 'new_error';

export interface AdminNotificationItem {
  id: string;
  kind: AdminNotificationKind;
  targetId: string;
  targetTab: 'tickets' | 'errors';
  title: string;
  subtitle?: string;
  timestamp: string;
  unread: boolean;
  errorLogIds?: string[];
}
const liveAlertListeners = new Set<(item: AdminNotificationItem) => void>();

export const subscribeAdminLiveAlerts = (
  listener: (item: AdminNotificationItem) => void
): (() => void) => {
  liveAlertListeners.add(listener);
  return () => {
    liveAlertListeners.delete(listener);
  };
};

export const emitAdminLiveAlert = (item: AdminNotificationItem): void => {
  liveAlertListeners.forEach((cb) => {
    try {
      cb(item);
    } catch {
      // ignore listener errors
    }
  });
};

export const isTicketAdminUnread = (ticket: SupportTicket): boolean => {
  if (typeof ticket.adminUnread === 'boolean') {
    return ticket.adminUnread;
  }
  return ticket.status === 'new';
};

const getTicketLastMessageBy = (ticket: SupportTicket): 'user' | 'support' => {
  if (ticket.lastMessageBy === 'user' || ticket.lastMessageBy === 'support') {
    return ticket.lastMessageBy;
  }
  const replies = Array.isArray(ticket.replies) ? ticket.replies : [];
  if (replies.length > 0) {
    const last = replies[replies.length - 1];
    return last.senderRole === 'admin' ? 'support' : 'user';
  }
  if (ticket.adminReply) return 'support';
  return 'user';
};

export const isTicketNewReply = (ticket: SupportTicket): boolean => {
  if (!isTicketAdminUnread(ticket)) return false;
  const replies = Array.isArray(ticket.replies) ? ticket.replies : [];
  const hasUserReply =
    replies.some((r) => r.senderRole !== 'admin') ||
    (replies.length > 0 && getTicketLastMessageBy(ticket) === 'user');
  return hasUserReply || (ticket.status !== 'new' && getTicketLastMessageBy(ticket) === 'user');
};

export const getTicketLatestActivityIso = (ticket: SupportTicket): string => {
  const replies = Array.isArray(ticket.replies) ? ticket.replies : [];
  if (replies.length > 0) {
    const lastTs = replies[replies.length - 1]?.createdAt;
    if (lastTs) return lastTs;
  }
  return ticket.adminReplyAt || ticket.createdAt;
};

export const isErrorLogUnseen = (log: ErrorLog): boolean => {
  if (log.status === 'resolved') return false;
  if (typeof log.seen === 'boolean') {
    return !log.seen;
  }
  return log.status === 'open';
};

export const getErrorGroupKey = (log: ErrorLog): string => {
  const normalizedMsg = (log.message || '').trim().replace(/\s+/g, ' ');
  return `${log.source}::${(log.code || '').trim()}::${normalizedMsg}`;
};

export const buildTicketAlertItem = (ticket: SupportTicket): AdminNotificationItem => {
  const isReply = isTicketNewReply(ticket);
  return {
    id: `ticket:${ticket.id}`,
    kind: isReply ? 'ticket_reply' : 'new_ticket',
    targetId: ticket.id,
    targetTab: 'tickets',
    title: isReply
      ? `رد جديد · ${ticket.senderName}`
      : `تذكرة جديدة · ${ticket.senderName}`,
    subtitle: ticket.ticketType,
    timestamp: getTicketLatestActivityIso(ticket),
    unread: isTicketAdminUnread(ticket),
  };
};

export const buildErrorAlertItem = (
  log: ErrorLog,
  groupIds?: string[]
): AdminNotificationItem => {
  const codeLabel = (log.code || '').trim() || log.source;
  return {
    id: `error:${getErrorGroupKey(log)}`,
    kind: 'new_error',
    targetId: log.id,
    targetTab: 'errors',
    title: `خطأ جديد · ${codeLabel}`,
    subtitle: log.message.slice(0, 72),
    timestamp: log.timestamp,
    unread: isErrorLogUnseen(log),
    errorLogIds: groupIds || [log.id],
  };
};

const getAdminSoundEnabled = (): boolean => {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SOUND_PREF_KEY) === 'true';
  } catch {
    return false;
  }
};

let sharedAudioCtx: AudioContext | null = null;

export const playAdminNotificationChime = (): void => {
  if (!getAdminSoundEnabled()) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    const now = sharedAudioCtx.currentTime;
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  } catch {
    // Browser autoplay restriction or unsupported audio context
  }
};
