import { memo } from 'react';
import { Bell, User as UserIcon } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage, type AppLanguage } from '../contexts/LanguageContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { Movie } from '../types/cinema';
import { TempleLogoIcon } from './TempleLogo';
import type { UserWatchStats } from './MyStatsModal';

export type AppMainView =
  | 'home'
  | 'reels'
  | 'chat'
  | 'menu'
  | 'gemini-ai'
  | 'search'
  | 'downloads'
  | 'games'
  | 'enhancer'
  | 'lounge'
  | 'terms'
  | 'disclaimer'
  | 'dmca';

interface HeaderProps {
  activeView?: AppMainView;
  searchQuery?: string;
  searchInputRef?: unknown;
  userStats?: UserWatchStats;
  unreadChatCount?: number;
  unreadNotificationsCount?: number;
  menuNotificationCount?: number;
  onSelectView: (view: AppMainView, anchorId?: string) => void;
  onSearchChange?: (query: string) => void;
  onOpenUpload?: () => void;
  onOpenAdminPanel?: () => void;
  pendingMusicApprovalsCount?: number;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onOpenStats?: () => void;
  onOpenMyProfile?: () => void;
  onOpenNotifications?: () => void;
  onOpenSettings?: () => void;
  onOpenWatchParty?: () => void;
  onScrollToChat?: () => void;
  onSelectCollection?: (view: 'all' | 'saved' | 'uploads') => void;
  onSelectLanguage?: (lang: AppLanguage) => void;
  activeMovie?: Movie | null;
  onShareSite?: () => void;
  onLoggedOut?: () => void;
}

export const Header = memo(function Header({
  unreadNotificationsCount = 0,
  onSelectView,
  onOpenAuth,
  onOpenMyProfile,
  onOpenNotifications,
}: HeaderProps) {
  const { user, profile } = useAuth();
  const { t } = useLanguage();
  const { isMicBusy } = usePWAInstall();

  const avatarUrl = profile?.avatarUrl || user?.photoURL || '';
  const displayName = profile?.displayName || user?.displayName || 'Profile';

  return (
    <header
      className={
        isMicBusy
          ? 'relative border-b border-[#27272A] bg-[#09090B] pt-[env(safe-area-inset-top)] overflow-hidden'
          : 'sticky top-0 z-40 border-b border-[#27272A] bg-[#09090B] pt-[env(safe-area-inset-top)] overflow-hidden'
      }
    >
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-2 px-3 sm:px-6 lg:px-8 min-w-0">
        {/* Left: Temple Cinema Brand */}
        <button
          type="button"
          onClick={() => onSelectView('home', 'spotlight')}
          className="min-h-[48px] inline-flex items-center gap-2 pr-2 text-xs sm:text-base font-bold tracking-[0.08em] sm:tracking-[0.14em] uppercase text-[#E6A93C] whitespace-nowrap shrink-0 font-display cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E6A93C]"
        >
          <TempleLogoIcon className="h-6 w-6 sm:h-7 sm:w-7 shrink-0" />
          <span className="truncate">{t('templeBrand')}</span>
        </button>

        {/* Right: Bell (with unread badge) + Profile Avatar */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (!user) {
                onOpenAuth('login');
                return;
              }
              onOpenNotifications?.();
            }}
            aria-label="Notifications"
            title="Notifications"
            className="relative inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] transition-colors shrink-0 touch-manipulation cursor-pointer"
          >
            <Bell className="h-5 w-5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            {unreadNotificationsCount > 0 && (
              <span className="absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E5A93B] px-1 font-mono text-[9px] font-bold text-[#09090B]">
                {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (!user) {
                onOpenAuth('login');
                return;
              }
              onOpenMyProfile?.();
            }}
            aria-label={user ? `Open profile for ${displayName}` : t('logIn')}
            title={user ? displayName : t('logIn')}
            className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] text-[#FAFAFA] hover:border-[#E5A93B] transition-colors shrink-0 touch-manipulation cursor-pointer"
          >
            {user && avatarUrl ? (
              <img
                src={avatarUrl}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="h-8 w-8 rounded-full object-cover border border-[#E5A93B]/60"
              />
            ) : (
              <UserIcon className="h-5 w-5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
});
