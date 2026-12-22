import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  Battery,
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Download,
  ExternalLink,
  MessageCircle,
  MessageSquare,
  Play,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from './contexts/AuthContext';
import { useLanguage } from './contexts/LanguageContext';
import { useMovieRatings } from './hooks/useMovieRatings';
import { useMovieReviews, type SubmitReviewInput } from './hooks/useMovieReviews';
import { useUpcomingNotifications } from './hooks/useUpcomingNotifications';
import { useWatchProgress } from './hooks/useWatchProgress';
import { isCellularConnection, useAppSettings } from './hooks/useAppSettings';
import { useBatterySaver } from './hooks/useBatterySaver';
import { useDownloadManager } from './hooks/useDownloadManager';
import { usePWAInstall } from './hooks/usePWAInstall';
import { useMusicPlayer } from './contexts/MusicPlayerContext';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from './lib/firebase';
import { useCall } from './contexts/CallContext';
import { CallDebugPanel } from './components/calls/CallDebugPanel';
import { CallOverlay } from './components/calls/CallOverlay';
import { IncomingCallAlertBar } from './components/calls/IncomingCallAlertBar';
import { voiceNotePlayer } from './utils/voiceNoteAudio';
import {
  TELEGRAM_CHANNEL_URL,
  WHATSAPP_CHANNEL_URL,
  type ChatMessage,
  type ChatRoomId,
  type ChessRoomState,
  type ChessRoomSummary,
  type ClientWsEvent,
  type Conversation,
  type DownloadQualityTier,
  type Friendship,
  type GroupConversation,
  type HomeCategoryChip,
  type MessengerUser,
  type Movie,
  type MovieChatReference,
  type MovieGenre,
  type MovieQuality,
  type MusicSubmission,
  type OnlineUser,
  type ReelPost,
  type ServerWsEvent,
  type SubmissionRecord,
  type UpcomingMovie,
  type UserNotificationItem,
  type UserStatus,
  type WatchPartyState,
} from './types/cinema';
import { enrichMovie, isTrailerOnlyMovie } from './utils/movieMetadata';
import {
  fetchExternalCatalog,
  loadCachedExternalCatalog,
} from './services/externalCatalog';
import {
  buildAndSaveOfflineSearchIndex,
  hydrateMoviesFromOfflineIndex,
  type SearchSortOrder,
} from './utils/offlineSearchIndex';
import {
  resolveStaticPosterAsset,
  STATIC_SHOWCASE_MOVIES,
} from './data/staticShowcaseCatalog';
import {
  resolveMovieMediaWithVaultOrigin,
  useFirestoreMovies,
} from './hooks/useFirestoreMovies';
import { resolveApiUrl, resolveWsUrl } from './services/cloudinary';
import { safeReadJson } from './utils/safeJson';
import { isLowDataModeActive, useLowDataMode } from './utils/lowDataMode';
import { loadPowerModeSettings } from './utils/powerMode';
import {
  buildPublicShareUrl,
  checkForAppUpdate,
  CURRENT_APP_BUILD_ID,
  notifyAppNavigationTransition,
  setAppUpdateBlocker,
} from './utils/appUpdater';
import { Header, type AppMainView } from './components/Header';
import { HeroSpotlight } from './components/HeroSpotlight';
import { CategoryChipsBar, filterMoviesByCategory } from './components/CategoryChipsBar';
import { ContinueWatchingRow } from './components/ContinueWatchingRow';
import { GenreShowcaseRows } from './components/GenreShowcaseRows';
import { NewReleasesRow } from './components/NewReleasesRow';
import { BottomNavBar, type MobileNavTab } from './components/BottomNavBar';
import { TrendingNow } from './components/TrendingNow';
import { KdramaTrendingSlider } from './components/KdramaTrendingSlider';
import { FreeMoviesRow } from './components/FreeMoviesRow';
import { MovieGrid, type CollectionFilter } from './components/MovieGrid';
import { PWAInstallButton } from './components/PWAInstallButton';
import { MusicPlayerBar } from './components/MusicPlayerBar';
import { MiniVideoPlayerBar, type MiniVideoPlayerSession } from './components/MiniVideoPlayerBar';
import { TempleLogoIcon } from './components/TempleLogo';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  loadMenuTheme,
  MENU_THEME_EVENT,
  MENU_THEME_STORAGE_KEY,
  type MenuThemeMode,
} from './utils/menuTheme';
import {
  NewMonthDecemberModal,
  getNewMonthEdition,
  hasSeenNewMonthGreeting,
  markNewMonthGreetingSeen,
} from './components/NewMonthDecemberModal';
import {
  CELEBRATION_DURATION_MS,
  CelebrationWishesOverlay,
} from './components/CelebrationWishesOverlay';
import loungeVaultHero from './assets/images/lounge_cinema_vault_1796251495627.jpg';
import {
  createMentionNotifications,
  resolveProfileByHandleClient,
  subscribeMyBlocks,
  subscribeNotifications,
} from './services/socialService';
import {
  mergeCommunitySnapshots,
  sendCommunityMessageToFirestore,
  softDeleteCommunityMessage,
  subscribeCommunityMessages,
  toggleCommunityMessageLikeFirestore,
  toggleCommunityMessageReactionFirestore,
} from './services/communityChatService';
import {
  buildPairId,
  startMessengerPresence,
  subscribeAcceptedFriendsPresence,
  subscribeMessengerUser,
  subscribeMyConversations,
  subscribeMyFriendships,
  subscribeMyGroupConversations,
  subscribeVisibleStatuses,
} from './services/messengerService';
import {
  buildApprovedMovieFromSubmission,
  deleteMusicSubmission,
  markMusicSubmissionApproved,
  markMusicSubmissionRejected,
} from './services/musicSubmissionsService';
import {
  fetchPendingSubmissionsCountFromServer,
  submissionToMusicSubmission,
  subscribeAdminPendingSubmissions,
  subscribeMySubmissions,
} from './services/submissionsService';
import {
  enableCallNotifications,
  getFirebaseErrorCode,
  registerPushSubscriptionForUser,
  showBrowserMessageNotification,
  syncAuthTokenToServiceWorkers,
} from './services/pushNotificationsService';
import { ProfileViewModal } from './components/ProfileViewModal';
import type { AdminMovieUpdatePayload } from './components/AdminUploadModal';
import type { ActiveMessengerPartner } from './components/messenger/MessagesShell';
import type { UserWatchStats } from './components/MyStatsModal';

function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (attempt < 2) {
          await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
    }
    throw lastError;
  });
}

interface IncomingMessagePopup {
  id: string;
  conversationId: string;
  senderUid: string;
  senderName: string;
  senderAvatar: string;
  previewText: string;
  isGroup: boolean;
  groupName?: string;
}

function playIncomingMessageChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const notes = [
      { freq: 880, start: 0, dur: 0.14 },
      { freq: 1174.66, start: 0.11, dur: 0.22 },
    ];
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.09, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.dur + 0.02);
    }
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 650);
  } catch {
    // Ignore Web Audio restrictions when autoplay is blocked
  }
}

const ComingSoon = lazyWithRetry(() =>
  import('./components/ComingSoon').then((m) => ({ default: m.ComingSoon }))
);
const SearchPage = lazyWithRetry(() =>
  import('./components/SearchPage').then((m) => ({ default: m.SearchPage }))
);
const DownloadsManagerPanel = lazyWithRetry(() =>
  import('./components/DownloadsManagerPanel').then((m) => ({ default: m.DownloadsManagerPanel }))
);
const CommunityChat = lazyWithRetry(() =>
  import('./components/CommunityChat').then((m) => ({ default: m.CommunityChat }))
);
const MusicShowcaseRow = lazyWithRetry(() =>
  import('./components/MusicShowcaseRow').then((m) => ({ default: m.MusicShowcaseRow }))
);
const PhoneMediaSection = lazyWithRetry(() =>
  import('./components/PhoneMediaSection').then((m) => ({ default: m.PhoneMediaSection }))
);
const UploadMovieModal = lazyWithRetry(() =>
  import('./components/UploadMovieModal').then((m) => ({ default: m.UploadMovieModal }))
);
const AdminUploadModal = lazyWithRetry(() =>
  import('./components/AdminUploadModal').then((m) => ({ default: m.AdminUploadModal }))
);
const AdminApprovalsView = lazyWithRetry(() =>
  import('./components/AdminApprovalsView').then((m) => ({ default: m.AdminApprovalsView }))
);
const AdminStatsModal = lazyWithRetry(() =>
  import('./components/AdminStatsModal').then((m) => ({ default: m.AdminStatsModal }))
);
const RateAppModal = lazyWithRetry(() =>
  import('./components/RateAppModal').then((m) => ({ default: m.RateAppModal }))
);
const MySubmissionsModal = lazyWithRetry(() =>
  import('./components/MySubmissionsModal').then((m) => ({ default: m.MySubmissionsModal }))
);
const MovieDetailModal = lazyWithRetry(() =>
  import('./components/MovieDetailModal').then((m) => ({ default: m.MovieDetailModal }))
);
const DownloadQualityModal = lazyWithRetry(() =>
  import('./components/DownloadQualityModal').then((m) => ({ default: m.DownloadQualityModal }))
);
const RequestMovieModal = lazyWithRetry(() =>
  import('./components/RequestMovieModal').then((m) => ({ default: m.RequestMovieModal }))
);
const AuthModal = lazyWithRetry(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const MyStatsModal = lazyWithRetry(() =>
  import('./components/MyStatsModal').then((m) => ({ default: m.MyStatsModal }))
);
const SettingsModal = lazyWithRetry(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const WatchPartyModal = lazyWithRetry(() =>
  import('./components/WatchPartyModal').then((m) => ({ default: m.WatchPartyModal }))
);
const ChessLounge = lazyWithRetry(() =>
  import('./components/ChessLounge').then((m) => ({ default: m.ChessLounge }))
);
const CinemaAIStudio = lazyWithRetry(() =>
  import('./components/CinemaAIStudio').then((m) => ({ default: m.CinemaAIStudio }))
);
const CinemaStage3D = lazyWithRetry(() =>
  import('./components/CinemaStage3D').then((m) => ({ default: m.CinemaStage3D }))
);
const CinemaLocationsMap = lazyWithRetry(() =>
  import('./components/CinemaLocationsMap').then((m) => ({ default: m.CinemaLocationsMap }))
);
const GamesHub = lazyWithRetry(() =>
  import('./components/GamesHub').then((m) => ({ default: m.GamesHub }))
);
const ImageEnhancerStudio = lazyWithRetry(() =>
  import('./components/ImageEnhancerStudio').then((m) => ({ default: m.ImageEnhancerStudio }))
);
const LegalPage = lazyWithRetry(() =>
  import('./components/LegalPage').then((m) => ({ default: m.LegalPage }))
);
const ReelsView = lazyWithRetry(() =>
  import('./components/ReelsView').then((m) => ({ default: m.ReelsView }))
);
const MessagesShell = lazyWithRetry(() =>
  import('./components/messenger/MessagesShell').then((m) => ({ default: m.MessagesShell }))
);
const MenuView = lazyWithRetry(() =>
  import('./components/menu/MenuView').then((m) => ({ default: m.MenuView }))
);
const GeminiAIChatView = lazyWithRetry(() =>
  import('./components/menu/GeminiAIChatView').then((m) => ({ default: m.GeminiAIChatView }))
);
const NotificationsView = lazyWithRetry(() =>
  import('./components/NotificationsView').then((m) => ({ default: m.NotificationsView }))
);
const ShareToPrivateChatModal = lazyWithRetry(() =>
  import('./components/ShareToPrivateChatModal').then((m) => ({
    default: m.ShareToPrivateChatModal,
  }))
);
const PublicProfileView = lazyWithRetry(() =>
  import('./components/social/PublicProfileView').then((m) => ({
    default: m.PublicProfileView,
  }))
);
const UsernameConfirmModal = lazyWithRetry(() =>
  import('./components/social/UsernameConfirmModal').then((m) => ({
    default: m.UsernameConfirmModal,
  }))
);
const FloatingBubbles = lazyWithRetry(() =>
  import('./components/FloatingBubbles').then((m) => ({
    default: m.FloatingBubbles,
  }))
);
const FloatingMenuButton = lazyWithRetry(() =>
  import('./components/FloatingMenuButton').then((m) => ({
    default: m.FloatingMenuButton,
  }))
);
const FloatingFootballButton = lazyWithRetry(() =>
  import('./components/FloatingFootballButton').then((m) => ({
    default: m.FloatingFootballButton,
  }))
);
const FootballLiveModal = lazyWithRetry(() =>
  import('./components/FootballLiveModal').then((m) => ({
    default: m.FootballLiveModal,
  }))
);

const MOVIES_CACHE_KEY = 'tsm_cached_movies_v1';
const CUSTOM_MOVIES_KEY = 'tsm_custom_movies_v1';
const CUSTOM_EDITS_KEY = 'tsm_custom_movie_edits_v1';
const DELETED_MOVIE_IDS_KEY = 'tsm_deleted_movie_ids_v1';

function loadCustomMovies(): Movie[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_MOVIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as Movie[]).map(enrichMovie) : [];
  } catch {
    return [];
  }
}

function saveCustomMovies(movies: Movie[]) {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify(movies);
  try {
    window.localStorage.setItem(CUSTOM_MOVIES_KEY, serialized);
  } catch {
    // Reclaim non-essential cache space if localStorage quota was tight, then retry saving custom uploads
    try {
      window.localStorage.removeItem(MOVIES_CACHE_KEY);
      window.localStorage.removeItem('tsm_offline_search_index_v1');
      window.localStorage.setItem(CUSTOM_MOVIES_KEY, serialized);
    } catch {
      try {
        window.localStorage.setItem(CUSTOM_MOVIES_KEY, JSON.stringify(movies.slice(0, 40)));
      } catch {
        // Ignore unrecoverable storage quota errors
      }
    }
  }
}

function loadCustomEdits(): Record<string, Partial<Movie>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CUSTOM_EDITS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, Partial<Movie>>) : {};
  } catch {
    return {};
  }
}

function saveCustomEdits(edits: Record<string, Partial<Movie>>) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_EDITS_KEY, JSON.stringify(edits));
  } catch {
    // Ignore storage quota errors
  }
}

function loadDeletedMovieIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(DELETED_MOVIE_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveDeletedMovieIds(ids: Set<string>) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DELETED_MOVIE_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage quota errors
  }
}

