import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { MusicTrack, SpotifySessionStatus } from '../types/music';
import { resolveOfflineMovieUrl } from '../hooks/useDownloadManager';
import { resolveApiUrl } from '../services/cloudinary';
import { safeReadJson } from '../utils/safeJson';
import {
  applyAudioBoostToElement,
  attachMediaBoostGraph,
  isCorsSafeMediaUrl,
  loadAudioBoostSettings,
  markUrlCorsBlocked,
  needsAnonymousCorsAttribute,
  resumeAudioBoostContext,
  saveAudioBoostSettings,
  setDesiredMediaPlayback,
  subscribeAudioBoostSettings,
  type AudioBoostSettings,
  type BeatMode,
} from '../utils/audioBoostEngine';
import { setMusicPlaybackActiveFlag } from '../utils/appUpdater';
import {
  clearNowPlayingNotification,
  getMusicNotificationPermission,
  requestMusicNotificationPermission,
  showNowPlayingNotification,
  type MusicNotificationPermission,
} from '../utils/musicNotification';
import {
  searchItunesPreviewsDirect,
  STATIC_CURATED_MUSIC_TRACKS,
} from '../data/staticShowcaseCatalog';

interface SpotifySdkPlayer {
  connect: () => Promise<boolean>;
  disconnect: () => void;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  setVolume?: (volume: number) => Promise<void>;
  addListener: (event: string, cb: (payload: unknown) => void) => void;
  getCurrentState: () => Promise<{
    paused: boolean;
    position: number;
    duration: number;
    track_window?: {
      current_track?: { uri?: string };
    };
  } | null>;
}

declare global {
  interface Window {
    onSpotifyWebPlaybackSDKReady?: () => void;
    Spotify?: {
      Player: new (options: {
        name: string;
        getOAuthToken: (cb: (token: string) => void) => void;
        volume?: number;
      }) => SpotifySdkPlayer;
    };
  }
}

export type ActivePlaybackMode = 'preview' | 'spotify-sdk' | 'local-audio' | 'temple-upload';
export type MusicPlaybackRate = 0.75 | 1 | 1.25 | 1.5 | 2;
export type MusicRepeatMode = 'off' | 'all' | 'one';

export const MAX_PLAY_NEXT_QUEUE = 20;

interface MusicPlayerContextValue {
  tracks: MusicTrack[];
  playNextQueue: MusicTrack[];
  maxPlayNext: number;
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  isLoadingTracks: boolean;
  trackError: string | null;
  noticeMessage: string | null;
  searchQuery: string;
  selectedGenre: string;
  playbackMode: ActivePlaybackMode;
  playbackRate: MusicPlaybackRate;
  isShuffle: boolean;
  repeatMode: MusicRepeatMode;
  sleepTimerMin: number | null;
  sleepRemainingSec: number | null;
  likedTrackIds: string[];
  isExpanded: boolean;
  isPlayNextDrawerOpen: boolean;
  isMiniDismissed: boolean;
  spotifyStatus: SpotifySessionStatus;
  sdkReady: boolean;
  volumePct: number;
  beatMode: BeatMode;
  activeAudioElement: HTMLAudioElement | null;
  showMusicNotifications: boolean;
  notificationPermission: MusicNotificationPermission;
  setVolumeBoost: (pct: number) => void;
  setBeatMode: (mode: BeatMode) => void;
  setPlaybackRate: (rate: MusicPlaybackRate) => void;
  toggleShuffle: () => void;
  cycleRepeatMode: () => void;
  setSleepTimerMinutes: (minutes: number | null) => void;
  toggleLikeTrack: (trackId: string) => void;
  addToPlayNext: (track: MusicTrack) => boolean;
  playTrackNextImmediate: (track: MusicTrack) => boolean;
  addPlaylistBatchToPlayNext: (candidateTracks: MusicTrack[]) => number;
  removeFromPlayNext: (trackId: string) => void;
  moveInPlayNext: (fromIndex: number, toIndex: number) => void;
  clearPlayNext: () => void;
  playFromPlayNext: (trackId: string) => Promise<void>;
  setPlayNextDrawerOpen: (open: boolean) => void;
  searchTracks: (query: string, genre?: string) => Promise<void>;
  selectGenre: (genre: string, query?: string) => Promise<void>;
  playTrack: (track: MusicTrack, nextQueue?: MusicTrack[]) => Promise<void>;
  togglePlayPause: () => Promise<void>;
  pauseMusic: () => void;
  nextTrack: () => Promise<void>;
  prevTrack: () => Promise<void>;
  seekTo: (seconds: number) => Promise<void>;
  seekBy: (deltaSeconds: number) => Promise<void>;
  setExpanded: (expanded: boolean) => void;
  dismissMiniPlayer: () => void;
  toggleMusicNotifications: () => Promise<void>;
  requestMusicNotificationAccess: () => Promise<MusicNotificationPermission>;
  connectSpotify: () => Promise<void>;
  disconnectSpotify: () => Promise<void>;
}

interface MusicProgressContextValue {
  currentTimeSec: number;
  durationSec: number;
}

const MusicPlayerContext = createContext<MusicPlayerContextValue | null>(null);
const MusicProgressContext = createContext<MusicProgressContextValue>({
  currentTimeSec: 0,
  durationSec: 30,
});
const SPOTIFY_SID_STORAGE_KEY = 'tsm_spotify_sid_v1';
const MUSIC_CACHE_STORAGE_KEY = 'tsm_cached_music_v1';
const MUSIC_GENRE_CACHE_STORAGE_KEY = 'tsm_cached_music_genres_v1';
const MUSIC_NOTIF_STORAGE_KEY = 'tsm_music_notifications_v1';
const MUSIC_PLAY_NEXT_STORAGE_KEY = 'tsm_music_play_next_v1';
const MUSIC_LIKED_STORAGE_KEY = 'tsm_music_liked_v1';
const MUSIC_SHUFFLE_STORAGE_KEY = 'tsm_music_shuffle_v1';
const PREVIEW_MAX_SECONDS = 30;
const DEFAULT_DOCUMENT_TITLE = 'TEMPLE CINEMA — templesolosmovies.com';

function loadPlayNextQueueFromStorage(): MusicTrack[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MUSIC_PLAY_NEXT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as MusicTrack[]).slice(0, MAX_PLAY_NEXT_QUEUE) : [];
  } catch {
    return [];
  }
}

function savePlayNextQueueToStorage(queue: MusicTrack[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      MUSIC_PLAY_NEXT_STORAGE_KEY,
      JSON.stringify(queue.slice(0, MAX_PLAY_NEXT_QUEUE))
    );
  } catch {
    // Ignore storage errors
  }
}

