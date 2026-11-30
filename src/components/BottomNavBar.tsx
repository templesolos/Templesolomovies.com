import { memo, type ComponentType } from 'react';
import { Clapperboard, Download, Gamepad2, Menu, MessageCircle, Search, User } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { TempleNavHomeIcon } from './TempleLogo';

export type MobileNavTab =
  | 'home'
  | 'reels'
  | 'chat'
  | 'search'
  | 'downloads'
  | 'games'
  | 'profile'
  | 'menu';

interface BottomNavBarProps {
  activeTab: MobileNavTab;
  activeDownloadsCount?: number;
  unreadChatCount?: number;
  menuNotificationCount?: number;
  onSelectHome: () => void;
  onSelectReels: () => void;
  onSelectChat: () => void;
  onSelectSearch: () => void;
  onSelectDownloads: () => void;
  onSelectGames: () => void;
  onSelectProfile: () => void;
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
  onSelectDownloads,
  onSelectGames,
  onSelectProfile,
  onSelectMenu,
}: BottomNavBarProps) {
  const { t } = useLanguage();
  const { isMicBusy } = usePWAInstall();

  if (isMicBusy) {
    return null;
  }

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
    { id: 'downloads', label: t('navDownloads'), icon: Download, onClick: onSelectDownloads },
    { id: 'games', label: 'Games', icon: Gamepad2, onClick: onSelectGames },
    { id: 'profile', label: t('navProfile'), icon: User, onClick: onSelectProfile },
    { id: 'menu', label: 'Menu', icon: Menu, onClick: onSelectMenu },
  ];

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-[#27272A] bg-[#0A0A0C]/98 pb-[env(safe-area-inset-bottom)] touch-manipulation overflow-hidden"
    >
      <div className="grid grid-cols-8 items-center min-h-[60px] max-w-2xl mx-auto px-0.5">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={tab.onClick}
              aria-current={active ? 'page' : undefined}
              className={`relative min-h-[48px] min-w-0 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active ? 'text-[#E6A93C]' : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
              }`}
            >
              <span className="relative">
                <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                {tab.id === 'downloads' && activeDownloadsCount > 0 && (
                  <span className="absolute -right-2 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E6A93C] px-1 font-mono text-[9px] font-bold text-[#0A0A0C]">
                    {activeDownloadsCount}
                  </span>
                )}
                {tab.id === 'chat' && unreadChatCount > 0 && (
                  <span className="absolute -right-2 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9px] font-bold text-white">
                    {unreadChatCount > 99 ? '99+' : unreadChatCount}
                  </span>
                )}
                {tab.id === 'menu' && menuNotificationCount > 0 && (
                  <span className="absolute -right-2 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9px] font-bold text-white">
                    {menuNotificationCount > 99 ? '99+' : menuNotificationCount}
                  </span>
                )}
              </span>
              <span className="text-[9.5px] font-medium tracking-tight leading-none max-w-full truncate px-0.5">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
