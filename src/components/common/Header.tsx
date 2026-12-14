import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { LogOut, ChevronDown, ShieldCheck } from 'lucide-react';
import logoZuhaia from '../../assets/logo-zuhaia-transparent.png';
import { SupportInboxButton } from '../support/SupportInboxButton';
import { FirestoreStatusBadge } from './FirestoreStatusBadge';

interface HeaderProps {
  onResetData?: () => void;
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'الدعم الفني',
  supervisor: 'مدير المجمع',
  teacher: 'معلم حلقة',
  student: 'طالب',
};

export const Header: React.FC<HeaderProps> = () => {
  const { currentUser, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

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

  const userInitial = (currentUser?.name || 'م').trim().charAt(0) || 'م';
  const roleLabel = currentUser ? ROLE_LABELS[currentUser.role] || currentUser.role : '';
  const headerSubtitle = currentUser
    ? currentUser.role === 'student'
      ? currentUser.name?.trim() || roleLabel
      : roleLabel
    : '';

  return (
    <header className="sticky top-0 z-40 h-14 md:h-16 bg-gradient-to-l from-[#064e45] to-[#0b6b5e] border-b border-[#d4af37] shadow-xs">
      {/* Subtle 5% Opacity Islamic Geometric Pattern Overlay */}
      <svg
        aria-hidden="true"
        className="absolute inset-0 w-full h-full opacity-[0.05] pointer-events-none select-none overflow-hidden"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern
            id="zuhaiaUnifiedIslamicHeaderPattern"
            width="48"
            height="48"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M24 2 L30 14 L42 14 L33 24 L42 34 L30 34 L24 46 L18 34 L6 34 L15 24 L6 14 L18 14 Z"
              fill="none"
              stroke="#ffffff"
              strokeWidth="1.2"
            />
            <circle
              cx="24"
              cy="24"
              r="5"
              fill="none"
              stroke="#ffffff"
              strokeWidth="1"
            />
            <path
              d="M0 0 L12 12 M48 0 L36 12 M0 48 L12 36 M48 48 L36 36"
              stroke="#ffffff"
              strokeWidth="0.9"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#zuhaiaUnifiedIslamicHeaderPattern)" />
      </svg>

      <div className="relative h-full max-w-5xl mx-auto px-3 sm:px-4 flex items-center justify-between gap-3">
        {/* Right (RTL Start): 40px Logo in white 12px-radius square + Title & Role Subtitle */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-[12px] bg-white p-1 flex items-center justify-center shrink-0 shadow-xs">
            <img
              src={logoZuhaia}
              alt="شعار حلقات زهية لنجاوي"
              className="w-full h-full object-contain"
              loading="eager"
            />
          </div>
          <div className="min-w-0 flex flex-col justify-center">
            <span className="text-[16px] sm:text-[18px] font-extrabold text-white leading-tight truncate">
              حلقات زهية لنجاوي
            </span>
            {headerSubtitle && (
              <span className="text-[10.5px] font-medium text-teal-100/80 leading-tight truncate mt-0.5">
                {headerSubtitle}
              </span>
            )}
          </div>
        </div>

        {/* Left (RTL End): Disconnected Status Badge + Support Inbox + Account Menu */}
        <div className="flex items-center gap-1.5 shrink-0">
          <FirestoreStatusBadge compact />
          {currentUser && <SupportInboxButton variant="dark" />}
          {currentUser && (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                className="min-h-[40px] pl-2.5 pr-1.5 py-1 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white flex items-center gap-2 transition-colors cursor-pointer"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-label="قائمة الحساب"
              >
                <span className="w-7 h-7 rounded-full bg-[#e5c158] text-[#064e45] text-xs font-black flex items-center justify-center shrink-0">
                  {currentUser.role === 'admin' ? (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  ) : (
                    userInitial
                  )}
                </span>
                <span className="hidden sm:inline max-w-[130px] text-xs font-bold truncate">
                  {currentUser.name}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-white/80 transition-transform ${
                    menuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute left-0 mt-2 w-64 sm:w-72 bg-white rounded-2xl border border-slate-200 shadow-xl py-2 px-2 text-right z-50 space-y-1.5 animate-fade-in"
                >
                  <div className="px-2.5 py-2 border-b border-slate-100 flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-sm font-black flex items-center justify-center shrink-0">
                      {currentUser.role === 'admin' ? (
                        <ShieldCheck className="w-4 h-4 text-teal-800" />
                      ) : (
                        userInitial
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900 truncate">
                        {currentUser.name}
                      </p>
                      <p className="text-[11px] font-medium text-slate-500 truncate mt-0.5">
                        {roleLabel} · {currentUser.email}
                      </p>
                    </div>
                  </div>

                  {currentUser.role === 'admin' && (
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-indigo-900">
                        <ShieldCheck className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                        <span>صلاحية: إدارة النظام الكاملة</span>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        تشمل إدارة بيانات الطلاب والحلقات، التعديل الإداري للنقاط (IT)، المتجر، قواعد النقاط، معالجة تذاكر الدعم، ومراجعة سجل التدقيق.
                      </p>
                    </div>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      logout();
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span>تسجيل الخروج</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
