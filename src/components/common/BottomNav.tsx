import React from 'react';
import { Home, Gift, Clock, Award, Users, BookOpen, BarChart3, LifeBuoy, Trophy, AlertTriangle } from 'lucide-react';
import { Role } from '../../types';

interface BottomNavProps {
  role: Role;
  activeTab: string;
  onTabChange: (tabId: string) => void;
  badges?: Record<string, number | boolean>;
}

export const BottomNav: React.FC<BottomNavProps> = ({ role, activeTab, onTabChange, badges }) => {
  // Navigation tabs config based on active Role
  const getTabs = () => {
    switch (role) {
      case 'student':
        return [
          { id: 'home', label: 'الرئيسية', icon: Home },
          { id: 'rewards', label: 'المتجر', icon: Gift },
          { id: 'history', label: 'سجلي', icon: Clock },
          { id: 'achievements', label: 'إنجازاتي', icon: Award },
        ];
      case 'teacher':
        return [
          { id: 'circles', label: 'الحلقات', icon: BookOpen },
          { id: 'attendance_log', label: 'سجل الحضور', icon: Clock },
          { id: 'evaluations', label: 'التقييمات', icon: Award },
        ];
      case 'supervisor':
        return [
          { id: 'attention', label: 'الترتيب', icon: Trophy },
          { id: 'teachers', label: 'المعلمون', icon: Users },
          { id: 'exam_requests', label: 'الاختبارات', icon: BookOpen },
          { id: 'stats', label: 'الإحصائيات', icon: BarChart3 },
          { id: 'redemptions', label: 'المطالبات', icon: Gift },
        ];
      case 'admin':
        return [
          { id: 'students', label: 'الطلاب', icon: Users },
          { id: 'rewards_mgmt', label: 'المتجر', icon: Gift },
          { id: 'tickets', label: 'الدعم', icon: LifeBuoy },
          { id: 'audit', label: 'السجل', icon: Clock },
          { id: 'errors', label: 'الأخطاء', icon: AlertTriangle },
        ];
      default:
        return [];
    }
  };

  const tabs = getTabs();

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-lg px-2 pb-safe md:hidden">
      <div
        className="grid items-center h-16 max-w-md mx-auto"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const rawBadge = badges ? badges[tab.id] : undefined;
          const numericBadge = typeof rawBadge === 'number' ? rawBadge : 0;
          const showNumericBadge = typeof rawBadge === 'number' && numericBadge > 0;
          const showBooleanDot = rawBadge === true;
          const badgeColorClass =
            tab.id === 'errors' ? 'bg-rose-600' : 'bg-amber-500';

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`flex flex-col items-center justify-center h-full min-h-[44px] transition-colors relative cursor-pointer ${
                isActive ? 'text-teal-700 font-bold' : 'text-slate-500 hover:text-slate-800 font-medium'
              }`}
              aria-label={tab.label}
              aria-current={isActive ? 'page' : undefined}
            >
              <div
                className={`px-2.5 py-1 rounded-xl transition-all relative ${
                  isActive ? 'bg-teal-50 text-teal-700' : ''
                }`}
              >
                <Icon className="w-5 h-5 stroke-[2.2]" />
                {showNumericBadge ? (
                  <span
                    dir="ltr"
                    className={`absolute -top-1 -right-0.5 ${badgeColorClass} text-white text-[9px] font-mono font-black tabular-nums rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center border-2 border-white shadow-xs`}
                  >
                    {numericBadge > 99 ? '99+' : numericBadge}
                  </span>
                ) : showBooleanDot ? (
                  <span
                    className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ${badgeColorClass} border-2 border-white`}
                  />
                ) : null}
              </div>
              <span
                className={`text-[10px] mt-0.5 tracking-tight ${
                  isActive ? 'font-extrabold text-teal-800' : ''
                }`}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