function mergeMoviesWithLocalPersistence(baseMovies: Movie[]): Movie[] {
  const customMovies = loadCustomMovies();
  const edits = loadCustomEdits();
  const deletedIds = loadDeletedMovieIds();
  const seen = new Set<string>();
  const combined: Movie[] = [];

  for (const item of [...customMovies, ...baseMovies]) {
    if (!item || !item.id || deletedIds.has(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    const patch = edits[item.id];
    combined.push(enrichMovie(patch ? { ...item, ...patch } : item));
  }

  return combined;
}

const FIRESTORE_MIGRATED_KEY = 'tsm_migrated_to_firestore_v1';

function normalizeMovieWithApiBase(movie: Movie): Movie {
  return resolveMovieMediaWithVaultOrigin(movie);
}

function normalizeMoviesForStaticHost(list: Movie[]): Movie[] {
  return list.map((movie) => ({
    ...movie,
    posterUrl: resolveStaticPosterAsset(movie.posterUrl),
    backdropUrl: movie.backdropUrl ? resolveStaticPosterAsset(movie.backdropUrl) : undefined,
  }));
}

function loadCachedMovies(): Movie[] {
  if (typeof window === 'undefined') return STATIC_SHOWCASE_MOVIES;
  try {
    const raw = window.localStorage.getItem(MOVIES_CACHE_KEY);
    const parsed = raw ? ((JSON.parse(raw) as unknown) as Movie[]) : null;
    const offlineHydrated = hydrateMoviesFromOfflineIndex();
    const base =
      Array.isArray(parsed) && parsed.length > 0
        ? parsed
        : offlineHydrated.length > 0
          ? offlineHydrated
          : STATIC_SHOWCASE_MOVIES;
    const safeBase = Array.isArray(base) && base.length > 0
      ? base.map(enrichMovie)
      : STATIC_SHOWCASE_MOVIES;
    return mergeMoviesWithLocalPersistence(safeBase);
  } catch {
    return mergeMoviesWithLocalPersistence(STATIC_SHOWCASE_MOVIES);
  }
}

function saveCachedMovies(movies: Movie[]) {
  if (typeof window === 'undefined' || movies.length === 0) return;
  try {
    window.localStorage.setItem(MOVIES_CACHE_KEY, JSON.stringify(movies.slice(0, 60)));
  } catch {
    // Ignore storage quota errors
  }
}

function parseDurationMinutes(duration: string | undefined): number {
  if (!duration) return 105;
  let total = 0;
  const hMatch = duration.match(/(\d+)\s*h/i);
  const mMatch = duration.match(/(\d+)\s*m/i);
  if (hMatch) total += Number(hMatch[1]) * 60;
  if (mMatch) total += Number(mMatch[1]);
  return total > 0 ? total : 105;
}

function getOrCreateGuestId(): string {
  const key = 'tsm_user_id';
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const created = `user-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem(key, created);
  return created;
}

function getOrCreateGuestName(): string {
  const key = 'tsm_username';
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const created = `Viewer${Math.floor(100 + Math.random() * 899)}`;
  localStorage.setItem(key, created);
  return created;
}

function toMobileNavTab(view: AppMainView): MobileNavTab {
  if (view === 'reels') return 'reels';
  if (view === 'chat') return 'chat';
  if (view === 'search') return 'search';
  if (
    view === 'menu' ||
    view === 'gemini-ai' ||
    view === 'downloads' ||
    view === 'games' ||
    view === 'enhancer' ||
    view === 'lounge'
  ) {
    return 'menu';
  }
  return 'home';
}

function parsePublicOrReelPath(pathnameRaw?: string): {
  publicHandle: string | null;
  reelId: string | null;
} {
  if (typeof window === 'undefined' && !pathnameRaw) {
    return { publicHandle: null, reelId: null };
  }
  const pathname = (pathnameRaw ?? window.location.pathname).replace(/\/+$/, '');
  const atMatch = pathname.match(/^\/@([a-zA-Z0-9_.]{3,20})$/);
  if (atMatch) {
    return { publicHandle: atMatch[1].toLowerCase(), reelId: null };
  }
  const uMatch = pathname.match(/^\/u\/([a-zA-Z0-9_.]{3,20})$/i);
  if (uMatch) {
    return { publicHandle: uMatch[1].toLowerCase(), reelId: null };
  }
  const reelMatch = pathname.match(/^\/reel\/([^/]+)$/i);
  if (reelMatch) {
    try {
      return { publicHandle: null, reelId: decodeURIComponent(reelMatch[1]) };
    } catch {
      return { publicHandle: null, reelId: reelMatch[1] };
    }
  }
  return { publicHandle: null, reelId: null };
}

function getInitialMainView(): AppMainView {
  if (typeof window === 'undefined') return 'home';
  const params = new URLSearchParams(window.location.search);
  const viewParam = params.get('view');
  if (
    viewParam === 'reels' ||
    viewParam === 'chat' ||
    viewParam === 'menu' ||
    viewParam === 'gemini-ai' ||
    viewParam === 'search' ||
    viewParam === 'downloads' ||
    viewParam === 'games' ||
    viewParam === 'enhancer' ||
    viewParam === 'lounge' ||
    viewParam === 'terms' ||
    viewParam === 'disclaimer' ||
    viewParam === 'dmca'
  ) {
    return viewParam;
  }
  if (params.get('reel') || parsePublicOrReelPath().reelId) return 'reels';
  const pathname = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  if (pathname === '/reels') return 'reels';
  if (pathname === '/chat') return 'chat';
  if (pathname === '/menu') return 'menu';
  if (pathname === '/gemini-ai') return 'gemini-ai';
  if (pathname === '/search') return 'search';
  if (pathname === '/downloads') return 'downloads';
  if (pathname === '/games') return 'games';
  if (pathname === '/enhancer') return 'enhancer';
  if (pathname === '/lounge') return 'lounge';
  if (pathname === '/terms' || pathname === '/terms-of-service') return 'terms';
  if (pathname === '/disclaimer') return 'disclaimer';
  if (pathname === '/dmca' || pathname === '/dmca-policy') return 'dmca';
  return 'home';
}

function syncMainViewInUrl(view: AppMainView) {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    const parsedRoute = parsePublicOrReelPath(url.pathname);
    if (parsedRoute.publicHandle || parsedRoute.reelId) {
      url.pathname = '/';
    }
    const legalPaths = new Set(['/terms', '/terms-of-service', '/disclaimer', '/dmca', '/dmca-policy']);
    const appPaths = new Set([
      '/reels',
      '/chat',
      '/menu',
      '/gemini-ai',
      '/search',
      '/downloads',
      '/games',
      '/enhancer',
      '/lounge',
    ]);
    if (view === 'home') {
      url.searchParams.delete('view');
      url.searchParams.delete('reel');
      if (appPaths.has(url.pathname.toLowerCase()) || legalPaths.has(url.pathname.toLowerCase())) {
        url.pathname = '/';
      }
    } else if (view === 'terms' || view === 'disclaimer' || view === 'dmca') {
      url.searchParams.delete('view');
      url.pathname = `/${view}`;
    } else {
      if (legalPaths.has(url.pathname.toLowerCase())) {
        url.pathname = '/';
      }
      if (view !== 'reels') {
        url.searchParams.delete('reel');
      }
      url.searchParams.set('view', view);
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore history API errors
  }
}

export default function App() {
  const {
    user,
    profile,
    savedMovies,
    authReady,
    isAdmin,
    authRedirectError,
    redirectSignInSucceeded,
    clearRedirectSignInSucceeded,
    toggleSaveMovie,
    isMovieSaved,
    updateUserProfile,
    logOut,
    getIdToken,
  } = useAuth();
  const downloadManager = useDownloadManager();
  const {
    ratingsByMovie,
    pendingRatingsByMovie,
    rateMovie,
  } = useMovieRatings(user?.uid, (syncedCount) => {
    showNotice(
      `Synced ${syncedCount} offline movie ${syncedCount === 1 ? 'rating' : 'ratings'} to the server.`
    );
  });
  const {
    reviewsByMovie,
    reviewCountByMovie,
    isLoadingReviews,
    submitReview,
    deleteReview,
  } = useMovieReviews(user?.uid);
  const {
    upcomingMovies,
    isLoading: isUpcomingLoading,
    error: upcomingError,
    subscribedIdSet,
    effectiveEmail,
    retryFetch: retryUpcoming,
    subscribeToRelease,
    unsubscribeFromRelease,
    subscribeToAllUpcoming,
    createUpcomingRelease,
    deleteUpcomingRelease,
    handleWsUpcomingCreated,
    handleWsUpcomingDeleted,
    handleWsSubscriberUpdated,
  } = useUpcomingNotifications({ user, authReady, getIdToken });
  const {
    progressByMovie,
    continueWatchingList,
    saveProgress,
    clearProgress,
  } = useWatchProgress(user?.uid, authReady);
  const { language, setLanguage, t } = useLanguage();
  const {
    settings,
    dailyNotificationSentToday,
    cacheSummary,
    updateSettings,
    updateLanguagePreference,
    resetSettings,
    refreshCacheSummary,
    clearAppCache,
    tryDispatchDailyNotification,
  } = useAppSettings(user?.uid, authReady, language, setLanguage);

  const {
    firestoreMovies,
    firestoreDeletedIds,
    firestoreLoaded,
    upsertFirestoreMovie,
    patchFirestoreMovie,
    markFirestoreMovieDeleted,
  } = useFirestoreMovies();

  const latestApiMoviesRef = useRef<Movie[] | null>(null);

  const [externalCatalogMovies, setExternalCatalogMovies] = useState<Movie[]>(() => {
    const cached = loadCachedExternalCatalog();
    return cached
      ? [...cached.tmdbTrending, ...(cached.tmdbKdramas || []), ...cached.archiveMovies]
      : [];
  });
  const [externalUpcomingMovies, setExternalUpcomingMovies] = useState<UpcomingMovie[]>(
    () => loadCachedExternalCatalog()?.tmdbUpcoming || []
  );

  const [movies, setMovies] = useState<Movie[]>(() => loadCachedMovies());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [firestoreCommunityMessages, setFirestoreCommunityMessages] = useState<ChatMessage[]>([]);
  const [optimisticCommunityMessages, setOptimisticCommunityMessages] = useState<ChatMessage[]>([]);
  const [communityChatError, setCommunityChatError] = useState<string | null>(null);
  const [communityChatRetryTick, setCommunityChatRetryTick] = useState(0);
  const [onlineUsers, setOnlineUsers] = useState<OnlineUser[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [isLoading, setIsLoading] = useState(() => loadCachedMovies().length === 0);

  const [guestId] = useState<string>(() => getOrCreateGuestId());
  const [guestName, setGuestName] = useState<string>(() => getOrCreateGuestName());
  const [activeRoom, setActiveRoom] = useState<ChatRoomId>('general');
  const [collectionView, setCollectionView] = useState<CollectionFilter>('all');
  const [selectedGenre, setSelectedGenre] = useState<'All' | MovieGenre>('All');
  const [selectedQuality, setSelectedQuality] = useState<'All' | MovieQuality>('All');
  const [homeCategory, setHomeCategory] = useState<HomeCategoryChip>('All');
  const [catalogSort, setCatalogSort] = useState<'newest' | 'imdb' | 'downloads' | 'title'>('newest');
  const [searchSort, setSearchSort] = useState<SearchSortOrder>('relevance');
  const [mainView, setMainView] = useState<AppMainView>(() => getInitialMainView());
  const [mobileNavTab, setMobileNavTab] = useState<MobileNavTab>(() => toMobileNavTab(getInitialMainView()));
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [uploadInitialMediaKind, setUploadInitialMediaKind] = useState<'video' | 'music'>('video');
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [isAdminApprovalsOpen, setIsAdminApprovalsOpen] = useState(false);
  const [isAdminStatsOpen, setIsAdminStatsOpen] = useState(false);
  const [isRateAppOpen, setIsRateAppOpen] = useState(false);
  const [isMySubmissionsOpen, setIsMySubmissionsOpen] = useState(false);
  const [focusedSubmissionId, setFocusedSubmissionId] = useState<string | null>(null);
  const pendingOpenSubmissionRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('openSubmission')
      : null
  );
  const [authModalState, setAuthModalState] = useState<{
    open: boolean;
    mode: 'login' | 'signup';
  }>({ open: false, mode: 'login' });

  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
  const [selectedMovieInitialTrailer, setSelectedMovieInitialTrailer] = useState(false);
  const [selectedMovieResumeSeconds, setSelectedMovieResumeSeconds] = useState(0);
  const [miniVideoSession, setMiniVideoSession] = useState<MiniVideoPlayerSession | null>(null);
  const [menuTheme, setMenuTheme] = useState<MenuThemeMode>(() => loadMenuTheme());
  const handledDeepLinkIdRef = useRef<string | null>(null);
  const [downloadPickerMovie, setDownloadPickerMovie] = useState<Movie | null>(null);
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false);
  const [isStatsOpen, setIsStatsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const batterySaver = useBatterySaver({
    enabled: settings.batterySaverEnabled,
    inLounge: mainView === 'lounge',
  });
  const batterySaverRef = useRef(batterySaver);
  batterySaverRef.current = batterySaver;
  const [isWatchPartyOpen, setIsWatchPartyOpen] = useState(false);
  const [isFootballLiveOpen, setIsFootballLiveOpen] = useState(false);
  const [partyState, setPartyState] = useState<WatchPartyState | null>(null);
  const [chessRoom, setChessRoom] = useState<ChessRoomState | null>(null);
  const [chessRooms, setChessRooms] = useState<ChessRoomSummary[]>([]);
  const [chessError, setChessError] = useState<string | null>(null);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [watchedIds, setWatchedIds] = useState<string[]>([]);
  const [pendingMovieRef, setPendingMovieRef] = useState<MovieChatReference | null>(null);
  const [notices, setNotices] = useState<Array<{ id: string; text: string }>>([]);
  const [newMonthEdition] = useState(() => getNewMonthEdition());
  const [isNewMonthModalOpen, setIsNewMonthModalOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return !hasSeenNewMonthGreeting(getNewMonthEdition().monthKey);
  });
  const [isCelebrationWishesOpen, setIsCelebrationWishesOpen] = useState(false);
  const handleCloseNewMonthModal = useCallback(() => {
    markNewMonthGreetingSeen(newMonthEdition.monthKey);
    setIsNewMonthModalOpen(false);
    setIsCelebrationWishesOpen(true);
  }, [newMonthEdition.monthKey]);
  const handleCompleteCelebrationWishes = useCallback(() => {
    setIsCelebrationWishesOpen(false);
  }, []);

  // Social state: Profiles, Reels, Messenger (Friends, 1:1 Chat & 24h Status), Blocks & Notifications
  const [blockedUids, setBlockedUids] = useState<Set<string>>(() => new Set());
  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [groupConversations, setGroupConversations] = useState<GroupConversation[]>([]);
  const [statuses, setStatuses] = useState<UserStatus[]>([]);
  const [myMessengerUser, setMyMessengerUser] = useState<MessengerUser | null>(null);
  const [friendPresenceMap, setFriendPresenceMap] = useState<Record<string, MessengerUser>>({});
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const [viewedProfileUid, setViewedProfileUid] = useState<string | null>(null);
  const [publicProfileHandle, setPublicProfileHandle] = useState<string | null>(
    () => parsePublicOrReelPath().publicHandle
  );
  const [usernameConfirmDismissed, setUsernameConfirmDismissed] = useState(false);
  const [lowDataBannerDismissed, setLowDataBannerDismissed] = useState(false);
  const [activeMessengerPartner, setActiveMessengerPartner] = useState<ActiveMessengerPartner | null>(null);
  const [messengerInitialTab, setMessengerInitialTab] = useState<'inbox' | 'friends'>('inbox');
  const [chatNotificationsEnabled, setChatNotificationsEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem('tsm_chat_notifs') !== '0';
    } catch {
      return true;
    }
  });
  const [focusReelId, setFocusReelId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return (
      new URLSearchParams(window.location.search).get('reel') ||
      parsePublicOrReelPath().reelId
    );
  });
  const [shareToChatTarget, setShareToChatTarget] = useState<{
    reel?: ReelPost | null;
    movie?: Movie | null;
  } | null>(null);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [mySubmissions, setMySubmissions] = useState<SubmissionRecord[]>([]);
  const [pendingSubmissions, setPendingSubmissions] = useState<SubmissionRecord[]>([]);
  const [serverPendingCount, setServerPendingCount] = useState(0);
  const [pushPermission, setPushPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const previousMainViewRef = useRef<AppMainView>('home');
  const [incomingMessagePopup, setIncomingMessagePopup] =
    useState<IncomingMessagePopup | null>(null);
  const incomingMessageTimerRef = useRef<number | null>(null);
  const lastSeenIncomingMsgTsRef = useRef<Map<string, number>>(new Map());
  const convsBaselineReadyRef = useRef(false);
  const groupsBaselineReadyRef = useRef(false);
  const promptedPushInChatRef = useRef(false);
  const pendingOpenChatRef = useRef<{
    senderUid?: string;
    conversationId?: string;
    isGroup?: boolean;
  } | null>(
    typeof window !== 'undefined'
      ? (() => {
          const params = new URLSearchParams(window.location.search);
          const openChat = params.get('openChat');
          const openGroup = params.get('openGroup');
          if (openChat) return { senderUid: openChat, isGroup: false };
          if (openGroup) return { conversationId: openGroup, isGroup: true };
          return null;
        })()
      : null
  );

  const myMusicSubmissions = useMemo(
    () =>
      mySubmissions
        .filter((s) => s.type === 'music')
        .map(submissionToMusicSubmission),
    [mySubmissions]
  );

  const adminMusicSubmissions = useMemo(
    () =>
      pendingSubmissions
        .filter((s) => s.type === 'music')
        .map(submissionToMusicSubmission),
    [pendingSubmissions]
  );

  const adminPendingCount = isAdmin
    ? Math.max(pendingSubmissions.length, serverPendingCount)
    : 0;

  const myPendingSubmissionsCount = useMemo(
    () => mySubmissions.filter((s) => s.status === 'pending').length,
    [mySubmissions]
  );

  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const {
    preference: lowDataPreference,
    isLowDataActive,
    connectionLabel,
    setPreference: setLowDataPreference,
  } = useLowDataMode();
  const isLowNetwork = isLowDataActive;
  const { setBusyActivity, isMicBusy } = usePWAInstall();
  const { pauseMusic, currentTrack, isMiniDismissed } = useMusicPlayer();
  const {
    callState,
    isFullScreenCall,
    syncSocialSnapshot,
    handleRootRingingSnapshot,
    setRootCallListenerStatus,
  } = useCall();

  useEffect(() => {
    voiceNotePlayer.registerExternalMediaPause(pauseMusic);
  }, [pauseMusic]);

  useEffect(() => {
    const movieActive = Boolean(selectedMovie || isWatchPartyOpen || mainView === 'reels');
    setBusyActivity('playback', Boolean(selectedMovie || isWatchPartyOpen));
    if (movieActive) {
      pauseMusic();
    }
  }, [selectedMovie, isWatchPartyOpen, mainView, setBusyActivity, pauseMusic]);

  useEffect(() => {
    if (isMicBusy) {
      setNotices([]);
      pauseMusic();
    }
  }, [isMicBusy, pauseMusic]);

  useEffect(() => {
    const syncTheme = () => setMenuTheme(loadMenuTheme());
    const onThemeChange = (e: Event) => {
      const detail = (e as CustomEvent<MenuThemeMode>).detail;
      if (detail === 'dark' || detail === 'light') {
        setMenuTheme(detail);
      } else {
        syncTheme();
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === MENU_THEME_STORAGE_KEY) syncTheme();
    };
    window.addEventListener(MENU_THEME_EVENT, onThemeChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(MENU_THEME_EVENT, onThemeChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    setBusyActivity('upload', Boolean(isUploadOpen || isAdminPanelOpen || isAdminApprovalsOpen));
  }, [isUploadOpen, isAdminPanelOpen, isAdminApprovalsOpen, setBusyActivity]);

  useEffect(() => {
    setAppUpdateBlocker('call', Boolean(callState));
  }, [callState]);

  useEffect(() => {
    setAppUpdateBlocker('game', mainView === 'games' || Boolean(chessRoom));
  }, [mainView, chessRoom]);

  useEffect(() => {
    setAppUpdateBlocker('video', Boolean(selectedMovie || isWatchPartyOpen));
  }, [selectedMovie, isWatchPartyOpen]);

  const initialNavRef = useRef(true);
  useEffect(() => {
    if (initialNavRef.current) {
      initialNavRef.current = false;
      return;
    }
    notifyAppNavigationTransition();
  }, [mainView, collectionView, mobileNavTab]);

  const moviesForSearchIndexRef = useRef<Movie[]>(movies);
  moviesForSearchIndexRef.current = movies;
  const moviesIndexFingerprint = useMemo(
    () => movies.map((m) => `${m.id}:${m.title}:${m.genre}:${m.year}:${m.posterUrl || ''}`).join('|'),
    [movies]
  );

  useEffect(() => {
    if (!moviesIndexFingerprint) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const runBuild = () => buildAndSaveOfflineSearchIndex(moviesForSearchIndexRef.current);
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(runBuild, { timeout: 2200 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(runBuild, 900);
    return () => window.clearTimeout(timer);
  }, [moviesIndexFingerprint]);

  useEffect(() => {
    const goOnline = () => setIsOffline(false);
    const goOffline = () => setIsOffline(true);
    const onMapsQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener('gmp-quota-exceeded', onMapsQuotaExceeded);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('gmp-quota-exceeded', onMapsQuotaExceeded);
    };
  }, []);

  // Keep horizontal scroll pinned to 0 after keyboard close or orientation change without reflowing during scroll
  useEffect(() => {
    const resetHorizontalOffset = () => {
      if (window.scrollX !== 0) {
        window.scrollTo(0, window.scrollY);
      }
    };
    window.addEventListener('orientationchange', resetHorizontalOffset);
    document.addEventListener('focusout', resetHorizontalOffset, true);
    return () => {
      window.removeEventListener('orientationchange', resetHorizontalOffset);
      document.removeEventListener('focusout', resetHorizontalOffset, true);
    };
  }, []);

  const activeUserId = user?.uid || guestId;
  const activeUsername = profile?.displayName || user?.displayName || guestName;

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const activeUsernameRef = useRef(activeUsername);
  const activeRoomRef = useRef(activeRoom);

  useEffect(() => {
    activeUsernameRef.current = activeUsername;
  }, [activeUsername]);

  useEffect(() => {
    activeRoomRef.current = activeRoom;
  }, [activeRoom]);

  const savedMovieIds = useMemo(
    () => new Set(savedMovies.map((m) => m.movieId)),
    [savedMovies]
  );

  const downloadedMovieIds = useMemo(
    () =>
      new Set(
        downloadManager.tasks
          .filter((task) => task.status === 'completed' || task.offlineAvailable)
          .map((task) => task.movieId)
      ),
    [downloadManager.tasks]
  );

  const dismissNotice = useCallback((id: string) => {
    setNotices((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showNotice = useCallback((text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setNotices((prev) => [...prev.slice(-2), { id, text }]);
    window.setTimeout(() => {
      setNotices((prev) => prev.filter((item) => item.id !== id));
    }, 3500);
  }, []);

  useEffect(() => {
    const onAppNotice = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (typeof detail === 'string' && detail.trim()) {
        showNotice(detail);
      }
    };
    window.addEventListener('temple-app-notice', onAppNotice);
    const onOpenAuth = () => setAuthModalState({ open: true, mode: 'login' });
    window.addEventListener('temple:open-auth', onOpenAuth);
    return () => {
      window.removeEventListener('temple-app-notice', onAppNotice);
      window.removeEventListener('temple:open-auth', onOpenAuth);
    };
  }, [showNotice]);

  useEffect(() => {
    if (redirectSignInSucceeded) {
      showNotice('Signed in with Google.');
      clearRedirectSignInSucceeded();
    }
  }, [redirectSignInSucceeded, clearRedirectSignInSucceeded, showNotice]);

  useEffect(() => {
    if (authRedirectError) {
      setAuthModalState({ open: true, mode: 'login' });
    }
  }, [authRedirectError]);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      lastSeenIncomingMsgTsRef.current.clear();
      convsBaselineReadyRef.current = false;
      groupsBaselineReadyRef.current = false;
      setIncomingMessagePopup(null);
      setBlockedUids(new Set());
      setFriendships([]);
      setConversations([]);
      setGroupConversations([]);
      setStatuses([]);
      setMyMessengerUser(null);
      setFriendPresenceMap({});
      setNotifications([]);
      setMySubmissions([]);
      setPendingSubmissions([]);
      setServerPendingCount(0);
      setActiveMessengerPartner(null);
      setIsNotificationsOpen(false);
      setIsAdminApprovalsOpen(false);
      setIsAdminStatsOpen(false);
      setIsMySubmissionsOpen(false);
      return;
    }
    lastSeenIncomingMsgTsRef.current.clear();
    convsBaselineReadyRef.current = false;
    groupsBaselineReadyRef.current = false;
    let sawInitialConvs = false;
    let sawInitialGroups = false;

    const unsubBlocks = subscribeMyBlocks(user.uid, (next) => setBlockedUids(next));
    const unsubFriendships = subscribeMyFriendships(user.uid, (items) => setFriendships(items));
    const unsubConversations = subscribeMyConversations(user.uid, (items) => {
      if (!sawInitialConvs) {
        sawInitialConvs = true;
        for (const conv of items) {
          const ts = conv.lastMessage?.timestampMs || 0;
          if (ts > 0) {
            lastSeenIncomingMsgTsRef.current.set(`dm:${conv.id}`, ts);
          }
        }
        convsBaselineReadyRef.current = true;
      }
      setConversations(items);
    });
    const unsubGroups = subscribeMyGroupConversations(user.uid, (items) => {
      if (!sawInitialGroups) {
        sawInitialGroups = true;
        for (const grp of items) {
          const ts = grp.lastMessage?.timestampMs || 0;
          if (ts > 0) {
            lastSeenIncomingMsgTsRef.current.set(`grp:${grp.id}`, ts);
          }
        }
        groupsBaselineReadyRef.current = true;
      }
      setGroupConversations(items);
    });
    const unsubStatuses = subscribeVisibleStatuses(user.uid, (items) => setStatuses(items));
    const unsubMyMessenger = subscribeMessengerUser(user.uid, (docUser) =>
      setMyMessengerUser(docUser)
    );
    const unsubNotifs = subscribeNotifications(user.uid, (items) => setNotifications(items));
    const unsubMySubmissions = subscribeMySubmissions(user.uid, (items) =>
      setMySubmissions(items)
    );

    let unsubAdminPending = () => {
      setPendingSubmissions([]);
      setServerPendingCount(0);
    };
    if (isAdmin) {
      console.log('[AdminQueue] Launching server fetch & realtime pending listener', {
        uid: user.uid,
        filter: "status == 'pending'",
      });
      void fetchPendingSubmissionsCountFromServer()
        .then((count) => setServerPendingCount(count))
        .catch(() => {});
      unsubAdminPending = subscribeAdminPendingSubmissions((items) => {
        setPendingSubmissions(items);
        setServerPendingCount(items.length);
      });
    }

    return () => {
      unsubBlocks();
      unsubFriendships();
      unsubConversations();
      unsubGroups();
      unsubStatuses();
      unsubMyMessenger();
      unsubNotifs();
      unsubMySubmissions();
      unsubAdminPending();
    };
  }, [authReady, user, isAdmin]);

  useEffect(() => {
    if (!authReady || !user) return;
    void getIdToken()
      .then((token) => {
        if (token) {
          return syncAuthTokenToServiceWorkers({ uid: user.uid, idToken: token });
        }
      })
      .catch(() => {});
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPushPermission('unsupported');
      return;
    }
    setPushPermission(Notification.permission);
    if (Notification.permission === 'granted') {
      void registerPushSubscriptionForUser({
        uid: user.uid,
        role: isAdmin ? 'admin' : 'user',
        getIdToken,
      }).catch(() => {});
    }
  }, [authReady, user, isAdmin, getIdToken]);

  useEffect(() => {
    if (!authReady || !user) return;
    return startMessengerPresence({
      uid: user.uid,
      name: profile?.displayName || user.displayName || 'Member',
      avatar: profile?.avatarUrl || user.photoURL || '',
    });
  }, [authReady, user, profile?.displayName, profile?.avatarUrl]);

  const acceptedFriendUids = useMemo(() => {
    if (!user) return [];
    const uids: string[] = [];
    for (const f of friendships) {
      if (f.status !== 'accepted') continue;
      const partnerUid = f.participants.find((id) => id !== user.uid);
      if (partnerUid && !blockedUids.has(partnerUid)) {
        uids.push(partnerUid);
      }
    }
    return uids;
  }, [user, friendships, blockedUids]);

  useEffect(() => {
    if (!authReady || !user) {
      setFriendPresenceMap({});
      return;
    }
    return subscribeAcceptedFriendsPresence(acceptedFriendUids, (presenceMap) =>
      setFriendPresenceMap(presenceMap)
    );
  }, [authReady, user, acceptedFriendUids]);

  // Root incoming call listener (independent of active screen / Chat view)
  useEffect(() => {
    if (!authReady || !user) {
      setRootCallListenerStatus(false, null);
      return;
    }
    console.log('[Calls] listener started', { uid: user.uid });
    setRootCallListenerStatus(true, null);

    const q = query(
      collection(db, 'calls'),
      where('receiverId', '==', user.uid),
      where('status', '==', 'ringing')
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        console.log('[Calls] snapshot received', {
          uid: user.uid,
          count: snap.docs.length,
        });
        setRootCallListenerStatus(true, null);
        handleRootRingingSnapshot(snap);
      },
      (err) => {
        const code = getFirebaseErrorCode(err);
        console.error('[Calls] Incoming call listener error:', code, err);
        setRootCallListenerStatus(false, code);
        showNotice(`Incoming call listener error (${code})`);
      }
    );

    return () => {
      setRootCallListenerStatus(false, null);
      unsub();
    };
  }, [authReady, user, handleRootRingingSnapshot, setRootCallListenerStatus, showNotice]);

  useEffect(() => {
    const groupById: Record<string, GroupConversation> = {};
    for (const g of groupConversations) {
      groupById[g.id] = g;
    }
    syncSocialSnapshot({
      blockedUids,
      acceptedFriendUids: new Set(acceptedFriendUids),
      myWhoCanCallMe: myMessengerUser?.whoCanCallMe || 'friends',
      groupById,
      callAlertsEnabled: settings.notificationsEnabled && settings.callAlertsEnabled,
      onNotify: showNotice,
    });
  }, [
    blockedUids,
    acceptedFriendUids,
    myMessengerUser?.whoCanCallMe,
    groupConversations,
    settings.notificationsEnabled,
    settings.callAlertsEnabled,
    showNotice,
    syncSocialSnapshot,
  ]);

  const unreadChatCount = useMemo(() => {
    if (!user) return 0;
    const dmUnread = conversations.reduce((sum, conv) => {
      const partnerUid = conv.participants.find((id) => id !== user.uid);
      if (!partnerUid || blockedUids.has(partnerUid)) {
        return sum;
      }
      return sum + (conv.unreadCount[user.uid] || 0);
    }, 0);
    const groupUnread = groupConversations.reduce(
      (sum, grp) => sum + (grp.unreadCount[user.uid] || 0),
      0
    );
    return dmUnread + groupUnread;
  }, [user, conversations, groupConversations, blockedUids]);

  const pendingFriendRequestsCount = useMemo(() => {
    if (!user) return 0;
    return friendships.filter(
      (f) => f.status === 'pending' && f.friendId === user.uid && !blockedUids.has(f.userId)
    ).length;
  }, [user, friendships, blockedUids]);

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const menuNotificationCount = unreadNotifCount + pendingFriendRequestsCount + adminPendingCount;

  const handleToggleChatNotifications = useCallback(
    (enabled: boolean) => {
      setChatNotificationsEnabled(enabled);
      try {
        window.localStorage.setItem('tsm_chat_notifs', enabled ? '1' : '0');
      } catch {
        // Ignore storage error
      }
      showNotice(enabled ? 'Chat notifications turned on.' : 'Chat notifications muted.');
    },
    [showNotice]
  );

  const handleRequireSocialAuth = useCallback(() => {
    setAuthModalState({ open: true, mode: 'login' });
    showNotice('Log in or sign up to use Profiles, Reels, Friends, and Messages.');
  }, [showNotice]);

  const handleEnablePushAlerts = useCallback(async (): Promise<boolean> => {
    if (!user) {
      handleRequireSocialAuth();
      return false;
    }
    const result = await enableCallNotifications({
      uid: user.uid,
      role: isAdmin ? 'admin' : 'user',
      getIdToken,
    });
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPushPermission(Notification.permission);
    }
    showNotice(
      result.ok
        ? 'Push and call notifications enabled on this device.'
        : result.error || 'Could not enable browser push alerts — check notification permissions.'
    );
    return result.ok;
  }, [user, isAdmin, getIdToken, handleRequireSocialAuth, showNotice]);

  const clearOpenSubmissionParam = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('openSubmission')) {
        url.searchParams.delete('openSubmission');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // Ignore history API errors
    }
  }, []);

  const openSubmissionTarget = useCallback(
    (
      submissionId: string,
      notifType?: 'submission_new' | 'submission_approved' | 'submission_rejected'
    ) => {
      if (!submissionId) return;
      if (!user) {
        pendingOpenSubmissionRef.current = submissionId;
        handleRequireSocialAuth();
        return;
      }
      setFocusedSubmissionId(submissionId);
      if (isAdmin && notifType !== 'submission_approved' && notifType !== 'submission_rejected') {
        setIsMySubmissionsOpen(false);
        setIsAdminApprovalsOpen(true);
      } else {
        setIsAdminApprovalsOpen(false);
        setIsMySubmissionsOpen(true);
      }
    },
    [user, isAdmin, handleRequireSocialAuth]
  );

  useEffect(() => {
    if (!authReady || !pendingOpenSubmissionRef.current) return;
    const subId = pendingOpenSubmissionRef.current;
    if (!user) {
      handleRequireSocialAuth();
      return;
    }
    pendingOpenSubmissionRef.current = null;
    openSubmissionTarget(subId);
  }, [authReady, user, handleRequireSocialAuth, openSubmissionTarget]);

  const clearOpenChatParams = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('openChat') || url.searchParams.has('openGroup')) {
        url.searchParams.delete('openChat');
        url.searchParams.delete('openGroup');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // Ignore history API errors
    }
  }, []);

  const openIncomingChatTarget = useCallback(
    (target: {
      senderUid?: string;
      senderName?: string;
      senderAvatar?: string;
      conversationId?: string;
      isGroup?: boolean;
    }) => {
      if (!user) {
        pendingOpenChatRef.current = {
          senderUid: target.senderUid,
          conversationId: target.conversationId,
          isGroup: target.isGroup,
        };
        handleRequireSocialAuth();
        return;
      }
      if (incomingMessageTimerRef.current) {
        window.clearTimeout(incomingMessageTimerRef.current);
        incomingMessageTimerRef.current = null;
      }
      setIncomingMessagePopup(null);
      setMessengerInitialTab('inbox');

      if (!target.isGroup) {
        const matchedConv =
          (target.conversationId
            ? conversations.find((c) => c.id === target.conversationId)
            : undefined) ||
          (target.senderUid
            ? conversations.find((c) => c.participants.includes(target.senderUid!))
            : undefined);
        const partnerUid =
          target.senderUid ||
          matchedConv?.participants.find((id) => id !== user.uid) ||
          '';
        if (partnerUid) {
          setActiveMessengerPartner({
            uid: partnerUid,
            displayName:
              target.senderName ||
              matchedConv?.participantNames[partnerUid] ||
              'Member',
            avatarUrl:
              target.senderAvatar ||
              matchedConv?.participantAvatars[partnerUid] ||
              '',
          });
        }
      } else {
        setActiveMessengerPartner(null);
      }

      clearOpenChatParams();
      setMainView((prev) => {
        if (prev !== 'chat') {
          previousMainViewRef.current = prev;
        }
        return 'chat';
      });
      setMobileNavTab(toMobileNavTab('chat'));
      syncMainViewInUrl('chat');
    },
    [user, conversations, clearOpenChatParams, handleRequireSocialAuth]
  );

  useEffect(() => {
    if (!authReady || !pendingOpenChatRef.current) return;
    const pending = pendingOpenChatRef.current;
    if (!user) {
      handleRequireSocialAuth();
      return;
    }
    pendingOpenChatRef.current = null;
    openIncomingChatTarget(pending);
  }, [authReady, user, handleRequireSocialAuth, openIncomingChatTarget]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as
        | {
            type?: string;
            submissionId?: string;
            senderUid?: string;
            conversationId?: string;
            isGroup?: boolean;
          }
        | undefined;
      if (data?.type === 'TEMPLE_OPEN_SUBMISSION' && data.submissionId) {
        openSubmissionTarget(data.submissionId);
      } else if (data?.type === 'TEMPLE_OPEN_CHAT') {
        openIncomingChatTarget({
          senderUid: data.senderUid,
          conversationId: data.conversationId,
          isGroup: Boolean(data.isGroup),
        });
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [openSubmissionTarget, openIncomingChatTarget]);

  useEffect(() => {
    return () => {
      if (incomingMessageTimerRef.current) {
        window.clearTimeout(incomingMessageTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    const now = Date.now();
    let newestIncoming:
      | (IncomingMessagePopup & { ts: number })
      | null = null;

    if (convsBaselineReadyRef.current) {
      for (const conv of conversations) {
        const lastMsg = conv.lastMessage;
        const ts = lastMsg?.timestampMs || 0;
        const senderUid = lastMsg?.senderId || '';
        if (!ts || !senderUid) continue;
        const key = `dm:${conv.id}`;
        const prevSeen = lastSeenIncomingMsgTsRef.current.get(key) || 0;
        if (ts <= prevSeen) continue;
        lastSeenIncomingMsgTsRef.current.set(key, ts);

        if (
          senderUid === user.uid ||
          lastMsg.type === 'call_log' ||
          blockedUids.has(senderUid) ||
          now - ts > 10 * 60_000
        ) {
          continue;
        }
        const isViewingThisDm =
          mainView === 'chat' &&
          typeof document !== 'undefined' &&
          !document.hidden &&
          activeMessengerPartner?.uid === senderUid;
        if (
          !chatNotificationsEnabled ||
          !settings.notificationsEnabled ||
          !settings.messageAlertsEnabled ||
          isViewingThisDm
        ) {
          continue;
        }

        if (!newestIncoming || ts > newestIncoming.ts) {
          newestIncoming = {
            id: `${key}:${ts}`,
            conversationId: conv.id,
            senderUid,
            senderName: conv.participantNames[senderUid] || 'Member',
            senderAvatar: conv.participantAvatars[senderUid] || '',
            previewText: lastMsg.text || 'Sent you a message',
            isGroup: false,
            ts,
          };
        }
      }
    }

    if (groupsBaselineReadyRef.current) {
      for (const grp of groupConversations) {
        const lastMsg = grp.lastMessage;
        const ts = lastMsg?.timestampMs || 0;
        const senderUid = lastMsg?.senderId || '';
        if (!ts || !senderUid) continue;
        const key = `grp:${grp.id}`;
        const prevSeen = lastSeenIncomingMsgTsRef.current.get(key) || 0;
        if (ts <= prevSeen) continue;
        lastSeenIncomingMsgTsRef.current.set(key, ts);

        if (
          senderUid === user.uid ||
          lastMsg.type === 'call_log' ||
          blockedUids.has(senderUid) ||
          now - ts > 10 * 60_000
        ) {
          continue;
        }
        const isViewingGroupThread =
          mainView === 'chat' &&
          typeof document !== 'undefined' &&
          !document.hidden &&
          activeMessengerPartner === null;
        if (
          !chatNotificationsEnabled ||
          !settings.notificationsEnabled ||
          !settings.messageAlertsEnabled ||
          isViewingGroupThread
        ) {
          continue;
        }

        if (!newestIncoming || ts > newestIncoming.ts) {
          newestIncoming = {
            id: `${key}:${ts}`,
            conversationId: grp.id,
            senderUid,
            senderName: grp.participantNames[senderUid] || 'Member',
            senderAvatar: grp.participantAvatars[senderUid] || grp.avatar || '',
            previewText: lastMsg.text || 'Sent a group message',
            isGroup: true,
            groupName: grp.name || 'Group Chat',
            ts,
          };
        }
      }
    }

    if (!newestIncoming) return;

    const { ts: _ts, ...popupData } = newestIncoming;
    setIncomingMessagePopup(popupData);
    if (incomingMessageTimerRef.current) {
      window.clearTimeout(incomingMessageTimerRef.current);
    }
    incomingMessageTimerRef.current = window.setTimeout(() => {
      setIncomingMessagePopup(null);
      incomingMessageTimerRef.current = null;
    }, 6500);

    if (typeof document !== 'undefined' && !document.hidden) {
      playIncomingMessageChime();
    }
    if (typeof document !== 'undefined' && (document.hidden || mainView !== 'chat')) {
      void showBrowserMessageNotification({
        senderUid: popupData.senderUid,
        senderName: popupData.senderName,
        senderAvatar: popupData.senderAvatar,
        previewText: popupData.previewText,
        conversationId: popupData.conversationId,
        isGroup: popupData.isGroup,
        groupName: popupData.groupName,
        onSelectChat: () => openIncomingChatTarget(popupData),
      });
    }
  }, [
    user,
    conversations,
    groupConversations,
    blockedUids,
    chatNotificationsEnabled,
    settings.notificationsEnabled,
    settings.messageAlertsEnabled,
    mainView,
    activeMessengerPartner,
    openIncomingChatTarget,
  ]);

  const tryDailyNotifyRef = useRef(tryDispatchDailyNotification);
  useEffect(() => {
    tryDailyNotifyRef.current = tryDispatchDailyNotification;
  }, [tryDispatchDailyNotification]);

  useEffect(() => {
    if (!isAdmin && collectionView === 'uploads') {
      setCollectionView('all');
    }
    if (!isAdmin && isAdminApprovalsOpen) {
      setIsAdminApprovalsOpen(false);
      setIsAdminStatsOpen(false);
    }
    if (!isAdmin && isAdminPanelOpen) {
      setIsAdminPanelOpen(false);
    }
    if (!user && isUploadOpen) {
      setIsUploadOpen(false);
    }
  }, [user, isAdmin, collectionView, isUploadOpen, isAdminApprovalsOpen, isAdminPanelOpen]);

  const buildCombinedCatalog = useCallback(
    (baseMovies: Movie[], fallbackToStatic = true): Movie[] => {
      const customMovies = loadCustomMovies();
      const edits = loadCustomEdits();
      const localDeleted = loadDeletedMovieIds();
      const firestoreById = new Map(firestoreMovies.map((m) => [m.id, m]));
      const baseById = new Map(baseMovies.map((m) => [m.id, m]));
      const seen = new Set<string>();
      const combined: Movie[] = [];

      const isDeletedId = (id: string) =>
        firestoreDeletedIds.has(id) || localDeleted.has(id);

      const pushNormalized = (raw: Movie) => {
        if (!raw || !raw.id || isDeletedId(raw.id) || seen.has(raw.id)) return;
        seen.add(raw.id);
        const fsOverride = firestoreById.get(raw.id);
        const baseMatch = baseById.get(raw.id);
        let merged = raw;
        if (fsOverride) {
          merged = {
            ...raw,
            ...fsOverride,
            downloads: Math.max(fsOverride.downloads || 0, baseMatch?.downloads || 0),
            videoUrl: fsOverride.videoUrl || baseMatch?.videoUrl || raw.videoUrl,
            posterUrl: fsOverride.posterUrl || baseMatch?.posterUrl || raw.posterUrl,
          };
        }
        const patch = edits[raw.id];
        combined.push(
          resolveMovieMediaWithVaultOrigin(
            enrichMovie(patch ? { ...merged, ...patch } : merged)
          )
        );
      };

      // Priority 1: Firestore custom uploads (newest-first) synced across all domains
      for (const m of firestoreMovies) {
        if (!m.isSeeded) pushNormalized(m);
      }
      // Priority 2: Legacy localStorage custom uploads (not yet migrated)
      for (const m of customMovies) {
        pushNormalized(m);
      }
      // Priority 3: Backend API / static base catalog (with Firestore overrides applied)
      for (const m of baseMovies) {
        pushNormalized(m);
      }
      // Priority 4: Remaining Firestore seeded docs if baseMovies lacked them
      for (const m of firestoreMovies) {
        pushNormalized(m);
      }
      // Priority 5: Live TMDB Trending & Internet Archive public-domain movies
      for (const m of externalCatalogMovies) {
        pushNormalized(m);
      }
      // Priority 6: Bundled showcase catalog fallback when offline/static
      if (fallbackToStatic) {
        for (const m of STATIC_SHOWCASE_MOVIES) {
          pushNormalized(m);
        }
      }

      return combined;
    },
    [firestoreMovies, firestoreDeletedIds, externalCatalogMovies]
  );

  const buildCombinedCatalogRef = useRef(buildCombinedCatalog);
  buildCombinedCatalogRef.current = buildCombinedCatalog;

  // Recompute catalog live whenever Firestore catalog updates across any domain
  useEffect(() => {
    const base =
      latestApiMoviesRef.current && latestApiMoviesRef.current.length > 0
        ? latestApiMoviesRef.current
        : normalizeMoviesForStaticHost(STATIC_SHOWCASE_MOVIES);
    const next = buildCombinedCatalog(base, true);
    if (next.length > 0 || firestoreLoaded) {
      setMovies(next);
      saveCachedMovies(next);
      if (firestoreLoaded) {
        setIsLoading(false);
      }
    }
  }, [buildCombinedCatalog, firestoreLoaded]);

  // One-time migration: push any legacy browser-only custom uploads/edits/deletes to Firestore
  const migrationInFlightRef = useRef(false);
  useEffect(() => {
    if (!authReady || !isAdmin || !firestoreLoaded || migrationInFlightRef.current) return;
    try {
      if (window.localStorage.getItem(FIRESTORE_MIGRATED_KEY) === '1') return;
    } catch {
      // Proceed cleanly
    }

    const legacyCustom = loadCustomMovies();
    const legacyEdits = loadCustomEdits();
    const legacyDeleted = loadDeletedMovieIds();
    if (
      legacyCustom.length === 0 &&
      Object.keys(legacyEdits).length === 0 &&
      legacyDeleted.size === 0
    ) {
      try {
        window.localStorage.setItem(FIRESTORE_MIGRATED_KEY, '1');
      } catch {
        // Ignore storage errors
      }
      return;
    }

    migrationInFlightRef.current = true;
    void (async () => {
      try {
        const fsIds = new Set(firestoreMovies.map((m) => m.id));
        for (const customMovie of legacyCustom) {
          if (legacyDeleted.has(customMovie.id) || firestoreDeletedIds.has(customMovie.id)) {
            continue;
          }
          if (!fsIds.has(customMovie.id)) {
            await upsertFirestoreMovie(normalizeMovieWithApiBase(enrichMovie(customMovie)));
          }
        }
        for (const [movieId, patch] of Object.entries(legacyEdits)) {
          if (legacyDeleted.has(movieId) || firestoreDeletedIds.has(movieId)) continue;
          const target =
            firestoreMovies.find((m) => m.id === movieId) ||
            latestApiMoviesRef.current?.find((m) => m.id === movieId) ||
            STATIC_SHOWCASE_MOVIES.find((m) => m.id === movieId);
          if (target) {
            await patchFirestoreMovie(movieId, patch, target);
          }
        }
        for (const delId of legacyDeleted) {
          if (firestoreDeletedIds.has(delId)) continue;
          const seededMatch = STATIC_SHOWCASE_MOVIES.find((m) => m.id === delId);
          if (seededMatch) {
            await markFirestoreMovieDeleted(seededMatch);
          }
        }
        try {
          window.localStorage.setItem(FIRESTORE_MIGRATED_KEY, '1');
        } catch {
          // Ignore storage errors
        }
      } catch (err) {
        console.warn('[Firestore Migration] Deferred legacy sync retry:', err);
      } finally {
        migrationInFlightRef.current = false;
      }
    })();
  }, [
    authReady,
    isAdmin,
    firestoreLoaded,
    firestoreMovies,
    firestoreDeletedIds,
    upsertFirestoreMovie,
    patchFirestoreMovie,
    markFirestoreMovieDeleted,
  ]);

  useEffect(() => {
    let active = true;
    let retryTimer: number | null = null;
    let activeController: AbortController | null = null;

    const applyOfflineFallback = () => {
      if (!active) return;
      const staticBase = normalizeMoviesForStaticHost(STATIC_SHOWCASE_MOVIES);
      const merged = buildCombinedCatalogRef.current(staticBase, true);
      setMovies(merged);
      saveCachedMovies(merged);
      setIsLoading(false);
    };

    const loadMovies = async (attempt: number) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        applyOfflineFallback();
        return;
      }
      const controller = new AbortController();
      activeController = controller;
      const timeoutMs = loadCachedMovies().length > 0 ? 5000 : 7000;
      const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(resolveApiUrl('/api/movies'), {
          signal: controller.signal,
          cache: 'no-store',
        });
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (res.status === 404 || !contentType.includes('application/json')) {
          applyOfflineFallback();
          return;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await safeReadJson<{ movies?: Movie[] }>(res);
        if (active && data && Array.isArray(data.movies)) {
          const normalizedBase = data.movies.map((m) =>
            normalizeMovieWithApiBase(enrichMovie(m))
          );
          latestApiMoviesRef.current = normalizedBase;
          const merged = buildCombinedCatalogRef.current(normalizedBase, true);
          setMovies(merged);
          saveCachedMovies(merged);
          const sharedId = new URLSearchParams(window.location.search).get('movie');
          if (sharedId) {
            const match = merged.find((m) => m.id === sharedId);
            if (match) {
              setSelectedMovieInitialTrailer(false);
              setSelectedMovie(match);
            }
          }
        }
        if (active) setIsLoading(false);
      } catch {
        if (!active) return;
        if (attempt < 1 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          retryTimer = window.setTimeout(() => {
            void loadMovies(attempt + 1);
          }, 600);
        } else {
          // Static host / offline fallback: ensure all posters use Vite-bundled images
          applyOfflineFallback();
        }
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    let externalRetryTimer: number | null = null;
    const EXTERNAL_RETRY_DELAYS = [6000, 15000, 30000];

    const loadExternalCatalog = async (attempt = 0) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        const ext = await fetchExternalCatalog();
        if (!active) return;
        const combinedExt = [
          ...ext.tmdbTrending,
          ...(ext.tmdbKdramas || []),
          ...ext.archiveMovies,
        ];
        if (combinedExt.length > 0) {
          setExternalCatalogMovies((prev) => {
            const seen = new Map<string, Movie>();
            for (const m of combinedExt) seen.set(m.id, m);
            for (const m of prev) {
              if (!seen.has(m.id)) seen.set(m.id, m);
            }
            return Array.from(seen.values());
          });
        }
        if (ext.tmdbUpcoming.length > 0) {
          setExternalUpcomingMovies(ext.tmdbUpcoming);
        }
        const missingTmdb =
          ext.tmdbConfigured &&
          (ext.tmdbTrending.length === 0 || (ext.tmdbKdramas || []).length === 0);
        if (missingTmdb && attempt < EXTERNAL_RETRY_DELAYS.length) {
          if (externalRetryTimer !== null) window.clearTimeout(externalRetryTimer);
          externalRetryTimer = window.setTimeout(() => {
            if (active) void loadExternalCatalog(attempt + 1);
          }, EXTERNAL_RETRY_DELAYS[attempt]);
        }
      } catch {
        if (active && attempt < EXTERNAL_RETRY_DELAYS.length) {
          if (externalRetryTimer !== null) window.clearTimeout(externalRetryTimer);
          externalRetryTimer = window.setTimeout(() => {
            if (active) void loadExternalCatalog(attempt + 1);
          }, EXTERNAL_RETRY_DELAYS[attempt]);
        }
      }
    };

    void loadMovies(0);
    void loadExternalCatalog(0);

    const handleOnlineSync = () => {
      if (active) {
        void loadMovies(0);
        void loadExternalCatalog(0);
      }
    };
    window.addEventListener('online', handleOnlineSync);

    // Warm up top interactive views during browser idle time on fast connections
    let idleHandle: number | null = null;
    let fallbackTimer: number | null = null;
    const powerPrefs = loadPowerModeSettings();
    const skipIdlePrefetch =
      isLowDataModeActive() || (powerPrefs.profile === 'eco' && powerPrefs.pauseBackgroundCarousel);
    if (
      typeof window !== 'undefined' &&
      !skipIdlePrefetch &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      const prefetchCoreViews = () => {
        void import('./components/MovieDetailModal');
        void import('./components/SearchPage');
        void import('./components/DownloadsManagerPanel');
        void import('./components/SettingsModal');
      };
      const win = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof win.requestIdleCallback === 'function') {
        idleHandle = win.requestIdleCallback(prefetchCoreViews, { timeout: 2500 });
      } else {
        fallbackTimer = window.setTimeout(prefetchCoreViews, 1400);
      }
    }

    return () => {
      active = false;
      activeController?.abort();
      if (retryTimer) window.clearTimeout(retryTimer);
      if (externalRetryTimer !== null) window.clearTimeout(externalRetryTimer);
      window.removeEventListener('online', handleOnlineSync);
      if (idleHandle !== null) {
        (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(
          idleHandle
        );
      }
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
    };
  }, []);

  const hasFetchedChatRef = useRef(false);
  useEffect(() => {
    if (mainView !== 'lounge' || hasFetchedChatRef.current) return;
    hasFetchedChatRef.current = true;
    let active = true;
    const loadChatMessages = async () => {
      try {
        const res = await fetch(resolveApiUrl('/api/chat/messages'));
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (!res.ok || !contentType.includes('application/json')) return;
        const data = await safeReadJson<{ messages?: ChatMessage[] }>(res);
        if (active && data && Array.isArray(data.messages)) {
          setMessages((prev) => {
            if (prev.length === 0) return data.messages!;
            const byId = new Map<string, ChatMessage>();
            for (const m of prev) byId.set(m.id, m);
            for (const m of data.messages!) byId.set(m.id, m);
            return Array.from(byId.values())
              .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
              .slice(-200);
          });
        }
      } catch {
        // Ignore transient chat load error; WebSocket / polling will retry
      }
    };
    void loadChatMessages();
    return () => {
      active = false;
    };
  }, [mainView]);

  // Poll chat messages over HTTP while WebSocket is disconnected (only on Lounge tab)
  useEffect(() => {
    if (isConnected || mainView !== 'lounge') return;
    let cancelled = false;
    const syncMessages = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        const res = await fetch(resolveApiUrl('/api/chat/messages'));
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (!res.ok || !contentType.includes('application/json')) return;
        const data = await safeReadJson<{ messages?: ChatMessage[] }>(res);
        if (!cancelled && data && Array.isArray(data.messages)) {
          setMessages((prev) => {
            const byId = new Map<string, ChatMessage>();
            for (const m of prev) byId.set(m.id, m);
            for (const m of data.messages!) byId.set(m.id, m);
            return Array.from(byId.values())
              .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
              .slice(-200);
          });
        }
      } catch {
        // Ignore background poll errors
      }
    };
    const interval = window.setInterval(() => {
      void syncMessages();
    }, batterySaver.httpPollIntervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [isConnected, mainView, batterySaver.httpPollIntervalMs]);

  useEffect(() => {
    const key = user ? `tsm_watched_${user.uid}` : 'tsm_watched_guest';
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      setWatchedIds(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
    } catch {
      setWatchedIds([]);
    }
  }, [user]);

  const handleRecordWatched = useCallback(
    (movieId: string) => {
      setWatchedIds((prev) => {
        if (prev.includes(movieId)) return prev;
        const next = [...prev, movieId];
        const key = user ? `tsm_watched_${user.uid}` : 'tsm_watched_guest';
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          // Ignore storage error
        }
        return next;
      });
    },
    [user]
  );

  const userWatchStats = useMemo<UserWatchStats>(() => {
    const uniqueWatchedOrSavedIds = new Set<string>([
      ...watchedIds,
      ...savedMovies.map((s) => s.movieId),
    ]);
    const movieMap = new Map(movies.map((m) => [m.id, m]));
    let totalMinutes = 0;
    const genreCounts = new Map<string, number>();

    for (const id of uniqueWatchedOrSavedIds) {
      const catalogMovie = movieMap.get(id);
      const savedEntry = savedMovies.find((s) => s.movieId === id);
      const genre = catalogMovie?.genre || savedEntry?.genre;
      if (genre) {
        genreCounts.set(genre, (genreCounts.get(genre) || 0) + 1);
      }
      totalMinutes += parseDurationMinutes(catalogMovie?.duration);
    }

    // Weight preferred genres directly from watchlist data when available
    const genreTotal = Array.from(genreCounts.values()).reduce((sum, c) => sum + c, 0);
    const preferredGenres = Array.from(genreCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([genre, count]) => ({
        genre,
        count,
        percentage: genreTotal > 0 ? Math.round((count / genreTotal) * 100) : 0,
      }));

    return {
      moviesWatched: uniqueWatchedOrSavedIds.size,
      watchlistCount: savedMovies.length,
      totalHours: totalMinutes / 60,
      totalMinutes,
      preferredGenres,
    };
  }, [watchedIds, savedMovies, movies]);

  // Real-time WebSocket connection synced with current user identity
  useEffect(() => {
    let unmounted = false;
    let consecutiveFailures = 0;
    let hasEverOpened = false;

    const connect = () => {
      if (unmounted) return;
      let socket: WebSocket;
      try {
        socket = new WebSocket(resolveWsUrl('/ws'));
      } catch {
        setIsConnected(false);
        return;
      }
      wsRef.current = socket;

      socket.onopen = () => {
        if (unmounted) return;
        consecutiveFailures = 0;
        hasEverOpened = true;
        setIsConnected(true);
        const joinEvent: ClientWsEvent = {
          type: 'user:join',
          userId: activeUserId,
          username: activeUsernameRef.current,
          room: activeRoomRef.current,
        };
        socket.send(JSON.stringify(joinEvent));
        const powerEvent: ClientWsEvent = {
          type: 'client:power_mode',
          lowPower: batterySaverRef.current.isThrottlingActive,
          inBackground: batterySaverRef.current.isBackground,
          refreshIntervalMs: batterySaverRef.current.wsRefreshIntervalMs,
        };
        socket.send(JSON.stringify(powerEvent));
      };

      socket.onmessage = (event) => {
        try {
          if (typeof event.data !== 'string' || !event.data.trim()) return;
          const data = JSON.parse(event.data) as ServerWsEvent;
          if (!data || typeof data !== 'object' || Array.isArray(data)) return;
          if (data.type === 'ws:init') {
            const normalizedBase = data.movies.map((m) =>
              normalizeMovieWithApiBase(enrichMovie(m))
            );
            latestApiMoviesRef.current = normalizedBase;
            const merged = buildCombinedCatalogRef.current(normalizedBase, true);
            setMovies((prev) => {
              if (
                prev.length === merged.length &&
                prev.every((m, idx) => m.id === merged[idx]?.id && m.downloads === merged[idx]?.downloads)
              ) {
                return prev;
              }
              saveCachedMovies(merged);
              return merged;
            });
            setMessages(data.messages);
            setOnlineUsers(data.onlineUsers);
            setIsLoading(false);
          } else if (data.type === 'server:version') {
            if (
              !import.meta.env.DEV &&
              data.version &&
              data.version !== 'dev' &&
              data.version !== CURRENT_APP_BUILD_ID
            ) {
              void checkForAppUpdate({ triggerSafeReload: true });
            }
          } else if (data.type === 'movie:created') {
            const enrichedMovie = normalizeMovieWithApiBase(enrichMovie(data.movie));
            setMovies((prev) => {
              if (prev.some((m) => m.id === enrichedMovie.id)) return prev;
              const next = [enrichedMovie, ...prev];
              saveCachedMovies(next);
              return next;
            });
            if (
              tryDailyNotifyRef.current(
                `New Release: ${data.movie.title}`,
                `${data.movie.genre} (${data.movie.year}) is now available on TEMPLE CINEMA.`
              )
            ) {
              showNotice(`New drop: "${data.movie.title}" is now streaming.`);
            }
          } else if (data.type === 'movie:deleted') {
            setMovies((prev) => {
              const next = prev.filter((m) => m.id !== data.movieId);
              saveCachedMovies(next);
              return next;
            });
          } else if (data.type === 'movie:download_updated') {
            setMovies((prev) =>
              prev.map((m) =>
                m.id === data.movieId ? { ...m, downloads: data.downloads } : m
              )
            );
            setSelectedMovie((prev) =>
              prev && prev.id === data.movieId
                ? { ...prev, downloads: data.downloads }
                : prev
            );
          } else if (data.type === 'upcoming:created') {
            handleWsUpcomingCreated(data.upcoming);
            if (
              tryDailyNotifyRef.current(
                `Coming Soon: ${data.upcoming.title}`,
                `Scheduled for ${data.upcoming.releaseDate} on TEMPLE CINEMA.`
              )
            ) {
              showNotice(`Upcoming release scheduled: "${data.upcoming.title}".`);
            }
          } else if (data.type === 'upcoming:deleted') {
            handleWsUpcomingDeleted(data.releaseId);
          } else if (data.type === 'upcoming:subscriber_updated') {
            handleWsSubscriberUpdated(data.releaseId, data.subscriberCount);
          } else if (data.type === 'chat:message') {
            setMessages((prev) => {
              if (prev.some((m) => m.id === data.message.id)) return prev;
              return [...prev, data.message];
            });
          } else if (data.type === 'chat:like_updated') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === data.messageId ? { ...m, likedBy: data.likedBy } : m
              )
            );
          } else if (data.type === 'chat:reaction_updated') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === data.messageId ? { ...m, reactions: data.reactions } : m
              )
            );
          } else if (data.type === 'presence:update') {
            setOnlineUsers(data.onlineUsers);
          } else if (data.type === 'party:state') {
            setPartyState(data.party);
          } else if (data.type === 'party:error') {
            showNotice(data.message);
          } else if (data.type === 'chess:rooms') {
            setChessRooms(data.rooms);
          } else if (data.type === 'chess:state') {
            setChessRoom(data.room);
            setChessError(null);
          } else if (data.type === 'chess:left') {
            setChessRoom(null);
          } else if (data.type === 'chess:error') {
            setChessError(data.message);
            showNotice(data.message);
          }
        } catch {
          // Ignore malformed payloads
        }
      };

      socket.onclose = () => {
        if (unmounted) return;
        setIsConnected(false);
        setChessRoom(null);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return;
        }
        consecutiveFailures += 1;
        // Stop background reconnect churn on static hosts where no WebSocket backend exists
        if (!hasEverOpened && consecutiveFailures >= 3) {
          return;
        }
        const baseDelay = batterySaverRef.current.isThrottlingActive ? 10000 : 2500;
        const maxDelay = batterySaverRef.current.isThrottlingActive ? 60000 : 30000;
        const delayMs = Math.min(maxDelay, baseDelay * Math.pow(2, consecutiveFailures - 1));
        reconnectTimerRef.current = window.setTimeout(connect, delayMs);
      };
    };

    const handleImmediateReconnect = () => {
      if (unmounted) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      consecutiveFailures = 0;
      if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
        if (reconnectTimerRef.current) {
          window.clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
        connect();
      }
    };

    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      connect();
    }
    window.addEventListener('online', handleImmediateReconnect);
    window.addEventListener('pageshow', handleImmediateReconnect);
    document.addEventListener('visibilitychange', handleImmediateReconnect);

    return () => {
      unmounted = true;
      window.removeEventListener('online', handleImmediateReconnect);
      window.removeEventListener('pageshow', handleImmediateReconnect);
      document.removeEventListener('visibilitychange', handleImmediateReconnect);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [activeUserId]);

  // Propagate display name changes over live WebSocket when user logs in/updates profile
  useEffect(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'user:rename', username: activeUsername }));
    }
  }, [activeUsername]);

  // Propagate Battery Saver & background state over live community chat WebSocket
  useEffect(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      const powerEvent: ClientWsEvent = {
        type: 'client:power_mode',
        lowPower: batterySaver.isThrottlingActive,
        inBackground: batterySaver.isBackground,
        refreshIntervalMs: batterySaver.wsRefreshIntervalMs,
      };
      wsRef.current.send(JSON.stringify(powerEvent));
    }
  }, [
    isConnected,
    batterySaver.isThrottlingActive,
    batterySaver.isBackground,
    batterySaver.wsRefreshIntervalMs,
  ]);

  const sendWs = useCallback((payload: ClientWsEvent) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const handleJoinOrCreateParty = useCallback(
    (roomCode: string, movieId?: string) => {
      const clean = roomCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12);
      if (!clean) return;
      sendWs({
        type: 'party:join',
        roomCode: clean,
        movieId,
        userId: activeUserId,
        username: activeUsername,
      });
      setIsWatchPartyOpen(true);
    },
    [activeUserId, activeUsername, sendWs]
  );

  const handleSyncParty = useCallback(
    (roomCode: string, movieId: string, isPlaying: boolean, currentTime: number) => {
      sendWs({
        type: 'party:sync',
        roomCode,
        movieId,
        isPlaying,
        currentTime,
        userId: activeUserId,
      });
    },
    [activeUserId, sendWs]
  );

  const handleLeaveParty = useCallback(
    (roomCode: string) => {
      sendWs({
        type: 'party:leave',
        roomCode,
        userId: activeUserId,
      });
      setPartyState(null);
      if (new URLSearchParams(window.location.search).has('party')) {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete('party');
        window.history.replaceState({}, '', nextUrl.pathname + nextUrl.search + nextUrl.hash);
      }
    },
    [activeUserId, sendWs]
  );

  const handleStartMovieWatchParty = useCallback(
    (movie: Movie) => {
      setMiniVideoSession(null);
      const code = Math.random().toString(36).slice(2, 8).toUpperCase();
      handleJoinOrCreateParty(code, movie.id);
      showNotice(`Started Watch Party room ${code} for "${movie.title}".`);
    },
    [handleJoinOrCreateParty, showNotice]
  );

  useEffect(() => {
    if (!isConnected) return;
    const partyParam = new URLSearchParams(window.location.search).get('party');
    if (partyParam && !partyState) {
      handleJoinOrCreateParty(partyParam);
    }
  }, [isConnected, partyState, handleJoinOrCreateParty]);

  const handleRenameUser = async (nextName: string) => {
    if (user) {
      await updateUserProfile(nextName);
    } else {
      setGuestName(nextName);
      localStorage.setItem('tsm_username', nextName);
    }
    sendWs({ type: 'user:rename', username: nextName });
  };

  const handleSwitchRoom = useCallback(
    (room: ChatRoomId) => {
      setActiveRoom(room);
      sendWs({ type: 'room:switch', room });
    },
    [sendWs]
  );

  useEffect(() => {
    if (mainView !== 'lounge') return;
    setCommunityChatError(null);
    const unsub = subscribeCommunityMessages(
      activeRoom,
      (items) => {
        setCommunityChatError(null);
        setFirestoreCommunityMessages(items);
        setOptimisticCommunityMessages((prev) => {
          if (prev.length === 0) return prev;
          const confirmedIds = new Set(items.map((m) => m.id));
          return prev.filter((opt) => !confirmedIds.has(opt.id));
        });
      },
      () => {
        setCommunityChatError('Connection lost, retrying');
      }
    );
    return () => unsub();
  }, [mainView, activeRoom, communityChatRetryTick]);

  const mergedCommunityMessages = useMemo(
    () =>
      mergeCommunitySnapshots({
        room: activeRoom,
        firestoreMessages: firestoreCommunityMessages,
        wsMessages: messages,
        optimisticMessages: optimisticCommunityMessages,
      }),
    [activeRoom, firestoreCommunityMessages, messages, optimisticCommunityMessages]
  );

  const dispatchCommunityMessage = useCallback(
    async (payload: {
      id: string;
      room: ChatRoomId;
      text: string;
      movieRef?: MovieChatReference;
    }) => {
      const cleanText = payload.text.trim() || `Shared ${payload.movieRef?.title ?? 'a movie'}`;
      const fsPromise = sendCommunityMessageToFirestore({
        id: payload.id,
        room: payload.room,
        userId: activeUserId,
        username: activeUsername,
        authorUsername: profile?.username,
        text: cleanText,
      })
        .then(() => true)
        .catch(() => false);

      let transportPromise: Promise<boolean>;
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs({
          type: 'chat:send',
          id: payload.id,
          room: payload.room,
          userId: activeUserId,
          username: activeUsername,
          text: cleanText,
          movieRef: payload.movieRef,
        });
        transportPromise = Promise.resolve(true);
      } else {
        transportPromise = fetch(resolveApiUrl('/api/chat/messages'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: payload.id,
            room: payload.room,
            userId: activeUserId,
            username: activeUsername,
            text: cleanText,
            movieRef: payload.movieRef,
          }),
        })
          .then(async (res) => {
            const data = await safeReadJson<{ message?: ChatMessage }>(res);
            if (!res.ok) return false;
            if (data?.message) {
              setMessages((prev) =>
                prev.some((m) => m.id === payload.id)
                  ? prev.map((m) => (m.id === payload.id ? data.message! : m))
                  : [...prev, data.message!]
              );
            }
            return true;
          })
          .catch(() => false);
      }

      const [fsOk, netOk] = await Promise.all([fsPromise, transportPromise]);
      if (fsOk || netOk) {
        if (user) {
          void createMentionNotifications({
            text: cleanText,
            actorUid: user.uid,
            actorName: activeUsername,
            actorAvatarUrl: profile?.avatarUrl || user.photoURL || '',
            targetId: `room:${payload.room}`,
            contextLabel: `mentioned you in #${payload.room}`,
          });
        }
        setOptimisticCommunityMessages((prev) =>
          prev.filter((m) => m.id !== payload.id || !m.failed)
        );
      } else {
        setOptimisticCommunityMessages((prev) =>
          prev.map((m) =>
            m.id === payload.id ? { ...m, optimistic: false, failed: true } : m
          )
        );
        showNotice('Could not send message. Tap retry on the message.');
      }
    },
    [activeUserId, activeUsername, profile?.username, profile?.avatarUrl, user, sendWs, showNotice]
  );

  const handleSendMessage = (text: string, movieRef?: MovieChatReference) => {
    const id = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const cleanText = text.trim() || `Shared ${movieRef?.title ?? 'a movie'}`;
    const optimistic: ChatMessage = {
      id,
      room: activeRoom,
      userId: activeUserId,
      username: activeUsername,
      authorUsername: profile?.username,
      text: cleanText,
      timestamp: new Date().toISOString(),
      movieRef,
      likedBy: [],
      optimistic: true,
      clientId: id,
    };

    setOptimisticCommunityMessages((prev) =>
      prev.some((m) => m.id === id) ? prev : [...prev, optimistic]
    );

    void dispatchCommunityMessage({
      id,
      room: activeRoom,
      text: cleanText,
      movieRef,
    });
  };

  const handleRetryCommunityMessage = useCallback(
    (msg: ChatMessage) => {
      setOptimisticCommunityMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id ? { ...m, optimistic: true, failed: false } : m
        )
      );
      void dispatchCommunityMessage({
        id: msg.id,
        room: msg.room,
        text: msg.text,
        movieRef: msg.movieRef,
      });
    },
    [dispatchCommunityMessage]
  );

  const handleDeleteCommunityMessage = useCallback(
    (messageId: string) => {
      setOptimisticCommunityMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, deleted: true, text: '[Message deleted]' } : m
        )
      );
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, deleted: true, text: '[Message deleted]' } : m
        )
      );
      void softDeleteCommunityMessage(messageId).catch(() => {
        showNotice('Could not delete message.');
      });
    },
    [showNotice]
  );

  const handleOpenMentionProfile = useCallback(
    (handle: string) => {
      void resolveProfileByHandleClient(handle).then(({ profile: found }) => {
        if (found) {
          setViewedProfileUid(found.uid);
        } else {
          setPublicProfileHandle(handle.replace(/^@+/, '').toLowerCase());
        }
      });
    },
    []
  );

  const handleToggleLikeMessage = (messageId: string) => {
    const target = mergedCommunityMessages.find((m) => m.id === messageId);
    if (!target || target.userId === activeUserId) return;

    void toggleCommunityMessageLikeFirestore(target, activeUserId).catch(() => {});

    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        const currentLikes = Array.isArray(m.likedBy) ? m.likedBy : [];
        const hasLiked = currentLikes.includes(activeUserId);
        return {
          ...m,
          likedBy: hasLiked
            ? currentLikes.filter((id) => id !== activeUserId)
            : [...currentLikes, activeUserId],
        };
      })
    );

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      sendWs({
        type: 'chat:like',
        messageId,
        userId: activeUserId,
      });
    } else {
      void fetch(resolveApiUrl(`/api/chat/messages/${encodeURIComponent(messageId)}/like`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: activeUserId }),
      })
        .then((res) => (res.ok ? safeReadJson<{ messageId?: string; likedBy?: string[] }>(res) : null))
        .then((payload) => {
          if (payload?.messageId && Array.isArray(payload.likedBy)) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === payload.messageId ? { ...m, likedBy: payload.likedBy } : m
              )
            );
          }
        })
        .catch(() => {});
    }
  };

  const handleToggleReaction = useCallback(
    (messageId: string, emoji: string) => {
      const cleanEmoji = emoji.trim();
      if (!cleanEmoji) return;

      const target = mergedCommunityMessages.find((m) => m.id === messageId);
      if (target) {
        void toggleCommunityMessageReactionFirestore(target, activeUserId, cleanEmoji).catch(() => {});
      }

      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId) return m;
          const nextReactions: Record<string, string[]> = { ...(m.reactions || {}) };
          const currentReactors = Array.isArray(nextReactions[cleanEmoji])
            ? nextReactions[cleanEmoji]
            : [];
          if (currentReactors.includes(activeUserId)) {
            const filtered = currentReactors.filter((id) => id !== activeUserId);
            if (filtered.length > 0) {
              nextReactions[cleanEmoji] = filtered;
            } else {
              delete nextReactions[cleanEmoji];
            }
          } else {
            nextReactions[cleanEmoji] = [...currentReactors, activeUserId];
          }
          return { ...m, reactions: nextReactions };
        })
      );

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs({
          type: 'chat:react',
          messageId,
          userId: activeUserId,
          emoji: cleanEmoji,
        });
      } else {
        void fetch(resolveApiUrl(`/api/chat/messages/${encodeURIComponent(messageId)}/react`), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: activeUserId, emoji: cleanEmoji }),
        })
          .then((res) =>
            res.ok ? safeReadJson<{ messageId?: string; reactions?: Record<string, string[]> }>(res) : null
          )
          .then((payload) => {
              if (payload?.messageId && payload.reactions) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === payload.messageId ? { ...m, reactions: payload.reactions } : m
                  )
                );
              }
            }
          )
          .catch(() => {});
      }
    },
    [activeUserId, mergedCommunityMessages, sendWs]
  );

  // Open intended movie modal directly when arriving via ?movie=<id> across online, offline, or cached loads
  useEffect(() => {
    if (movies.length === 0) return;
    const sharedId = new URLSearchParams(window.location.search).get('movie');
    if (!sharedId || handledDeepLinkIdRef.current === sharedId) return;
    const match = movies.find((m) => m.id === sharedId);
    if (match) {
      handledDeepLinkIdRef.current = sharedId;
      setSelectedMovieInitialTrailer(false);
      setSelectedMovie(match);
    }
  }, [movies]);

  useEffect(() => {
    const handlePopState = () => {
      const sharedId = new URLSearchParams(window.location.search).get('movie');
      if (!sharedId) {
        handledDeepLinkIdRef.current = null;
        setSelectedMovie(null);
        setSelectedMovieInitialTrailer(false);
        return;
      }
      const match = movies.find((m) => m.id === sharedId);
      if (match) {
        handledDeepLinkIdRef.current = sharedId;
        setSelectedMovieInitialTrailer(false);
        setSelectedMovie(match);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [movies]);

  const handleOpenMovie = useCallback(
    (movie: Movie, trailerMode = false, resumeSeconds = 0) => {
      handledDeepLinkIdRef.current = movie.id;
      setMiniVideoSession(null);
      setSelectedMovieResumeSeconds(resumeSeconds);
      setSelectedMovieInitialTrailer(trailerMode);
      setSelectedMovie(movie);
      if (typeof window !== 'undefined') {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set('movie', movie.id);
        window.history.replaceState({}, '', nextUrl.pathname + nextUrl.search + nextUrl.hash);
      }
    },
    []
  );

  const handleMinimizeToMiniPlayer = useCallback(
    (movie: Movie, currentTimeSec: number, wasTrailerMode: boolean) => {
      handledDeepLinkIdRef.current = null;
      pauseMusic();
      setSelectedMovie(null);
      setSelectedMovieInitialTrailer(false);
      setSelectedMovieResumeSeconds(0);
      setMiniVideoSession({
        movie,
        currentTimeSec,
        isTrailerMode: wasTrailerMode,
      });
      if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('movie')) {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete('movie');
        window.history.replaceState({}, '', nextUrl.pathname + nextUrl.search + nextUrl.hash);
      }
    },
    [pauseMusic]
  );

  const handleExpandMiniVideo = useCallback(
    (movie: Movie, latestTimeSec: number, wasTrailerMode: boolean) => {
      handleOpenMovie(movie, wasTrailerMode, latestTimeSec);
    },
    [handleOpenMovie]
  );

  const handleOpenMovieDirect = useCallback(
    (movie: Movie) => handleOpenMovie(movie, false),
    [handleOpenMovie]
  );

  const handleOpenMovieTrailer = useCallback(
    (movie: Movie) => handleOpenMovie(movie, true),
    [handleOpenMovie]
  );

  const handleDownloadMovie = useCallback(
    (movie: Movie) => {
      if (isTrailerOnlyMovie(movie)) {
        showNotice(`"${movie.title}" is a TMDB discovery title — opening official trailer preview.`);
        handleOpenMovie(movie, true);
        return;
      }
      setDownloadPickerMovie(movie);
    },
    [handleOpenMovie, showNotice]
  );

  const handleConfirmTierDownload = (movie: Movie, tier: DownloadQualityTier) => {
    if (settings.downloadWifiOnly && isCellularConnection()) {
      showNotice(t('settingsWifiBlockedNotice'));
      return;
    }
    downloadManager.startDownload(movie, tier);
    showNotice(`Downloading ${movie.title} (${tier}) — track progress in Downloads.`);
  };

  const handleDownloadById = (movieId: string) => {
    const found = movies.find((m) => m.id === movieId);
    if (found) handleDownloadMovie(found);
  };

  const handleOpenById = (movieId: string) => {
    const found = movies.find((m) => m.id === movieId);
    if (found) handleOpenMovie(found, false);
  };

  const handleShareToChat = useCallback((movie: Movie) => {
    setPendingMovieRef({
      id: movie.id,
      title: movie.title,
      genre: movie.genre,
      year: movie.year,
      quality: movie.quality,
      posterUrl: movie.posterUrl,
    });
    setMainView('lounge');
    setMobileNavTab(toMobileNavTab('lounge'));
    syncMainViewInUrl('lounge');
    window.setTimeout(() => {
      document.getElementById('community-chat')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 80);
  }, []);

  const handleToggleSave = useCallback(
    async (movie: Movie) => {
      if (!user) {
        setAuthModalState({ open: true, mode: 'login' });
        showNotice('Log in or sign up to save movies to your personal watchlist.');
        return;
      }
      const saved = await toggleSaveMovie(movie);
      showNotice(saved ? `Saved "${movie.title}" to your watchlist.` : `Removed "${movie.title}" from watchlist.`);
    },
    [user, toggleSaveMovie, showNotice]
  );

  const handleRateMovie = async (movieId: string, stars: number) => {
    if (!user && !isOffline) {
      setAuthModalState({ open: true, mode: 'login' });
      showNotice('Log in or sign up to submit a 5-star rating.');
      return;
    }
    const result = await rateMovie(movieId, stars);
    if (result === 'queued-offline') {
      showNotice(`Saved your ${stars}-star rating offline — it will sync once connected.`);
    } else {
      showNotice(`Saved your ${stars}-star rating.`);
    }
  };

  const handleSubmitReview = async (input: SubmitReviewInput) => {
    if (!user) {
      setAuthModalState({ open: true, mode: 'login' });
      showNotice('Log in or sign up to publish a formal movie review.');
      return;
    }
    await submitReview(input);
    showNotice('Published your formal movie review.');
  };

  const handleDeleteReview = async (movieId: string, targetUserId?: string) => {
    if (!user) return;
    await deleteReview(movieId, targetUserId);
    showNotice('Movie review removed.');
  };

  const handleOpenUpload = useCallback(() => {
    if (!user) {
      setAuthModalState({ open: true, mode: 'login' });
      showNotice('Log in or sign up to upload a movie or music track.');
      return;
    }
    setUploadInitialMediaKind('video');
    setIsUploadOpen(true);
  }, [user, showNotice]);

  const handleOpenMusicUpload = useCallback(() => {
    if (!user) {
      setAuthModalState({ open: true, mode: 'login' });
      showNotice('Log in or sign up to upload music (pending admin approval).');
      return;
    }
    setUploadInitialMediaKind('music');
    setIsUploadOpen(true);
  }, [user, showNotice]);

  const handleSelectCollection = useCallback(
    (view: CollectionFilter) => {
      if (view === 'saved' && !user) {
        setAuthModalState({ open: true, mode: 'login' });
        showNotice('Log in to access your saved watchlist.');
        return;
      }
      if (view === 'uploads' && !isAdmin) {
        showNotice('Only the site administrator can manage uploaded movies.');
        return;
      }
      setCollectionView(view);
    },
    [user, isAdmin, showNotice]
  );

  const handleUpdateMovie = async (
    movieId: string,
    updates: {
      title: string;
      genre: MovieGenre;
      quality: MovieQuality;
      director: string;
      country?: string;
      imdbRating?: number;
      trailerUrl?: string;
      synopsis: string;
    }
  ) => {
    if (!isAdmin) {
      showNotice('Only the administrator can edit movie details.');
      return;
    }
    const existingMovie = movies.find((m) => m.id === movieId);
    const customList = loadCustomMovies();
    if (customList.some((m) => m.id === movieId)) {
      const nextCustom = customList.map((m) =>
        m.id === movieId ? enrichMovie({ ...m, ...updates }) : m
      );
      saveCustomMovies(nextCustom);
    } else {
      const edits = loadCustomEdits();
      edits[movieId] = { ...(edits[movieId] || {}), ...updates };
      saveCustomEdits(edits);
    }

    let backendUpdatedMovie: Movie | null = null;
    try {
      const token = await getIdToken();
      if (token) {
        const res = await fetch(resolveApiUrl(`/api/movies/${encodeURIComponent(movieId)}`), {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(updates),
        });
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && contentType.includes('application/json')) {
          const data = await safeReadJson<{ movie?: Movie }>(res);
          if (data?.movie) {
            backendUpdatedMovie = normalizeMovieWithApiBase(enrichMovie(data.movie));
          }
        }
      }
    } catch {
      // Static host or offline — Firestore persists across all domains
    }

    try {
      await patchFirestoreMovie(movieId, updates, backendUpdatedMovie || existingMovie);
    } catch {
      // Handled by Firestore error notice fallback
    }

    const updatedRecord =
      backendUpdatedMovie ||
      (existingMovie ? normalizeMovieWithApiBase(enrichMovie({ ...existingMovie, ...updates })) : null);
    setMovies((prev) => {
      const next = prev.map((m) =>
        m.id === movieId
          ? updatedRecord || normalizeMovieWithApiBase(enrichMovie({ ...m, ...updates }))
          : m
      );
      saveCachedMovies(next);
      return next;
    });
    setSelectedMovie((prev) =>
      prev && prev.id === movieId
        ? updatedRecord || normalizeMovieWithApiBase(enrichMovie({ ...prev, ...updates }))
        : prev
    );
    showNotice('Movie details updated across all domains.');
  };

  const handleDeleteMovie = async (movieId: string) => {
    if (!isAdmin) {
      showNotice('Only the administrator can remove movies.');
      return;
    }
    const targetMovie = movies.find((m) => m.id === movieId);

    const customList = loadCustomMovies();
    if (customList.some((m) => m.id === movieId)) {
      saveCustomMovies(customList.filter((m) => m.id !== movieId));
    }
    const deletedIds = loadDeletedMovieIds();
    deletedIds.add(movieId);
    saveDeletedMovieIds(deletedIds);

    try {
      const token = await getIdToken();
      if (token) {
        await fetch(resolveApiUrl(`/api/movies/${encodeURIComponent(movieId)}`), {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch {
      // Ignore static host / offline backend absence
    }

    if (targetMovie) {
      try {
        await markFirestoreMovieDeleted(targetMovie);
      } catch {
        // Ignore transient write errors
      }
    }

    setMovies((prev) => {
      const next = prev.filter((m) => m.id !== movieId);
      saveCachedMovies(next);
      return next;
    });
    setSelectedMovie((prev) => (prev && prev.id === movieId ? null : prev));
    showNotice('Movie removed across all domains.');
  };

  const handleUploadedMovie = (movie: Movie) => {
    const stamped = movie.ownerUid || !user?.uid ? movie : { ...movie, ownerUid: user.uid };
    const enriched = normalizeMovieWithApiBase(enrichMovie(stamped));
    const currentCustom = loadCustomMovies();
    saveCustomMovies([enriched, ...currentCustom.filter((m) => m.id !== enriched.id)]);

    const deletedIds = loadDeletedMovieIds();
    if (deletedIds.has(enriched.id)) {
      deletedIds.delete(enriched.id);
      saveDeletedMovieIds(deletedIds);
    }

    if (isAdmin) {
      void upsertFirestoreMovie(enriched).catch(() => {
        showNotice('Saved locally, but Cloud Firestore sync will retry shortly.');
      });
    }

    setMovies((prev) => {
      const next = [enriched, ...prev.filter((m) => m.id !== enriched.id)];
      saveCachedMovies(next);
      return next;
    });
    showNotice(`"${enriched.title}" published to templesolosmovies.com & synced across all domains!`);
  };

  const handleCreateCloudinaryMovie = (movie: Movie) => {
    const stamped = movie.ownerUid || !user?.uid ? movie : { ...movie, ownerUid: user.uid };
    const enriched = normalizeMovieWithApiBase(enrichMovie(stamped));
    const currentCustom = loadCustomMovies();
    saveCustomMovies([enriched, ...currentCustom.filter((m) => m.id !== enriched.id)]);

    const deletedIds = loadDeletedMovieIds();
    if (deletedIds.has(enriched.id)) {
      deletedIds.delete(enriched.id);
      saveDeletedMovieIds(deletedIds);
    }

    if (isAdmin) {
      void upsertFirestoreMovie(enriched).catch(() => {
        showNotice('Saved locally, but Cloud Firestore sync will retry shortly.');
      });
    }

    setMovies((prev) => {
      const next = [enriched, ...prev.filter((m) => m.id !== enriched.id)];
      saveCachedMovies(next);
      return next;
    });
  };

  const handleApproveMusicSubmission = async (submission: MusicSubmission) => {
    if (!isAdmin || !user) return;
    const newMovie = buildApprovedMovieFromSubmission(submission);
    try {
      const token = await getIdToken();
      if (token) {
        await fetch(resolveApiUrl('/api/movies/cloudinary'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(newMovie),
        });
      }
    } catch {
      // Static host or offline — Firestore persists the published track
    }
    handleCreateCloudinaryMovie(newMovie);
    await markMusicSubmissionApproved(submission.submissionId, user.uid, newMovie.id, submission);
    showNotice(`Approved & published "${newMovie.title}" to Temple Music!`);
  };

  const handleRejectMusicSubmission = async (submissionId: string, reason: string) => {
    if (!isAdmin || !user) return;
    const match = adminMusicSubmissions.find((s) => s.submissionId === submissionId);
    await markMusicSubmissionRejected(submissionId, user.uid, reason, match);
    showNotice('Music submission declined.');
  };

  const handleDeleteMusicSubmission = async (submissionId: string) => {
    if (!user) return;
    await deleteMusicSubmission(submissionId);
    showNotice('Submission removed.');
  };

  const handleAdminEditMovie = async (movieId: string, updates: AdminMovieUpdatePayload) => {
    if (!isAdmin) return;
    const existingMovie = movies.find((m) => m.id === movieId);
    const customList = loadCustomMovies();
    const isLocalCustom = customList.some((m) => m.id === movieId);

    if (isLocalCustom) {
      const nextCustom = customList.map((m) =>
        m.id === movieId ? enrichMovie({ ...m, ...updates }) : m
      );
      saveCustomMovies(nextCustom);
    } else {
      const edits = loadCustomEdits();
      edits[movieId] = { ...(edits[movieId] || {}), ...updates };
      saveCustomEdits(edits);
    }

    try {
      const token = await getIdToken();
      if (token) {
        await fetch(resolveApiUrl(`/api/movies/${encodeURIComponent(movieId)}`), {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(updates),
        });
      }
    } catch {
      // Keep Firestore + localStorage sync cleanly
    }

    try {
      await patchFirestoreMovie(movieId, updates, existingMovie);
    } catch {
      // Ignore transient write errors
    }

    setMovies((prev) => {
      const next = prev.map((m) =>
        m.id === movieId ? normalizeMovieWithApiBase(enrichMovie({ ...m, ...updates })) : m
      );
      saveCachedMovies(next);
      return next;
    });
    setSelectedMovie((prev) =>
      prev && prev.id === movieId
        ? normalizeMovieWithApiBase(enrichMovie({ ...prev, ...updates }))
        : prev
    );
  };

  const handleAdminDeleteMovie = async (movieId: string) => {
    if (!isAdmin) return;
    const targetMovie = movies.find((m) => m.id === movieId);
    const customList = loadCustomMovies();
    const isLocalCustom = customList.some((m) => m.id === movieId);

    if (isLocalCustom) {
      saveCustomMovies(customList.filter((m) => m.id !== movieId));
    }
    const deletedIds = loadDeletedMovieIds();
    deletedIds.add(movieId);
    saveDeletedMovieIds(deletedIds);

    try {
      const token = await getIdToken();
      if (token) {
        await fetch(resolveApiUrl(`/api/movies/${encodeURIComponent(movieId)}`), {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch {
      // Keep Firestore + localStorage deletion cleanly
    }

    if (targetMovie) {
      try {
        await markFirestoreMovieDeleted(targetMovie);
      } catch {
        // Ignore transient write errors
      }
    }

    setMovies((prev) => {
      const next = prev.filter((m) => m.id !== movieId);
      saveCachedMovies(next);
      return next;
    });
    setSelectedMovie((prev) => (prev && prev.id === movieId ? null : prev));
  };

  useEffect(() => {
    const handlePopState = () => {
      const parsed = parsePublicOrReelPath();
      setPublicProfileHandle(parsed.publicHandle);
      const next = getInitialMainView();
      setMainView(next);
      setMobileNavTab(toMobileNavTab(next));
      setFocusReelId(
        new URLSearchParams(window.location.search).get('reel') || parsed.reelId
      );
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (mainView === 'terms') {
      document.title = 'Terms of Service — TEMPLE CINEMA';
    } else if (mainView === 'disclaimer') {
      document.title = 'Disclaimer — TEMPLE CINEMA';
    } else if (mainView === 'dmca') {
      document.title = 'DMCA & Copyright Policy — TEMPLE CINEMA';
    } else if (mainView === 'enhancer') {
      document.title = 'Image Enhancer Studio — TEMPLE CINEMA';
    } else if (mainView === 'reels') {
      document.title = 'Reels — TEMPLE CINEMA';
    } else if (mainView === 'chat') {
      document.title = 'Messages — TEMPLE CINEMA';
    } else if (mainView === 'menu') {
      document.title = 'Menu — TEMPLE CINEMA';
    } else if (mainView === 'gemini-ai') {
      document.title = 'Gemini AI — TEMPLE CINEMA';
    } else {
      document.title = 'TEMPLE CINEMA — templesolosmovies.com';
    }
  }, [mainView]);

  const pushPromptContextRef = useRef({
    user,
    isAdmin,
    getIdToken,
  });
  pushPromptContextRef.current = { user, isAdmin, getIdToken };

  const navigateToView = useCallback((view: AppMainView, anchorId?: string) => {
    if (
      view === 'chat' &&
      !promptedPushInChatRef.current &&
      pushPromptContextRef.current.user &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'default'
    ) {
      promptedPushInChatRef.current = true;
      const { user: currentUser, isAdmin: currentIsAdmin, getIdToken: getTok } =
        pushPromptContextRef.current;
      void registerPushSubscriptionForUser({
        uid: currentUser.uid,
        role: currentIsAdmin ? 'admin' : 'user',
        getIdToken: getTok,
        requestPermissionIfDefault: true,
      })
        .then(() => {
          if (typeof window !== 'undefined' && 'Notification' in window) {
            setPushPermission(window.Notification.permission);
          }
        })
        .catch(() => {});
    }
    setMainView((prev) => {
      if (
        (view === 'reels' || view === 'menu' || view === 'chat') &&
        prev !== view
      ) {
        previousMainViewRef.current = prev;
      }
      return view;
    });
    setMobileNavTab(toMobileNavTab(view));
    syncMainViewInUrl(view);
    if (anchorId === 'ai-transcribe') {
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('temple-open-ai-tab', { detail: 'transcribe' }));
        document.getElementById('ai-studio')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } else if (anchorId) {
      window.setTimeout(() => {
        document.getElementById(anchorId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const handleOpenPrivateChatWithMember = useCallback(
    (partner: { uid: string; displayName: string; avatarUrl?: string }) => {
      if (!user) {
        handleRequireSocialAuth();
        return;
      }
      setMessengerInitialTab('inbox');
      setActiveMessengerPartner(partner);
      navigateToView('chat');
    },
    [user, handleRequireSocialAuth, navigateToView]
  );

  const handleOpenReelId = useCallback(
    (reelId: string) => {
      setFocusReelId(reelId);
      if (typeof window !== 'undefined') {
        try {
          const url = new URL(window.location.href);
          url.searchParams.set('view', 'reels');
          url.searchParams.set('reel', reelId);
          window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
        } catch {
          // Ignore history API errors
        }
      }
      navigateToView('reels');
    },
    [navigateToView]
  );

  const handleOpenChatFromNotification = useCallback(
    (item: UserNotificationItem) => {
      if (!user) {
        handleRequireSocialAuth();
        return;
      }
      if (item.targetId?.startsWith('room:')) {
        const rawRoom = item.targetId.slice('room:'.length);
        const roomId: ChatRoomId =
          rawRoom === 'requests' || rawRoom === 'drops' || rawRoom === 'general'
            ? rawRoom
            : 'general';
        handleSwitchRoom(roomId);
        navigateToView('lounge', 'community-chat');
        return;
      }
      const pairId = item.targetId || buildPairId(user.uid, item.actorUid).pairId;
      const existing = conversations.find((c) => c.id === pairId);
      const partnerUid =
        existing?.participants.find((id) => id !== user.uid) || item.actorUid;
      setMessengerInitialTab('inbox');
      setActiveMessengerPartner({
        uid: partnerUid,
        displayName: existing?.participantNames[partnerUid] || item.actorName || 'Member',
        avatarUrl: existing?.participantAvatars[partnerUid] || item.actorAvatarUrl || '',
      });
      navigateToView('chat');
    },
    [user, conversations, handleRequireSocialAuth, handleSwitchRoom, navigateToView]
  );

  const handleGlobalSearchChange = useCallback((nextQuery: string) => {
    setSearchQuery(nextQuery);
    if (nextQuery.trim().length > 0) {
      setMainView('search');
      setMobileNavTab('search');
      syncMainViewInUrl('search');
    }
  }, []);

  const scrollToChat = () => {
    navigateToView('lounge', 'community-chat');
  };

  const categoryFilteredMovies = useMemo(
    () => filterMoviesByCategory(movies, homeCategory),
    [movies, homeCategory]
  );

  const categoryContinueWatching = useMemo(() => {
    if (homeCategory === 'All') return continueWatchingList;
    const allowedIds = new Set(categoryFilteredMovies.map((m) => m.id));
    return continueWatchingList.filter((entry) => allowedIds.has(entry.movieId));
  }, [continueWatchingList, categoryFilteredMovies, homeCategory]);

  const totalDownloads = useMemo(
    () => movies.reduce((sum, m) => sum + m.downloads, 0),
    [movies]
  );

  const mergedUpcomingMovies = useMemo(() => {
    if (externalUpcomingMovies.length === 0) return upcomingMovies;
    const seenIds = new Set<string>();
    const seenTitles = new Set<string>();
    const list: UpcomingMovie[] = [];
    for (const u of upcomingMovies) {
      if (!u?.id || seenIds.has(u.id)) continue;
      seenIds.add(u.id);
      seenTitles.add(u.title.trim().toLowerCase());
      list.push(u);
    }
    for (const u of externalUpcomingMovies) {
      const titleKey = u.title.trim().toLowerCase();
      if (!u?.id || seenIds.has(u.id) || seenTitles.has(titleKey)) continue;
      seenIds.add(u.id);
      seenTitles.add(titleKey);
      list.push(u);
    }
    return list.sort((a, b) => a.releaseDate.localeCompare(b.releaseDate));
  }, [upcomingMovies, externalUpcomingMovies]);

  const handleSeeAllGenre = useCallback(
    (genre: MovieGenre) => {
      setCollectionView('all');
      setSelectedGenre(genre);
      setSelectedQuality('All');
      navigateToView('search', 'search-page');
    },
    [navigateToView]
  );

  const handleSeeAllNewReleases = useCallback(() => {
    setCollectionView('all');
    setSelectedGenre('All');
    setSelectedQuality('All');
    setSearchSort('newest');
    navigateToView('search', 'search-page');
  }, [navigateToView]);

  const handleOpenRequestModal = useCallback(() => setIsRequestModalOpen(true), []);

  const handleHeaderOpenAdminPanel = useCallback(() => {
    setFocusedSubmissionId(null);
    setIsAdminApprovalsOpen(true);
  }, []);

  const handleHeaderOpenAuth = useCallback((mode: 'login' | 'signup') => {
    setAuthModalState({ open: true, mode });
  }, []);

  const handleHeaderOpenStats = useCallback(() => setIsStatsOpen(true), []);

  const handleHeaderOpenMyProfile = useCallback(() => {
    if (!user) {
      handleRequireSocialAuth();
      return;
    }
    setViewedProfileUid(user.uid);
  }, [user, handleRequireSocialAuth]);

  const handleHeaderOpenNotifications = useCallback(() => {
    if (!user) {
      handleRequireSocialAuth();
      return;
    }
    setIsNotificationsOpen(true);
  }, [user, handleRequireSocialAuth]);

  const handleHeaderOpenSettings = useCallback(() => setIsSettingsOpen(true), []);
  const handleHeaderOpenWatchParty = useCallback(() => setIsWatchPartyOpen(true), []);

  const handleHeaderLoggedOut = useCallback(() => {
    setCollectionView('all');
    showNotice('You have logged out.');
  }, [showNotice]);

  const handleNavSelectHome = useCallback(() => {
    setCollectionView('all');
    setSelectedGenre('All');
    navigateToView('home', 'spotlight');
  }, [navigateToView]);

  const handleNavSelectReels = useCallback(() => navigateToView('reels'), [navigateToView]);

  const handleNavSelectChat = useCallback(() => {
    setMessengerInitialTab('inbox');
    navigateToView('chat');
  }, [navigateToView]);

  const handleFloatingChatOpen = useCallback(() => {
    setMessengerInitialTab('inbox');
    setActiveMessengerPartner(null);
    navigateToView('chat');
  }, [navigateToView]);

  const handleNavSelectSearch = useCallback(
    () => navigateToView('search', 'search-page'),
    [navigateToView]
  );

  const handleNavSelectDownloads = useCallback(() => {
    setCollectionView('all');
    setSelectedGenre('All');
    setCatalogSort('downloads');
    navigateToView('downloads', 'catalog');
  }, [navigateToView]);

  const handleNavSelectGames = useCallback(
    () => navigateToView('games', 'games-section'),
    [navigateToView]
  );

  const handleNavSelectMenu = useCallback(() => navigateToView('menu'), [navigateToView]);

  const savedMoviesList = useMemo(
    () => movies.filter((m) => savedMovieIds.has(m.id)),
    [movies, savedMovieIds]
  );

  const watchHistoryList = useMemo(() => {
    const map = new Map(movies.map((m) => [m.id, m]));
    const items: Array<{ movie: Movie; progress?: (typeof progressByMovie)[string]; order: number }> = [];
    const seen = new Set<string>();

    for (const entry of continueWatchingList) {
      const m = map.get(entry.movieId);
      if (m && !seen.has(m.id)) {
        seen.add(m.id);
        items.push({ movie: m, progress: entry, order: entry.updatedAtMs });
      }
    }
    for (let i = watchedIds.length - 1; i >= 0; i -= 1) {
      const id = watchedIds[i];
      const m = map.get(id);
      if (m && !seen.has(m.id)) {
        seen.add(m.id);
        items.push({ movie: m, progress: progressByMovie[id], order: i });
      }
    }
    return items.map(({ movie, progress }) => ({ movie, progress }));
  }, [movies, continueWatchingList, watchedIds, progressByMovie]);

  const handleResumeContinueWatching = useCallback(
    (m: Movie) => handleOpenMovie(m, false),
    [handleOpenMovie]
  );

  const handleRemoveContinueWatching = useCallback(
    (movieId: string) => {
      void clearProgress(movieId);
    },
    [clearProgress]
  );

  const handleRetryUpcoming = useCallback(() => {
    void retryUpcoming();
  }, [retryUpcoming]);

  const handleSubscribeRelease = useCallback(
    async (release: UpcomingMovie, email?: string) => {
      const res = await subscribeToRelease(release, email);
      showNotice(`Release alert enabled for "${release.title}" (${res.email}).`);
    },
    [subscribeToRelease, showNotice]
  );

  const handleUnsubscribeRelease = useCallback(
    async (release: UpcomingMovie) => {
      await unsubscribeFromRelease(release);
      showNotice(`Release alert removed for "${release.title}".`);
    },
    [unsubscribeFromRelease, showNotice]
  );

  const handleSubscribeAllReleases = useCallback(
    async (email?: string) => {
      const res = await subscribeToAllUpcoming(email);
      showNotice(`Subscribed ${res.email} to ${res.count} upcoming release alerts.`);
    },
    [subscribeToAllUpcoming, showNotice]
  );

  const handleCreateUpcomingRelease = useCallback(
    async (input: {
      title: string;
      genre: MovieGenre;
      releaseDate: string;
      duration: string;
      quality: MovieQuality;
      director: string;
      synopsis: string;
      posterFile?: File | null;
    }) => {
      const created = await createUpcomingRelease(input);
      showNotice(`Scheduled "${created.title}" in Coming Soon.`);
    },
    [createUpcomingRelease, showNotice]
  );

  const handleDeleteUpcomingRelease = useCallback(
    async (releaseId: string) => {
      await deleteUpcomingRelease(releaseId);
      showNotice('Removed upcoming release.');
    },
    [deleteUpcomingRelease, showNotice]
  );

  const handleBackToSpotlight = useCallback(() => {
    navigateToView('home', 'spotlight');
  }, [navigateToView]);

  const handleOpenDownloadsFromSearch = useCallback(() => {
    setCollectionView('all');
    setSelectedGenre('All');
    setCatalogSort('downloads');
    navigateToView('downloads', 'catalog');
  }, [navigateToView]);

  const generateMovieDeepLink = useCallback((movie: Movie): string => {
    return buildPublicShareUrl({ movie: movie.id });
  }, []);

  const copyShareUrlToClipboard = useCallback(async (url: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      return;
    }
    if (typeof document !== 'undefined') {
      const area = document.createElement('textarea');
      area.value = url;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
  }, []);

  const handleShareMovie = useCallback(
    async (movie: Movie) => {
      const shareUrl = generateMovieDeepLink(movie);
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          await navigator.share({
            title: movie.title,
            text: `Watch ${movie.title} (${movie.year}) on templesolosmovies.com`,
            url: shareUrl,
          });
          await copyShareUrlToClipboard(shareUrl).catch(() => {});
          showNotice(`Shared direct link for "${movie.title}"!`);
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return;
          }
        }
      }
      try {
        await copyShareUrlToClipboard(shareUrl);
        showNotice(`Copied direct link for "${movie.title}" to clipboard.`);
      } catch {
        showNotice(`Share link: ${shareUrl}`);
      }
    },
    [copyShareUrlToClipboard, generateMovieDeepLink, showNotice]
  );

  const handleShareSiteLink = useCallback(
    (movieOverride?: Movie | null) => {
      const targetMovie = movieOverride ?? selectedMovie;
      if (targetMovie) {
        showNotice(`Copied direct link for "${targetMovie.title}" — ready for fans!`);
        return;
      }
      showNotice('Fan share link copied — ready to share!');
    },
    [selectedMovie, showNotice]
  );

  const handleRemoveWatchHistory = useCallback(
    (movieId: string) => {
      void clearProgress(movieId);
      setWatchedIds((prev) => {
        const next = prev.filter((id) => id !== movieId);
        const key = user ? `tsm_watched_${user.uid}` : 'tsm_watched_guest';
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          // Ignore storage error
        }
        return next;
      });
    },
    [clearProgress, user]
  );

  const activeDownloadsCount = downloadManager.tasks.filter(
    (task) => task.status === 'downloading' || task.status === 'paused'
  ).length;

  const batteryPercent =
    batterySaver.batteryLevel !== null ? Math.round(batterySaver.batteryLevel * 100) : null;

  const BatteryStatusIcon =
    batterySaver.isCharging === true
      ? BatteryCharging
      : batterySaver.batteryLevel === null
        ? Battery
        : batterySaver.batteryLevel <= 0.25
          ? BatteryLow
          : batterySaver.batteryLevel <= 0.6
            ? BatteryMedium
            : BatteryFull;

  const batteryColorClass =
    batterySaver.batteryLevel !== null
      ? batterySaver.batteryLevel <= 0.25
        ? batterySaver.isCharging === false
          ? 'text-red-400'
          : 'text-[#E6A93C]'
        : batterySaver.batteryLevel <= 0.5
          ? 'text-[#E6A93C]'
          : 'text-emerald-400'
      : batterySaver.isDeviceLowPower
        ? 'text-[#E6A93C]'
        : 'text-[#71717A]';

  const isBatteryPulseActive =
    batterySaver.isThrottlingActive && mainView === 'lounge' && !batterySaver.isBackground;

  const batteryTooltip =
    batteryPercent !== null
      ? isBatteryPulseActive
        ? `Battery ${batteryPercent}% — Battery Saver throttling active in Community Chat`
        : batterySaver.isThrottlingActive
          ? `Battery ${batteryPercent}% — Battery Saver active (triggers at 25% or below when unplugged)`
          : batterySaver.isCharging
            ? `Battery ${batteryPercent}% (charging) — Battery Saver triggers at 25% or below when unplugged`
            : `Battery ${batteryPercent}% — Battery Saver ${
                settings.batterySaverEnabled ? 'triggers at 25% or below' : 'is turned off'
              }`
      : isBatteryPulseActive
        ? 'Battery Saver throttling active in Community Chat (low-power signal detected)'
        : `Battery level unavailable — Battery Saver ${
            settings.batterySaverEnabled ? 'enabled (uses system low-power signals)' : 'disabled'
          }`;

  return (
    <div className="min-h-screen w-full max-w-full bg-[#050507] text-[#FAFAFA] flex flex-col">
      {mapsQuotaExceeded && (
        <div
          className={`bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center shadow-sm ${
            isMicBusy ? 'relative' : 'sticky top-0 z-50'
          }`}
        >
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {mainView !== 'reels' && !isFullScreenCall && (
        <Header
          activeView={mainView}
          searchQuery={searchQuery}
          searchInputRef={searchInputRef}
          userStats={userWatchStats}
          unreadChatCount={unreadChatCount}
          unreadNotificationsCount={unreadNotifCount}
          menuNotificationCount={menuNotificationCount}
          onSelectView={navigateToView}
          onSearchChange={handleGlobalSearchChange}
          onOpenUpload={handleOpenUpload}
          onOpenAdminPanel={handleHeaderOpenAdminPanel}
          pendingMusicApprovalsCount={adminPendingCount}
          onOpenAuth={handleHeaderOpenAuth}
          onOpenStats={handleHeaderOpenStats}
          onOpenMyProfile={handleHeaderOpenMyProfile}
          onOpenNotifications={handleHeaderOpenNotifications}
          onOpenSettings={handleHeaderOpenSettings}
          onOpenWatchParty={handleHeaderOpenWatchParty}
          onScrollToChat={scrollToChat}
          onSelectCollection={handleSelectCollection}
          onSelectLanguage={updateLanguagePreference}
          activeMovie={selectedMovie}
          onShareSite={handleShareSiteLink}
          onLoggedOut={handleHeaderLoggedOut}
        />
      )}

      {isOffline && (
        <div
          role="status"
          className="border-b border-[#E5A93B]/30 bg-[#18181B] px-4 py-2 text-xs font-medium text-[#E5A93B]"
        >
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-center gap-2.5 text-center">
            <span>{t('offlineBanner')}</span>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => navigateToView('downloads', 'downloads-manager')}
                className="rounded-lg border border-[#E5A93B]/45 bg-[#E5A93B]/15 px-2.5 py-1 text-[11px] font-bold text-[#E5A93B] hover:bg-[#E5A93B]/25 cursor-pointer"
              >
                Saved Downloads ({downloadedMovieIds.size})
              </button>
              <button
                type="button"
                onClick={() => navigateToView('downloads', 'phone-media')}
                className="rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-1 text-[11px] font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
              >
                Phone Storage
              </button>
              <button
                type="button"
                onClick={() => navigateToView('search', 'search-page')}
                className="rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-1 text-[11px] font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
              >
                Offline Search
              </button>
            </div>
          </div>
        </div>
      )}

      {!isOffline && isLowNetwork && !isMicBusy && !lowDataBannerDismissed && (
        <div
          role="status"
          className="border-b border-[#27272A] bg-[#111114] px-3 text-[11px] font-medium text-[#A1A1AA]"
        >
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2">
            <p className="truncate py-1.5">
              <strong className="text-[#E5A93B]">Low Data Mode</strong> ({connectionLabel}): 360p streams &amp; compressed posters
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                className="min-h-[48px] px-2 underline decoration-[#E5A93B]/60 text-[#FAFAFA] hover:text-[#E5A93B] cursor-pointer whitespace-nowrap"
              >
                Data Settings
              </button>
              <button
                type="button"
                onClick={() => {
                  setLowDataPreference(lowDataPreference === 'on' ? 'auto' : 'off');
                  showNotice(
                    lowDataPreference === 'on'
                      ? 'Low Data Mode switched to Auto.'
                      : 'Low Data Mode paused for this device.'
                  );
                }}
                className="min-h-[48px] inline-flex items-center px-2 text-[10px] font-semibold text-[#D4D4D8] hover:text-[#FAFAFA] cursor-pointer whitespace-nowrap"
              >
                <span className="rounded border border-[#27272A] bg-[#09090B] px-2 py-1">
                  {lowDataPreference === 'on' ? 'Set Auto' : 'Pause'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setLowDataBannerDismissed(true)}
                aria-label="Dismiss Low Data Mode strip"
                className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center text-[#71717A] hover:text-[#FAFAFA] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {incomingMessagePopup && !isMicBusy && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-[calc(4.4rem+env(safe-area-inset-top))] right-3 sm:right-5 left-3 sm:left-auto z-[90] sm:w-[376px] rounded-2xl border border-[#E5A93B]/45 bg-[#111216]/95 p-3 shadow-[0_20px_50px_rgba(0,0,0,0.7)] backdrop-blur-xl"
        >
          <div className="flex items-start gap-3">
            {incomingMessagePopup.senderAvatar ? (
              <img
                src={incomingMessagePopup.senderAvatar}
                alt={incomingMessagePopup.senderName}
                className="h-10 w-10 shrink-0 rounded-xl border border-[#E5A93B]/40 object-cover"
              />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E5A93B]/40 bg-[#E5A93B]/15 text-sm font-bold text-[#F5C563]">
                {incomingMessagePopup.senderName.charAt(0).toUpperCase() || (
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                )}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#F5C563]">
                  <MessageCircle className="h-3 w-3" aria-hidden="true" />
                  Temple Cinema · New Message
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (incomingMessageTimerRef.current) {
                      window.clearTimeout(incomingMessageTimerRef.current);
                      incomingMessageTimerRef.current = null;
                    }
                    setIncomingMessagePopup(null);
                  }}
                  aria-label="Dismiss message notification"
                  className="rounded-lg p-1 text-[#A1A1AA] hover:bg-[#27272A] hover:text-[#FAFAFA] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <p className="mt-0.5 truncate text-xs font-semibold text-[#FAFAFA]">
                {incomingMessagePopup.isGroup && incomingMessagePopup.groupName
                  ? `${incomingMessagePopup.senderName} · ${incomingMessagePopup.groupName}`
                  : incomingMessagePopup.senderName}
              </p>
              <p className="mt-0.5 line-clamp-2 text-xs text-[#D4D4D8]">
                You received a message on Temple Cinema:{' '}
                <span className="text-[#FAFAFA]">
                  “{incomingMessagePopup.previewText}”
                </span>
              </p>
              <div className="mt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => openIncomingChatTarget(incomingMessagePopup)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5A93B] px-3 py-1.5 text-[11px] font-bold text-[#09090B] hover:bg-[#F5C563] cursor-pointer"
                >
                  Open Message
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {notices.length > 0 && !isMicBusy && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] lg:bottom-5 left-1/2 z-[80] -translate-x-1/2 flex w-[min(92vw,420px)] flex-col items-center gap-2"
        >
          {notices.map((item) => (
            <div
              key={item.id}
              role="status"
              className="pointer-events-auto flex w-full items-center justify-between gap-3 rounded-xl border border-[#E6A93C]/45 bg-[#111118]/95 px-4 py-2.5 text-xs font-medium text-[#FAFAFA] shadow-[0_14px_34px_rgba(0,0,0,0.65)] backdrop-blur-md"
            >
              <span className="min-w-0 flex-1 break-words">{item.text}</span>
              <button
                type="button"
                onClick={() => dismissNotice(item.id)}
                aria-label="Dismiss notification"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#A1A1AA] hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      <main
        className={`flex-1 w-full max-w-full ${
          mainView === 'chat'
            ? 'bg-[#050507]'
            : mainView === 'menu' || mainView === 'gemini-ai'
              ? menuTheme === 'dark'
                ? 'bg-[#050507]'
                : 'bg-[#F0F2F5]'
              : ''
        } ${
          isMicBusy || mainView === 'reels' || isFullScreenCall
            ? 'pb-6'
            : (currentTrack && !isMiniDismissed && !selectedMovie && !isWatchPartyOpen) ||
                (miniVideoSession && !selectedMovie && !isWatchPartyOpen)
              ? 'pb-36 lg:pb-24'
              : 'pb-20 lg:pb-6'
        }`}
      >
        {mainView === 'home' && (
          <>
            {isLoading && movies.length === 0 ? (
              <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8 space-y-8">
                <div className="skeleton-shimmer h-[360px] sm:h-[440px] w-full rounded-2xl" />
                <div className="flex gap-2.5 overflow-hidden">
                  {[0, 1, 2, 3, 4].map((idx) => (
                    <div key={idx} className="skeleton-shimmer h-9 w-24 shrink-0 rounded-xl" />
                  ))}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {[0, 1, 2, 3].map((idx) => (
                    <div key={idx} className="skeleton-shimmer aspect-[2/3] rounded-2xl" />
                  ))}
                </div>
              </div>
            ) : (
              <>
                {/* 1. Auto-sliding hero banner carousel (5 featured titles, swipe, dots, Play & My List) */}
                <HeroSpotlight
                  movies={categoryFilteredMovies.length > 0 ? categoryFilteredMovies : movies}
                  totalMovies={movies.length}
                  totalDownloads={totalDownloads}
                  onlineCount={onlineUsers.length}
                  isAdmin={isAdmin}
                  isMovieSaved={isMovieSaved}
                  onDownload={handleDownloadMovie}
                  onPreview={handleOpenMovieDirect}
                  onWatchTrailer={handleOpenMovieTrailer}
                  onToggleSave={handleToggleSave}
                  onStartWatchParty={handleStartMovieWatchParty}
                  onOpenUpload={handleOpenUpload}
                  pauseBackgroundActivity={batterySaver.isCarouselThrottled}
                />

                {/* 2. Category chips: All, Movies, Series, Anime, Nollywood, K-Drama */}
                <CategoryChipsBar
                  selectedCategory={homeCategory}
                  onSelectCategory={setHomeCategory}
                  filteredCount={categoryFilteredMovies.length}
                />

                {homeCategory === 'Music' && (
                  <>
                    <ErrorBoundary sectionName="Music" compact>
                      <Suspense fallback={null}>
                        <MusicShowcaseRow
                          movies={movies}
                          mySubmissions={myMusicSubmissions}
                          onWithdrawSubmission={(id) => void handleDeleteMusicSubmission(id)}
                          onOpenMovie={handleOpenMovieDirect}
                          onDownloadMovie={handleDownloadMovie}
                          isAdmin={isAdmin}
                          onOpenUpload={handleOpenMusicUpload}
                        />
                      </Suspense>
                    </ErrorBoundary>
                    <ErrorBoundary sectionName="Phone Storage Media" compact>
                      <Suspense fallback={null}>
                        <PhoneMediaSection onNotify={showNotice} />
                      </Suspense>
                    </ErrorBoundary>
                  </>
                )}

                {categoryFilteredMovies.length === 0 ? (
                  <section className="mx-auto max-w-[1440px] px-4 py-12 sm:px-6 lg:px-8">
                    <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-8 text-center">
                      <p className="font-display text-lg font-semibold text-[#FAFAFA] mb-2">
                        No {homeCategory} titles in the vault yet
                      </p>
                      <p className="text-xs text-[#A1A1AA] mb-5">
                        Switch back to All or explore Coming Soon releases below.
                      </p>
                      <button
                        type="button"
                        onClick={() => setHomeCategory('All')}
                        className="min-h-[44px] inline-flex items-center justify-center rounded-xl bg-[#E6A93C] px-5 py-2 text-xs font-bold text-[#0A0A0C] hover:bg-[#F5C563] cursor-pointer"
                      >
                        {t('catAll')}
                      </button>
                    </div>
                  </section>
                ) : (
                  <>
                    {/* 3. Continue Watching */}
                    <ContinueWatchingRow
                      movies={categoryFilteredMovies}
                      entries={categoryContinueWatching}
                      onResumeMovie={handleResumeContinueWatching}
                      onRemoveProgress={handleRemoveContinueWatching}
                    />

                    {/* 4. Trending Now (top 5 most downloaded) */}
                    <TrendingNow
                      movies={categoryFilteredMovies}
                      onDownload={handleDownloadMovie}
                      onSelectMovie={handleOpenMovieDirect}
                    />

                    {/* 4b. Auto-Sliding Trending K-Dramas + Rest Row */}
                    {(homeCategory === 'All' || homeCategory === 'K-Drama') && (
                      <KdramaTrendingSlider
                        movies={movies}
                        onSelectMovie={handleOpenMovieDirect}
                        onSeeAllKdramas={() => setHomeCategory('K-Drama')}
                      />
                    )}

                    {/* 4c. Free Public Domain Full Movies (Internet Archive) */}
                    {(homeCategory === 'All' || homeCategory === 'Movies') && (
                      <FreeMoviesRow
                        movies={movies}
                        onSelectMovie={handleOpenMovieDirect}
                        onDownload={handleDownloadMovie}
                        onSeeAll={handleSeeAllNewReleases}
                      />
                    )}

                    {/* 5. Genre rows (Action, Nollywood, Sci-Fi, etc.) */}
                    <GenreShowcaseRows
                      movies={categoryFilteredMovies}
                      savedMovieIds={savedMovieIds}
                      ratingsByMovie={ratingsByMovie}
                      onSelectMovie={handleOpenMovieDirect}
                      onToggleSave={handleToggleSave}
                      onSeeAllGenre={handleSeeAllGenre}
                    />

                    {/* 6. New Releases */}
                    <NewReleasesRow
                      movies={categoryFilteredMovies}
                      savedMovieIds={savedMovieIds}
                      ratingsByMovie={ratingsByMovie}
                      onSelectMovie={handleOpenMovieDirect}
                      onDownload={handleDownloadMovie}
                      onToggleSave={handleToggleSave}
                      onSeeAll={handleSeeAllNewReleases}
                    />

                    {homeCategory !== 'Music' && (
                      <>
                        <ErrorBoundary sectionName="Music" compact>
                          <Suspense fallback={null}>
                            <MusicShowcaseRow
                              movies={movies}
                              mySubmissions={myMusicSubmissions}
                              onWithdrawSubmission={(id) => void handleDeleteMusicSubmission(id)}
                              onOpenMovie={handleOpenMovieDirect}
                              onDownloadMovie={handleDownloadMovie}
                              isAdmin={isAdmin}
                              onOpenUpload={handleOpenMusicUpload}
                            />
                          </Suspense>
                        </ErrorBoundary>
                        <ErrorBoundary sectionName="Phone Storage Media" compact>
                          <Suspense fallback={null}>
                            <PhoneMediaSection onNotify={showNotice} />
                          </Suspense>
                        </ErrorBoundary>
                      </>
                    )}
                  </>
                )}

                {/* 6 (cont). Coming Soon */}
                <ErrorBoundary sectionName="Coming Soon" compact>
                  <Suspense fallback={null}>
                    <ComingSoon
                      upcomingMovies={mergedUpcomingMovies}
                      isLoading={isUpcomingLoading}
                      error={upcomingError}
                      subscribedIds={subscribedIdSet}
                      effectiveEmail={effectiveEmail}
                      isAdmin={isAdmin}
                      onRetry={handleRetryUpcoming}
                      onSubscribe={handleSubscribeRelease}
                      onUnsubscribe={handleUnsubscribeRelease}
                      onSubscribeAll={handleSubscribeAllReleases}
                      onCreateUpcoming={handleCreateUpcomingRelease}
                      onDeleteUpcoming={handleDeleteUpcomingRelease}
                    />
                  </Suspense>
                </ErrorBoundary>

                {/* 7. Bottom of Homepage App Install Banner */}
                <PWAInstallButton variant="home-banner" />
              </>
            )}
          </>
        )}

        {mainView === 'search' && (
          <ErrorBoundary sectionName="Search">
            <Suspense
              fallback={
                <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8 space-y-6">
                  <div className="skeleton-shimmer h-12 w-full rounded-2xl" />
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                    {[0, 1, 2, 3, 4].map((idx) => (
                      <div key={idx} className="skeleton-shimmer aspect-[2/3] rounded-2xl" />
                    ))}
                  </div>
                </div>
              }
            >
              <SearchPage
                movies={movies}
                isOffline={isOffline}
                searchQuery={searchQuery}
                selectedGenre={selectedGenre}
                selectedQuality={selectedQuality}
                sortBy={searchSort}
                savedMovieIds={savedMovieIds}
                downloadedMovieIds={downloadedMovieIds}
                ratingsByMovie={ratingsByMovie}
                reviewCountByMovie={reviewCountByMovie}
                progressByMovie={progressByMovie}
                onSearchChange={setSearchQuery}
                onSelectGenre={setSelectedGenre}
                onSelectQuality={setSelectedQuality}
                onChangeSortBy={setSearchSort}
                onBackHome={handleBackToSpotlight}
                onOpenDownloads={handleOpenDownloadsFromSearch}
                onSelectMovie={handleOpenMovieDirect}
                onPlayTrailer={handleOpenMovieTrailer}
                onDownload={handleDownloadMovie}
                onToggleSave={handleToggleSave}
                onShareToChat={handleShareToChat}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {mainView === 'downloads' && (
          <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 pt-5 pb-10">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => navigateToView('home', 'spotlight')}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-2 text-xs font-medium text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                <span>← {t('navHome')}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigateToView('search', 'search-page')}
                  className="min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold border border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] cursor-pointer transition-colors"
                >
                  {t('navSearch')}
                </button>
                <button
                  type="button"
                  onClick={() => navigateToView('downloads')}
                  className="min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold border border-[#E6A93C] bg-[#E6A93C] text-[#0A0A0C] cursor-pointer transition-colors"
                >
                  {t('navDownloads')}
                </button>
              </div>
            </div>

            <ErrorBoundary sectionName="Downloads" compact>
              <Suspense fallback={null}>
                <DownloadsManagerPanel
                  tasks={downloadManager.tasks}
                  storageUsedBytes={downloadManager.storageUsedBytes}
                  storageEstimate={downloadManager.storageEstimate}
                  onPause={downloadManager.pauseDownload}
                  onResume={downloadManager.resumeDownload}
                  onRemove={(id) => void downloadManager.removeDownload(id)}
                  onClearAll={() => {
                    void downloadManager.clearOfflineCache().then(() => {
                      showNotice('Cleared offline video downloads cache.');
                    });
                  }}
                  onOpenMovieById={handleOpenById}
                />
              </Suspense>
            </ErrorBoundary>

            <ErrorBoundary sectionName="Phone Storage Media" compact>
              <Suspense fallback={null}>
                <PhoneMediaSection onNotify={showNotice} compactHeader />
              </Suspense>
            </ErrorBoundary>

            <MovieGrid
              movies={movies}
              isOffline={isOffline}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              selectedGenre={selectedGenre}
              onSelectGenre={setSelectedGenre}
              sortBy={catalogSort}
              onChangeSortBy={setCatalogSort}
              collectionView={collectionView}
              savedMovieIds={savedMovieIds}
              ratingsByMovie={ratingsByMovie}
              reviewCountByMovie={reviewCountByMovie}
              progressByMovie={progressByMovie}
              currentUserId={user?.uid}
              isAdmin={isAdmin}
              onChangeCollectionView={handleSelectCollection}
              onDownload={handleDownloadMovie}
              onSelectMovie={handleOpenMovieDirect}
              onPlayTrailer={handleOpenMovieTrailer}
              onOpenRequestMovie={handleOpenRequestModal}
              onShareToChat={handleShareToChat}
              onToggleSave={handleToggleSave}
              onOpenUpload={handleOpenUpload}
            />
          </div>
        )}

        {mainView === 'games' && (
          <ErrorBoundary sectionName="Temple Cinema Arcade">
            <Suspense
              fallback={
                <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8 space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {[0, 1, 2, 3].map((idx) => (
                      <div key={idx} className="skeleton-shimmer aspect-[16/9] rounded-2xl" />
                    ))}
                  </div>
                  <div className="skeleton-shimmer h-[340px] w-full rounded-2xl" />
                </div>
              }
            >
              <GamesHub
                defaultPlayerId={activeUserId}
                defaultPlayerName={activeUsername}
                onBackToCinema={() => navigateToView('home', 'spotlight')}
                onOpenChessLounge={() => navigateToView('lounge', 'chess-game')}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {mainView === 'reels' && (
          <ErrorBoundary sectionName="Reels Feed">
            <Suspense
              fallback={
                <div className="mx-auto max-w-[1440px] px-4 py-12 sm:px-6 lg:px-8 text-xs text-[#A1A1AA]">
                  Loading Reels...
                </div>
              }
            >
              <ReelsView
                movies={movies}
                blockedUids={blockedUids}
                focusReelId={focusReelId}
                onClearFocusReel={() => setFocusReelId(null)}
                onBack={() =>
                  navigateToView(
                    previousMainViewRef.current === 'reels' ? 'home' : previousMainViewRef.current
                  )
                }
                onOpenSearch={() => navigateToView('search', 'search-page')}
                onOpenMyProfile={() => {
                  if (!user) {
                    handleRequireSocialAuth();
                    return;
                  }
                  setViewedProfileUid(user.uid);
                }}
                onOpenProfile={(uid) => setViewedProfileUid(uid)}
                onOpenMovieById={handleOpenById}
                onShareReelToChat={(reel) => {
                  if (!user) {
                    handleRequireSocialAuth();
                    return;
                  }
                  setShareToChatTarget({ reel });
                }}
                onRequireAuth={handleRequireSocialAuth}
                onNotify={showNotice}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {mainView === 'chat' && (
          <ErrorBoundary sectionName="Messages">
            <Suspense
              fallback={
                <div className="mx-auto max-w-3xl px-4 py-12 text-xs text-[#A1A1AA]">
                  Loading Messages...
                </div>
              }
            >
              <MessagesShell
                movies={movies}
                friendships={friendships}
                conversations={conversations}
                groupConversations={groupConversations}
                statuses={statuses}
                myMessengerUser={myMessengerUser}
                friendPresenceMap={friendPresenceMap}
                blockedUids={blockedUids}
                notificationsEnabled={chatNotificationsEnabled}
                selectedPartner={activeMessengerPartner}
                initialTab={messengerInitialTab}
                onSelectPartner={setActiveMessengerPartner}
                onToggleNotifications={handleToggleChatNotifications}
                onBack={() => navigateToView(previousMainViewRef.current || 'home', 'spotlight')}
                onOpenReels={() => navigateToView('reels')}
                onOpenMovieById={handleOpenById}
                onOpenReelId={handleOpenReelId}
                onOpenProfile={(uid) => setViewedProfileUid(uid)}
                onStartWatchParty={() => setIsWatchPartyOpen(true)}
                onRequireAuth={handleRequireSocialAuth}
                onNotify={showNotice}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {mainView === 'menu' && (
          <ErrorBoundary sectionName="Menu">
            <Suspense
              fallback={
                <div className="mx-auto max-w-[780px] px-4 py-6 space-y-3">
                  <div className="skeleton-shimmer h-16 w-full rounded-2xl" />
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
                    {[0, 1, 2, 3, 4, 5].map((idx) => (
                      <div key={idx} className="skeleton-shimmer h-20 rounded-xl" />
                    ))}
                  </div>
                </div>
              }
            >
              <MenuView
                unreadNotificationsCount={unreadNotifCount}
                unreadChatCount={unreadChatCount}
                pendingFriendRequestsCount={pendingFriendRequestsCount}
                activeDownloadsCount={activeDownloadsCount}
                showActive={myMessengerUser?.showActive !== false}
                isAdmin={isAdmin}
                pendingApprovalsCount={adminPendingCount}
                mySubmissionsCount={mySubmissions.length}
                myPendingSubmissionsCount={myPendingSubmissionsCount}
                onBack={() => navigateToView(previousMainViewRef.current || 'home', 'spotlight')}
                onOpenProfile={() => {
                  if (!user) {
                    handleRequireSocialAuth();
                    return;
                  }
                  setViewedProfileUid(user.uid);
                }}
                onOpenAuth={(mode) => setAuthModalState({ open: true, mode })}
                onOpenMessages={() => {
                  setMessengerInitialTab('inbox');
                  setActiveMessengerPartner(null);
                  navigateToView('chat');
                }}
                onOpenFriends={() => {
                  setMessengerInitialTab('friends');
                  setActiveMessengerPartner(null);
                  navigateToView('chat');
                }}
                onOpenReels={() => navigateToView('reels')}
                onOpenGeminiAI={() => navigateToView('gemini-ai')}
                onOpenDownloads={handleNavSelectDownloads}
                onOpenGames={handleNavSelectGames}
                onOpenEnhancer={() => navigateToView('enhancer')}
                onOpenLounge={() => navigateToView('lounge', 'chess-game')}
                onOpenNotifications={() => {
                  if (!user) {
                    handleRequireSocialAuth();
                    return;
                  }
                  setIsNotificationsOpen(true);
                }}
                onOpenAppSettings={() => setIsSettingsOpen(true)}
                onSelectLanguage={updateLanguagePreference}
                onOpenAdminApprovals={
                  isAdmin
                    ? () => {
                        setFocusedSubmissionId(null);
                        setIsAdminApprovalsOpen(true);
                      }
                    : undefined
                }
                onOpenAdminStats={
                  isAdmin ? () => setIsAdminStatsOpen(true) : undefined
                }
                onOpenRateApp={() => {
                  if (!user) {
                    handleRequireSocialAuth();
                    return;
                  }
                  setIsRateAppOpen(true);
                }}
                onOpenMySubmissions={
                  user
                    ? () => {
                        setFocusedSubmissionId(null);
                        setIsMySubmissionsOpen(true);
                      }
                    : undefined
                }
                onLogOutToLogin={() => {
                  setCollectionView('all');
                  setAuthModalState({ open: true, mode: 'login' });
                  showNotice('You have logged out.');
                }}
                onNotify={showNotice}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {mainView === 'gemini-ai' && (
          <ErrorBoundary sectionName="Gemini AI">
            <Suspense
              fallback={
                <div className="mx-auto max-w-[680px] px-4 py-6 space-y-3">
                  <div className="skeleton-shimmer h-14 w-full rounded-2xl" />
                  <div className="skeleton-shimmer h-[420px] w-full rounded-2xl" />
                </div>
              }
            >
              <GeminiAIChatView onBack={() => navigateToView('menu')} />
            </Suspense>
          </ErrorBoundary>
        )}

        {mainView === 'enhancer' && (
          <ErrorBoundary sectionName="Image Enhancer Studio">
            <Suspense
              fallback={
                <div className="mx-auto max-w-[1440px] px-4 py-10 sm:px-6 lg:px-8 space-y-4">
                  <div className="skeleton-shimmer h-14 w-72 rounded-xl" />
                  <div className="skeleton-shimmer h-[400px] w-full rounded-2xl" />
                </div>
              }
            >
              <ImageEnhancerStudio
                movies={movies}
                onBackToCinema={() => navigateToView('home', 'spotlight')}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {mainView === 'lounge' && (
          <div id="lounge-hub">
            <section className="relative overflow-hidden border-b border-white/[0.08] bg-[#050507]">
              <img
                src={loungeVaultHero}
                alt="Temple Cinema private theater lounge interior"
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-35"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#050507] via-[#050507]/82 to-[#050507]/70"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#050507] via-transparent to-[#050507]/75"
              />

              <div className="relative mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div>
                    <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-[#F5C563] mb-1.5">
                      {t('loungeEyebrow')}
                    </p>
                    <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-[#FAFAFA]">
                      {t('loungeTitle')}
                    </h1>
                    <p className="text-xs sm:text-sm text-[#D4D4D8] mt-1.5 max-w-2xl">
                      {t('loungeSubtitle')}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => navigateToView('home', 'spotlight')}
                    className="studio-glass min-h-[44px] self-start sm:self-auto inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#F5C563] transition-colors cursor-pointer shrink-0"
                  >
                    <span>← {t('navHome')}</span>
                  </button>
                </div>

                {/* Quick Lounge Section Anchors */}
                <div className="mt-6 flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                  {[
                    { id: 'community-chat', label: t('navChat') },
                    { id: 'chess-game', label: t('navChess') },
                    { id: 'stage-3d', label: t('navStage3d') },
                    { id: 'cinema-map', label: t('navMap') },
                    { id: 'ai-studio', label: t('navStudio') },
                  ].map((item) => (
                    <a
                      key={item.id}
                      href={`#${item.id}`}
                      className="studio-glass min-h-[44px] inline-flex items-center rounded-xl px-4 py-2 text-xs font-semibold text-[#E4E4E7] hover:border-[#E6A93C]/65 hover:text-[#F5C563] whitespace-nowrap shrink-0 transition-all"
                    >
                      {item.label}
                    </a>
                  ))}
                  <button
                    type="button"
                    onClick={() => navigateToView('enhancer', 'image-enhancer')}
                    className="studio-glass min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-[#E4E4E7] hover:border-[#E6A93C]/65 hover:text-[#F5C563] whitespace-nowrap shrink-0 cursor-pointer transition-all"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                    <span>Enhance HD</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToView('lounge', 'ai-transcribe')}
                    className="studio-glass min-h-[44px] inline-flex items-center rounded-xl px-4 py-2 text-xs font-semibold text-[#E4E4E7] hover:border-[#E6A93C]/65 hover:text-[#F5C563] whitespace-nowrap shrink-0 cursor-pointer transition-all"
                  >
                    Audio Transcribe
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsWatchPartyOpen(true)}
                    className="studio-btn-gold min-h-[44px] inline-flex items-center rounded-xl px-4 py-2 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {t('navWatchParty')}
                  </button>
                </div>
              </div>
            </section>

            {/* Live Community Chat */}
            <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start min-w-0">
                <div className="lg:col-span-7 min-w-0">
                  <ErrorBoundary sectionName="Community Chat" compact>
                    <Suspense fallback={null}>
                      <CommunityChat
                        messages={mergedCommunityMessages}
                        onlineUsers={onlineUsers}
                        isConnected={isConnected}
                        chatError={communityChatError}
                        username={activeUsername}
                        authorUsername={profile?.username}
                        userId={activeUserId}
                        isAdmin={isAdmin}
                        activeRoom={activeRoom}
                        pendingMovieRef={pendingMovieRef}
                        movies={movies}
                        onSwitchRoom={handleSwitchRoom}
                        onRenameUser={handleRenameUser}
                        onSendMessage={handleSendMessage}
                        onDeleteMessage={handleDeleteCommunityMessage}
                        onRetryMessage={handleRetryCommunityMessage}
                        onRetryChat={() => {
                          setCommunityChatError(null);
                          setCommunityChatRetryTick((v) => v + 1);
                        }}
                        onOpenMentionProfile={handleOpenMentionProfile}
                        onToggleLikeMessage={handleToggleLikeMessage}
                        onToggleReaction={handleToggleReaction}
                        onClearPendingMovie={() => setPendingMovieRef(null)}
                        onOpenMovieById={handleOpenById}
                        onDownloadMovieById={handleDownloadById}
                      />
                    </Suspense>
                  </ErrorBoundary>
                </div>

                <div className="lg:col-span-5 min-w-0">
                  <section
                    id="archive-info"
                    className="studio-card rounded-2xl p-6"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
                      <div>
                        <h2 className="font-display text-lg font-bold text-[#FAFAFA]">
                          {t('howItWorksTitle')}
                        </h2>
                        <p className="text-xs text-[#A1A1AA] mt-1">
                          {isAdmin ? t('howItWorksAdminDesc') : t('howItWorksViewerDesc')}
                        </p>
                      </div>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={handleOpenUpload}
                          className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#E6A93C] px-4 py-2 text-xs font-semibold text-[#0A0A0C] hover:bg-[#F5C563] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t('uploadAMovie')}</span>
                        </button>
                      )}
                    </div>

                    <div className="space-y-4 border-t border-[#27272A] pt-5">
                      <div>
                        {isAdmin ? (
                          <>
                            <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA] mb-1">
                              <Upload className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                              <span>{t('step1AdminTitle')}</span>
                            </div>
                            <p className="text-xs text-[#A1A1AA] leading-relaxed">
                              {t('step1AdminDesc')}
                            </p>
                          </>
                        ) : (
                          <>
                            <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA] mb-1">
                              <Play className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                              <span>{t('step1ViewerTitle')}</span>
                            </div>
                            <p className="text-xs text-[#A1A1AA] leading-relaxed">
                              {t('step1ViewerDesc')}
                            </p>
                          </>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA] mb-1">
                          <Download className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                          <span>{t('step2Title')}</span>
                        </div>
                        <p className="text-xs text-[#A1A1AA] leading-relaxed">
                          {t('step2Desc')}
                        </p>
                      </div>

                      <div>
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA] mb-1">
                          <MessageSquare className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                          <span>{t('step3Title')}</span>
                        </div>
                        <p className="text-xs text-[#A1A1AA] leading-relaxed">
                          {t('step3Desc')}
                        </p>
                      </div>
                    </div>
                  </section>
                </div>
              </div>
            </div>

            <Suspense
              fallback={
                <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8 text-xs text-[#71717A]">
                  Loading interactive lounges...
                </div>
              }
            >
              <ErrorBoundary sectionName="Chess Lounge" compact>
                <ChessLounge
                  userId={activeUserId}
                  username={activeUsername}
                  isWsConnected={isConnected}
                  onlineUsers={onlineUsers}
                  chessRoom={chessRoom}
                  chessRooms={chessRooms}
                  chessError={chessError}
                  onClearChessError={() => setChessError(null)}
                  sendWs={sendWs}
                />
              </ErrorBoundary>
              <ErrorBoundary sectionName="Cinema 3D Stage" compact>
                <CinemaStage3D />
              </ErrorBoundary>
              <ErrorBoundary sectionName="Cinema Locations Map" compact>
                <CinemaLocationsMap />
              </ErrorBoundary>
              <ErrorBoundary sectionName="Cinema AI Studio & Audio Transcribe" compact>
                <CinemaAIStudio />
              </ErrorBoundary>
            </Suspense>
          </div>
        )}
        {(mainView === 'terms' || mainView === 'disclaimer' || mainView === 'dmca') && (
          <ErrorBoundary sectionName="Legal Policy">
            <Suspense
              fallback={
                <div className="mx-auto max-w-[1440px] px-4 py-12 sm:px-6 lg:px-8 text-xs text-[#A1A1AA]">
                  Loading page...
                </div>
              }
            >
              <LegalPage
                page={mainView}
                onSelectLegalPage={(page) => navigateToView(page)}
                onBackHome={() => navigateToView('home', 'spotlight')}
              />
            </Suspense>
          </ErrorBoundary>
        )}
      </main>

      {mainView !== 'reels' && mainView !== 'menu' && mainView !== 'gemini-ai' && mainView !== 'chat' && (
      <footer
        className={`relative overflow-hidden border-t border-white/[0.08] bg-[#050507] ${
          currentTrack && !isMiniDismissed
            ? 'pb-[calc(9.5rem+env(safe-area-inset-bottom))] lg:pb-20'
            : 'pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-0'
        }`}
      >
        <div
          aria-hidden="true"
          className="studio-hairline-gold pointer-events-none absolute inset-x-0 top-0 h-[1px]"
        />
        <div
          aria-hidden="true"
          className="studio-grid-field pointer-events-none absolute inset-0 opacity-65"
        />
        <div className="relative z-10 mx-auto flex max-w-[1440px] flex-col gap-4 px-4 py-7 sm:px-6 lg:px-8 text-xs text-[#71717A]">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 text-[#A1A1AA]">
              <TempleLogoIcon className="h-7 w-7 shrink-0" />
              <span className="font-medium text-[#E6A93C]">TEMPLE CINEMA</span>
              <span aria-hidden="true">·</span>
              <span>templesolosmovies.com</span>
              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                title={batteryTooltip}
                aria-label={batteryTooltip}
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors hover:bg-[#18181B] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6A93C] ${batteryColorClass}`}
              >
                <BatteryStatusIcon
                  className={`h-4 w-4 shrink-0 ${isBatteryPulseActive ? 'animate-pulse' : ''}`}
                  aria-hidden="true"
                />
                {batteryPercent !== null && (
                  <span className="font-mono text-[11px] tabular-nums">{batteryPercent}%</span>
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-center sm:justify-end gap-x-5 gap-y-2">
              <button
                type="button"
                onClick={() => navigateToView('home', 'spotlight')}
                className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                {t('footerSpotlight')}
              </button>
              <button
                type="button"
                onClick={() => navigateToView('search', 'search-page')}
                className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                {t('navSearch')}
              </button>
              <button
                type="button"
                onClick={() => navigateToView('games', 'games-section')}
                className="hover:text-[#E5A93B] transition-colors cursor-pointer"
              >
                Games
              </button>
              <button
                type="button"
                onClick={() => navigateToView('enhancer', 'image-enhancer')}
                className="hover:text-[#E5A93B] transition-colors cursor-pointer"
              >
                Enhance HD
              </button>
              <button
                type="button"
                onClick={() => navigateToView('lounge', 'chess-game')}
                className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                {t('navChess')}
              </button>
              <button
                type="button"
                onClick={() => navigateToView('lounge', 'ai-studio')}
                className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                {t('navStudio')}
              </button>
              <button
                type="button"
                onClick={() => navigateToView('lounge', 'stage-3d')}
                className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                {t('navStage3d')}
              </button>
              <button
                type="button"
                onClick={() => navigateToView('lounge', 'cinema-map')}
                className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                {t('navMap')}
              </button>
              <button
                type="button"
                onClick={() => setIsWatchPartyOpen(true)}
                className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                {t('navWatchParty')}
              </button>
              <button
                type="button"
                onClick={scrollToChat}
                className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                {t('footerChatLounge')}
              </button>
              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                {t('settingsTitle')}
              </button>
              <button
                type="button"
                onClick={() => setIsNewMonthModalOpen(true)}
                className="text-[#F5C563] hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                {newMonthEdition.isDecember
                  ? 'December Wishes'
                  : `${newMonthEdition.monthName} Wishes`}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!user) {
                    handleRequireSocialAuth();
                    return;
                  }
                  setIsRateAppOpen(true);
                }}
                className="text-[#E6A93C] hover:text-[#F5C563] transition-colors cursor-pointer"
              >
                Rate My App
              </button>
              <PWAInstallButton variant="footer" />
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => setIsAdminStatsOpen(true)}
                    className="text-[#F5C563] hover:text-[#FAFAFA] transition-colors cursor-pointer"
                  >
                    Command Center
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenUpload}
                    className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
                  >
                    {t('uploadMovie')}
                  </button>
                </>
              )}
            </div>
          </div>

          <section
            aria-label="Official Channels"
            className="studio-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl px-4 py-3.5"
          >
            <div className="space-y-0.5 text-center sm:text-left">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E6A93C]">
                Official Community Channels
              </p>
              <p className="text-xs text-[#A1A1AA]">
                Follow instant movie drops, Temple Music releases & watch party alerts.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center sm:justify-end gap-2.5">
              <a
                href={WHATSAPP_CHANNEL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-950/30 px-3.5 py-2 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-400/60 hover:bg-emerald-950/50 hover:text-emerald-100"
              >
                <MessageCircle className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>{t('joinWhatsappChannel')}</span>
                <ExternalLink className="h-3 w-3 text-emerald-400/80 shrink-0" aria-hidden="true" />
              </a>

              <a
                href={TELEGRAM_CHANNEL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-sky-500/35 bg-sky-950/30 px-3.5 py-2 text-xs font-medium text-sky-200 transition-colors hover:border-sky-400/60 hover:bg-sky-950/50 hover:text-sky-100"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  className="h-4 w-4 text-sky-400 shrink-0"
                  aria-hidden="true"
                >
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 0 0-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z" />
                </svg>
                <span>Join Telegram Channel</span>
                <span className="hidden sm:inline font-mono text-[11px] text-sky-300/90">
                  (@templesolosmovies)
                </span>
                <ExternalLink className="h-3 w-3 text-sky-400/80 shrink-0" aria-hidden="true" />
              </a>
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-center sm:justify-between gap-3 border-t border-[#27272A]/80 pt-4 text-xs text-[#A1A1AA]">
            <nav aria-label="Legal policies" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
              <a
                href="/terms"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToView('terms');
                }}
                aria-current={mainView === 'terms' ? 'page' : undefined}
                className={`py-1 transition-colors ${
                  mainView === 'terms'
                    ? 'text-[#E6A93C] font-medium'
                    : 'hover:text-[#FAFAFA]'
                }`}
              >
                Terms of Service
              </a>
              <a
                href="/disclaimer"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToView('disclaimer');
                }}
                aria-current={mainView === 'disclaimer' ? 'page' : undefined}
                className={`py-1 transition-colors ${
                  mainView === 'disclaimer'
                    ? 'text-[#E6A93C] font-medium'
                    : 'hover:text-[#FAFAFA]'
                }`}
              >
                Disclaimer
              </a>
              <a
                href="/dmca"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToView('dmca');
                }}
                aria-current={mainView === 'dmca' ? 'page' : undefined}
                className={`py-1 transition-colors ${
                  mainView === 'dmca'
                    ? 'text-[#E6A93C] font-medium'
                    : 'hover:text-[#FAFAFA]'
                }`}
              >
                DMCA Policy
              </a>
            </nav>
            <span className="text-[11px] text-[#71717A]">
              Legal contact:{' '}
              <a
                href="mailto:templecinema.legal@gmail.com"
                className="text-[#A1A1AA] hover:text-[#E6A93C] transition-colors"
              >
                templecinema.legal@gmail.com
              </a>
            </span>
          </div>
        </div>
      </footer>
      )}

      <ErrorBoundary sectionName="Cinema Dialogs" compact>
        <Suspense fallback={null}>
        {authModalState.open && (
          <AuthModal
            isOpen={authModalState.open}
            initialMode={authModalState.mode}
            onClose={() => {
              setAuthModalState((prev) => ({ ...prev, open: false }));
              setMobileNavTab(toMobileNavTab(mainView));
            }}
            onSuccess={showNotice}
          />
        )}

        {isUploadOpen && (isAdmin || Boolean(user)) && (
          <UploadMovieModal
            isOpen={isUploadOpen}
            defaultUploader={activeUsername}
            initialMediaKind={uploadInitialMediaKind}
            isAdmin={Boolean(isAdmin)}
            onClose={() => setIsUploadOpen(false)}
            onUploaded={handleUploadedMovie}
            onSubmittedPendingMusic={(sub) =>
              showNotice(`"${sub.title}" — Submitted, waiting for admin approval.`)
            }
            onSubmittedPendingSubmission={(sub) =>
              showNotice(`"${sub.title}" — Submitted, waiting for admin approval.`)
            }
          />
        )}

        {isAdmin && isAdminApprovalsOpen && (
          <AdminApprovalsView
            isOpen={isAdminApprovalsOpen}
            isAdmin={Boolean(isAdmin)}
            livePendingSubmissions={pendingSubmissions}
            focusedSubmissionId={focusedSubmissionId}
            pushPermission={pushPermission}
            onEnablePushAlerts={handleEnablePushAlerts}
            onClose={() => {
              setIsAdminApprovalsOpen(false);
              setFocusedSubmissionId(null);
              clearOpenSubmissionParam();
            }}
            onPublishMusicMovie={handleCreateCloudinaryMovie}
            onOpenCatalogAdmin={() => setIsAdminPanelOpen(true)}
            onOpenUploadMovieForRequest={() => {
              setUploadInitialMediaKind('video');
              setIsUploadOpen(true);
            }}
            onPendingCountSynced={(count) => setServerPendingCount(count)}
            onNotify={showNotice}
          />
        )}

        {isAdmin && isAdminStatsOpen && (
          <AdminStatsModal
            isOpen={isAdminStatsOpen}
            catalogBreakdown={{
              totalVisibleMovies: movies.length,
              vaultMovies: firestoreMovies.length,
              tmdbTrending: movies.filter(
                (m) => m.sourceType === 'tmdb' && !/^tmdb-kdrama-/i.test(m.id)
              ).length,
              tmdbKdramas: movies.filter((m) => /^tmdb-kdrama-/i.test(m.id)).length,
              tmdbUpcoming: externalUpcomingMovies.length,
              archiveFreeMovies: movies.filter((m) => m.sourceType === 'archive').length,
              aiMoviesCount: movies.filter(
                (m) =>
                  m.genre === 'AI Movies' ||
                  (Array.isArray(m.genres) && m.genres.includes('AI Movies'))
              ).length,
            }}
            livePendingApprovalsCount={adminPendingCount}
            onClose={() => setIsAdminStatsOpen(false)}
            onOpenApprovals={() => {
              setFocusedSubmissionId(null);
              setIsAdminApprovalsOpen(true);
            }}
            onNotify={showNotice}
          />
        )}

        {user && isRateAppOpen && (
          <RateAppModal
            isOpen={isRateAppOpen}
            userId={user.uid}
            userName={activeUsername}
            userAvatarUrl={profile?.avatarUrl || user.photoURL || ''}
            onClose={() => setIsRateAppOpen(false)}
            onNotify={showNotice}
          />
        )}

        {isAdmin && isAdminPanelOpen && (
          <AdminUploadModal
            isOpen={isAdminPanelOpen}
            movies={movies}
            musicSubmissions={adminMusicSubmissions}
            defaultUploader={activeUsername}
            onClose={() => setIsAdminPanelOpen(false)}
            onCreateMovie={handleCreateCloudinaryMovie}
            onEditMovie={handleAdminEditMovie}
            onDeleteMovie={handleAdminDeleteMovie}
            onApproveMusicSubmission={handleApproveMusicSubmission}
            onRejectMusicSubmission={handleRejectMusicSubmission}
            onDeleteMusicSubmission={handleDeleteMusicSubmission}
            onNotify={showNotice}
          />
        )}

        {user && isMySubmissionsOpen && (
          <MySubmissionsModal
            isOpen={isMySubmissionsOpen}
            submissions={mySubmissions}
            movies={movies}
            focusedSubmissionId={focusedSubmissionId}
            pushPermission={pushPermission}
            onEnablePushAlerts={handleEnablePushAlerts}
            onClose={() => {
              setIsMySubmissionsOpen(false);
              setFocusedSubmissionId(null);
              clearOpenSubmissionParam();
            }}
            onWithdrawSubmission={handleDeleteMusicSubmission}
            onOpenMovie={handleOpenMovieDirect}
            onOpenUploadMusic={handleOpenMusicUpload}
            onOpenRequestMovie={handleOpenRequestModal}
          />
        )}

        {selectedMovie && (
          <MovieDetailModal
            movie={selectedMovie}
            allMovies={movies}
            initialTrailerMode={selectedMovieInitialTrailer}
            initialResumeSeconds={selectedMovieResumeSeconds}
            isSaved={isMovieSaved(selectedMovie.id)}
            canManage={Boolean(isAdmin && selectedMovie)}
            isAuthenticated={Boolean(user)}
            isAdmin={Boolean(isAdmin)}
            currentUserId={user?.uid}
            currentAuthorName={activeUsername}
            ratingSummary={ratingsByMovie[selectedMovie.id]}
            reviews={reviewsByMovie[selectedMovie.id] || []}
            isLoadingReviews={isLoadingReviews}
            savedProgress={progressByMovie[selectedMovie.id]}
            isInWatchHistory={Boolean(
              progressByMovie[selectedMovie.id] || watchedIds.includes(selectedMovie.id)
            )}
            isOffline={isOffline}
            isPendingRatingSync={Boolean(pendingRatingsByMovie[selectedMovie.id])}
            isLowNetwork={isLowNetwork || settings.videoQuality === '360p'}
            videoQuality={
              settings.videoQuality === 'auto' && batterySaver.isCapResolutionActive
                ? '480p'
                : settings.videoQuality
            }
            downloadQuality={settings.downloadQuality}
            onSaveProgress={(id, pos, dur) => void saveProgress(id, pos, dur)}
            onClearProgress={(id) => void clearProgress(id)}
            onClearReadHistory={(id) => {
              handleRemoveWatchHistory(id);
              showNotice(`Removed "${selectedMovie.title}" from Continue Watching.`);
            }}
            onClose={() => {
              handledDeepLinkIdRef.current = null;
              setSelectedMovie(null);
              setSelectedMovieInitialTrailer(false);
              setSelectedMovieResumeSeconds(0);
              if (new URLSearchParams(window.location.search).has('movie')) {
                const nextUrl = new URL(window.location.href);
                nextUrl.searchParams.delete('movie');
                window.history.replaceState({}, '', nextUrl.pathname + nextUrl.search + nextUrl.hash);
              }
            }}
            onMinimizeToMiniPlayer={handleMinimizeToMiniPlayer}
            onSelectMovie={(m) => handleOpenMovie(m, false)}
            onDownload={handleDownloadMovie}
            onShareToChat={handleShareToChat}
            onShareToPrivateChat={(movie) => {
              if (!user) {
                handleRequireSocialAuth();
                return;
              }
              setShareToChatTarget({ movie });
            }}
            onStartWatchParty={handleStartMovieWatchParty}
            onToggleSave={handleToggleSave}
            onRateMovie={handleRateMovie}
            onSubmitReview={handleSubmitReview}
            onDeleteReview={handleDeleteReview}
            onRequireAuthForReview={() => {
              setAuthModalState({ open: true, mode: 'login' });
              showNotice('Log in or sign up to write a formal movie review.');
            }}
            onMoviePlayed={handleRecordWatched}
            onShareMovie={handleShareMovie}
            onShareSuccess={showNotice}
            onUpdate={handleUpdateMovie}
            onDelete={handleDeleteMovie}
          />
        )}

        {downloadPickerMovie && (
          <DownloadQualityModal
            movie={downloadPickerMovie}
            defaultQuality={settings.downloadQuality}
            isWifiBlocked={settings.downloadWifiOnly && isCellularConnection()}
            onConfirm={handleConfirmTierDownload}
            onClose={() => setDownloadPickerMovie(null)}
          />
        )}

        {isRequestModalOpen && (
          <RequestMovieModal
            isOpen={isRequestModalOpen}
            requesterName={activeUsername}
            onSubmitted={(title) =>
              showNotice(`"${title}" — Submitted, waiting for admin approval.`)
            }
            onRequireAuth={handleRequireSocialAuth}
            onOpenMySubmissions={() => {
              setFocusedSubmissionId(null);
              setIsMySubmissionsOpen(true);
            }}
            onClose={() => setIsRequestModalOpen(false)}
          />
        )}

        {isStatsOpen && (
          <MyStatsModal
            isOpen={isStatsOpen}
            displayName={activeUsername}
            email={user?.email}
            isAuthenticated={Boolean(user)}
            isAdmin={Boolean(isAdmin)}
            stats={userWatchStats}
            allMovies={movies}
            savedMoviesList={savedMoviesList}
            watchHistoryList={watchHistoryList}
            downloadTasks={downloadManager.tasks}
            storageUsedBytes={downloadManager.storageUsedBytes}
            onSelectMovie={(m) => handleOpenMovie(m, false)}
            onToggleSave={handleToggleSave}
            onRemoveHistory={handleRemoveWatchHistory}
            onOpenDownloads={() => navigateToView('downloads', 'catalog')}
            onOpenSettings={() => setIsSettingsOpen(true)}
            onOpenRequestMovie={() => setIsRequestModalOpen(true)}
            onOpenAuth={() => setAuthModalState({ open: true, mode: 'login' })}
            onLogOut={() => {
              void logOut().then(() => {
                setCollectionView('all');
                showNotice('You have logged out.');
              });
            }}
            onClose={() => {
              setIsStatsOpen(false);
              setMobileNavTab(toMobileNavTab(mainView));
            }}
          />
        )}

        {viewedProfileUid && (
          <ProfileViewModal
            targetUid={viewedProfileUid}
            blockedUids={blockedUids}
            onClose={() => {
              setViewedProfileUid(null);
              setMobileNavTab(toMobileNavTab(mainView));
            }}
            onRequireAuth={handleRequireSocialAuth}
            onStartChat={(target) => {
              setViewedProfileUid(null);
              handleOpenPrivateChatWithMember(target);
            }}
            onOpenReel={(reel) => {
              setViewedProfileUid(null);
              handleOpenReelId(reel.reelId);
            }}
            onNotify={showNotice}
            onOpenWatchStats={() => {
              setViewedProfileUid(null);
              setIsStatsOpen(true);
            }}
          />
        )}

        {isNotificationsOpen && (
          <NotificationsView
            isOpen={isNotificationsOpen}
            notifications={notifications}
            pushPermission={pushPermission}
            onEnablePushAlerts={handleEnablePushAlerts}
            onClose={() => setIsNotificationsOpen(false)}
            onOpenProfile={(uid) => setViewedProfileUid(uid)}
            onOpenReelId={handleOpenReelId}
            onOpenChatFromNotification={handleOpenChatFromNotification}
            onOpenSubmission={openSubmissionTarget}
          />
        )}

        {shareToChatTarget && (
          <ShareToPrivateChatModal
            isOpen={Boolean(shareToChatTarget)}
            reelToShare={shareToChatTarget.reel || null}
            movieToShare={shareToChatTarget.movie || null}
            friendships={friendships}
            conversations={conversations}
            friendPresenceMap={friendPresenceMap}
            blockedUids={blockedUids}
            onClose={() => setShareToChatTarget(null)}
            onSent={(_conversationId, partner) => {
              setShareToChatTarget(null);
              showNotice(`Shared to ${partner.displayName}`);
              setMessengerInitialTab('inbox');
              setActiveMessengerPartner(partner);
            }}
            onOpenFriends={() => {
              setShareToChatTarget(null);
              setMessengerInitialTab('friends');
              setActiveMessengerPartner(null);
              navigateToView('chat');
            }}
            onNotify={showNotice}
          />
        )}

        {isSettingsOpen && (
          <SettingsModal
            isOpen={isSettingsOpen}
            settings={settings}
            dailyNotificationSentToday={dailyNotificationSentToday}
            isBatterySaverThrottling={batterySaver.isThrottlingActive}
            batterySaver={batterySaver}
            cacheSummary={cacheSummary}
            onUpdateSettings={updateSettings}
            onChangeLanguage={updateLanguagePreference}
            onRefreshCacheSummary={refreshCacheSummary}
            onClearCache={clearAppCache}
            onResetDefaults={resetSettings}
            onNotify={showNotice}
            onClose={() => setIsSettingsOpen(false)}
          />
        )}

        {isWatchPartyOpen && (
          <WatchPartyModal
            isOpen={isWatchPartyOpen}
            movies={movies}
            partyState={partyState}
            currentUserId={activeUserId}
            onJoinOrCreateRoom={handleJoinOrCreateParty}
            onSyncPlayback={handleSyncParty}
            onLeaveRoom={handleLeaveParty}
            onClose={() => setIsWatchPartyOpen(false)}
          />
        )}

        {publicProfileHandle && (
          <div className="fixed inset-0 z-[58] overflow-y-auto bg-[#09090B]">
            <PublicProfileView
              handle={publicProfileHandle}
              onBackToApp={() => {
                setPublicProfileHandle(null);
                syncMainViewInUrl(mainView);
              }}
              onOpenAuth={(mode = 'login') => setAuthModalState({ open: true, mode })}
              onOpenReel={(reelId) => {
                setPublicProfileHandle(null);
                handleOpenReelId(reelId);
              }}
            />
          </div>
        )}

        {user && profile && profile.usernameConfirmed === false && !usernameConfirmDismissed && !publicProfileHandle && (
          <UsernameConfirmModal
            isOpen
            uid={user.uid}
            displayName={profile.displayName || user.displayName || 'Member'}
            avatarUrl={profile.avatarUrl || user.photoURL || ''}
            initialUsername={profile.username || ''}
            onConfirmed={(nextUsername) => {
              setUsernameConfirmDismissed(true);
              showNotice(`Username @${nextUsername} confirmed!`);
            }}
            onClose={() => setUsernameConfirmDismissed(true)}
          />
        )}
      </Suspense>
      </ErrorBoundary>

      {isNewMonthModalOpen &&
        !isFullScreenCall &&
        !isMicBusy &&
        !publicProfileHandle && (
          <NewMonthDecemberModal
            isOpen={isNewMonthModalOpen}
            recipientName={activeUsername}
            onClose={handleCloseNewMonthModal}
            onNotify={showNotice}
          />
        )}

      {isCelebrationWishesOpen &&
        !isFullScreenCall &&
        !isMicBusy &&
        !publicProfileHandle && (
          <CelebrationWishesOverlay
            isOpen={isCelebrationWishesOpen}
            monthName={newMonthEdition.monthName}
            isDecember={newMonthEdition.isDecember}
            recipientName={activeUsername}
            durationMs={CELEBRATION_DURATION_MS}
            onComplete={handleCompleteCelebrationWishes}
          />
        )}

      {isFootballLiveOpen && (
        <Suspense fallback={null}>
          <FootballLiveModal
            isOpen={isFootballLiveOpen}
            onClose={() => setIsFootballLiveOpen(false)}
          />
        </Suspense>
      )}

      {mainView === 'home' &&
        !isFullScreenCall &&
        !isMicBusy &&
        !publicProfileHandle &&
        !selectedMovie &&
        !isWatchPartyOpen &&
        !isFootballLiveOpen && (
          <Suspense fallback={null}>
            <FloatingMenuButton
              menuNotificationCount={menuNotificationCount}
              onOpenMenu={handleNavSelectMenu}
            />
            <FloatingFootballButton
              onOpenFootball={() => setIsFootballLiveOpen(true)}
            />
          </Suspense>
        )}

      {mainView !== 'reels' && mainView !== 'chat' && !isFullScreenCall && !isMicBusy && !publicProfileHandle && (
        <Suspense fallback={null}>
          <FloatingBubbles
            onOpenChat={handleFloatingChatOpen}
            onSelectLanguage={updateLanguagePreference}
          />
        </Suspense>
      )}

      {mainView !== 'reels' && !isFullScreenCall && (
        <>
          {miniVideoSession && !selectedMovie && !isWatchPartyOpen ? (
            <MiniVideoPlayerBar
              session={miniVideoSession}
              isLowNetwork={isLowNetwork || settings.videoQuality === '360p'}
              onExpand={handleExpandMiniVideo}
              onClose={() => setMiniVideoSession(null)}
            />
          ) : (
            !selectedMovie && !isWatchPartyOpen && <MusicPlayerBar />
          )}

          <BottomNavBar
            activeTab={mobileNavTab}
            activeDownloadsCount={activeDownloadsCount}
            unreadChatCount={unreadChatCount}
            menuNotificationCount={menuNotificationCount}
            onSelectHome={handleNavSelectHome}
            onSelectReels={handleNavSelectReels}
            onSelectChat={handleNavSelectChat}
            onSelectSearch={handleNavSelectSearch}
            onSelectMenu={handleNavSelectMenu}
          />
        </>
      )}

      <IncomingCallAlertBar />
      <CallOverlay />
      <CallDebugPanel />
    </div>
  );
}
