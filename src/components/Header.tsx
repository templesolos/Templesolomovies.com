import { memo, useRef } from 'react';
import { Bell, User as UserIcon } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage, type AppLanguage } from '../contexts/LanguageContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { Movie } from '../types/cinema';
import { TempleLogoIcon } from './TempleLogo';
import { UserAvatar } from './UserAvatar';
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
  activeView = 'home',
  unreadNotificationsCount = 0,
  onSelectView,
  onOpenAuth,
  onOpenMyProfile,
  onOpenNotifications,
}: HeaderProps) {
  const { user, profile } = useAuth();
  const { t } = useLanguage();
  const { isMicBusy } = usePWAInstall();
  const brandTapRef = useRef<{ count: number; lastTs: number }>({ count: 0, lastTs: 0 });

  const avatarUrl = profile?.avatarUrl || user?.photoURL || '';
  const displayName = profile?.displayName || user?.displayName || 'Profile';

  const handleBrandClick = () => {
    const now = Date.now();
    if (now - brandTapRef.current.lastTs > 2500) {
      brandTapRef.current = { count: 1, lastTs: now };
    } else {
      brandTapRef.current.count += 1;
      brandTapRef.current.lastTs = now;
    }
    if (brandTapRef.current.count >= 5) {
      brandTapRef.current = { count: 0, lastTs: 0 };
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('temple:open-call-debug'));
      }
      return;
    }
    onSelectView('home', 'spotlight');
  };

  const desktopLinks: Array<{ id: AppMainView; label: string; anchor?: string }> = [
    { id: 'home', label: t('navHome'), anchor: 'spotlight' },
    { id: 'search', label: t('navSearch'), anchor: 'search-page' },
    { id: 'downloads', label: t('navDownloads'), anchor: 'catalog' },
    { id: 'games', label: 'Games', anchor: 'games-section' },
    { id: 'lounge', label: 'Lounge', anchor: 'lounge-hub' },
  ];

  return (
    <header
      className={
        isMicBusy
          ? 'relative border-b border-white/[0.08] bg-[#060608]/95 pt-[env(safe-area-inset-top)] overflow-hidden'
          : 'sticky top-0 z-40 border-b border-white/[0.08] bg-[#060608]/92 backdrop-blur-md [transform:translateZ(0)] pt-[env(safe-area-inset-top)] overflow-hidden shadow-[0_10px_32px_rgba(0,0,0,0.45)]'
      }
    >
      {/* Subtle overhead specular champagne-gold hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#E6A93C]/50 to-transparent"
      />

      <div className="mx-auto flex h-14 sm:h-16 max-w-[1440px] items-center justify-between gap-4 sm:gap-8 px-3 sm:px-6 lg:px-8 min-w-0">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={handleBrandClick}
          className="min-h-[44px] inline-flex items-center gap-2.5 pr-2 text-xs sm:text-base font-extrabold tracking-[0.1em] sm:tracking-[0.16em] uppercase text-[#F5C563] whitespace-nowrap shrink-0 font-display cursor-pointer transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E6A93C]"
        >
          <TempleLogoIcon className="h-6 w-6 sm:h-7 sm:w-7 shrink-0 rounded-lg ring-1 ring-[#E6A93C]/35" />
          <span className="truncate">{t('templeBrand')}</span>
        </button>

        {/* Zone 2: Clean Editorial Desktop Navigation */}
        <nav
          aria-label="Desktop primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {desktopLinks.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id, item.anchor)}
                aria-current={active ? 'page' : undefined}
                className={`group relative py-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active ? 'text-[#F5C563]' : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                }`}
              >
                <span>{item.label}</span>
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 -bottom-0.5 h-[2px] rounded-full transition-all duration-200 origin-center ${
                    active
                      ? 'bg-gradient-to-r from-[#E6A93C] via-[#F5C563] to-[#E6A93C] opacity-100 scale-x-100 shadow-[0_0_8px_rgba(230,169,60,0.6)]'
                      : 'bg-white/40 opacity-0 scale-x-50 group-hover:opacity-60 group-hover:scale-x-100'
                  }`}
                />
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Member Controls */}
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
            className="relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#111116]/90 text-[#D4D4D8] hover:border-[#E5A93B]/60 hover:text-[#FAFAFA] active:scale-[0.96] transition-all shrink-0 touch-manipulation cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
          >
            <Bell className="h-4.5 w-4.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            {unreadNotificationsCount > 0 && (
              <span className="absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E5A93B] px-1 font-mono text-[9px] font-bold text-[#050507] shadow">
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
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141A]/90 text-[#FAFAFA] hover:border-[#E5A93B]/60 active:scale-[0.96] transition-all shrink-0 touch-manipulation cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
          >
            {user ? (
              <UserAvatar
                name={displayName}
                avatarUrl={avatarUrl}
                size="sm"
                className="ring-1 ring-[#E5A93B]/70 border-0"
              />
            ) : (
              <UserIcon className="h-4.5 w-4.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
});