function loadLikedTrackIdsFromStorage(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MUSIC_LIKED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function loadShuffleFromStorage(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(MUSIC_SHUFFLE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function loadMusicNotifPreference(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(MUSIC_NOTIF_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

function saveMusicNotifPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MUSIC_NOTIF_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota errors
  }
}

function enablePlaybackAudioSession(): void {
  if (typeof navigator === 'undefined') return;
  try {
    const navWithSession = navigator as Navigator & {
      audioSession?: { type?: string };
    };
    if (navWithSession.audioSession && navWithSession.audioSession.type !== 'playback') {
      navWithSession.audioSession.type = 'playback';
    }
  } catch {
    // Ignore unsupported audioSession API
  }
}

function loadCachedMusicTracks(): MusicTrack[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MUSIC_CACHE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as MusicTrack[]) : [];
  } catch {
    return [];
  }
}

function saveCachedMusicTracks(list: MusicTrack[]) {
  if (typeof window === 'undefined' || list.length === 0) return;
  try {
    window.localStorage.setItem(MUSIC_CACHE_STORAGE_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    // Ignore storage quota errors
  }
}

function loadCachedGenreTracksMap(): Record<string, MusicTrack[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(MUSIC_GENRE_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, MusicTrack[]>) : {};
  } catch {
    return {};
  }
}

function saveCachedGenreTracks(genreKey: string, list: MusicTrack[]) {
  if (typeof window === 'undefined' || list.length === 0) return;
  try {
    const current = loadCachedGenreTracksMap();
    const keys = Object.keys(current);
    if (keys.length >= 12 && !current[genreKey]) {
      delete current[keys[0]];
    }
    current[genreKey] = list.slice(0, 16);
    window.localStorage.setItem(MUSIC_GENRE_CACHE_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota errors
  }
}

function getStoredSpotifySid(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const urlSid = params.get('spotifySid');
    if (urlSid && urlSid.trim()) {
      const cleanSid = urlSid.trim();
      window.sessionStorage.setItem(SPOTIFY_SID_STORAGE_KEY, cleanSid);
      return cleanSid;
    }
    return window.sessionStorage.getItem(SPOTIFY_SID_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function storeSpotifySid(sid: string) {
  if (typeof window === 'undefined') return;
  try {
    if (sid) {
      window.sessionStorage.setItem(SPOTIFY_SID_STORAGE_KEY, sid);
    } else {
      window.sessionStorage.removeItem(SPOTIFY_SID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage error
  }
}

export function MusicPlayerProvider({ children }: { children: ReactNode }) {
  const initialCachedTracks = useMemo(() => loadCachedMusicTracks(), []);
  const seedTracks = initialCachedTracks.length > 0 ? initialCachedTracks : STATIC_CURATED_MUSIC_TRACKS;
  const [tracks, setTracks] = useState<MusicTrack[]>(seedTracks);
  const [playNextQueue, setPlayNextQueue] = useState<MusicTrack[]>(() =>
    loadPlayNextQueueFromStorage()
  );
  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(() => seedTracks[0] || null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingTracks, setIsLoadingTracks] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('All');
  const [playbackMode, setPlaybackMode] = useState<ActivePlaybackMode>('preview');
  const [playbackRate, setPlaybackRateState] = useState<MusicPlaybackRate>(1);
  const [isShuffle, setIsShuffle] = useState<boolean>(() => loadShuffleFromStorage());
  const [repeatMode, setRepeatMode] = useState<MusicRepeatMode>('off');
  const [sleepTimerMin, setSleepTimerMin] = useState<number | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [likedTrackIds, setLikedTrackIds] = useState<string[]>(() =>
    loadLikedTrackIdsFromStorage()
  );
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(PREVIEW_MAX_SECONDS);
  const [isExpanded, setExpanded] = useState(false);
  const [isPlayNextDrawerOpen, setPlayNextDrawerOpen] = useState(false);
  const [isMiniDismissed, setIsMiniDismissed] = useState(false);
  const [boostSettings, setBoostSettings] = useState<AudioBoostSettings>(() =>
    loadAudioBoostSettings()
  );
  const [activeAudioElement, setActiveAudioElement] = useState<HTMLAudioElement | null>(null);
  const [showMusicNotifications, setShowMusicNotifications] = useState<boolean>(() =>
    loadMusicNotifPreference()
  );
  const [notificationPermission, setNotificationPermission] = useState<MusicNotificationPermission>(
    () => getMusicNotificationPermission()
  );

  const [spotifySid, setSpotifySid] = useState<string>(() => getStoredSpotifySid());
  const [spotifyStatus, setSpotifyStatus] = useState<SpotifySessionStatus>({
    configured: false,
    connected: false,
    isPremium: false,
    product: 'unknown',
    callbackUrl: '',
  });
  const [spotifyDeviceId, setSpotifyDeviceId] = useState<string | null>(null);
  const [sdkReady, setSdkReady] = useState(false);

  const corsAudioRef = useRef<HTMLAudioElement | null>(null);
  const plainAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const spotifyPlayerRef = useRef<SpotifySdkPlayer | null>(null);
  const isPlayingRef = useRef(isPlaying);
  const playbackModeRef = useRef(playbackMode);
  const playbackRateRef = useRef<MusicPlaybackRate>(playbackRate);
  const currentTrackRef = useRef(currentTrack);
  const tracksRef = useRef(tracks);
  const playNextQueueRef = useRef(playNextQueue);
  const isShuffleRef = useRef(isShuffle);
  const repeatModeRef = useRef<MusicRepeatMode>(repeatMode);
  const spotifySidRef = useRef(spotifySid);
  const selectedGenreRef = useRef(selectedGenre);
  const boostSettingsRef = useRef(boostSettings);
  const trackQueryCacheRef = useRef<Map<string, MusicTrack[]>>(new Map());
  const searchAbortRef = useRef<AbortController | null>(null);
  const nextTrackRef = useRef<(fromAutoEnd?: boolean) => Promise<void>>(async () => {});
  const prevTrackRef = useRef<() => Promise<void>>(async () => {});
  const pauseMusicRef = useRef<() => void>(() => {});
  const togglePlayPauseRef = useRef<() => Promise<void>>(async () => {});
  const seekToRef = useRef<(seconds: number) => Promise<void>>(async () => {});
  const currentTimeSecRef = useRef(0);
  const durationSecRef = useRef(PREVIEW_MAX_SECONDS);
  const userPausedRef = useRef(true);
  const previewAdvancingRef = useRef(false);
  const hasPromptedNotifRef = useRef(false);
  const activeOfflineBlobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);
  useEffect(() => {
    playbackModeRef.current = playbackMode;
  }, [playbackMode]);
  useEffect(() => {
    playbackRateRef.current = playbackRate;
    if (corsAudioRef.current) {
      corsAudioRef.current.playbackRate = playbackRate;
    }
    if (plainAudioRef.current) {
      plainAudioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);
  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);
  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);
  useEffect(() => {
    playNextQueueRef.current = playNextQueue;
    savePlayNextQueueToStorage(playNextQueue);
  }, [playNextQueue]);
  useEffect(() => {
    isShuffleRef.current = isShuffle;
  }, [isShuffle]);
  useEffect(() => {
    repeatModeRef.current = repeatMode;
  }, [repeatMode]);
  useEffect(() => {
    spotifySidRef.current = spotifySid;
  }, [spotifySid]);
  useEffect(() => {
    selectedGenreRef.current = selectedGenre;
  }, [selectedGenre]);
  useEffect(() => {
    boostSettingsRef.current = boostSettings;
    if (corsAudioRef.current) {
      if (audioRef.current === corsAudioRef.current && corsAudioRef.current.src) {
        attachMediaBoostGraph(corsAudioRef.current, boostSettings);
      } else {
        applyAudioBoostToElement(corsAudioRef.current, boostSettings);
      }
    }
    if (plainAudioRef.current) {
      try {
        plainAudioRef.current.volume = Math.min(1, Math.max(0, boostSettings.volumePct / 100));
      } catch {
        // Ignore volume error
      }
    }
    if (spotifyPlayerRef.current && typeof spotifyPlayerRef.current.setVolume === 'function') {
      void spotifyPlayerRef.current
        .setVolume(Math.min(1, Math.max(0, boostSettings.volumePct / 100)))
        .catch(() => {});
    }
  }, [boostSettings]);

  useEffect(() => {
    return subscribeAudioBoostSettings((next) => {
      setBoostSettings(next);
    });
  }, []);

  const setVolumeBoost = useCallback((pct: number) => {
    const clamped = Math.min(200, Math.max(0, Math.round(pct)));
    const next: AudioBoostSettings = {
      ...boostSettingsRef.current,
      volumePct: clamped,
    };
    boostSettingsRef.current = next;
    setBoostSettings(next);
    saveAudioBoostSettings(next);
    const activeEl = audioRef.current || corsAudioRef.current;
    if (activeEl) {
      if (activeEl === corsAudioRef.current) {
        attachMediaBoostGraph(activeEl, next);
        resumeAudioBoostContext(activeEl);
      } else {
        applyAudioBoostToElement(activeEl, next);
      }
    }
  }, []);

  const setBeatMode = useCallback((mode: BeatMode) => {
    const next: AudioBoostSettings = {
      ...boostSettingsRef.current,
      beatMode: mode,
    };
    boostSettingsRef.current = next;
    setBoostSettings(next);
    saveAudioBoostSettings(next);
    const activeEl = audioRef.current || corsAudioRef.current;
    if (activeEl) {
      if (activeEl === corsAudioRef.current) {
        attachMediaBoostGraph(activeEl, next);
        resumeAudioBoostContext(activeEl);
      } else {
        applyAudioBoostToElement(activeEl, next);
      }
    }
  }, []);

  const setPlaybackRate = useCallback((rate: MusicPlaybackRate) => {
    playbackRateRef.current = rate;
    setPlaybackRateState(rate);
    if (corsAudioRef.current) {
      corsAudioRef.current.playbackRate = rate;
    }
    if (plainAudioRef.current) {
      plainAudioRef.current.playbackRate = rate;
    }
  }, []);

  const showNotice = useCallback((msg: string) => {
    setNoticeMessage(msg);
    window.setTimeout(() => {
      setNoticeMessage((curr) => (curr === msg ? null : curr));
    }, 4000);
  }, []);

  const authHeaders = useCallback((): Record<string, string> => {
    const sid = spotifySidRef.current;
    return sid ? { 'X-Spotify-Session': sid } : {};
  }, []);

  const pauseMusic = useCallback(() => {
    userPausedRef.current = true;
    setDesiredMediaPlayback(false);
    if (corsAudioRef.current && !corsAudioRef.current.paused) {
      corsAudioRef.current.pause();
    }
    if (plainAudioRef.current && !plainAudioRef.current.paused) {
      plainAudioRef.current.pause();
    }
    if (spotifyPlayerRef.current && playbackModeRef.current === 'spotify-sdk') {
      void spotifyPlayerRef.current.pause().catch(() => {});
    }
    setIsPlaying(false);
  }, []);

  // Automatically pause music whenever ANY video element starts playing on the site
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleAnyVideoPlay = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'VIDEO') {
        if (isPlayingRef.current) {
          pauseMusic();
          showNotice('Music paused automatically for movie playback.');
        }
      }
    };
    document.addEventListener('play', handleAnyVideoPlay, true);
    return () => document.removeEventListener('play', handleAnyVideoPlay, true);
  }, [pauseMusic, showNotice]);

  // Initialize dual HTML5 Audio elements:
  // - corsAudio: Web Audio API 200% boost + Cool Beat EQ + Analyser (same-origin, blob, Cloudinary, Vault)
  // - plainAudio: safe fallback for un-CORSed 3rd-party previews so audio never goes silent
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const corsAudio = new Audio();
    corsAudio.preload = 'auto';
    corsAudio.crossOrigin = 'anonymous';

    const plainAudio = new Audio();
    plainAudio.preload = 'auto';

    corsAudioRef.current = corsAudio;
    plainAudioRef.current = plainAudio;
    audioRef.current = corsAudio;
    setActiveAudioElement(corsAudio);

    const bindListeners = (audio: HTMLAudioElement) => {
      const handleTimeUpdate = () => {
        if (audioRef.current !== audio) return;
        if (playbackModeRef.current === 'local-audio' || playbackModeRef.current === 'temple-upload') {
          const cur = audio.currentTime || 0;
          setCurrentTimeSec(cur);
          currentTimeSecRef.current = cur;
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            setDurationSec(audio.duration);
            durationSecRef.current = audio.duration;
          }
          return;
        }
        if (playbackModeRef.current !== 'preview') return;
        const clamped = Math.min(PREVIEW_MAX_SECONDS, audio.currentTime || 0);
        setCurrentTimeSec(clamped);
        currentTimeSecRef.current = clamped;
        const rawDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : PREVIEW_MAX_SECONDS;
        const maxDur = Math.min(PREVIEW_MAX_SECONDS, rawDur);
        setDurationSec(maxDur);
        durationSecRef.current = maxDur;
        if (audio.currentTime >= PREVIEW_MAX_SECONDS && !previewAdvancingRef.current) {
          if (
            (playNextQueueRef.current.length > 0 ||
              tracksRef.current.length > 1 ||
              repeatModeRef.current !== 'off') &&
            !userPausedRef.current
          ) {
            previewAdvancingRef.current = true;
            void nextTrackRef.current(true).finally(() => {
              previewAdvancingRef.current = false;
            });
          } else {
            userPausedRef.current = true;
            audio.pause();
            audio.currentTime = 0;
            setCurrentTimeSec(0);
            currentTimeSecRef.current = 0;
            setIsPlaying(false);
          }
        }
      };

      const handleEnded = () => {
        if (audioRef.current !== audio) return;
        if (playbackModeRef.current === 'local-audio' || playbackModeRef.current === 'temple-upload') {
          setCurrentTimeSec(0);
          setIsPlaying(false);
          if (
            playNextQueueRef.current.length > 0 ||
            tracksRef.current.length > 1 ||
            repeatModeRef.current !== 'off'
          ) {
            void nextTrackRef.current(true);
          }
          return;
        }
        if (playbackModeRef.current !== 'preview') return;
        setCurrentTimeSec(0);
        setIsPlaying(false);
        if (
          !userPausedRef.current &&
          (playNextQueueRef.current.length > 0 ||
            tracksRef.current.length > 1 ||
            repeatModeRef.current !== 'off')
        ) {
          void nextTrackRef.current(true);
        }
      };

      const handlePause = () => {
        if (audioRef.current !== audio) return;
        if (
          playbackModeRef.current === 'preview' ||
          playbackModeRef.current === 'local-audio' ||
          playbackModeRef.current === 'temple-upload'
        ) {
          setIsPlaying(false);
        }
      };

      const handlePlay = () => {
        if (audioRef.current !== audio) return;
        if (audio === corsAudioRef.current) {
          attachMediaBoostGraph(audio, boostSettingsRef.current);
          resumeAudioBoostContext(audio);
        }
        if (
          playbackModeRef.current === 'preview' ||
          playbackModeRef.current === 'local-audio' ||
          playbackModeRef.current === 'temple-upload'
        ) {
          setIsPlaying(true);
        }
      };

      const handleError = () => {
        if (audioRef.current !== audio) return;
        const failedSrc = audio.currentSrc || audio.src;
        if (
          audio === corsAudioRef.current &&
          audio.crossOrigin === 'anonymous' &&
          failedSrc &&
          !failedSrc.startsWith('blob:') &&
          !failedSrc.startsWith('data:') &&
          plainAudioRef.current
        ) {
          markUrlCorsBlocked(failedSrc);
          const fallbackEl = plainAudioRef.current;
          const resumeAt = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
          audio.pause();
          audioRef.current = fallbackEl;
          setActiveAudioElement(fallbackEl);
          fallbackEl.src = failedSrc;
          fallbackEl.playbackRate = playbackRateRef.current;
          try {
            fallbackEl.volume = Math.min(1, Math.max(0, boostSettingsRef.current.volumePct / 100));
          } catch {
            // Ignore read-only volume errors
          }
          if (resumeAt > 0) {
            fallbackEl.currentTime = resumeAt;
          }
          if (!userPausedRef.current) {
            void fallbackEl.play().catch(() => {
              setIsPlaying(false);
            });
          }
          return;
        }
        if (playbackModeRef.current === 'temple-upload') {
          setIsPlaying(false);
          showNotice(
            typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'Song not cached offline yet — tap Download on the track to listen offline.'
              : 'Could not stream this uploaded song right now. Try downloading or replaying.'
          );
          return;
        }
        if (playbackModeRef.current === 'local-audio') {
          setIsPlaying(false);
          showNotice('Could not play that phone audio file. Re-select it or pick another song.');
          return;
        }
        if (playbackModeRef.current === 'preview') {
          setIsPlaying(false);
          showNotice('Preview audio could not load. Use Open in Spotify or Boomplay below.');
        }
      };

      audio.addEventListener('timeupdate', handleTimeUpdate);
      audio.addEventListener('ended', handleEnded);
      audio.addEventListener('pause', handlePause);
      audio.addEventListener('play', handlePlay);
      audio.addEventListener('error', handleError);

      return () => {
        audio.pause();
        audio.src = '';
        audio.removeEventListener('timeupdate', handleTimeUpdate);
        audio.removeEventListener('ended', handleEnded);
        audio.removeEventListener('pause', handlePause);
        audio.removeEventListener('play', handlePlay);
        audio.removeEventListener('error', handleError);
      };
    };

    const cleanupCors = bindListeners(corsAudio);
    const cleanupPlain = bindListeners(plainAudio);

    return () => {
      cleanupCors();
      cleanupPlain();
      if (activeOfflineBlobUrlRef.current) {
        URL.revokeObjectURL(activeOfflineBlobUrlRef.current);
        activeOfflineBlobUrlRef.current = null;
      }
      corsAudioRef.current = null;
      plainAudioRef.current = null;
      audioRef.current = null;
    };
  }, [showNotice]);

  const fetchSpotifyStatus = useCallback(async () => {
    try {
      const resp = await fetch(resolveApiUrl('/api/spotify/status'), {
        credentials: 'include',
        headers: authHeaders(),
      });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!resp.ok || !ct.includes('application/json')) return;
      const data = await safeReadJson<SpotifySessionStatus>(resp);
      if (data) setSpotifyStatus(data);
    } catch {
      // Keep default status cleanly
    }
  }, [authHeaders]);

  const searchTracks = useCallback(
    async (query: string, genreOverride?: string) => {
      const activeGenre = typeof genreOverride === 'string' ? genreOverride : selectedGenreRef.current;
      const cleanQuery = query.trim();
      const cacheKey = `${activeGenre.toLowerCase()}::${cleanQuery.toLowerCase()}`;

      setSearchQuery(query);
      if (typeof genreOverride === 'string') {
        setSelectedGenre(genreOverride);
        selectedGenreRef.current = genreOverride;
      }
      setTrackError(null);

      // Temple Music strictly pulls live uploaded tracks directly in showcase/search components
      if (activeGenre === 'Temple Music') {
        if (searchAbortRef.current) {
          searchAbortRef.current.abort();
          searchAbortRef.current = null;
        }
        setIsLoadingTracks(false);
        return;
      }

      // 0ms client-side memory cache hit
      const memCached = trackQueryCacheRef.current.get(cacheKey);
      if (memCached && memCached.length > 0) {
        setTracks(memCached);
        setCurrentTrack((prev) => prev || memCached[0] || null);
        setIsLoadingTracks(false);
        return;
      }

      // 0ms offline/warm localStorage genre cache hit while fetching fresh in background
      if (!cleanQuery) {
        const storedGenreMap = loadCachedGenreTracksMap();
        const storedGenreTracks = storedGenreMap[activeGenre];
        if (storedGenreTracks && storedGenreTracks.length > 0) {
          setTracks(storedGenreTracks);
          setCurrentTrack((prev) => prev || storedGenreTracks[0] || null);
        }
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const storedGenreMap = loadCachedGenreTracksMap();
        const offlineList = storedGenreMap[activeGenre] || loadCachedMusicTracks();
        if (offlineList.length > 0) {
          const filteredOffline = cleanQuery
            ? offlineList.filter((item) =>
                `${item.title} ${item.artist} ${item.album} ${item.genre || ''}`
                  .toLowerCase()
                  .includes(cleanQuery.toLowerCase())
              )
            : offlineList;
          setTracks(filteredOffline.length > 0 ? filteredOffline : offlineList);
          setTrackError(null);
        } else {
          setTrackError('Connect once to cache music tracks for offline browsing.');
        }
        setIsLoadingTracks(false);
        return;
      }

      if (searchAbortRef.current) {
        searchAbortRef.current.abort();
      }
      const controller = new AbortController();
      searchAbortRef.current = controller;

      setIsLoadingTracks(true);
      try {
        const params = new URLSearchParams();
        if (cleanQuery) params.set('q', cleanQuery);
        if (activeGenre && activeGenre !== 'All') params.set('genre', activeGenre);
        let nextTracks: MusicTrack[] = [];
        let backendError: string | null = null;

        try {
          const resp = await fetch(resolveApiUrl(`/api/music/tracks?${params.toString()}`), {
            credentials: 'include',
            headers: authHeaders(),
            signal: controller.signal,
          });
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          if (resp.ok && ct.includes('application/json')) {
            const data = await safeReadJson<{ tracks?: MusicTrack[]; error?: string }>(resp);
            if (data && Array.isArray(data.tracks) && data.tracks.length > 0) {
              nextTracks = data.tracks;
            } else if (data?.error) {
              backendError = data.error;
            }
          }
        } catch (backendErr) {
          if ((backendErr as { name?: string })?.name === 'AbortError') throw backendErr;
        }

        // Static host fallback (Vercel / Netlify): fetch official 30s previews & artwork directly from iTunes Search (CORS *)
        if (nextTracks.length === 0) {
          try {
            nextTracks = await searchItunesPreviewsDirect(cleanQuery, activeGenre, controller.signal);
          } catch (itunesErr) {
            if ((itunesErr as { name?: string })?.name === 'AbortError') throw itunesErr;
          }
        }

        if (nextTracks.length === 0) {
          const filteredCurated = STATIC_CURATED_MUSIC_TRACKS.filter((item) => {
            const matchesGenre =
              !activeGenre ||
              activeGenre === 'All' ||
              (item.genre || '').toLowerCase().includes(activeGenre.toLowerCase());
            const matchesQuery =
              !cleanQuery ||
              `${item.title} ${item.artist} ${item.album} ${item.genre || ''}`
                .toLowerCase()
                .includes(cleanQuery.toLowerCase());
            return matchesGenre && matchesQuery;
          });
          nextTracks = filteredCurated.length > 0 ? filteredCurated : STATIC_CURATED_MUSIC_TRACKS;
        }

        if (controller.signal.aborted) return;

        setTracks(nextTracks);
        if (nextTracks.length > 0) {
          if (trackQueryCacheRef.current.size >= 30) {
            const oldestKey = trackQueryCacheRef.current.keys().next().value;
            if (oldestKey) trackQueryCacheRef.current.delete(oldestKey);
          }
          trackQueryCacheRef.current.set(cacheKey, nextTracks);
          if (!cleanQuery) {
            saveCachedGenreTracks(activeGenre, nextTracks);
          }
          if ((!cleanQuery || cleanQuery.toLowerCase() === 'afrobeats') && activeGenre === 'All') {
            saveCachedMusicTracks(nextTracks);
          }
          setTrackError(null);
        } else if (backendError) {
          setTrackError(backendError);
        }
        // Set initial track display ONLY when none selected yet, WITHOUT starting playback
        setCurrentTrack((prev) => prev || nextTracks[0] || null);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (tracksRef.current.length === 0) {
          setTracks(STATIC_CURATED_MUSIC_TRACKS);
          setCurrentTrack((prev) => prev || STATIC_CURATED_MUSIC_TRACKS[0] || null);
          setTrackError(null);
        }
      } finally {
        if (searchAbortRef.current === controller) {
          searchAbortRef.current = null;
          setIsLoadingTracks(false);
        }
      }
    },
    [authHeaders]
  );

  const selectGenre = useCallback(
    async (genre: string, customQuery?: string) => {
      const nextGenre = genre || 'All';
      setSelectedGenre(nextGenre);
      selectedGenreRef.current = nextGenre;
      await searchTracks(typeof customQuery === 'string' ? customQuery : '', nextGenre);
    },
    [searchTracks]
  );

  // Initial load: defer background track refresh so critical movie catalog and first scroll paint first
  useEffect(() => {
    const runInitialFetch = () => {
      void fetchSpotifyStatus();
      void searchTracks('Afrobeats', 'All');
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(runInitialFetch, { timeout: 1400 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(runInitialFetch, initialCachedTracks.length > 0 ? 450 : 250);
    return () => window.clearTimeout(timer);
  }, [fetchSpotifyStatus, searchTracks, initialCachedTracks.length]);

  // Consume URL params returned from same-tab Spotify OAuth redirect
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const urlSid = url.searchParams.get('spotifySid');
      const connected = url.searchParams.get('spotifyConnected');
      const isPremiumParam = url.searchParams.get('spotifyPremium') === '1';
      const displayName = url.searchParams.get('spotifyName') || '';
      if (!urlSid && !connected) return;
      if (urlSid) {
        storeSpotifySid(urlSid);
        spotifySidRef.current = urlSid;
        setSpotifySid(urlSid);
      }
      url.searchParams.delete('spotifySid');
      url.searchParams.delete('spotifyConnected');
      url.searchParams.delete('spotifyPremium');
      url.searchParams.delete('spotifyName');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      void fetchSpotifyStatus().then(() => searchTracks(searchQuery || 'Afrobeats'));
      if (connected === '1') {
        showNotice(
          isPremiumParam
            ? `Spotify Premium connected (${displayName || 'User'}) — full songs ready when you press Play.`
            : 'Spotify Free connected — 30-second previews active. Use Open in Spotify for full tracks.'
        );
      }
    } catch {
      // Ignore malformed URL
    }
  }, [fetchSpotifyStatus, searchTracks, searchQuery, showNotice]);

  // Listen for OAuth completion messages when launched via external window
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      const isTrusted =
        origin === window.location.origin ||
        origin.endsWith('.run.app') ||
        origin.includes('localhost');
      if (!isTrusted) return;
      if (event.data?.type === 'SPOTIFY_OAUTH_SUCCESS') {
        const sid = typeof event.data.spotifySid === 'string' ? event.data.spotifySid : '';
        if (sid) {
          storeSpotifySid(sid);
          setSpotifySid(sid);
        }
        void fetchSpotifyStatus().then(() => searchTracks(searchQuery || 'Afrobeats'));
        showNotice(
          event.data.isPremium
            ? `Spotify Premium connected (${event.data.displayName || 'User'}) — full songs ready when you press Play.`
            : 'Spotify Free connected — 30-second previews active. Use Open in Spotify for full tracks.'
        );
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [fetchSpotifyStatus, searchTracks, searchQuery, showNotice]);

  // Initialize Spotify Web Playback SDK ONLY when logged in with Spotify Premium
  useEffect(() => {
    if (!spotifyStatus.connected || !spotifyStatus.isPremium) {
      if (spotifyPlayerRef.current) {
        spotifyPlayerRef.current.disconnect();
        spotifyPlayerRef.current = null;
      }
      setSpotifyDeviceId(null);
      setSdkReady(false);
      return;
    }

    let cancelled = false;

    const initPlayer = () => {
      if (cancelled || !window.Spotify || spotifyPlayerRef.current) return;
      const player = new window.Spotify.Player({
        name: 'Temple Cinema',
        volume: Math.min(1, Math.max(0, boostSettingsRef.current.volumePct / 100)),
        getOAuthToken: (cb) => {
          void fetch(resolveApiUrl('/api/spotify/token'), {
            credentials: 'include',
            headers: authHeaders(),
          })
            .then((r) => (r.ok ? safeReadJson<{ accessToken?: string }>(r) : null))
            .then((data) => {
              if (data?.accessToken) {
                cb(data.accessToken);
              }
            })
            .catch(() => {});
        },
      });

      player.addListener('ready', (payload: unknown) => {
        const data = payload as { device_id?: string };
        if (data?.device_id) {
          setSpotifyDeviceId(data.device_id);
          setSdkReady(true);
        }
      });

      player.addListener('not_ready', () => {
        setSdkReady(false);
      });

      player.addListener('player_state_changed', (payload: unknown) => {
        const state = payload as {
          paused?: boolean;
          position?: number;
          duration?: number;
        } | null;
        if (!state || playbackModeRef.current !== 'spotify-sdk') return;
        setIsPlaying(!state.paused);
        if (typeof state.position === 'number') {
          setCurrentTimeSec(Math.floor(state.position / 1000));
        }
        if (typeof state.duration === 'number' && state.duration > 0) {
          setDurationSec(Math.round(state.duration / 1000));
        }
      });

      void player.connect().then((connected) => {
        if (!connected && !cancelled) {
          setSdkReady(false);
        }
      });
      spotifyPlayerRef.current = player;
    };

    if (window.Spotify) {
      initPlayer();
    } else {
      window.onSpotifyWebPlaybackSDKReady = initPlayer;
      if (!document.querySelector('script[src="https://sdk.scdn.co/spotify-player.js"]')) {
        const script = document.createElement('script');
        script.src = 'https://sdk.scdn.co/spotify-player.js';
        script.async = true;
        document.body.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [spotifyStatus.connected, spotifyStatus.isPremium, authHeaders]);

  // Smooth progress tick while playing full song via Spotify SDK
  useEffect(() => {
    if (!isPlaying || playbackMode !== 'spotify-sdk') return;
    const timer = window.setInterval(() => {
      setCurrentTimeSec((prev) => Math.min(durationSec, prev + 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPlaying, playbackMode, durationSec]);

  const fetchFreshToken = useCallback(async (): Promise<string | null> => {
    try {
      const resp = await fetch(resolveApiUrl('/api/spotify/token'), {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!resp.ok) return null;
      const data = await safeReadJson<{ accessToken?: string }>(resp);
      return data?.accessToken || null;
    } catch {
      return null;
    }
  }, [authHeaders]);

  const prepareAudioTarget = useCallback((url: string): HTMLAudioElement | null => {
    const corsSafe = isCorsSafeMediaUrl(url);
    const targetAudio = corsSafe ? corsAudioRef.current : plainAudioRef.current;
    const otherAudio = corsSafe ? plainAudioRef.current : corsAudioRef.current;
    if (otherAudio && !otherAudio.paused) {
      otherAudio.pause();
    }
    if (!targetAudio) return null;
    audioRef.current = targetAudio;
    setActiveAudioElement(targetAudio);
    targetAudio.playbackRate = playbackRateRef.current;

    if (corsSafe) {
      targetAudio.crossOrigin = needsAnonymousCorsAttribute(url) ? 'anonymous' : null;
      attachMediaBoostGraph(targetAudio, boostSettingsRef.current);
      resumeAudioBoostContext(targetAudio);
    } else {
      try {
        targetAudio.volume = Math.min(1, Math.max(0, boostSettingsRef.current.volumePct / 100));
      } catch {
        // Ignore read-only volume errors
      }
    }
    return targetAudio;
  }, []);

  const maybeRequestNotificationPermissionOnPlay = useCallback(() => {
    if (!showMusicNotifications || hasPromptedNotifRef.current) return;
    const perm = getMusicNotificationPermission();
    setNotificationPermission(perm);
    if (perm === 'default') {
      hasPromptedNotifRef.current = true;
      void requestMusicNotificationPermission().then((nextPerm) => {
        setNotificationPermission(nextPerm);
        const track = currentTrackRef.current;
        if (nextPerm === 'granted' && isPlayingRef.current && track) {
          const modeLabel =
            playbackModeRef.current === 'spotify-sdk'
              ? 'Spotify Full'
              : playbackModeRef.current === 'temple-upload'
              ? 'Temple Music'
              : playbackModeRef.current === 'local-audio'
              ? 'Phone Audio'
              : '30s Preview';
          void showNowPlayingNotification({ track, playbackModeLabel: modeLabel });
        }
      });
    }
  }, [showMusicNotifications]);

  const playTrack = useCallback(
    async (track: MusicTrack, nextQueue?: MusicTrack[]) => {
      userPausedRef.current = false;
      previewAdvancingRef.current = false;
      enablePlaybackAudioSession();
      resumeAudioBoostContext(corsAudioRef.current);
      setDesiredMediaPlayback(true);
      maybeRequestNotificationPermissionOnPlay();
      setIsMiniDismissed(false);
      if (nextQueue && nextQueue.length > 0) {
        setTracks(nextQueue);
      }
      setCurrentTrack(track);
      setCurrentTimeSec(0);
      currentTimeSecRef.current = 0;

      // Engine 0: Direct full-length local phone storage audio or uploaded Temple Music
      if (track.source === 'local-device' || track.source === 'temple-upload') {
        if (spotifyPlayerRef.current && playbackModeRef.current === 'spotify-sdk') {
          void spotifyPlayerRef.current.pause().catch(() => {});
        }

        let playableUrl = track.previewUrl
          ? track.previewUrl.startsWith('/')
            ? resolveApiUrl(track.previewUrl)
            : track.previewUrl
          : '';

        if (track.source === 'temple-upload') {
          const offlineUrl = await resolveOfflineMovieUrl(track.id);
          if (activeOfflineBlobUrlRef.current) {
            URL.revokeObjectURL(activeOfflineBlobUrlRef.current);
            activeOfflineBlobUrlRef.current = null;
          }
          if (offlineUrl) {
            activeOfflineBlobUrlRef.current = offlineUrl;
            playableUrl = offlineUrl;
          }
        }

        if (!playableUrl) {
          setPlaybackMode(track.source === 'temple-upload' ? 'temple-upload' : 'local-audio');
          setIsPlaying(false);
          showNotice(
            track.source === 'temple-upload'
              ? 'This uploaded track does not have a playable audio URL yet.'
              : 'Phone audio file reference expired — re-pick the file from Phone Media.'
          );
          return;
        }

        const audio = prepareAudioTarget(playableUrl);
        if (!audio) return;

        const nextMode: ActivePlaybackMode =
          track.source === 'temple-upload' ? 'temple-upload' : 'local-audio';
        try {
          setPlaybackMode(nextMode);
          setDurationSec(track.fullDurationSec > 0 ? track.fullDurationSec : 180);
          if (audio.src !== playableUrl) {
            audio.src = playableUrl;
          }
          audio.currentTime = 0;
          await audio.play();
          resumeAudioBoostContext(audio);
          setIsPlaying(true);
          if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: track.title,
              artist:
                track.artist || (track.source === 'temple-upload' ? 'Temple Music' : 'Phone Storage'),
              album: track.album || (track.source === 'temple-upload' ? 'Temple Music' : 'Local Audio'),
              ...(track.artworkUrl ? { artwork: [{ src: track.artworkUrl }] } : {}),
            });
          }
        } catch {
          setIsPlaying(false);
          showNotice('Tap Play to start audio playback.');
        }
        return;
      }

      // Legal Engine 1: Spotify Premium Full Song via Web Playback SDK
      if (spotifyStatus.connected && spotifyStatus.isPremium && spotifyDeviceId && track.spotifyUri) {
        if (corsAudioRef.current && !corsAudioRef.current.paused) {
          corsAudioRef.current.pause();
        }
        if (plainAudioRef.current && !plainAudioRef.current.paused) {
          plainAudioRef.current.pause();
        }
        const token = await fetchFreshToken();
        if (token) {
          try {
            const playResp = await fetch(
              `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(spotifyDeviceId)}`,
              {
                method: 'PUT',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ uris: [track.spotifyUri] }),
              }
            );
            if (playResp.ok) {
              setPlaybackMode('spotify-sdk');
              setDurationSec(track.fullDurationSec || 180);
              setIsPlaying(true);
              return;
            }
          } catch {
            // Fall through cleanly to 30s HTML5 audio preview
          }
        }
      }

      // Legal Engine 2: HTML5 Audio 30-Second Official Preview
      if (spotifyPlayerRef.current && playbackModeRef.current === 'spotify-sdk') {
        void spotifyPlayerRef.current.pause().catch(() => {});
      }

      if (!track.previewUrl) {
        setPlaybackMode('preview');
        setDurationSec(PREVIEW_MAX_SECONDS);
        setIsPlaying(false);
        showNotice('No 30s preview URL for this track — tap Open in Spotify or Boomplay.');
        setExpanded(true);
        return;
      }

      const audio = prepareAudioTarget(track.previewUrl);
      if (!audio) return;

      try {
        setPlaybackMode('preview');
        setDurationSec(PREVIEW_MAX_SECONDS);
        if (audio.src !== track.previewUrl) {
          audio.src = track.previewUrl;
        }
        audio.currentTime = 0;
        await audio.play();
        resumeAudioBoostContext(audio);
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
        showNotice('Tap Play to start the 30-second audio preview.');
      }
    },
    [
      spotifyStatus.connected,
      spotifyStatus.isPremium,
      spotifyDeviceId,
      fetchFreshToken,
      showNotice,
      prepareAudioTarget,
    ]
  );

  const togglePlayPause = useCallback(async () => {
    const active = currentTrackRef.current || tracksRef.current[0];
    if (!active) return;

    if (!currentTrackRef.current) {
      await playTrack(active);
      return;
    }

    if (playbackModeRef.current === 'spotify-sdk' && spotifyPlayerRef.current) {
      if (isPlayingRef.current) {
        await spotifyPlayerRef.current.pause().catch(() => {});
        setIsPlaying(false);
      } else {
        await spotifyPlayerRef.current.resume().catch(() => {});
        setIsPlaying(true);
      }
      return;
    }

    const currentEl = audioRef.current;
    if (isPlayingRef.current && currentEl) {
      userPausedRef.current = true;
      setDesiredMediaPlayback(false);
      currentEl.pause();
      setIsPlaying(false);
    } else {
      userPausedRef.current = false;
      enablePlaybackAudioSession();
      resumeAudioBoostContext(corsAudioRef.current);
      setDesiredMediaPlayback(true);
      maybeRequestNotificationPermissionOnPlay();
      if (!active.previewUrl && active.source !== 'temple-upload') {
        showNotice(
          active.source === 'local-device'
            ? 'Phone audio handle needs re-selection in Phone Media.'
            : '30s preview unavailable — use Open in Spotify or Boomplay.'
        );
        setExpanded(true);
        return;
      }
      let targetSrc = active.previewUrl
        ? active.previewUrl.startsWith('/')
          ? resolveApiUrl(active.previewUrl)
          : active.previewUrl
        : '';
      if (active.source === 'temple-upload') {
        const cachedUrl = await resolveOfflineMovieUrl(active.id);
        if (cachedUrl) {
          if (activeOfflineBlobUrlRef.current) {
            URL.revokeObjectURL(activeOfflineBlobUrlRef.current);
          }
          activeOfflineBlobUrlRef.current = cachedUrl;
          targetSrc = cachedUrl;
        }
      }
      if (!targetSrc) {
        showNotice('No audio source available for this track.');
        return;
      }
      const audio = prepareAudioTarget(targetSrc);
      if (!audio) return;
      if (audio.src !== targetSrc) {
        audio.src = targetSrc;
      }
      try {
        await audio.play();
        resumeAudioBoostContext(audio);
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  }, [playTrack, showNotice, prepareAudioTarget, maybeRequestNotificationPermissionOnPlay]);

  useEffect(() => {
    togglePlayPauseRef.current = togglePlayPause;
  }, [togglePlayPause]);
  useEffect(() => {
    pauseMusicRef.current = pauseMusic;
  }, [pauseMusic]);

  const toggleShuffle = useCallback(() => {
    setIsShuffle((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MUSIC_SHUFFLE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage error
      }
      showNotice(next ? 'Shuffle turned ON' : 'Shuffle turned OFF');
      return next;
    });
  }, [showNotice]);

  const cycleRepeatMode = useCallback(() => {
    setRepeatMode((prev) => {
      const next: MusicRepeatMode =
        prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off';
      showNotice(
        next === 'one'
          ? 'Repeat One song active'
          : next === 'all'
            ? 'Repeat All songs active'
            : 'Repeat turned OFF'
      );
      return next;
    });
  }, [showNotice]);

  const setSleepTimerMinutes = useCallback(
    (minutes: number | null) => {
      if (!minutes || minutes <= 0) {
        setSleepTimerMin(null);
        setSleepRemainingSec(null);
        showNotice('Sleep timer cancelled.');
        return;
      }
      setSleepTimerMin(minutes);
      setSleepRemainingSec(minutes * 60);
      showNotice(`Sleep timer set for ${minutes} min.`);
    },
    [showNotice]
  );

  useEffect(() => {
    if (sleepTimerMin === null) return;
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          setSleepTimerMin(null);
          pauseMusicRef.current();
          showNotice('Sleep timer ended — music paused.');
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepTimerMin, showNotice]);

  const toggleLikeTrack = useCallback((trackId: string) => {
    if (!trackId) return;
    setLikedTrackIds((prev) => {
      const exists = prev.includes(trackId);
      const next = exists ? prev.filter((id) => id !== trackId) : [trackId, ...prev].slice(0, 200);
      try {
        window.localStorage.setItem(MUSIC_LIKED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const addToPlayNext = useCallback(
    (track: MusicTrack): boolean => {
      const cur = playNextQueueRef.current;
      if (cur.some((t) => t.id === track.id)) {
        showNotice(`"${track.title}" is already in Play Next (${cur.length}/${MAX_PLAY_NEXT_QUEUE}).`);
        return false;
      }
      if (cur.length >= MAX_PLAY_NEXT_QUEUE) {
        showNotice(
          `Play Next limit reached (${MAX_PLAY_NEXT_QUEUE}/${MAX_PLAY_NEXT_QUEUE}). Remove a track to add more.`
        );
        return false;
      }
      const next = [...cur, track];
      playNextQueueRef.current = next;
      setPlayNextQueue(next);
      showNotice(`Added "${track.title}" to Play Next (${next.length}/${MAX_PLAY_NEXT_QUEUE}).`);
      return true;
    },
    [showNotice]
  );

  const playTrackNextImmediate = useCallback(
    (track: MusicTrack): boolean => {
      const filtered = playNextQueueRef.current.filter((t) => t.id !== track.id);
      if (filtered.length >= MAX_PLAY_NEXT_QUEUE && filtered.length === playNextQueueRef.current.length) {
        const next = [track, ...filtered.slice(0, MAX_PLAY_NEXT_QUEUE - 1)];
        playNextQueueRef.current = next;
        setPlayNextQueue(next);
        showNotice(`"${track.title}" moved to #1 Play Next (20/20).`);
        return true;
      }
      const next = [track, ...filtered].slice(0, MAX_PLAY_NEXT_QUEUE);
      playNextQueueRef.current = next;
      setPlayNextQueue(next);
      showNotice(`"${track.title}" will play next (${next.length}/${MAX_PLAY_NEXT_QUEUE}).`);
      return true;
    },
    [showNotice]
  );

  const addPlaylistBatchToPlayNext = useCallback(
    (candidateTracks: MusicTrack[]): number => {
      const existing = playNextQueueRef.current;
      const existingIds = new Set(existing.map((t) => t.id));
      const remainingSlots = MAX_PLAY_NEXT_QUEUE - existing.length;
      if (remainingSlots <= 0) {
        showNotice(`Play Next queue is already full (${MAX_PLAY_NEXT_QUEUE}/${MAX_PLAY_NEXT_QUEUE}).`);
        return 0;
      }
      const toAdd: MusicTrack[] = [];
      for (const t of candidateTracks) {
        if (toAdd.length >= remainingSlots) break;
        if (!t || !t.id || existingIds.has(t.id) || currentTrackRef.current?.id === t.id) continue;
        existingIds.add(t.id);
        toAdd.push(t);
      }
      if (toAdd.length === 0) {
        showNotice('All visible playlist songs are already queued or playing.');
        return 0;
      }
      const next = [...existing, ...toAdd].slice(0, MAX_PLAY_NEXT_QUEUE);
      playNextQueueRef.current = next;
      setPlayNextQueue(next);
      showNotice(`Queued ${toAdd.length} song${toAdd.length === 1 ? '' : 's'} to Play Next (${next.length}/${MAX_PLAY_NEXT_QUEUE}).`);
      return toAdd.length;
    },
    [showNotice]
  );

  const removeFromPlayNext = useCallback((trackId: string) => {
    const next = playNextQueueRef.current.filter((t) => t.id !== trackId);
    playNextQueueRef.current = next;
    setPlayNextQueue(next);
  }, []);

  const moveInPlayNext = useCallback((fromIndex: number, toIndex: number) => {
    const cur = [...playNextQueueRef.current];
    if (fromIndex < 0 || fromIndex >= cur.length || toIndex < 0 || toIndex >= cur.length) return;
    const [item] = cur.splice(fromIndex, 1);
    cur.splice(toIndex, 0, item);
    playNextQueueRef.current = cur;
    setPlayNextQueue(cur);
  }, []);

  const clearPlayNext = useCallback(() => {
    playNextQueueRef.current = [];
    setPlayNextQueue([]);
    showNotice('Play Next queue cleared.');
  }, [showNotice]);

  const playFromPlayNext = useCallback(
    async (trackId: string) => {
      const idx = playNextQueueRef.current.findIndex((t) => t.id === trackId);
      if (idx < 0) return;
      const target = playNextQueueRef.current[idx];
      const nextQueue = playNextQueueRef.current.filter((t) => t.id !== trackId);
      playNextQueueRef.current = nextQueue;
      setPlayNextQueue(nextQueue);
      await playTrack(target);
    },
    [playTrack]
  );

  const nextTrack = useCallback(
    async (fromAutoEnd = false) => {
      if (fromAutoEnd && repeatModeRef.current === 'one' && currentTrackRef.current) {
        await playTrack(currentTrackRef.current);
        return;
      }

      if (playNextQueueRef.current.length > 0) {
        const [queuedTrack, ...rest] = playNextQueueRef.current;
        playNextQueueRef.current = rest;
        setPlayNextQueue(rest);
        await playTrack(queuedTrack);
        return;
      }

      const list = tracksRef.current;
      if (list.length === 0) return;
      const currIdx = currentTrackRef.current
        ? list.findIndex((t) => t.id === currentTrackRef.current?.id)
        : -1;

      if (isShuffleRef.current && list.length > 1) {
        let randIdx = Math.floor(Math.random() * list.length);
        if (randIdx === currIdx) {
          randIdx = (currIdx + 1) % list.length;
        }
        await playTrack(list[randIdx]);
        return;
      }

      const nextIdx = currIdx >= 0 ? (currIdx + 1) % list.length : 0;
      await playTrack(list[nextIdx]);
    },
    [playTrack]
  );

  useEffect(() => {
    nextTrackRef.current = nextTrack;
  }, [nextTrack]);

  const prevTrack = useCallback(async () => {
    if (currentTimeSecRef.current > 4 && audioRef.current) {
      await seekToRef.current(0);
      return;
    }
    const list = tracksRef.current;
    if (list.length === 0) return;
    const currIdx = currentTrackRef.current
      ? list.findIndex((t) => t.id === currentTrackRef.current?.id)
      : 0;
    const prevIdx = (currIdx - 1 + list.length) % list.length;
    await playTrack(list[prevIdx]);
  }, [playTrack]);

  useEffect(() => {
    prevTrackRef.current = prevTrack;
  }, [prevTrack]);

  const seekTo = useCallback(async (seconds: number) => {
    const clamped = Math.max(0, Math.min(seconds, durationSecRef.current));
    setCurrentTimeSec(clamped);
    currentTimeSecRef.current = clamped;
    if (playbackModeRef.current === 'spotify-sdk' && spotifyPlayerRef.current) {
      await spotifyPlayerRef.current.seek(Math.round(clamped * 1000)).catch(() => {});
      return;
    }
    if (audioRef.current) {
      audioRef.current.currentTime =
        playbackModeRef.current === 'local-audio' || playbackModeRef.current === 'temple-upload'
          ? clamped
          : Math.min(PREVIEW_MAX_SECONDS, clamped);
    }
  }, []);

  const seekBy = useCallback(
    async (deltaSeconds: number) => {
      await seekTo(currentTimeSecRef.current + deltaSeconds);
    },
    [seekTo]
  );

  useEffect(() => {
    seekToRef.current = seekTo;
  }, [seekTo]);

  useEffect(() => {
    durationSecRef.current = durationSec;
  }, [durationSec]);

  // Keep background music alive across app exit / screen lock until explicitly paused
  useEffect(() => {
    setDesiredMediaPlayback(isPlaying);
    setMusicPlaybackActiveFlag(isPlaying);
    if (isPlaying) {
      enablePlaybackAudioSession();
    }
  }, [isPlaying]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const resumeIfUnpaused = () => {
      if (userPausedRef.current || !currentTrackRef.current) return;
      enablePlaybackAudioSession();
      setDesiredMediaPlayback(true);
      resumeAudioBoostContext(audioRef.current);
      const el = audioRef.current;
      if (
        el &&
        el.paused &&
        !el.ended &&
        el.src &&
        playbackModeRef.current !== 'spotify-sdk'
      ) {
        void el.play().catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', resumeIfUnpaused);
    window.addEventListener('pageshow', resumeIfUnpaused);
    return () => {
      document.removeEventListener('visibilitychange', resumeIfUnpaused);
      window.removeEventListener('pageshow', resumeIfUnpaused);
    };
  }, []);

  // Full MediaSession lock-screen & Android/iOS notification media controls for ALL playback modes
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

    if (!currentTrack || isMiniDismissed) {
      navigator.mediaSession.playbackState = 'none';
      return;
    }

    if (typeof MediaMetadata !== 'undefined') {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const artworkList: MediaImage[] = [];
      if (currentTrack.artworkUrl) {
        try {
          artworkList.push({
            src: origin ? new URL(currentTrack.artworkUrl, origin).toString() : currentTrack.artworkUrl,
            sizes: '512x512',
          });
        } catch {
          // Ignore malformed artwork URL
        }
      }
      if (origin) {
        artworkList.push(
          { src: `${origin}/icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${origin}/icons/icon-512.png`, sizes: '512x512', type: 'image/png' }
        );
      }
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist || 'Temple Cinema',
          album: currentTrack.album || 'Temple Music',
          artwork: artworkList,
        });
      } catch {
        // Ignore MediaMetadata errors on partial browsers
      }
    }

    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
  }, [currentTrack, isPlaying, isMiniDismissed]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

    const bindHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Action not supported in this browser
      }
    };

    bindHandler('play', () => {
      if (!isPlayingRef.current) {
        void togglePlayPauseRef.current();
      }
    });
    bindHandler('pause', () => {
      pauseMusicRef.current();
    });
    bindHandler('stop', () => {
      pauseMusicRef.current();
    });
    bindHandler('previoustrack', () => {
      void prevTrackRef.current();
    });
    bindHandler('nexttrack', () => {
      void nextTrackRef.current();
    });
    bindHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        void seekToRef.current(details.seekTime);
      }
    });
    bindHandler('seekbackward', (details) => {
      const offset = typeof details.seekOffset === 'number' ? details.seekOffset : 10;
      void seekToRef.current(Math.max(0, currentTimeSecRef.current - offset));
    });
    bindHandler('seekforward', (details) => {
      const offset = typeof details.seekOffset === 'number' ? details.seekOffset : 10;
      void seekToRef.current(Math.min(durationSecRef.current, currentTimeSecRef.current + offset));
    });

    return () => {
      bindHandler('play', null);
      bindHandler('pause', null);
      bindHandler('stop', null);
      bindHandler('previoustrack', null);
      bindHandler('nexttrack', null);
      bindHandler('seekto', null);
      bindHandler('seekbackward', null);
      bindHandler('seekforward', null);
    };
  }, []);

  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator) ||
      typeof navigator.mediaSession.setPositionState !== 'function' ||
      !currentTrack ||
      isMiniDismissed ||
      durationSec <= 0
    ) {
      return;
    }
    try {
      navigator.mediaSession.setPositionState({
        duration: durationSec,
        playbackRate: isPlaying ? playbackRate : 0,
        position: Math.max(0, Math.min(currentTimeSec, durationSec)),
      });
    } catch {
      // Ignore position state clamping issues on certain browsers
    }
  }, [currentTrack, isMiniDismissed, isPlaying, playbackRate, currentTimeSec, durationSec]);

  // Listen to notification tray Pause / Next / Prev actions from Service Worker
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; action?: string } | null;
      if (!data || data.type !== 'TEMPLE_MUSIC_NOTIFICATION_ACTION') return;
      if (data.action === 'pause-music') {
        pauseMusicRef.current();
      } else if (data.action === 'next-track') {
        void nextTrackRef.current();
      } else if (data.action === 'prev-track') {
        void prevTrackRef.current();
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, []);

  // Show/clear Now Playing OS notification + browser tab title while music is playing
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title =
        isPlaying && currentTrack && !isMiniDismissed
          ? `▶ ${currentTrack.title} · TEMPLE CINEMA`
          : DEFAULT_DOCUMENT_TITLE;
    }

    if (isPlaying && currentTrack && !isMiniDismissed && showMusicNotifications) {
      const modeLabel =
        playbackMode === 'spotify-sdk'
          ? 'Spotify Full'
          : playbackMode === 'temple-upload'
          ? 'Temple Music'
          : playbackMode === 'local-audio'
          ? 'Phone Audio'
          : '30s Preview';
      void showNowPlayingNotification({ track: currentTrack, playbackModeLabel: modeLabel });
    } else {
      void clearNowPlayingNotification();
    }
  }, [isPlaying, currentTrack, isMiniDismissed, showMusicNotifications, playbackMode, notificationPermission]);

  const requestMusicNotificationAccess = useCallback(async (): Promise<MusicNotificationPermission> => {
    const nextPerm = await requestMusicNotificationPermission();
    setNotificationPermission(nextPerm);
    if (nextPerm === 'granted') {
      setShowMusicNotifications(true);
      saveMusicNotifPreference(true);
    }
    return nextPerm;
  }, []);

  const toggleMusicNotifications = useCallback(async () => {
    const perm = getMusicNotificationPermission();
    setNotificationPermission(perm);
    if (perm === 'default') {
      const granted = await requestMusicNotificationPermission();
      setNotificationPermission(granted);
      const next = granted === 'granted';
      setShowMusicNotifications(next);
      saveMusicNotifPreference(next);
      showNotice(
        next
          ? 'Now Playing notifications enabled in your phone & browser tray.'
          : 'Allow notifications in browser settings to display playing music in notifications.'
      );
      return;
    }
    if (perm === 'denied') {
      showNotice('Notifications are blocked in browser settings — allow Notifications for this site.');
      return;
    }
    setShowMusicNotifications((prev) => {
      const next = !prev;
      saveMusicNotifPreference(next);
      showNotice(
        next ? 'Now Playing app notifications turned ON.' : 'Now Playing app notifications muted.'
      );
      return next;
    });
  }, [showNotice]);

  const connectSpotify = useCallback(async () => {
    try {
      const resp = await fetch(resolveApiUrl('/api/spotify/auth-url'), { credentials: 'include' });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json')) {
        showNotice('Spotify OAuth requires the Node backend; 30s music previews work directly below.');
        return;
      }
      const data = await safeReadJson<{
        configured?: boolean;
        url?: string | null;
        message?: string;
      }>(resp);
      if (!data?.configured || !data.url) {
        showNotice(
          data?.message ||
            'Configure SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to enable Spotify login.'
        );
        return;
      }
      window.location.assign(data.url);
    } catch {
      showNotice('Could not start Spotify login.');
    }
  }, [showNotice]);

  const disconnectSpotify = useCallback(async () => {
    pauseMusic();
    try {
      await fetch(resolveApiUrl('/api/spotify/logout'), {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders(),
      });
    } catch {
      // Ignore network errors
    }
    storeSpotifySid('');
    setSpotifySid('');
    setSpotifyDeviceId(null);
    setSdkReady(false);
    setPlaybackMode('preview');
    await fetchSpotifyStatus();
    await searchTracks(searchQuery || 'Afrobeats');
    showNotice('Disconnected Spotify account.');
  }, [pauseMusic, authHeaders, fetchSpotifyStatus, searchTracks, searchQuery, showNotice]);

  const dismissMiniPlayer = useCallback(() => {
    pauseMusic();
    setExpanded(false);
    setIsMiniDismissed(true);
  }, [pauseMusic]);

  const value = useMemo<MusicPlayerContextValue>(
    () => ({
      tracks,
      playNextQueue,
      maxPlayNext: MAX_PLAY_NEXT_QUEUE,
      currentTrack,
      isPlaying,
      isLoadingTracks,
      trackError,
      noticeMessage,
      searchQuery,
      selectedGenre,
      playbackMode,
      playbackRate,
      isShuffle,
      repeatMode,
      sleepTimerMin,
      sleepRemainingSec,
      likedTrackIds,
      isExpanded,
      isPlayNextDrawerOpen,
      isMiniDismissed,
      volumePct: boostSettings.volumePct,
      beatMode: boostSettings.beatMode,
      activeAudioElement,
      showMusicNotifications,
      notificationPermission,
      spotifyStatus,
      sdkReady,
      searchTracks,
      selectGenre,
      playTrack,
      togglePlayPause,
      pauseMusic,
      nextTrack: () => nextTrack(false),
      prevTrack,
      seekTo,
      seekBy,
      setVolumeBoost,
      setBeatMode,
      setPlaybackRate,
      toggleShuffle,
      cycleRepeatMode,
      setSleepTimerMinutes,
      toggleLikeTrack,
      addToPlayNext,
      playTrackNextImmediate,
      addPlaylistBatchToPlayNext,
      removeFromPlayNext,
      moveInPlayNext,
      clearPlayNext,
      playFromPlayNext,
      setPlayNextDrawerOpen,
      setExpanded,
      dismissMiniPlayer,
      toggleMusicNotifications,
      requestMusicNotificationAccess,
      connectSpotify,
      disconnectSpotify,
    }),
    [
      tracks,
      playNextQueue,
      currentTrack,
      isPlaying,
      isLoadingTracks,
      trackError,
      noticeMessage,
      searchQuery,
      selectedGenre,
      playbackMode,
      playbackRate,
      isShuffle,
      repeatMode,
      sleepTimerMin,
      sleepRemainingSec,
      likedTrackIds,
      isExpanded,
      isPlayNextDrawerOpen,
      isMiniDismissed,
      boostSettings.volumePct,
      boostSettings.beatMode,
      activeAudioElement,
      showMusicNotifications,
      notificationPermission,
      spotifyStatus,
      sdkReady,
      searchTracks,
      selectGenre,
      playTrack,
      togglePlayPause,
      pauseMusic,
      nextTrack,
      prevTrack,
      seekTo,
      seekBy,
      setVolumeBoost,
      setBeatMode,
      setPlaybackRate,
      toggleShuffle,
      cycleRepeatMode,
      setSleepTimerMinutes,
      toggleLikeTrack,
      addToPlayNext,
      playTrackNextImmediate,
      addPlaylistBatchToPlayNext,
      removeFromPlayNext,
      moveInPlayNext,
      clearPlayNext,
      playFromPlayNext,
      dismissMiniPlayer,
      toggleMusicNotifications,
      requestMusicNotificationAccess,
      connectSpotify,
      disconnectSpotify,
    ]
  );

  const progressValue = useMemo<MusicProgressContextValue>(
    () => ({ currentTimeSec, durationSec }),
    [currentTimeSec, durationSec]
  );

  return (
    <MusicPlayerContext.Provider value={value}>
      <MusicProgressContext.Provider value={progressValue}>
        {children}
      </MusicProgressContext.Provider>
    </MusicPlayerContext.Provider>
  );
}

export function useMusicPlayer(): MusicPlayerContextValue {
  const ctx = useContext(MusicPlayerContext);
  if (!ctx) {
    throw new Error('useMusicPlayer must be used inside MusicPlayerProvider');
  }
  return ctx;
}

export function useMusicProgress(): MusicProgressContextValue {
  return useContext(MusicProgressContext);
}
