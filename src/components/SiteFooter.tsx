import {
  ArrowUp,
  ArrowUpRight,
  ChevronRight,
  Clapperboard,
  ExternalLink,
  Film,
  Gamepad2,
  MessageCircle,
  MessageSquare,
  ShieldCheck,
  Trophy,
  type LucideIcon,
} from 'lucide-react';
import { TempleLogoIcon } from './TempleLogo';
import { PWAInstallButton } from './PWAInstallButton';
import { TELEGRAM_CHANNEL_URL, WHATSAPP_CHANNEL_URL } from '../types/cinema';
import type { AppMainView } from '../utils/appRouting';
import type { LegalPageId } from './LegalPage';

export const TEMPLE_SOLO_SOCIALS = [
  {
    id: 'facebook',
    platform: 'Facebook',
    label: 'Facebook - Maduba Chigozie Temple (Temple Solo)',
    href: 'https://www.facebook.com/search/top?q=Maduba%20Chigozie%20Temple',
  },
  {
    id: 'youtube',
    platform: 'YouTube',
    label: 'YouTube - Temple Solo',
    href: 'https://www.youtube.com/results?search_query=Temple%20Solo',
  },
  {
    id: 'tiktok',
    platform: 'TikTok',
    label: "TikTok - Temple Solo's",
    href: 'https://www.tiktok.com/search?q=Temple%20Solo%27s',
  },
  {
    id: 'github',
    platform: 'GitHub',
    label: 'GitHub - templesolo',
    href: 'https://github.com/templesolo',
  },
] as const;

export const FOOTER_SEO_DESCRIPTION =
  'Temple Cinema - templesolomovies.com was created by Maduba Chigozie Temple, also known as Temple Solo. Watch Movies, Live Football, Games, Reels & Chat - Free HD Streaming.';

export const FOOTER_COPYRIGHT_TEXT =
  '© 2026 Temple Cinema - templesolomovies.com | Created & Owned by Maduba Chigozie Temple (Temple Solo) | All Rights Reserved';

type FooterTranslationKey =
  | 'joinWhatsappChannel'
  | 'navSearch'
  | 'navWatchParty'
  | 'navChess'
  | 'navStudio'
  | 'navStage3d'
  | 'navMap'
  | 'settingsTitle'
  | 'uploadMovie';

export interface SiteFooterProps {
  mainView: AppMainView;
  hasMiniPlayer: boolean;
  isAdmin: boolean;
  wishesLabel: string;
  batteryPercent: number | null;
  batteryTooltip: string;
  batteryColorClass: string;
  isBatteryPulseActive: boolean;
  BatteryStatusIcon: LucideIcon;
  onNavigateToView: (view: AppMainView, anchorId?: string) => void;
  onOpenFootballLive: () => void;
  onScrollToChat: () => void;
  onOpenSettings: () => void;
  onOpenWatchParty: () => void;
  onOpenWishes: () => void;
  onOpenRateApp: () => void;
  onOpenAdminStats: () => void;
  onOpenUpload: () => void;
  t: (key: FooterTranslationKey) => string;
}

function SocialBrandIcon({ id }: { id: (typeof TEMPLE_SOLO_SOCIALS)[number]['id'] }) {
  if (id === 'facebook') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
        <path d="M13.5 22v-8.2h2.76l.41-3.2H13.5V8.55c0-.93.26-1.56 1.59-1.56h1.7V4.12A22.7 22.7 0 0 0 14.32 4c-2.45 0-4.12 1.5-4.12 4.24v2.36H7.44v3.2h2.76V22h3.3z" />
      </svg>
    );
  }
  if (id === 'youtube') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
        <path d="M21.58 7.19a2.51 2.51 0 0 0-1.77-1.77C18.25 5 12 5 12 5s-6.25 0-7.81.42a2.51 2.51 0 0 0-1.77 1.77A26.4 26.4 0 0 0 2 12a26.4 26.4 0 0 0 .42 4.81 2.51 2.51 0 0 0 1.77 1.77C5.75 19 12 19 12 19s6.25 0 7.81-.42a2.51 2.51 0 0 0 1.77-1.77A26.4 26.4 0 0 0 22 12a26.4 26.4 0 0 0-.42-4.81zM10 15.1V8.9l5.2 3.1L10 15.1z" />
      </svg>
    );
  }
  if (id === 'tiktok') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 0 0-.79-.05A6.34 6.34 0 0 0 3.15 15.2a6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.34-6.34V8.73a8.19 8.19 0 0 0 4.76 1.52V6.8a4.83 4.83 0 0 1-1-.11z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49 0-.24-.01-.88-.01-1.72-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.62.07-.62 1 .07 1.53 1.05 1.53 1.05.9 1.57 2.35 1.12 2.92.86.09-.66.35-1.12.63-1.37-2.22-.26-4.56-1.14-4.56-5.06 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05a9.35 9.35 0 0 1 5 0c1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.93-2.34 4.8-4.57 5.05.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.81 0 .27.18.6.69.49A10.24 10.24 0 0 0 22 12.23C22 6.58 17.52 2 12 2z" />
    </svg>
  );
}

