import React, { useState, useEffect, useRef } from 'react';
import { User } from '../../types';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import {
  isErrorLogUnseen,
  isTicketAdminUnread,
  playAdminNotificationChime,
  subscribeAdminLiveAlerts,
} from '../../services/adminNotifications';
import { useToast } from '../../context/ToastContext';
import { BottomNav } from '../common/BottomNav';
import { StudentsManagement, PendingTicketStudentAction } from './StudentsManagement';
import { RewardsManagement } from './RewardsManagement';
import { AuditLogView } from './AuditLogView';
import { SupportTicketsManager } from './SupportTicketsManager';
import { ErrorLogsView } from './ErrorLogsView';
import {
  Users,
  Gift,
  Clock,
  ShieldCheck,
  LifeBuoy,
  AlertTriangle,
  SlidersHorizontal,
  CheckCheck,
} from 'lucide-react';

interface AdminViewProps {
  currentUser: User;
}

type AdminTab = 'students' | 'rewards_mgmt' | 'tickets' | 'audit' | 'errors';
type SystemSubTab = 'audit' | 'errors';

const SYSTEM_TABS: ReadonlyArray<SystemSubTab> = ['audit', 'errors'];
const TOAST_THROTTLE_MS = 10_000;

export const AdminView: React.FC<AdminViewProps> = ({ currentUser }) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('students');
  const [lastSystemTab, setLastSystemTab] = useState<SystemSubTab>('audit');
  const [refreshKey, setRefreshKey] = useState(0);
  const [pendingTicketAction, setPendingTicketAction] =
    useState<PendingTicketStudentAction | null>(null);
  const [focusedTicketId, setFocusedTicketId] = useState<string | null>(null);
  const [focusedErrorId, setFocusedErrorId] = useState<string | null>(null);
  const [isTabHidden, setIsTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );

  const lastToastAtRef = useRef<number>(0);
  const originalTitleRef = useRef<string>(
    typeof document !== 'undefined' ? document.title : 'حلقات زهية لنجاوي'
  );
  const { showToast } = useToast();

  useEffect(() => {
    return subscribeToDataChanges(() => setRefreshKey((k) => k + 1));
  }, []);

  // Real-time Toast (throttled max 1 per 10s) + optional notification chime
  useEffect(() => {
    return subscribeAdminLiveAlerts((item) => {
      playAdminNotificationChime();

      const now = Date.now();
      if (now - lastToastAtRef.current < TOAST_THROTTLE_MS) {
        return;
      }
      lastToastAtRef.current = now;

      showToast(
        item.title,
        item.kind === 'new_error' ? 'error' : 'info',
        undefined,
        {
          actionLabel: 'عرض',
          onAction: () => {
            if (item.targetTab === 'tickets') {
              repository.markSupportTicketAdminRead(item.targetId);
              setActiveTab('tickets');
              setFocusedTicketId(item.targetId);
            } else {
              void repository.markErrorLogsSeen(item.errorLogIds || [item.targetId]);
              setActiveTab('errors');
              setLastSystemTab('errors');
              setFocusedErrorId(item.targetId);
            }
          },
        }
      );
    });
  }, [showToast]);

  // Track background visibility for document.title updates
  useEffect(() => {
    const handleVisibility = () => {
      setIsTabHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      document.title = originalTitleRef.current;
    };
  }, []);

  const handleUpdate = () => setRefreshKey((k) => k + 1);

  const navigateToTab = (tab: AdminTab) => {
    setActiveTab(tab);
    if (SYSTEM_TABS.includes(tab as SystemSubTab)) {
      setLastSystemTab(tab as SystemSubTab);
    }
  };

  const students = repository.getStudents();
  const activeStudentsCount = students.filter((s) => s.active).length;
  const rewards = repository.getRewards();
  const activeRewardsCount = rewards.filter((r) => r.available).length;
  const tickets = repository.getSupportTickets();
  const openTicketsCount = tickets.filter((t) => t.status !== 'resolved').length;
  const unreadTicketsCount = tickets.filter((t) => isTicketAdminUnread(t)).length;
  const errorLogs = repository.getErrorLogs();
  const openErrorsCount = errorLogs.filter((l) => l.status !== 'resolved').length;
  const unseenErrorsCount = errorLogs.filter((l) => isErrorLogUnseen(l)).length;
  const totalUnreadAlerts = unreadTicketsCount + unseenErrorsCount;

  // Update browser tab title when in background and there are unread alerts
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isTabHidden && totalUnreadAlerts > 0) {
      document.title = `(${totalUnreadAlerts}) لوحة الدعم الفني`;
    } else {
      document.title = originalTitleRef.current;
    }
  }, [isTabHidden, totalUnreadAlerts]);

  const isSystemTabActive = SYSTEM_TABS.includes(activeTab as SystemSubTab);

  return (
    <div key={refreshKey} className="pb-24 md:pb-12 min-h-screen bg-slate-50">
      <div className="max-w-6xl mx-auto px-3 sm:px-4 pt-3.5 sm:pt-4 space-y-3.5">
        {/* Compact Single-Row Operational Strip */}
        <section
          aria-label="ملخص حالة النظام"
          className="bg-slate-900 rounded-2xl px-4 py-2.5 text-white border border-slate-800 shadow-xs flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-indigo-500/20 border border-indigo-400/25 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-indigo-300" />
            </div>
            <h1 className="text-sm font-extrabold tracking-tight text-white whitespace-nowrap">
              لوحة الدعم الفني
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 text-xs">
            <button
              type="button"
              onClick={() => navigateToTab('students')}
              className="px-2.5 py-1 rounded-lg hover:bg-white/8 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <span className="text-slate-300 font-medium">الطلاب</span>
              <span
                className={`font-black tabular-nums ${
                  activeStudentsCount > 0 ? 'text-white' : 'text-slate-400'
                }`}
              >
                {activeStudentsCount}
              </span>
              <span className="text-[11px] text-slate-300 tabular-nums">
                نشط من {students.length}
              </span>
            </button>

            <span className="hidden sm:inline-block h-4 w-px bg-slate-700" aria-hidden="true" />

            <button
              type="button"
              onClick={() => navigateToTab('rewards_mgmt')}
              className="px-2.5 py-1 rounded-lg hover:bg-white/8 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <span className="text-slate-300 font-medium">منتجات المتجر</span>
              <span
                className={`font-black tabular-nums ${
                  activeRewardsCount > 0 ? 'text-white' : 'text-slate-400'
                }`}
              >
                {activeRewardsCount}
              </span>
            </button>

            <span className="hidden sm:inline-block h-4 w-px bg-slate-700" aria-hidden="true" />

            <button
              type="button"
              onClick={() => navigateToTab('tickets')}
              className="px-2.5 py-1 rounded-lg hover:bg-white/8 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <span className="text-slate-300 font-medium">تذاكر مفتوحة</span>
              <span
                className={`font-black tabular-nums ${
                  openTicketsCount > 0 ? 'text-amber-300' : 'text-slate-400'
                }`}
              >
                {openTicketsCount}
              </span>
            </button>

            <span className="hidden sm:inline-block h-4 w-px bg-slate-700" aria-hidden="true" />

            <button
              type="button"
              onClick={() => navigateToTab('errors')}
              className={`px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer ${
                openErrorsCount > 0
                  ? 'bg-rose-500/20 border border-rose-500/40 hover:bg-rose-500/30'
                  : 'hover:bg-white/8'
              }`}
            >
              <span
                className={`font-medium ${
                  openErrorsCount > 0 ? 'text-rose-200' : 'text-slate-300'
                }`}
              >
                أخطاء مفتوحة
              </span>
              <span
                className={`font-black tabular-nums ${
                  openErrorsCount > 0 ? 'text-rose-300' : 'text-slate-400'
                }`}
              >
                {openErrorsCount}
              </span>
            </button>
          </div>
        </section>

        {/* Compact In-Page Alert Bar (appears only when unread tickets or unseen errors exist) */}
        {totalUnreadAlerts > 0 && (
          <div
            role="status"
            aria-live="polite"
            className="bg-white rounded-2xl px-3.5 py-2 border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              {unreadTicketsCount > 0 && (
                <button
                  type="button"
                  onClick={() => navigateToTab('tickets')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-bold transition-colors cursor-pointer"
                >
                  <LifeBuoy className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="tabular-nums">
                    {unreadTicketsCount === 1
                      ? 'تذكرة أو رد جديد (1)'
                      : `تذاكر وردود جديدة (${unreadTicketsCount})`}
                  </span>
                </button>
              )}

              {unseenErrorsCount > 0 && (
                <button
                  type="button"
                  onClick={() => navigateToTab('errors')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 font-bold transition-colors cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span className="tabular-nums">
                    {unseenErrorsCount === 1
                      ? 'سجل خطأ جديد (1)'
                      : `سجلات أخطاء جديدة (${unseenErrorsCount})`}
                  </span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                void repository.markAllSupportTicketsAdminRead();
                void repository.markAllErrorLogsSeen();
              }}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-800 hover:text-indigo-950 px-2 py-1 rounded-lg hover:bg-indigo-50 transition-colors cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>تعليم الكل كمقروء</span>
            </button>
          </div>
        )}

        {/* Desktop Primary Tabs — Unified Active Color & Unread/Unseen Badges */}
        <div className="hidden md:block space-y-2">
          <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-2xs">
            <button
              type="button"
              onClick={() => navigateToTab('students')}
              className={`flex-1 py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'students'
                  ? 'bg-indigo-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Users className="w-4 h-4 shrink-0" />
              <span>إدارة الطلاب والنقاط</span>
            </button>

            <button
              type="button"
              onClick={() => navigateToTab('rewards_mgmt')}
              className={`flex-1 py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'rewards_mgmt'
                  ? 'bg-indigo-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Gift className="w-4 h-4 shrink-0" />
              <span>إدارة المتجر</span>
            </button>

            <button
              type="button"
              onClick={() => navigateToTab('tickets')}
              className={`flex-1 py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'tickets'
                  ? 'bg-indigo-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <LifeBuoy className="w-4 h-4 shrink-0" />
              <span>تذاكر الدعم</span>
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
              onClick={() => navigateToTab(isSystemTabActive ? activeTab : lastSystemTab)}
              className={`flex-1 py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                isSystemTabActive
                  ? 'bg-indigo-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              <span>النظام</span>
              {unseenErrorsCount > 0 && (
                <span
                  dir="ltr"
                  className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-black tabular-nums bg-rose-600 text-white"
                >
                  {unseenErrorsCount}
                </span>
              )}
            </button>
          </div>

          {/* System Group Secondary Sub-Navigation */}
          {isSystemTabActive && (
            <div className="flex items-center gap-1.5 bg-slate-100/90 p-1 rounded-xl border border-slate-200 w-fit">
              <button
                type="button"
                onClick={() => navigateToTab('audit')}
                className={`px-3.5 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === 'audit'
                    ? 'bg-indigo-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>سجل العمليات</span>
              </button>

              <button
                type="button"
                onClick={() => navigateToTab('errors')}
                className={`px-3.5 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === 'errors'
                    ? 'bg-indigo-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>سجلات الأخطاء</span>
                {unseenErrorsCount > 0 && (
                  <span
                    dir="ltr"
                    className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-black tabular-nums bg-rose-600 text-white"
                  >
                    {unseenErrorsCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Active Tab Content */}
        {activeTab === 'students' && (
          <StudentsManagement
            adminUser={currentUser}
            onUpdate={handleUpdate}
            onNavigateToAuditLog={() => navigateToTab('audit')}
            pendingTicketAction={pendingTicketAction}
            onTicketActionComplete={(ticketId) => {
              repository.updateSupportTicket(ticketId, { status: 'resolved' });
              setPendingTicketAction(null);
              handleUpdate();
            }}
            onCancelTicketAction={() => setPendingTicketAction(null)}
          />
        )}
        {activeTab === 'rewards_mgmt' && (
          <RewardsManagement adminUser={currentUser} onUpdate={handleUpdate} />
        )}
        {activeTab === 'tickets' && (
          <SupportTicketsManager
            adminUser={currentUser}
            focusedTicketId={focusedTicketId}
            onClearFocusedTicket={() => setFocusedTicketId(null)}
            onExecuteTicketAction={(action) => {
              setPendingTicketAction(action);
              navigateToTab('students');
            }}
          />
        )}
        {activeTab === 'audit' && <AuditLogView />}
        {activeTab === 'errors' && (
          <ErrorLogsView
            adminUser={currentUser}
            focusedErrorId={focusedErrorId}
            onClearFocusedError={() => setFocusedErrorId(null)}
          />
        )}
      </div>

      <BottomNav
        role="admin"
        activeTab={activeTab}
        onTabChange={(id) => navigateToTab(id as AdminTab)}
        badges={{ tickets: unreadTicketsCount, errors: unseenErrorsCount }}
      />
    </div>
  );
};
