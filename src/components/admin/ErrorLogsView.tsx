import React, { useState, useEffect } from 'react';
import { repository, subscribeToDataChanges } from '../../services/storageService';
import { ErrorLog, ErrorLogSource, User } from '../../types';
import {
  Search,
  RefreshCw,
  Trash2,
  X,
  CheckCircle2,
  RotateCcw,
  AlertTriangle,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  ShieldCheck,
} from 'lucide-react';
import { formatHijriDateTime } from '../../utils/dateUtils';
import { ConfirmationModal } from '../common/ConfirmationModal';
import { useToast } from '../../context/ToastContext';

interface ErrorLogsViewProps {
  currentUser?: User;
}

const SOURCE_LABELS: Record<ErrorLogSource, string> = {
  firestore: 'قاعدة البيانات',
  runtime: 'خطأ برمجي',
  promise: 'عملية غير مكتملة',
  react: 'واجهة المستخدم',
  auth: 'المصادقة',
  network: 'الشبكة',
};

const ROLE_LABELS: Record<string, string> = {
  admin: 'الدعم الفني',
  supervisor: 'مدير المجمع',
  teacher: 'معلم',
  student: 'طالب',
  guest: 'زائر',
};

export const ErrorLogsView: React.FC<ErrorLogsViewProps> = ({ currentUser }) => {
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | ErrorLogSource>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ErrorLog | null>(null);
  const [clearMode, setClearMode] = useState<'resolved' | 'all' | null>(null);
  const [, setTick] = useState(0);
  const { showToast } = useToast();

  useEffect(() => {
    void repository.refreshErrorLogs(false);
    const unsub = subscribeToDataChanges(() => {
      setTick((t) => t + 1);
    });
    return unsub;
  }, []);

  const logs = repository.getErrorLogs();
  const hasMoreLogs = repository.hasMoreErrorLogs();

  const openCount = logs.filter((l) => l.status === 'open').length;
  const resolvedCount = logs.filter((l) => l.status === 'resolved').length;

  const filteredLogs = logs.filter((log) => {
    if (sourceFilter !== 'all' && log.source !== sourceFilter) return false;
    if (statusFilter !== 'all' && log.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const haystack = [
        log.message,
        log.code,
        log.context,
        log.userName,
        log.url,
        log.stack,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const handleManualRefresh = async () => {
    setRefreshing(true);
    await repository.refreshErrorLogs(true);
    setTick((t) => t + 1);
    setRefreshing(false);
  };

  const handleLoadOlder = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    const res = await repository.loadOlderErrorLogs();
    setTick((t) => t + 1);
    setLoadingMore(false);
    if (res.loadedCount === 0 && !res.hasMore) {
      showToast('تم عرض جميع سجلات الأخطاء المحفوظة بالكامل.', 'info');
    }
  };

  const handleToggleStatus = async (log: ErrorLog) => {
    if (busyId) return;
    setBusyId(log.id);
    const nextStatus = log.status === 'open' ? 'resolved' : 'open';
    const actorName = currentUser?.role === 'admin' ? 'الدعم الفني' : currentUser?.name || 'الدعم الفني';
    const res = await repository.updateErrorLogStatus(log.id, nextStatus, actorName);
    showToast(res.message, res.success ? 'success' : 'error');
    setBusyId(null);
  };

  const handleConfirmDeleteSingle = async () => {
    if (!deleteTarget) return;
    const targetId = deleteTarget.id;
    setDeleteTarget(null);
    setBusyId(targetId);
    const res = await repository.deleteErrorLog(targetId);
    showToast(res.message, res.success ? 'info' : 'error');
    setBusyId(null);
  };

  const handleConfirmClear = async () => {
    if (!clearMode) return;
    const mode = clearMode;
    setClearMode(null);
    setRefreshing(true);
    const res = await repository.clearErrorLogs(mode);
    showToast(res.message, res.success ? 'info' : 'error');
    setRefreshing(false);
  };

  const handleCopyDetails = async (log: ErrorLog) => {
    const payload = [
      `ID: ${log.id}`,
      `Time: ${log.timestamp}`,
      `Source: ${log.source} | Severity: ${log.severity} | Status: ${log.status}`,
      log.code ? `Code: ${log.code}` : '',
      `Message: ${log.message}`,
      log.context ? `Context: ${log.context}` : '',
      log.url ? `URL: ${log.url}` : '',
      log.userName ? `User: ${log.userName} (${log.userRole || 'guest'}) ${log.userId || ''}` : '',
      log.userAgent ? `User-Agent: ${log.userAgent}` : '',
      log.stack ? `\nStack:\n${log.stack}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await navigator.clipboard.writeText(payload);
      setCopiedId(log.id);
      showToast('تم نسخ تفاصيل الخطأ بنجاح.', 'success');
      setTimeout(() => setCopiedId((prev) => (prev === log.id ? null : prev)), 2000);
    } catch {
      showToast('تعذر النسخ التلقائي — يرجى تحديد النص ونسخه يدوياً.', 'error');
    }
  };

  return (
    <div className="space-y-3">
      {/* Compact Summary Strip */}
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => setStatusFilter('open')}
          className={`p-3 rounded-2xl border text-right transition-colors cursor-pointer ${
            statusFilter === 'open'
              ? 'bg-rose-50 border-rose-300'
              : 'bg-white border-slate-200 hover:bg-slate-50'
          }`}
        >
          <span className="block text-[11px] font-bold text-slate-500">أخطاء مفتوحة</span>
          <span
            className={`block text-lg font-black tabular-nums font-mono mt-0.5 ${
              openCount > 0 ? 'text-rose-600' : 'text-emerald-600'
            }`}
          >
            {openCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('resolved')}
          className={`p-3 rounded-2xl border text-right transition-colors cursor-pointer ${
            statusFilter === 'resolved'
              ? 'bg-emerald-50 border-emerald-300'
              : 'bg-white border-slate-200 hover:bg-slate-50'
          }`}
        >
          <span className="block text-[11px] font-bold text-slate-500">تم حلها</span>
          <span className="block text-lg font-black tabular-nums font-mono text-emerald-700 mt-0.5">
            {resolvedCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`p-3 rounded-2xl border text-right transition-colors cursor-pointer ${
            statusFilter === 'all'
              ? 'bg-indigo-50 border-indigo-300'
              : 'bg-white border-slate-200 hover:bg-slate-50'
          }`}
        >
          <span className="block text-[11px] font-bold text-slate-500">إجمالي السجلات</span>
          <span className="block text-lg font-black tabular-nums font-mono text-slate-900 mt-0.5">
            {logs.length}
          </span>
        </button>
      </div>

      {/* Filters & Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث في الرسالة، الرمز، المستخدم، أو المسار..."
            className="w-full pr-9 pl-3 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-hidden focus:border-indigo-600 min-h-[40px]"
          />
        </div>

        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as 'all' | ErrorLogSource)}
          aria-label="تصفية حسب مصدر الخطأ"
          className="px-3 py-2 text-xs rounded-xl bg-white border border-slate-200 text-slate-700 min-h-[40px] cursor-pointer"
        >
          <option value="all">كل المصادر</option>
          <option value="firestore">قاعدة البيانات</option>
          <option value="runtime">خطأ برمجي</option>
          <option value="promise">عملية غير مكتملة</option>
          <option value="react">واجهة المستخدم</option>
          <option value="auth">المصادقة</option>
          <option value="network">الشبكة</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'open' | 'resolved')}
          aria-label="تصفية حسب حالة الخطأ"
          className="px-3 py-2 text-xs rounded-xl bg-white border border-slate-200 text-slate-700 min-h-[40px] cursor-pointer"
        >
          <option value="all">كل الحالات</option>
          <option value="open">مفتوحة فقط</option>
          <option value="resolved">المحلولة فقط</option>
        </select>

        <button
          type="button"
          onClick={() => void handleManualRefresh()}
          disabled={refreshing}
          className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px] shrink-0"
          title="تحديث سجلات الأخطاء من قاعدة البيانات"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>تحديث</span>
        </button>

        {resolvedCount > 0 && (
          <button
            type="button"
            onClick={() => setClearMode('resolved')}
            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px] shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>مسح المحلولة</span>
          </button>
        )}

        {logs.length > 0 && (
          <button
            type="button"
            onClick={() => setClearMode('all')}
            className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px] shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>مسح الكل</span>
          </button>
        )}
      </div>

      {/* Error Logs List */}
      <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden shadow-xs">
        {filteredLogs.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 mx-auto flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <p className="text-xs font-bold text-slate-700">
              {logs.length === 0
                ? 'لا توجد أخطاء مسجلة — الموقع يعمل بشكل سليم.'
                : 'لا توجد سجلات أخطاء تطابق الفلاتر الحالية.'}
            </p>
            <p className="text-[11px] text-slate-400">
              يتم التقاط أخطاء الواجهة والبرمجة وقاعدة البيانات تلقائياً وحفظها هنا للمراجعة.
            </p>
          </div>
        ) : (
          filteredLogs.map((log) => {
            const isExpanded = expandedId === log.id;
            const isResolved = log.status === 'resolved';
            const isWarning = log.severity === 'warning';
            const roleLabel = ROLE_LABELS[log.userRole || 'guest'] || 'مستخدم';

            return (
              <div
                key={log.id}
                className={`p-3.5 transition-colors ${
                  isResolved ? 'bg-slate-50/40' : 'hover:bg-slate-50/70'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0 space-y-1.5">
                    {/* Top Metadata Row */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-md border ${
                            isWarning
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {isWarning ? (
                            <AlertTriangle className="w-3 h-3" />
                          ) : (
                            <AlertCircle className="w-3 h-3" />
                          )}
                          <span>{isWarning ? 'تحذير' : 'خطأ'}</span>
                        </span>

                        <span className="text-[10px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold">
                          {SOURCE_LABELS[log.source] || log.source}
                        </span>

                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-md font-bold ${
                            isResolved
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                          }`}
                        >
                          {isResolved ? 'تم الحل' : 'مفتوح'}
                        </span>

                        {log.code && (
                          <span
                            dir="ltr"
                            className="text-[10px] px-2 py-0.5 rounded-md bg-slate-900 text-slate-100 font-mono"
                          >
                            {log.code}
                          </span>
                        )}
                      </div>

                      <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                        {formatHijriDateTime(log.timestamp)}
                      </span>
                    </div>

                    {/* Error Message */}
                    <p
                      className={`text-xs font-bold leading-relaxed break-words ${
                        isResolved ? 'text-slate-500 line-through' : 'text-slate-900'
                      }`}
                    >
                      {log.message}
                    </p>

                    {/* Context & User Summary */}
                    <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[11px] text-slate-500">
                      <span>
                        المستخدم:{' '}
                        <strong className="text-slate-700">
                          {log.userName || 'غير محدد'}
                        </strong>{' '}
                        ({roleLabel})
                      </span>
                      {log.context && (
                        <span className="font-mono text-[10px] text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                          {log.context}
                        </span>
                      )}
                      {log.url && (
                        <span dir="ltr" className="font-mono text-[10px] text-slate-400 truncate max-w-[220px]">
                          {log.url}
                        </span>
                      )}
                    </div>

                    {/* Technical Expand/Copy Bar */}
                    <div className="flex items-center gap-2 pt-1 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : log.id)}
                        className="text-[11px] font-bold text-indigo-700 hover:text-indigo-900 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="w-3.5 h-3.5" />
                            <span>إخفاء التفاصيل التقنية</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="w-3.5 h-3.5" />
                            <span>عرض التفاصيل التقنية</span>
                          </>
                        )}
                      </button>

                      <span className="text-slate-300">•</span>

                      <button
                        type="button"
                        onClick={() => void handleCopyDetails(log)}
                        className="text-[11px] font-bold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === log.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span className="text-emerald-700">تم النسخ</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>نسخ التقرير</span>
                          </>
                        )}
                      </button>
                    </div>

                    {/* Expanded Diagnostic Details */}
                    {isExpanded && (
                      <div className="mt-2 rounded-xl bg-slate-950 text-slate-100 p-3 space-y-2 text-[11px] border border-slate-800">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-slate-300">
                          <div>
                            <span className="text-slate-400">معرف السجل: </span>
                            <span dir="ltr" className="font-mono text-slate-100">
                              {log.id}
                            </span>
                          </div>
                          {log.userId && (
                            <div>
                              <span className="text-slate-400">UID: </span>
                              <span dir="ltr" className="font-mono text-slate-100">
                                {log.userId}
                              </span>
                            </div>
                          )}
                          {log.resolvedAt && (
                            <div>
                              <span className="text-slate-400">تاريخ الحل: </span>
                              <span>{formatHijriDateTime(log.resolvedAt)}</span>
                              {log.resolvedBy ? ` (${log.resolvedBy})` : ''}
                            </div>
                          )}
                          {log.userAgent && (
                            <div className="sm:col-span-2">
                              <span className="text-slate-400">المتصفح / الجهاز: </span>
                              <span dir="ltr" className="font-mono text-[10px] text-slate-300 break-all">
                                {log.userAgent}
                              </span>
                            </div>
                          )}
                        </div>
                        {log.stack ? (
                          <pre
                            dir="ltr"
                            className="p-2.5 rounded-lg bg-slate-900 text-rose-200 font-mono text-[10px] leading-relaxed overflow-x-auto max-h-60 whitespace-pre-wrap break-words border border-slate-800"
                          >
                            {log.stack}
                          </pre>
                        ) : (
                          <p className="text-[10px] text-slate-400">
                            لا يوجد تتبع مكدس (Stack Trace) إضافي لهذا الخطأ.
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === log.id}
                      onClick={() => void handleToggleStatus(log)}
                      title={isResolved ? 'إعادة فتح السجل' : 'تحديد كـ تم الحل'}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 ${
                        isResolved
                          ? 'border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-300 text-slate-700'
                          : 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {isResolved ? (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>إعادة فتح</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>تم الحل</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={busyId === log.id}
                      onClick={() => setDeleteTarget(log)}
                      title="حذف سجل الخطأ"
                      aria-label="حذف سجل الخطأ"
                      className="w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors cursor-pointer border border-transparent hover:border-rose-100 disabled:opacity-50"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Pagination Footer */}
      {logs.length > 0 && (
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-[11px] font-bold text-slate-500">
            السجلات المعروضة: {filteredLogs.length} (المحملة حالياً: {logs.length})
          </span>
          {hasMoreLogs && (
            <button
              type="button"
              onClick={() => void handleLoadOlder()}
              disabled={loadingMore}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 border border-slate-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingMore ? 'animate-spin' : ''}`} />
              <span>{loadingMore ? 'جارٍ تحميل سجلات أقدم...' : 'تحميل سجلات أقدم'}</span>
            </button>
          )}
        </div>
      )}

      {/* Confirmation Modal: Delete Single Error Log */}
      {deleteTarget && (
        <ConfirmationModal
          isOpen={!!deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => void handleConfirmDeleteSingle()}
          title="حذف سجل الخطأ"
          message={`هل أنت متأكد من حذف سجل الخطأ التالي نهائياً؟\n\n"${deleteTarget.message}"`}
          confirmText="نعم، حذف السجل"
          cancelText="إلغاء"
          type="danger"
        />
      )}

      {/* Confirmation Modal: Clear Error Logs */}
      {clearMode && (
        <ConfirmationModal
          isOpen={!!clearMode}
          onClose={() => setClearMode(null)}
          onConfirm={() => void handleConfirmClear()}
          title={clearMode === 'resolved' ? 'مسح السجلات المحلولة' : 'مسح جميع سجلات الأخطاء'}
          message={
            clearMode === 'resolved'
              ? `سيتم حذف ${resolvedCount} من سجلات الأخطاء التي تم حلها نهائياً مع الإبقاء على الأخطاء المفتوحة.`
              : `سيتم حذف جميع سجلات الأخطاء المحملة حالياً (${logs.length} سجل) نهائياً.`
          }
          confirmText="نعم، تنفيذ المسح"
          cancelText="إلغاء"
          type="danger"
        />
      )}
    </div>
  );
};