const SOCIAL_ICON_ACCENT: Record<(typeof TEMPLE_SOLO_SOCIALS)[number]['id'], string> = {
  facebook: 'text-[#60A5FA] group-hover:text-[#93C5FD]',
  youtube: 'text-[#F87171] group-hover:text-[#FCA5A5]',
  tiktok: 'text-[#F4F4F5] group-hover:text-[#F8D47C]',
  github: 'text-[#D4D4D8] group-hover:text-[#F8D47C]',
};

const LEGAL_LINKS: Array<{ id: LegalPageId; label: string; href: string }> = [
  { id: 'terms', label: 'Terms of Service', href: '/terms' },
  { id: 'disclaimer', label: 'Disclaimer', href: '/disclaimer' },
  { id: 'dmca', label: 'DMCA Policy', href: '/dmca' },
];

export function SiteFooter({
  mainView,
  hasMiniPlayer,
  isAdmin,
  wishesLabel,
  batteryPercent,
  batteryTooltip,
  batteryColorClass,
  isBatteryPulseActive,
  BatteryStatusIcon,
  onNavigateToView,
  onOpenFootballLive,
  onScrollToChat,
  onOpenSettings,
  onOpenWatchParty,
  onOpenWishes,
  onOpenRateApp,
  onOpenAdminStats,
  onOpenUpload,
  t,
}: SiteFooterProps) {
  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const primaryQuickLinks: Array<{
    id: string;
    label: string;
    hint: string;
    icon: LucideIcon;
    onClick: () => void;
    active?: boolean;
  }> = [
    {
      id: 'movies',
      label: 'Movies',
      hint: 'Featured HD vault & series',
      icon: Film,
      onClick: () => onNavigateToView('home', 'spotlight'),
      active: mainView === 'home',
    },
    {
      id: 'football-live',
      label: 'Football Live',
      hint: 'Live scores & fixtures',
      icon: Trophy,
      onClick: onOpenFootballLive,
    },
    {
      id: 'games',
      label: 'Games',
      hint: 'Multiplayer arcade lounge',
      icon: Gamepad2,
      onClick: () => onNavigateToView('games', 'games-section'),
      active: mainView === 'games',
    },
    {
      id: 'reels',
      label: 'Reels',
      hint: 'Fast vertical cinema clips',
      icon: Clapperboard,
      onClick: () => onNavigateToView('reels'),
      active: mainView === 'reels',
    },
    {
      id: 'chat',
      label: 'Chat',
      hint: 'Community lounge & messages',
      icon: MessageSquare,
      onClick: onScrollToChat,
      active: mainView === 'chat',
    },
  ];

  return (
    <footer
      aria-label="Temple Cinema footer"
      className={`relative overflow-hidden bg-gradient-to-b from-[#07070A] via-[#030305] to-[#010102] text-[#A1A1AA] ${
        hasMiniPlayer
          ? 'pb-[calc(9.5rem+env(safe-area-inset-bottom))] lg:pb-24'
          : 'pb-[calc(5.25rem+env(safe-area-inset-bottom))] lg:pb-6'
      }`}
    >
      {/* Top metallic gold gradient marquee rule & ambient glow */}
      <div
        aria-hidden="true"
        className="footer-gold-crest-line pointer-events-none absolute inset-x-0 top-0 h-[2px]"
      />
      <div
        aria-hidden="true"
        className="footer-gold-crest-bloom pointer-events-none absolute inset-x-0 top-0 h-16"
      />
      <div
        aria-hidden="true"
        className="footer-spotlight-aura pointer-events-none absolute inset-x-0 top-0 h-[420px]"
      />
      <div
        aria-hidden="true"
        className="studio-grid-field pointer-events-none absolute inset-0 opacity-40"
      />

      <div className="relative z-10 mx-auto max-w-[1440px] px-4 pt-12 pb-6 sm:px-6 lg:px-8 lg:pt-14">
        {/* Centerpiece: Glowing Temple Cinema emblem framed by gold hairlines */}
        <div className="flex flex-col items-center text-center">
          <div className="flex w-full items-center justify-center gap-4 sm:gap-7">
            <div
              aria-hidden="true"
              className="h-px flex-1 max-w-[260px] bg-gradient-to-r from-transparent via-[#E6A93C]/35 to-[#F8D47C]/80"
            />
            <button
              type="button"
              onClick={() => onNavigateToView('home', 'spotlight')}
              aria-label="Temple Cinema — Return to home"
              className="group relative flex h-20 w-20 sm:h-[88px] sm:w-[88px] items-center justify-center rounded-2xl border border-[#E6A93C]/50 bg-[#09090D] shadow-[0_0_48px_rgba(230,169,60,0.34),inset_0_1px_0_rgba(255,241,196,0.35)] transition-transform duration-200 hover:scale-[1.04] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#F8D47C] cursor-pointer"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-3 rounded-3xl bg-[radial-gradient(circle,rgba(248,212,124,0.38)_0%,rgba(230,169,60,0.14)_45%,transparent_72%)] blur-xl transition-opacity duration-200 group-hover:opacity-100"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-[3px] rounded-[13px] border border-[#F8D47C]/20"
              />
              <TempleLogoIcon className="relative z-10 h-12 w-12 sm:h-14 sm:w-14 drop-shadow-[0_0_16px_rgba(248,212,124,0.5)]" />
            </button>
            <div
              aria-hidden="true"
              className="h-px flex-1 max-w-[260px] bg-gradient-to-l from-transparent via-[#E6A93C]/35 to-[#F8D47C]/80"
            />
          </div>

          <h2 className="footer-gold-text mt-5 font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
            Temple Cinema
          </h2>
          <p className="mt-1.5 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs sm:text-[13px] text-[#A1A1AA]">
            <span className="font-mono tracking-wide text-[#D4D4D8]">templesolomovies.com</span>
            <span aria-hidden="true" className="text-[#E6A93C]/70">
              ·
            </span>
            <span>Official Temple Solo Flagship</span>
          </p>
        </div>

        {/* 3-column cinematic showcase */}
        <div className="mt-10 grid grid-cols-1 gap-10 border-t border-white/[0.08] pt-10 md:grid-cols-2 lg:mt-12 lg:grid-cols-12 lg:gap-12">
          {/* Column 1: About Temple Cinema */}
          <section aria-labelledby="footer-about-heading" className="space-y-5 lg:col-span-4">
            <div>
              <h3
                id="footer-about-heading"
                className="font-display text-sm font-bold tracking-wide text-[#F8D47C]"
              >
                About Temple Cinema
              </h3>
              <div
                aria-hidden="true"
                className="mt-2 h-px w-10 bg-gradient-to-r from-[#E6A93C] to-transparent"
              />
            </div>

            <p className="max-w-prose text-sm leading-relaxed text-[#D4D4D8]">
              {FOOTER_SEO_DESCRIPTION}
            </p>

            {/* Official community channels */}
            <div className="space-y-2.5 pt-1">
              <p className="text-xs font-medium text-[#A1A1AA]">Community Channels</p>
              <div className="flex flex-wrap items-center gap-2.5">
                <a
                  href={WHATSAPP_CHANNEL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-950/30 px-3.5 py-2 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-400/65 hover:bg-emerald-950/55 hover:text-emerald-100"
                >
                  <MessageCircle className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">{t('joinWhatsappChannel')}</span>
                  <ExternalLink className="h-3 w-3 text-emerald-400/80 shrink-0" aria-hidden="true" />
                </a>

                <a
                  href={TELEGRAM_CHANNEL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-sky-500/35 bg-sky-950/30 px-3.5 py-2 text-xs font-medium text-sky-200 transition-colors hover:border-sky-400/65 hover:bg-sky-950/55 hover:text-sky-100"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    className="h-4 w-4 text-sky-400 shrink-0"
                    aria-hidden="true"
                  >
                    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 0 0-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z" />
                  </svg>
                  <span className="whitespace-nowrap">Telegram (@templesolosmovies)</span>
                  <ExternalLink className="h-3 w-3 text-sky-400/80 shrink-0" aria-hidden="true" />
                </a>
              </div>
            </div>

            {/* Legal policies & direct contact */}
            <div className="space-y-2 border-t border-white/[0.06] pt-4 text-xs">
              <nav aria-label="Legal policies" className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {LEGAL_LINKS.map((item) => (
                  <a
                    key={item.id}
                    href={item.href}
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateToView(item.id);
                    }}
                    aria-current={mainView === item.id ? 'page' : undefined}
                    className={`py-1 whitespace-nowrap transition-colors ${
                      mainView === item.id
                        ? 'font-medium text-[#F8D47C]'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    {item.label}
                  </a>
                ))}
              </nav>
              <p className="text-[12px] text-[#8B8B96]">
                Legal inquiries:{' '}
                <a
                  href="mailto:templecinema.legal@gmail.com"
                  className="text-[#D4D4D8] underline decoration-[#E6A93C]/40 underline-offset-4 transition-colors hover:text-[#F8D47C]"
                >
                  templecinema.legal@gmail.com
                </a>
              </p>
            </div>
          </section>

          {/* Column 2: Quick Links */}
          <nav aria-labelledby="footer-quicklinks-heading" className="space-y-5 lg:col-span-4">
            <div>
              <h3
                id="footer-quicklinks-heading"
                className="font-display text-sm font-bold tracking-wide text-[#F8D47C]"
              >
                Quick Links
              </h3>
              <div
                aria-hidden="true"
                className="mt-2 h-px w-10 bg-gradient-to-r from-[#E6A93C] to-transparent"
              />
            </div>

            <ul className="divide-y divide-white/[0.06]">
              {primaryQuickLinks.map((link) => {
                const Icon = link.icon;
                return (
                  <li key={link.id}>
                    <button
                      type="button"
                      onClick={link.onClick}
                      className="group flex min-h-[44px] w-full items-center justify-between gap-3 py-2.5 text-left transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                            link.active
                              ? 'border-[#E6A93C]/60 bg-[#E6A93C]/15 text-[#F8D47C]'
                              : 'border-white/[0.09] bg-[#0E0E13] text-[#E6A93C] group-hover:border-[#E6A93C]/50 group-hover:text-[#F8D47C]'
                          }`}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <span className="flex flex-col min-w-0">
                          <span
                            className={`text-sm font-semibold whitespace-nowrap transition-colors ${
                              link.active
                                ? 'text-[#F8D47C]'
                                : 'text-[#FAFAFA] group-hover:text-[#F8D47C]'
                            }`}
                          >
                            {link.label}
                          </span>
                          <span className="truncate text-[11px] text-[#8B8B96]">{link.hint}</span>
                        </span>
                      </span>
                      <ChevronRight
                        className="h-4 w-4 shrink-0 text-[#52525B] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#F8D47C]"
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>

            {/* Secondary app destinations */}
            <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#A1A1AA]">
                <button
                  type="button"
                  onClick={() => onNavigateToView('search', 'search-page')}
                  className="py-1 whitespace-nowrap hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  {t('navSearch')}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateToView('enhancer', 'image-enhancer')}
                  className="py-1 whitespace-nowrap hover:text-[#F8D47C] transition-colors cursor-pointer"
                >
                  Enhance HD
                </button>
                <button
                  type="button"
                  onClick={onOpenWatchParty}
                  className="py-1 whitespace-nowrap hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  {t('navWatchParty')}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateToView('lounge', 'chess-game')}
                  className="py-1 whitespace-nowrap hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  {t('navChess')}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateToView('lounge', 'ai-studio')}
                  className="py-1 whitespace-nowrap hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  {t('navStudio')}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateToView('lounge', 'stage-3d')}
                  className="py-1 whitespace-nowrap hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  {t('navStage3d')}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateToView('lounge', 'cinema-map')}
                  className="py-1 whitespace-nowrap hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  {t('navMap')}
                </button>
                <button
                  type="button"
                  onClick={onOpenWishes}
                  className="py-1 whitespace-nowrap text-[#F5C563] hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  {wishesLabel}
                </button>
                <button
                  type="button"
                  onClick={onOpenRateApp}
                  className="py-1 whitespace-nowrap text-[#E6A93C] hover:text-[#F8D47C] transition-colors cursor-pointer"
                >
                  Rate My App
                </button>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="py-1 whitespace-nowrap hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  {t('settingsTitle')}
                </button>
                <PWAInstallButton variant="footer" />
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={onOpenAdminStats}
                      className="py-1 whitespace-nowrap text-[#F5C563] hover:text-[#FAFAFA] transition-colors cursor-pointer"
                    >
                      Command Center
                    </button>
                    <button
                      type="button"
                      onClick={onOpenUpload}
                      className="py-1 whitespace-nowrap hover:text-[#FAFAFA] transition-colors cursor-pointer"
                    >
                      {t('uploadMovie')}
                    </button>
                  </>
                )}
              </div>
            </div>
          </nav>

          {/* Column 3: Creator & Official Socials */}
          <section
            aria-labelledby="footer-creator-heading"
            className="space-y-5 md:col-span-2 lg:col-span-4"
          >
            <div>
              <h3
                id="footer-creator-heading"
                className="font-display text-sm font-bold tracking-wide text-[#F8D47C]"
              >
                Creator
              </h3>
              <div
                aria-hidden="true"
                className="mt-2 h-px w-10 bg-gradient-to-r from-[#E6A93C] to-transparent"
              />
            </div>

            {/* Founder Signature Plaque */}
            <div className="relative overflow-hidden rounded-2xl border border-[#E6A93C]/30 bg-gradient-to-b from-[#11100C] via-[#0B0B0F] to-[#07070A] p-5 shadow-[inset_0_1px_0_rgba(248,212,124,0.22),0_18px_40px_rgba(0,0,0,0.55)]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-12 right-0 h-32 w-32 rounded-full bg-[radial-gradient(circle,rgba(230,169,60,0.2)_0%,transparent_70%)]"
              />
              <div className="relative z-10">
                <p className="footer-gold-text font-display text-xl font-extrabold tracking-tight leading-snug">
                  Maduba Chigozie Temple
                </p>
                <p className="mt-1 text-sm font-medium text-[#D4D4D8]">
                  Founder &amp; CEO - Temple Solo
                </p>

                <div className="mt-3.5 inline-flex items-center gap-1.5 rounded-full border border-[#E6A93C]/50 bg-[#E6A93C]/12 px-3 py-1 text-xs font-semibold text-[#F8D47C]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#F8D47C]" aria-hidden="true" />
                  <span className="whitespace-nowrap">Verified Temple Solo Brand</span>
                </div>
              </div>
            </div>

            {/* Official Social Links — exact requested link names */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#A1A1AA]">Official Temple Solo Socials</p>
              <ul className="space-y-1.5">
                {TEMPLE_SOLO_SOCIALS.map((social) => (
                  <li key={social.id}>
                    <a
                      href={social.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex min-h-[42px] items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0B0B10]/90 px-3.5 py-2 text-xs font-medium text-[#E4E4E7] transition-all duration-150 hover:-translate-y-[1px] hover:border-[#E6A93C]/55 hover:bg-[#12110E] hover:text-[#FAFAFA]"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <span className={`transition-colors ${SOCIAL_ICON_ACCENT[social.id]}`}>
                          <SocialBrandIcon id={social.id} />
                        </span>
                        <span className="truncate">{social.label}</span>
                      </span>
                      <ArrowUpRight
                        className="h-3.5 w-3.5 shrink-0 text-[#71717A] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#F8D47C]"
                        aria-hidden="true"
                      />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>

        {/* Bottom Copyright & Utility Bar */}
        <div className="mt-10 flex flex-col items-center justify-between gap-4 border-t border-[#E6A93C]/20 pt-6 lg:flex-row">
          <p className="text-center text-xs leading-relaxed text-[#D4D4D8] lg:text-left">
            {FOOTER_COPYRIGHT_TEXT}
          </p>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenSettings}
              title={batteryTooltip}
              aria-label={batteryTooltip}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0B10] px-2.5 py-1.5 text-xs transition-colors hover:border-[#E6A93C]/45 hover:bg-[#121218] cursor-pointer ${batteryColorClass}`}
            >
              <BatteryStatusIcon
                className={`h-4 w-4 shrink-0 ${isBatteryPulseActive ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              {batteryPercent !== null && (
                <span className="font-mono text-[11px] tabular-nums">{batteryPercent}%</span>
              )}
            </button>

            <button
              type="button"
              onClick={scrollToTop}
              aria-label="Scroll back to top"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#E6A93C]/35 bg-[#0D0C0A] px-3.5 py-1.5 text-xs font-medium text-[#F8D47C] transition-colors hover:border-[#F8D47C]/70 hover:bg-[#18140C] cursor-pointer whitespace-nowrap"
            >
              <ArrowUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Back to top</span>
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
