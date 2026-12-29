import React from 'react';
import { Home, Package, ShoppingCart, FileText, Menu } from 'lucide-react';
import { ActiveSession, Language, NavTab } from '../types';
import { canAccessTab, getSessionPermissions } from '../utils/permissions';

interface BottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenMenu: () => void;
  lang: Language;
  session: ActiveSession;
  mobileMenuOpen: boolean;
}

interface BottomNavItem {
  id: NavTab;
  labelBn: string;
  labelEn: string;
  Icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_TABS: BottomNavItem[] = [
  { id: 'dashboard', labelBn: 'হোম', labelEn: 'Home', Icon: Home },
  { id: 'stock', labelBn: 'স্টক', labelEn: 'Stock', Icon: Package },
  { id: 'pos', labelBn: 'বিক্রি', labelEn: 'Sell', Icon: ShoppingCart },
  { id: 'sales-invoices', labelBn: 'হিসাব', labelEn: 'Account', Icon: FileText },
];

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onSelectTab,
  onOpenMenu,
  lang,
  session,
  mobileMenuOpen,
}) => {
  const perms = getSessionPermissions(session);
  const visibleTabs = PRIMARY_TABS.filter((item) =>
    canAccessTab(item.id, session.role, perms)
  );

  const isTabActive = (id: NavTab) => {
    if (mobileMenuOpen) return false;
    if (id === 'sales-invoices') {
      return activeTab === 'sales-invoices' || activeTab === 'invoices';
    }
    return activeTab === id;
  };

  return (
    <nav
      aria-label={lang === 'bn' ? 'নিচের নেভিগেশন' : 'Bottom navigation'}
      className="hn-bottom-nav no-print md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#8C0D18] text-white rounded-tr-[28px] rounded-tl-[16px] shadow-[0_-10px_28px_-8px_rgba(31,18,20,0.34)] pb-[env(safe-area-inset-bottom)] overflow-hidden"
    >
      <div className="h-16 px-2 flex items-center justify-around gap-1">
        {visibleTabs.map(({ id, labelBn, labelEn, Icon }) => {
          const active = isTabActive(id);
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex-1 h-full flex flex-col items-center justify-center gap-1 transition-all duration-150 cursor-pointer select-none ${
                active ? 'text-white' : 'text-white/60 hover:text-white/90'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="hn-bottom-nav-indicator absolute top-0 w-9 h-[3px] rounded-b-full bg-white"
                />
              )}
              <Icon className={`w-5 h-5 transition-transform duration-150 ${active ? 'scale-105' : ''}`} />
              <span
                className={`text-[10.5px] leading-none truncate max-w-full px-1 ${
                  active ? 'font-bold' : 'font-medium'
                }`}
              >
                {lang === 'bn' ? labelBn : labelEn}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={onOpenMenu}
          aria-expanded={mobileMenuOpen}
          className={`relative flex-1 h-full flex flex-col items-center justify-center gap-1 transition-all duration-150 cursor-pointer select-none ${
            mobileMenuOpen ? 'text-white' : 'text-white/60 hover:text-white/90'
          }`}
        >
          {mobileMenuOpen && (
            <span
              aria-hidden="true"
              className="hn-bottom-nav-indicator absolute top-0 w-9 h-[3px] rounded-b-full bg-white"
            />
          )}
          <Menu className="w-5 h-5" />
          <span
            className={`text-[10.5px] leading-none truncate max-w-full px-1 ${
              mobileMenuOpen ? 'font-bold' : 'font-medium'
            }`}
          >
            {lang === 'bn' ? 'মেনু' : 'Menu'}
          </span>
        </button>
      </div>
    </nav>
  );
};
