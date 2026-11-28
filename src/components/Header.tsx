import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import {
  LogOut,
  Upload,
  User as UserIcon,
  ChevronDown,
  Search,
  X,
  FileText,
  Globe,
  Check,
  BarChart3,
  Archive,
  Tv,
  MessageCircle,
  ExternalLink,
  Settings,
  Share2,
  ShieldCheck,
  Gamepad2,
  Clock,
  Music2,
  Pause,
  Mic,
  MicOff,
  Sparkles,
  Bell,
  Clapperboard,
  Send,
  Menu,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { LANGUAGES, useLanguage, type AppLanguage } from '../contexts/LanguageContext';
import { useMusicPlayer } from '../contexts/MusicPlayerContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useVoiceSearch } from '../hooks/useVoiceSearch';
import { TELEGRAM_CHANNEL_URL, WHATSAPP_CHANNEL_URL, type Movie } from '../types/cinema';
import {
  clearRecentSearches,
  loadRecentSearches,
  RECENT_SEARCHES_EVENT,
  RECENT_SEARCHES_KEY,
  removeRecentSearch,
  saveRecentSearch,
} from '../utils/offlineSearchIndex';
import { resolveApiUrl } from '../services/cloudinary';
import { buildPublicShareUrl, getPublicShareOrigin } from '../utils/appUpdater';
import { PWAInstallButton } from './PWAInstallButton';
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
  activeView: AppMainView;
  searchQuery: string;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  userStats: UserWatchStats;
  unreadChatCount?: number;
  unreadNotificationsCount?: number;
  menuNotificationCount?: number;
  onSelectView: (view: AppMainView, anchorId?: string) => void;
  onSearchChange: (query: string) => void;
  onOpenUpload: () => void;
  onOpenAdminPanel?: () => void;
  pendingMusicApprovalsCount?: number;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onOpenStats: () => void;
  onOpenMyProfile?: () => void;
  onOpenNotifications?: () => void;
  onOpenSettings: () => void;
  onOpenWatchParty: () => void;
  onScrollToChat: () => void;
  onSelectCollection: (view: 'all' | 'saved' | 'uploads') => void;
  onSelectLanguage?: (lang: AppLanguage) => void;
  activeMovie?: Movie | null;
  onShareSite?: () => void;
  onLoggedOut: () => void;
}

