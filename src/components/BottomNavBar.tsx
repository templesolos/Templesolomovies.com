import { memo, type ComponentType } from 'react';
import { Clapperboard, Menu, MessageCircle, Search } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { TempleNavHomeIcon } from './TempleLogo';

export type MobileNavTab = 'home' | 'reels' | 'chat' | 'search' | 'menu';

interface BottomNavBarProps {
  activeTab: MobileNavTab;
  activeDownloadsCount?: number;
  unreadChatCount?: number;
  menuNotificationCount?: number;
  onSelectHome: () => void;
  onSelectReels: () => void;
  onSelectChat: () => void;
  onSelectSearch: () => void;
  onSelectMenu: () => void;
}

export const BottomNavBar = memo(function BottomNavBar({
  activeTab,
  activeDownloadsCount = 0,
  unreadChatCount = 0,
  menuNotificationCount = 0,
  onSelectHome,
  onSelectReels,
  onSelectChat,
  onSelectSearch,
  onSelectMenu,
}: BottomNavBarProps) {
  const { t } = useLanguage();
  const { isMicBusy } = usePWAInstall();

  if (isMicBusy) {
    return null;
  }

  const menuBadgeCount = menuNotificationCount + activeDownloadsCount;

  const tabs: Array<{
    id: MobileNavTab;
    label: string;
    icon: ComponentType<{ className?: string }>;
    onClick: () => void;
  }> = [
    { id: 'home', label: t('navHome'), icon: TempleNavHomeIcon, onClick: onSelectHome },
    { id: 'reels', label: 'Reels', icon: Clapperboard, onClick: onSelectReels },
    { id: 'chat', label: 'Messages', icon: MessageCircle, onClick: onSelectChat },
    { id: 'search', label: t('navSearch'), icon: Search, onClick: onSelectSearch },
    { id: 'menu', label: 'Menu', icon: Menu, onClick: onSelectMenu },
  ];

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-white/[0.09] bg-[#07070A]/94 backdrop-blur-md [transform:translateZ(0)] pb-[env(safe-area-inset-bottom)] touch-manipulation overflow-hidden shadow-[0_-12px_36px_rgba(0,0,0,0.65)]"
    >
      <div
        aria-hidden="true"
        className="studio-hairline-gold pointer-events-none absolute inset-x-0 top-0 h-[1px]"
      />
      <div className="grid grid-cols-5 items-center min-h-[60px] max-w-2xl mx-auto px-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={tab.onClick}
              aria-current={active ? 'page' : undefined}
              className={`relative min-h-[48px] min-w-0 flex flex-col items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer ${
                active ? 'text-[#F5C563]' : 'text-[#8E8E98] hover:text-[#FAFAFA]'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 h-[2px] w-7 rounded-full bg-[#E6A93C] shadow-[0_0_10px_rgba(230,169,60,0.85)]"
                />
              )}

              <span className="relative">
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                {tab.id === 'chat' && unreadChatCount > 0 && (
                  <span className="absolute -right-2.5 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 font-mono text-[9px] font-bold text-white shadow">
                    {unreadChatCount > 99 ? '99+' : unreadChatCount}
                  </span>
                )}
                {tab.id === 'menu' && menuBadgeCount > 0 && (
                  <span
                    className={`absolute -right-2.5 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 font-mono text-[9px] font-bold shadow ${
                      menuNotificationCount > 0
                        ? 'bg-rose-500 text-white'
                        : 'bg-[#E6A93C] text-[#050507]'
                    }`}
                  >
                    {menuBadgeCount > 99 ? '99+' : menuBadgeCount}
                  </span>
                )}
              </span>
              <span className="text-[11px] font-medium tracking-tight leading-none max-w-full truncate px-1">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