export const Header = memo(function Header({
  activeView,
  searchQuery,
  searchInputRef,
  userStats,
  unreadChatCount = 0,
  unreadNotificationsCount = 0,
  menuNotificationCount = 0,
  onSelectView,
  onSearchChange,
  onOpenUpload,
  onOpenAdminPanel,
  pendingMusicApprovalsCount = 0,
  onOpenAuth,
  onOpenStats,
  onOpenMyProfile,
  onOpenNotifications,
  onOpenSettings,
  onOpenWatchParty,
  onScrollToChat,
  onSelectCollection,
  onSelectLanguage,
  activeMovie = null,
  onShareSite,
  onLoggedOut,
}: HeaderProps) {
  const { user, profile, isAdmin, logOut, getIdToken } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const { currentTrack, isPlaying, isMiniDismissed, pauseMusic, setExpanded } = useMusicPlayer();
  const { isMicBusy } = usePWAInstall();
  const [menuOpen, setMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const langMenuRef = useRef<HTMLDivElement | null>(null);
  const searchContainerRef = useRef<HTMLFormElement | null>(null);

  const { isListening: isVoiceListening, startListening: toggleVoiceSearch } = useVoiceSearch({
    onTranscript: (spokenText, isFinal) => {
      onSearchChange(spokenText);
      if (isFinal) {
        setRecentSearches(saveRecentSearch(spokenText));
        setSearchDropdownOpen(false);
        onSelectView('search', 'search-page');
      }
    },
  });

  const currentLang = LANGUAGES.find((l) => l.code === language) || LANGUAGES[0];

  useEffect(() => {
    const syncFromEvent = (e: Event) => {
      const detail = (e as CustomEvent<string[]>).detail;
      setRecentSearches(Array.isArray(detail) ? detail : loadRecentSearches());
    };
    const syncFromStorage = (e: StorageEvent) => {
      if (e.key === RECENT_SEARCHES_KEY) {
        setRecentSearches(loadRecentSearches());
      }
    };
    window.addEventListener(RECENT_SEARCHES_EVENT, syncFromEvent);
    window.addEventListener('storage', syncFromStorage);
    return () => {
      window.removeEventListener(RECENT_SEARCHES_EVENT, syncFromEvent);
      window.removeEventListener('storage', syncFromStorage);
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLangMenuOpen(false);
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (isMicBusy) {
      setMenuOpen(false);
      setLangMenuOpen(false);
      setSearchDropdownOpen(false);
    }
  }, [isMicBusy]);

  const handleLogOut = async () => {
    setMenuOpen(false);
    await logOut();
    onLoggedOut();
  };

  const handleDownloadHostingPdf = async () => {
    if (!isAdmin || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const resp = await fetch(resolveApiUrl('/api/admin/hosting-guide.pdf'), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'templesolosmovies-hosting-and-data.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setMenuOpen(false);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed) {
      setRecentSearches(saveRecentSearch(trimmed));
    }
    setSearchDropdownOpen(false);
    onSelectView('search', 'search-page');
  };

  const handleSelectRecentSearch = (term: string) => {
    setRecentSearches(saveRecentSearch(term));
    onSearchChange(term);
    setSearchDropdownOpen(false);
    onSelectView('search', 'search-page');
  };

  const handleRemoveRecentSearch = (term: string) => {
    const next = removeRecentSearch(term);
    setRecentSearches(next);
    if (next.length === 0) {
      setSearchDropdownOpen(false);
    }
  };

  const handleClearRecentSearches = () => {
    setRecentSearches(clearRecentSearches());
    setSearchDropdownOpen(false);
  };

  const handleSharePreviewLink = async () => {
    const shareUrl = activeMovie
      ? buildPublicShareUrl({ movie: activeMovie.id })
      : getPublicShareOrigin();
    if (navigator.share) {
      try {
        await navigator.share({
          title: activeMovie ? activeMovie.title : 'TEMPLE CINEMA — templesolosmovies.com',
          text: activeMovie
            ? `Watch ${activeMovie.title} (${activeMovie.year}) on templesolosmovies.com`
            : 'Watch movies, listen to Afrobeats & soundtracks, and chat live on Temple Cinema.',
          url: shareUrl,
        });
        return;
      } catch {
        // Fallback to clipboard if share dismissed or unsupported
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
      onShareSite?.();
    } catch {
      onShareSite?.();
    }
  };

  return (
    <header
      className={
        isMicBusy
          ? 'relative border-b border-[#27272A] bg-[#09090B]'
          : 'relative lg:sticky lg:top-0 z-40 border-b border-[#27272A] bg-[#09090B]'
      }
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap md:flex-nowrap items-center justify-between gap-x-2.5 gap-y-2.5 sm:gap-5 px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3 min-w-0">
        {/* Zone 1: Scalable Temple Cinema SVG Icon (28px) & Gold Wordmark */}
        <button
          type="button"
          onClick={() => onSelectView('home', 'spotlight')}
          className="flex items-center gap-2 text-xs sm:text-base font-bold tracking-[0.08em] sm:tracking-[0.14em] uppercase text-[#E6A93C] whitespace-nowrap shrink-0 font-display cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E6A93C]"
        >
          <TempleLogoIcon className="h-6 w-6 sm:h-7 sm:w-7 shrink-0" />
          <span>{t('templeBrand')}</span>
        </button>

        {/* Zone 2: Single-line Nav Links */}
        <nav
          aria-label="Primary navigation"
          className="hidden xl:flex items-center gap-4 text-xs font-medium text-[#A1A1AA]"
        >
          <button
            type="button"
            onClick={() => onSelectView('home', 'spotlight')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'home' ? 'text-[#E6A93C] font-semibold' : 'hover:text-[#FAFAFA]'
            }`}
          >
            {t('navHome')}
          </button>
          <button
            type="button"
            onClick={() => onSelectView('reels')}
            className={`inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'reels' ? 'text-[#E6A93C] font-semibold' : 'hover:text-[#FAFAFA]'
            }`}
          >
            <Clapperboard className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            <span>Reels</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectView('chat')}
            className={`relative inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'chat' ? 'text-[#E6A93C] font-semibold' : 'hover:text-[#FAFAFA]'
            }`}
          >
            <MessageCircle className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            <span>Messages</span>
            {unreadChatCount > 0 && (
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9px] font-bold text-white">
                {unreadChatCount > 99 ? '99+' : unreadChatCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onSelectView('menu')}
            className={`relative inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'menu' || activeView === 'gemini-ai'
                ? 'text-[#E6A93C] font-semibold'
                : 'hover:text-[#FAFAFA]'
            }`}
          >
            <Menu className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            <span>Menu</span>
            {menuNotificationCount > 0 && (
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9px] font-bold text-white">
                {menuNotificationCount > 99 ? '99+' : menuNotificationCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectCollection('all');
              onSelectView('search', 'search-page');
            }}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'search' ? 'text-[#E6A93C] font-semibold' : 'hover:text-[#FAFAFA]'
            }`}
          >
            {t('navSearch')}
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectCollection('saved');
              onSelectView('downloads', 'catalog');
            }}
            className="hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t('navSaved')}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                onSelectCollection('uploads');
                onSelectView('downloads', 'catalog');
              }}
              className="hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('navUploads')}
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelectView('games')}
            className={`inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'games' ? 'text-[#E6A93C] font-semibold' : 'hover:text-[#FAFAFA]'
            }`}
          >
            <Gamepad2 className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            <span>Games</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectView('enhancer')}
            className={`inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'enhancer' ? 'text-[#E6A93C] font-semibold' : 'hover:text-[#FAFAFA]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            <span>Enhance HD</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectView('lounge')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'lounge' ? 'text-[#E6A93C] font-semibold' : 'hover:text-[#FAFAFA]'
            }`}
          >
            {t('navLounge')}
          </button>
          <button
            type="button"
            onClick={onOpenWatchParty}
            className="inline-flex items-center gap-1.5 text-[#E5A93B] hover:text-[#F0B84F] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Tv className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('navWatchParty')}</span>
          </button>
          <a
            href={WHATSAPP_CHANNEL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0"
          >
            <MessageCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('whatsappChannel')}</span>
          </a>
          <a
            href={TELEGRAM_CHANNEL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Telegram</span>
          </a>
        </nav>

        {/* Global Pill Search Bar + Gold Download App Button */}
        <div className="order-last w-full md:order-none md:flex-1 md:max-w-lg flex items-center gap-2 min-w-0">
          <form
            ref={searchContainerRef}
            onSubmit={handleSearchSubmit}
            onBlur={(e) => {
              if (!searchContainerRef.current?.contains(e.relatedTarget as Node)) {
                const trimmed = searchQuery.trim();
                if (trimmed.length >= 2) {
                  setRecentSearches(saveRecentSearch(trimmed));
                }
                setSearchDropdownOpen(false);
              }
            }}
            role="search"
            aria-label="Global movie search"
            className="relative flex-1 min-w-0"
          >
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A1A1AA]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onFocus={() => {
                setRecentSearches(loadRecentSearches());
                setSearchDropdownOpen(true);
              }}
              onClick={() => {
                setRecentSearches(loadRecentSearches());
                setSearchDropdownOpen(true);
              }}
              onChange={(e) => {
                onSearchChange(e.target.value);
                setSearchDropdownOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchDropdownOpen(false);
                }
              }}
              aria-expanded={searchDropdownOpen && recentSearches.length > 0}
              aria-controls="header-recent-searches-dropdown"
              aria-autocomplete="list"
              placeholder={
                isVoiceListening
                  ? 'Listening... speak movie or song title'
                  : t('searchMoviesPlaceholder')
              }
              aria-label={t('searchMoviesPlaceholder')}
              className={`w-full rounded-full border bg-[#141418] py-2 pl-10 ${
                searchQuery ? 'pr-16' : 'pr-10'
              } text-base text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none transition-colors ${
                isVoiceListening ? 'border-[#E5A93B] ring-1 ring-[#E5A93B]/40' : 'border-[#3F3F46]'
              }`}
            />
            {searchQuery && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onSearchChange('');
                  setSearchDropdownOpen(true);
                  searchInputRef?.current?.focus();
                }}
                aria-label={t('clearSearch')}
                className="absolute right-9 top-1/2 -translate-y-1/2 rounded p-1 text-[#71717A] hover:text-[#FAFAFA] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleVoiceSearch}
              aria-pressed={isVoiceListening}
              aria-label={isVoiceListening ? 'Stop voice search' : 'Voice search'}
              title={isVoiceListening ? 'Tap to stop listening' : 'Search by voice'}
              className={`absolute right-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full transition-colors cursor-pointer touch-manipulation ${
                isVoiceListening
                  ? 'bg-[#E5A93B] text-[#09090B] animate-pulse'
                  : 'text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#E5A93B]'
              }`}
            >
              {isVoiceListening ? (
                <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            {searchDropdownOpen && recentSearches.length > 0 && (
              <div
                id="header-recent-searches-dropdown"
                role="listbox"
                aria-label="Recent Searches"
                className="absolute left-0 right-0 top-full mt-2 z-50 rounded-xl border border-[#27272A] bg-[#111114] shadow-2xl overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[#27272A] px-3.5 py-2 bg-[#09090B]">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                    <Clock className="h-3 w-3 text-[#E5A93B]" aria-hidden="true" />
                    <span>Recent Searches</span>
                  </span>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleClearRecentSearches}
                    className="text-[11px] font-medium text-[#71717A] hover:text-[#E5A93B] transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                </div>

                <ul className="py-1 divide-y divide-[#27272A]/50">
                  {recentSearches.map((term) => (
                    <li
                      key={term}
                      className="flex items-center justify-between gap-1 px-1.5 hover:bg-[#18181B] transition-colors"
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={searchQuery.trim().toLowerCase() === term.toLowerCase()}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleSelectRecentSearch(term)}
                        className="flex-1 min-h-[42px] flex items-center gap-2.5 px-2.5 py-2 text-left text-xs sm:text-sm text-[#FAFAFA] truncate cursor-pointer"
                      >
                        <Clock className="h-3.5 w-3.5 text-[#71717A] shrink-0" aria-hidden="true" />
                        <span className="truncate">{term}</span>
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleRemoveRecentSearch(term)}
                        aria-label={`Remove ${term} from recent searches`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#FAFAFA] hover:bg-[#27272A]/60 transition-colors cursor-pointer shrink-0"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </form>

          <PWAInstallButton variant="header" />
        </div>

        {/* Zone 3: Now Playing Notification + Language Switcher + Install Prompt + Account Menu */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {isPlaying && currentTrack && !isMiniDismissed && !isMicBusy && (
            <div className="inline-flex items-center rounded-lg border border-emerald-500/45 bg-emerald-500/10 text-xs overflow-hidden max-w-[140px] sm:max-w-[200px] shrink-0">
              <button
                type="button"
                onClick={() => setExpanded(true)}
                title={`Now Playing: ${currentTrack.title} — Tap to open player`}
                className="min-h-[38px] inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 text-emerald-300 hover:bg-emerald-500/15 min-w-0 cursor-pointer"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                <Music2 className="h-3.5 w-3.5 shrink-0 hidden sm:inline" aria-hidden="true" />
                <span className="truncate font-medium">{currentTrack.title}</span>
              </button>
              <button
                type="button"
                onClick={pauseMusic}
                aria-label="Pause background music"
                title="Pause music"
                className="min-h-[38px] px-2 flex items-center justify-center border-l border-emerald-500/30 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer shrink-0"
              >
                <Pause className="h-3 w-3 fill-current" aria-hidden="true" />
              </button>
            </div>
          )}
          {/* Language Switcher */}
          <div className="relative" ref={langMenuRef}>
            <button
              id="header-language-switcher"
              type="button"
              onClick={() => {
                setLangMenuOpen((prev) => !prev);
                setMenuOpen(false);
              }}
              aria-expanded={langMenuOpen}
              aria-haspopup="listbox"
              aria-controls="header-language-listbox"
              aria-label={`${t('languageLabel')}: ${currentLang.nativeName}`}
              title={`${t('languageLabel')}: ${currentLang.nativeName}`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-2 text-xs font-medium text-[#D4D4D8] hover:border-[#E5A93B]/60 hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 touch-manipulation cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
              <span className="font-mono font-semibold">{currentLang.shortLabel}</span>
              <ChevronDown
                className={`h-3 w-3 text-[#71717A] shrink-0 transition-transform ${
                  langMenuOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {langMenuOpen && (
              <div
                id="header-language-listbox"
                role="listbox"
                aria-label={t('languageLabel')}
                className="absolute right-0 top-full mt-2 w-48 max-w-[calc(100vw-1.5rem)] rounded-xl border border-[#27272A] bg-[#111114] p-1.5 shadow-2xl z-50"
              >
                <div className="px-2.5 py-1.5 mb-1 border-b border-[#27272A] flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[#A1A1AA]">
                  <Globe className="h-3 w-3 text-[#E5A93B]" aria-hidden="true" />
                  <span>{t('languageLabel')}</span>
                </div>
                {LANGUAGES.map((lang) => {
                  const selected = lang.code === language;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        if (onSelectLanguage) {
                          onSelectLanguage(lang.code);
                        } else {
                          setLanguage(lang.code);
                        }
                        setLangMenuOpen(false);
                      }}
                      className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#18181B] text-[#E5A93B] font-semibold'
                          : 'text-[#D4D4D8] hover:bg-[#18181B] hover:text-[#FAFAFA]'
                      }`}
                    >
                      <span>{lang.nativeName}</span>
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#71717A]">
                        {lang.shortLabel}
                        {selected && <Check className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onSelectView('reels')}
            aria-label="Reels"
            className={`hidden sm:inline-flex xl:hidden min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'reels'
                ? 'border-[#E5A93B] bg-[#E5A93B]/15 text-[#E5A93B]'
                : 'border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#3F3F46] hover:text-[#FAFAFA]'
            }`}
          >
            <Clapperboard className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            <span>Reels</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectView('chat')}
            aria-label="Messages"
            className={`relative hidden sm:inline-flex xl:hidden min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'chat'
                ? 'border-[#E5A93B] bg-[#E5A93B]/15 text-[#E5A93B]'
                : 'border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#3F3F46] hover:text-[#FAFAFA]'
            }`}
          >
            <MessageCircle className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            <span>Messages</span>
            {unreadChatCount > 0 && (
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9px] font-bold text-white">
                {unreadChatCount > 99 ? '99+' : unreadChatCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectView('menu')}
            aria-label="Menu"
            title="Menu"
            className={`relative inline-flex xl:hidden min-h-[40px] min-w-[40px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'menu' || activeView === 'gemini-ai'
                ? 'border-[#E5A93B] bg-[#E5A93B]/15 text-[#E5A93B]'
                : 'border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA]'
            }`}
          >
            <Menu className="h-4 w-4 text-[#E5A93B] shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Menu</span>
            {menuNotificationCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9px] font-bold text-white">
                {menuNotificationCount > 99 ? '99+' : menuNotificationCount}
              </span>
            )}
          </button>

          {user && onOpenNotifications && (
            <button
              type="button"
              onClick={() => {
                setLangMenuOpen(false);
                setMenuOpen(false);
                onOpenNotifications();
              }}
              aria-label="Notifications"
              title="Notifications"
              className="relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-2 text-xs font-medium text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] transition-colors shrink-0 touch-manipulation cursor-pointer"
            >
              <Bell className="h-4 w-4 text-[#E5A93B] shrink-0" aria-hidden="true" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E5A93B] px-1 font-mono text-[9px] font-bold text-[#09090B]">
                  {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleSharePreviewLink()}
            aria-label="Share site preview link"
            title="Copy or share preview link"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-2 text-xs font-medium text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 touch-manipulation cursor-pointer"
          >
            {copiedLink ? (
              <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
            ) : (
              <Share2 className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            )}
            <span className="hidden lg:inline">{copiedLink ? 'Copied' : 'Share'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setLangMenuOpen(false);
              setMenuOpen(false);
              onOpenSettings();
            }}
            aria-label={t('settingsTitle')}
            title={t('settingsTitle')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-2 text-xs font-medium text-[#D4D4D8] hover:border-[#3F3F46] hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 touch-manipulation cursor-pointer"
          >
            <Settings className="h-3.5 w-3.5 text-[#E5A93B] shrink-0" aria-hidden="true" />
            <span className="hidden md:inline">{t('settingsTitle')}</span>
          </button>

          <div className="relative" ref={menuRef}>
            {user ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen((prev) => !prev);
                    setLangMenuOpen(false);
                  }}
                  aria-expanded={menuOpen}
                  className="inline-flex items-center gap-1.5 sm:gap-2 rounded-lg border border-[#27272A] bg-[#18181B] px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-medium text-[#FAFAFA] hover:border-[#3F3F46] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <UserIcon className="h-4 w-4 text-[#E5A93B] shrink-0" aria-hidden="true" />
                  <span className="max-w-[76px] sm:max-w-[130px] truncate">
                    {profile?.displayName || user.displayName || 'Account'}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-[#A1A1AA] shrink-0" aria-hidden="true" />
                </button>

              {menuOpen && (
                <div className="absolute right-0 top-full mt-2 w-64 max-w-[calc(100vw-1.5rem)] rounded-xl border border-[#27272A] bg-[#111114] p-1.5 shadow-2xl z-50">
                  <div className="border-b border-[#27272A] px-3 py-2 mb-1">
                    <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                      {profile?.displayName || user.displayName || 'Member'}
                    </p>
                    <p className="text-[11px] text-[#71717A] truncate">{user.email}</p>
                    <p className="text-[11px] font-mono text-[#E5A93B] mt-0.5">
                      {isAdmin ? t('roleAdmin') : t('roleViewer')}
                    </p>
                  </div>

                  {onOpenMyProfile && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenMyProfile();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[#E5A93B] hover:bg-[#18181B] cursor-pointer"
                    >
                      <UserIcon className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                      <span>My Social Profile</span>
                    </button>
                  )}

                  {/* My Stats Quick Summary + Open Panel */}
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenStats();
                    }}
                    className="w-full rounded-lg border border-[#27272A]/80 bg-[#09090B] px-3 py-2 mb-1 text-left hover:border-[#E5A93B]/60 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#FAFAFA] mb-1">
                      <span className="inline-flex items-center gap-1.5">
                        <BarChart3 className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                        <span>{t('myStatsTitle')}</span>
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[#E5A93B]">
                        {userStats.moviesWatched} · {userStats.totalHours.toFixed(1)}h
                      </span>
                    </div>
                    <p className="text-[11px] text-[#71717A] truncate">
                      {userStats.preferredGenres[0]
                        ? `${t('preferredGenresLabel')}: ${userStats.preferredGenres[0].genre}`
                        : t('myStatsSubtitle')}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onScrollToChat();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#FAFAFA] hover:bg-[#18181B] cursor-pointer"
                  >
                    <MessageCircle className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                    <span>{t('navLounge')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenSettings();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#FAFAFA] hover:bg-[#18181B] cursor-pointer"
                  >
                    <Settings className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                    <span>{t('settingsTitle')}</span>
                  </button>

                  {isAdmin && (
                    <>
                      {onOpenAdminPanel && (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            onOpenAdminPanel();
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[#E5A93B] hover:bg-[#18181B] cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2">
                            <ShieldCheck className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                            <span>Admin</span>
                          </span>
                          {pendingMusicApprovalsCount > 0 && (
                            <span className="font-mono text-[11px] text-[#E5A93B]">
                              {pendingMusicApprovalsCount} pending
                            </span>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenUpload();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#FAFAFA] hover:bg-[#18181B] cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                        <span>{t('uploadMovie')}</span>
                      </button>

                      <button
                        type="button"
                        disabled={downloadingPdf}
                        onClick={() => void handleDownloadHostingPdf()}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#FAFAFA] hover:bg-[#18181B] disabled:opacity-50 cursor-pointer"
                      >
                        <FileText className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                        <span>{downloadingPdf ? t('generatingPdf') : t('hostingPdf')}</span>
                      </button>

                      <a
                        href={resolveApiUrl('/api/app-zip')}
                        download="templesolosmovies-app.zip"
                        onClick={() => setMenuOpen(false)}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#FAFAFA] hover:bg-[#18181B]"
                      >
                        <Archive className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                        <span>{t('downloadAppZip')}</span>
                      </a>
                    </>
                  )}

                  <a
                    href={WHATSAPP_CHANNEL_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMenuOpen(false)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-[#18181B]"
                  >
                    <span className="inline-flex items-center gap-2">
                      <MessageCircle className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      <span>{t('joinWhatsappChannel')}</span>
                    </span>
                    <ExternalLink className="h-3 w-3 text-[#71717A]" aria-hidden="true" />
                  </a>

                  <a
                    href={TELEGRAM_CHANNEL_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMenuOpen(false)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium text-sky-300 hover:bg-[#18181B]"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Send className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                      <span>Join Telegram Channel</span>
                    </span>
                    <ExternalLink className="h-3 w-3 text-[#71717A]" aria-hidden="true" />
                  </a>

                  <button
                    type="button"
                    onClick={handleLogOut}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-red-300 hover:bg-[#18181B] cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('logOut')}</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#E5A93B] px-4 py-2 text-xs sm:text-sm font-semibold text-[#09090B] hover:bg-[#F0B84F] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FAFAFA]"
            >
              <UserIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('logIn')}</span>
            </button>
          )}
          </div>
        </div>
      </div>
    </header>
  );
});
