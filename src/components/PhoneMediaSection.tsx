import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type InputHTMLAttributes,
} from 'react';
import {
  Check,
  Film,
  FolderOpen,
  FolderPlus,
  HardDrive,
  ListMusic,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  SkipBack,
  SkipForward,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { useMusicPlayer } from '../contexts/MusicPlayerContext';
import type { MusicTrack } from '../types/music';
import {
  attachMediaBoostGraph,
  loadAudioBoostSettings,
  resumeAudioBoostContext,
  saveAudioBoostSettings,
  subscribeAudioBoostSettings,
  type AudioBoostSettings,
  type BeatMode,
} from '../utils/audioBoostEngine';
import { formatFileSize } from '../utils/format';
import {
  extractMediaItemsFromFileList,
  isDirectoryPickerSupported,
  loadPersistedPhoneFolders,
  pickAndPersistPhoneFolder,
  reconnectLinkedPhoneFolder,
  removeStoredPhoneFolder,
  resolveItemFile,
  type LinkedFolderState,
  type LocalMediaItem,
} from '../utils/localMediaLibrary';
import { CoolBeatVolumePanel } from './CoolBeatControls';

type MediaFilterTab = 'all' | 'video' | 'audio';

function mergeMediaItems(existing: LocalMediaItem[], incoming: LocalMediaItem[]): LocalMediaItem[] {
  if (incoming.length === 0) return existing;
  const map = new Map<string, LocalMediaItem>();
  for (const item of existing) {
    map.set(item.id, item);
  }
  for (const item of incoming) {
    map.set(item.id, item);
  }
  return Array.from(map.values());
}

export const PhoneMediaSection = memo(function PhoneMediaSection({
  onNotify,
  compactHeader = false,
}: {
  onNotify?: (message: string) => void;
  compactHeader?: boolean;
}) {
  const {
    currentTrack,
    isPlaying,
    playNextQueue,
    maxPlayNext,
    playTrack,
    pauseMusic,
    togglePlayPause,
    addToPlayNext,
    removeFromPlayNext,
    addPlaylistBatchToPlayNext,
    setPlayNextDrawerOpen,
  } = useMusicPlayer();

  const [mediaItems, setMediaItems] = useState<LocalMediaItem[]>([]);
  const [linkedFolders, setLinkedFolders] = useState<LinkedFolderState[]>([]);
  const [activeTab, setActiveTab] = useState<MediaFilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [isScanning, setIsScanning] = useState(false);

  // Active video playback state
  const [activeVideoItem, setActiveVideoItem] = useState<LocalMediaItem | null>(null);
  const [activeVideoUrl, setActiveVideoUrl] = useState<string | null>(null);
  const [videoLoadError, setVideoLoadError] = useState<string | null>(null);
  const [isVideoPlaying, setIsVideoPlaying] = useState<boolean>(false);
  const [boostSettings, setBoostSettings] = useState<AudioBoostSettings>(() =>
    loadAudioBoostSettings()
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const phoneVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioObjectUrlsRef = useRef<Map<string, string>>(new Map());
  const activeVideoUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return subscribeAudioBoostSettings((next) => {
      setBoostSettings(next);
    });
  }, []);

  useEffect(() => {
    const el = phoneVideoRef.current;
    if (!el || !activeVideoUrl) return;
    attachMediaBoostGraph(el, boostSettings);
  }, [activeVideoUrl, boostSettings]);

  // Restore any persisted folder handles on mount (metadata/permission check only)
  useEffect(() => {
    let cancelled = false;
    void loadPersistedPhoneFolders().then(({ folders, items }) => {
      if (cancelled) return;
      setLinkedFolders(folders);
      if (items.length > 0) {
        setMediaItems((prev) => mergeMediaItems(prev, items));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Revoke any created blob URLs on unmount to keep low-RAM devices healthy
  useEffect(() => {
    const audioUrlMap = audioObjectUrlsRef.current;
    return () => {
      if (activeVideoUrlRef.current) {
        URL.revokeObjectURL(activeVideoUrlRef.current);
        activeVideoUrlRef.current = null;
      }
      audioUrlMap.forEach((url) => URL.revokeObjectURL(url));
      audioUrlMap.clear();
    };
  }, []);

  const videoItems = useMemo(
    () => mediaItems.filter((item) => item.kind === 'video'),
    [mediaItems]
  );
  const audioItems = useMemo(
    () => mediaItems.filter((item) => item.kind === 'audio'),
    [mediaItems]
  );

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return mediaItems.filter((item) => {
      if (activeTab !== 'all' && item.kind !== activeTab) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        (item.folderName || '').toLowerCase().includes(q)
      );
    });
  }, [mediaItems, activeTab, searchTerm]);

  const getOrCreateAudioUrl = useCallback(async (item: LocalMediaItem): Promise<string | null> => {
    const cached = audioObjectUrlsRef.current.get(item.id);
    if (cached) return cached;
    const file = await resolveItemFile(item);
    if (!file) return null;
    const url = URL.createObjectURL(file);
    audioObjectUrlsRef.current.set(item.id, url);
    return url;
  }, []);

  const toMusicTrack = useCallback(
    async (item: LocalMediaItem): Promise<MusicTrack | null> => {
      const url = await getOrCreateAudioUrl(item);
      if (!url) return null;
      return {
        id: `local-${item.id}`,
        title: item.title,
        artist: item.folderName ? `Phone · ${item.folderName}` : 'Phone Storage',
        album: 'Device Audio',
        artworkUrl: '',
        previewUrl: url,
        previewDurationSec: 0,
        fullDurationSec: 0,
        spotifyUrl: '',
        boomplayUrl: '',
        genre: 'Phone Audio',
        source: 'local-device',
      };
    },
    [getOrCreateAudioUrl]
  );

  const handleFilesSelected = useCallback(
    (fileList: FileList | null, folderNameFallback?: string) => {
      if (!fileList || fileList.length === 0) return;
      const parsed = extractMediaItemsFromFileList(fileList, folderNameFallback);
      if (parsed.length === 0) {
        onNotify?.('No supported audio or video files found in that selection.');
        return;
      }
      setMediaItems((prev) => mergeMediaItems(prev, parsed));
      const vCount = parsed.filter((i) => i.kind === 'video').length;
      const aCount = parsed.filter((i) => i.kind === 'audio').length;
      onNotify?.(
        `Added ${vCount > 0 ? `${vCount} video${vCount > 1 ? 's' : ''}` : ''}${
          vCount > 0 && aCount > 0 ? ' and ' : ''
        }${aCount > 0 ? `${aCount} song${aCount > 1 ? 's' : ''}` : ''} from your phone.`
      );
    },
    [onNotify]
  );

  const handleLinkFolder = useCallback(async () => {
    if (!isDirectoryPickerSupported()) {
      folderInputRef.current?.click();
      return;
    }
    setIsScanning(true);
    try {
      const result = await pickAndPersistPhoneFolder();
      if (!result) {
        folderInputRef.current?.click();
        return;
      }
      setLinkedFolders((prev) => [
        result.folder,
        ...prev.filter((f) => f.id !== result.folder.id),
      ]);
      setMediaItems((prev) => mergeMediaItems(prev, result.items));
      onNotify?.(
        `Linked "${result.folder.name}" (${result.items.length} media file${
          result.items.length === 1 ? '' : 's'
        }).`
      );
    } catch (err) {
      const domErr = err as { name?: string };
      if (domErr?.name !== 'AbortError') {
        folderInputRef.current?.click();
      }
    } finally {
      setIsScanning(false);
    }
  }, [onNotify]);

  const handleReconnectFolder = useCallback(
    async (folder: LinkedFolderState) => {
      setIsScanning(true);
      try {
        const res = await reconnectLinkedPhoneFolder(folder);
        if (!res.granted) {
          onNotify?.(`Permission was not granted for "${folder.name}".`);
          return;
        }
        setLinkedFolders((prev) =>
          prev.map((f) =>
            f.id === folder.id
              ? { ...f, needsPermission: false, fileCount: res.items.length }
              : f
          )
        );
        setMediaItems((prev) => mergeMediaItems(prev, res.items));
        onNotify?.(`Synced "${folder.name}" (${res.items.length} media files).`);
      } finally {
        setIsScanning(false);
      }
    },
    [onNotify]
  );

  const handleUnlinkFolder = useCallback(
    async (folderId: string) => {
      await removeStoredPhoneFolder(folderId);
      setLinkedFolders((prev) => prev.filter((f) => f.id !== folderId));
      setMediaItems((prev) => {
        const next: LocalMediaItem[] = [];
        for (const item of prev) {
          if (item.folderId === folderId) {
            const url = audioObjectUrlsRef.current.get(item.id);
            if (url) {
              URL.revokeObjectURL(url);
              audioObjectUrlsRef.current.delete(item.id);
            }
          } else {
            next.push(item);
          }
        }
        return next;
      });
    },
    []
  );

  const handlePlayAudioItem = useCallback(
    async (item: LocalMediaItem) => {
      const currentLocalId = `local-${item.id}`;
      if (currentTrack?.id === currentLocalId) {
        await togglePlayPause();
        return;
      }
      const resolvedQueue = (
        await Promise.all(audioItems.map((audioItem) => toMusicTrack(audioItem)))
      ).filter((t): t is MusicTrack => t !== null);
      const target = resolvedQueue.find((t) => t.id === currentLocalId);
      if (!target) {
        onNotify?.('Could not read that audio file from phone storage.');
        return;
      }
      await playTrack(target, resolvedQueue);
    },
    [audioItems, currentTrack?.id, onNotify, playTrack, toMusicTrack, togglePlayPause]
  );

  const handlePlayAllMusic = useCallback(async () => {
    if (audioItems.length === 0) return;
    await handlePlayAudioItem(audioItems[0]);
  }, [audioItems, handlePlayAudioItem]);

  const queuedAudioIdSet = useMemo(
    () => new Set(playNextQueue.map((item) => item.id)),
    [playNextQueue]
  );

  const handleTogglePlayNextAudio = useCallback(
    async (item: LocalMediaItem) => {
      const localId = `local-${item.id}`;
      if (queuedAudioIdSet.has(localId)) {
        removeFromPlayNext(localId);
        onNotify?.(`Removed "${item.title}" from Play Next.`);
        return;
      }
      const track = await toMusicTrack(item);
      if (!track) {
        onNotify?.('Could not read that audio file from phone storage.');
        return;
      }
      const added = addToPlayNext(track);
      if (!added) {
        onNotify?.(`Play Next queue is full (${maxPlayNext}) or track is already queued.`);
      } else {
        onNotify?.(`Added "${item.title}" to Play Next (${Math.min(maxPlayNext, playNextQueue.length + 1)}/${maxPlayNext}).`);
      }
    },
    [addToPlayNext, maxPlayNext, onNotify, playNextQueue.length, queuedAudioIdSet, removeFromPlayNext, toMusicTrack]
  );

  const handleQueueAllAudioNext = useCallback(async () => {
    if (audioItems.length === 0) return;
    const resolved = (
      await Promise.all(audioItems.slice(0, maxPlayNext).map((audioItem) => toMusicTrack(audioItem)))
    ).filter((t): t is MusicTrack => t !== null);
    if (resolved.length === 0) {
      onNotify?.('No readable phone audio files found.');
      return;
    }
    const addedCount = addPlaylistBatchToPlayNext(resolved);
    onNotify?.(
      addedCount > 0
        ? `Queued ${addedCount} phone song${addedCount === 1 ? '' : 's'} into Play Next.`
        : `Play Next queue already has those songs or is at ${maxPlayNext}/${maxPlayNext}.`
    );
    setPlayNextDrawerOpen(true);
  }, [addPlaylistBatchToPlayNext, audioItems, maxPlayNext, onNotify, setPlayNextDrawerOpen, toMusicTrack]);

  const closeVideoPlayer = useCallback(() => {
    if (activeVideoUrlRef.current) {
      URL.revokeObjectURL(activeVideoUrlRef.current);
      activeVideoUrlRef.current = null;
    }
    setActiveVideoUrl(null);
    setActiveVideoItem(null);
    setVideoLoadError(null);
  }, []);

  const openVideoItem = useCallback(
    async (item: LocalMediaItem) => {
      pauseMusic();
      setVideoLoadError(null);
      const file = await resolveItemFile(item);
      if (!file) {
        onNotify?.('Could not read video from phone storage. Re-pick the file.');
        return;
      }
      if (activeVideoUrlRef.current) {
        URL.revokeObjectURL(activeVideoUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      activeVideoUrlRef.current = url;
      setActiveVideoItem(item);
      setActiveVideoUrl(url);
    },
    [onNotify, pauseMusic]
  );

  const stepVideoQueue = useCallback(
    (delta: number) => {
      if (!activeVideoItem || videoItems.length <= 1) return;
      const idx = videoItems.findIndex((v) => v.id === activeVideoItem.id);
      if (idx < 0) return;
      const nextIdx = (idx + delta + videoItems.length) % videoItems.length;
      void openVideoItem(videoItems[nextIdx]);
    },
    [activeVideoItem, openVideoItem, videoItems]
  );

  const handleRemoveItem = useCallback(
    (id: string) => {
      const url = audioObjectUrlsRef.current.get(id);
      if (url) {
        URL.revokeObjectURL(url);
        audioObjectUrlsRef.current.delete(id);
      }
      if (activeVideoItem?.id === id) {
        closeVideoPlayer();
      }
      setMediaItems((prev) => prev.filter((item) => item.id !== id));
    },
    [activeVideoItem?.id, closeVideoPlayer]
  );

  const handleClearSessionItems = useCallback(() => {
    closeVideoPlayer();
    audioObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    audioObjectUrlsRef.current.clear();
    setMediaItems([]);
  }, [closeVideoPlayer]);

  const folderInputExtraProps = {
    webkitdirectory: '',
    directory: '',
  } as unknown as InputHTMLAttributes<HTMLInputElement>;

  return (
    <section
      id="phone-media"
      className={`perf-section mx-auto max-w-[1440px] ${
        compactHeader ? 'pt-2 pb-6' : 'px-4 py-6 sm:px-6 lg:px-8'
      }`}
    >
      <div className="rounded-2xl border border-[#27272A] bg-[#111114] p-4 sm:p-5 space-y-4">
        {/* Hidden File & Folder Inputs */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="video/*,audio/*,.mp4,.mkv,.webm,.mov,.m4v,.3gp,.avi,.mp3,.m4a,.aac,.wav,.ogg,.flac,.opus"
          className="hidden"
          onChange={(e) => {
            handleFilesSelected(e.target.files);
            e.currentTarget.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          {...folderInputExtraProps}
          className="hidden"
          onChange={(e) => {
            handleFilesSelected(e.target.files, 'Phone Folder');
            e.currentTarget.value = '';
          }}
        />

        {/* Header & Primary Picker Actions */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/10 text-[#E6A93C]">
              <HardDrive className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-[#FAFAFA]">
                Phone Storage Music &amp; Videos
              </h2>
              <p className="text-xs text-[#A1A1AA] mt-0.5">
                Play songs &amp; watch videos straight from your phone storage with zero data usage.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#E6A93C] px-4 py-2 text-xs font-bold text-[#0A0A0C] hover:bg-[#F5C563] active:scale-[0.98] transition-all cursor-pointer"
            >
              <Film className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Add Music / Videos</span>
            </button>

            <button
              type="button"
              disabled={isScanning}
              onClick={() => void handleLinkFolder()}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#27272A] bg-[#09090B] px-3.5 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#E6A93C] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <FolderPlus className="h-4 w-4 shrink-0 text-[#E6A93C]" aria-hidden="true" />
              <span>{isScanning ? 'Scanning...' : 'Link Folder'}</span>
            </button>
          </div>
        </div>

        {/* Persisted Linked Folders (when File System Access API is supported) */}
        {linkedFolders.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {linkedFolders.map((folder) => (
              <div
                key={folder.id}
                className="inline-flex items-center gap-2 rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-1.5 text-xs"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#E6A93C] shrink-0" aria-hidden="true" />
                <span className="font-medium text-[#FAFAFA] max-w-[140px] truncate">
                  {folder.name}
                </span>
                {folder.needsPermission ? (
                  <button
                    type="button"
                    onClick={() => void handleReconnectFolder(folder)}
                    className="inline-flex items-center gap-1 rounded-md bg-[#E6A93C]/15 px-2 py-0.5 text-[11px] font-semibold text-[#E6A93C] hover:bg-[#E6A93C]/25 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    <span>Reconnect</span>
                  </button>
                ) : (
                  <span className="font-mono text-[10px] text-[#71717A]">
                    {folder.fileCount} files
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void handleUnlinkFolder(folder.id)}
                  aria-label={`Unlink ${folder.name}`}
                  className="text-[#71717A] hover:text-red-400 p-0.5 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Filter Tabs, Search & Play Queue */}
        {mediaItems.length > 0 ? (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `All (${mediaItems.length})` },
                    { id: 'video', label: `Videos (${videoItems.length})` },
                    { id: 'audio', label: `Music (${audioItems.length})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      activeTab === tab.id
                        ? 'bg-[#E6A93C] text-[#0A0A0C]'
                        : 'border border-[#27272A] bg-[#09090B] text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {mediaItems.length > 4 && (
                  <div className="relative flex-1 sm:w-52">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Filter phone files..."
                      aria-label="Filter phone media files"
                      className="min-h-[38px] w-full rounded-lg border border-[#27272A] bg-[#09090B] pl-8 pr-2.5 py-1 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
                    />
                  </div>
                )}

                {audioItems.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handlePlayAllMusic()}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#E6A93C]/45 bg-[#E6A93C]/10 px-3 py-1.5 text-xs font-semibold text-[#E6A93C] hover:bg-[#E6A93C]/20 cursor-pointer"
                    >
                      <ListMusic className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Play All Music</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleQueueAllAudioNext()}
                      title={`Queue up to ${maxPlayNext} phone songs in Play Next`}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-1.5 text-xs font-semibold text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#E6A93C] cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                      <span>Queue Next ({playNextQueue.length}/{maxPlayNext})</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={handleClearSessionItems}
                  aria-label="Clear loaded phone media list"
                  className="min-h-[38px] inline-flex items-center gap-1 rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 text-xs text-[#A1A1AA] hover:border-red-500/40 hover:text-red-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Clear</span>
                </button>
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <p className="rounded-xl border border-[#27272A] bg-[#09090B] px-4 py-6 text-center text-xs text-[#71717A]">
                No phone files match this filter.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 max-h-[420px] overflow-y-auto pr-0.5">
                {filteredItems.map((item) => {
                  const isCurrentAudio =
                    item.kind === 'audio' && currentTrack?.id === `local-${item.id}`;
                  const isAudioActive = isCurrentAudio && isPlaying;

                  return (
                    <div
                      key={item.id}
                      className={`group flex items-center justify-between gap-2 rounded-xl border p-2.5 transition-colors ${
                        isCurrentAudio
                          ? 'border-[#E6A93C] bg-[#E6A93C]/10'
                          : 'border-[#27272A] bg-[#09090B] hover:border-[#3F3F46]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          item.kind === 'video'
                            ? void openVideoItem(item)
                            : void handlePlayAudioItem(item)
                        }
                        className="flex min-h-[44px] flex-1 items-center gap-2.5 min-w-0 text-left cursor-pointer"
                      >
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${
                            isCurrentAudio
                              ? 'border-[#E6A93C] bg-[#E6A93C] text-[#0A0A0C]'
                              : item.kind === 'video'
                              ? 'border-[#27272A] bg-[#18181B] text-[#E6A93C]'
                              : 'border-[#27272A] bg-[#18181B] text-emerald-400'
                          }`}
                        >
                          {item.kind === 'video' ? (
                            <Video className="h-4 w-4" aria-hidden="true" />
                          ) : isAudioActive ? (
                            <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                          ) : (
                            <Music2 className="h-4 w-4" aria-hidden="true" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-xs font-semibold truncate ${
                              isCurrentAudio ? 'text-[#E6A93C]' : 'text-[#FAFAFA]'
                            }`}
                          >
                            {item.title}
                          </p>
                          <p className="text-[11px] font-mono text-[#71717A] truncate">
                            {item.kind === 'video' ? 'Video' : 'Music'} ·{' '}
                            {formatFileSize(item.sizeBytes)}
                            {item.folderName ? ` · ${item.folderName}` : ''}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {item.kind === 'audio' && (
                          <button
                            type="button"
                            onClick={() => void handleTogglePlayNextAudio(item)}
                            title={
                              queuedAudioIdSet.has(`local-${item.id}`)
                                ? 'In Play Next queue'
                                : `Add to Play Next (up to ${maxPlayNext})`
                            }
                            aria-label={
                              queuedAudioIdSet.has(`local-${item.id}`)
                                ? `Remove ${item.title} from Play Next`
                                : `Add ${item.title} to Play Next`
                            }
                            className={`min-h-[38px] inline-flex items-center justify-center gap-0.5 rounded-lg border px-2 text-[11px] font-bold cursor-pointer ${
                              queuedAudioIdSet.has(`local-${item.id}`)
                                ? 'border-[#E6A93C] bg-[#E6A93C]/20 text-[#F5C563]'
                                : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#E6A93C]'
                            }`}
                          >
                            {queuedAudioIdSet.has(`local-${item.id}`) ? (
                              <Check className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <Plus className="h-3 w-3" aria-hidden="true" />
                            )}
                            <span>Next</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            item.kind === 'video'
                              ? void openVideoItem(item)
                              : void handlePlayAudioItem(item)
                          }
                          aria-label={
                            item.kind === 'video'
                              ? `Watch ${item.title}`
                              : isAudioActive
                              ? `Pause ${item.title}`
                              : `Play ${item.title}`
                          }
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-[#27272A] bg-[#18181B] text-[#E6A93C] hover:border-[#E6A93C] cursor-pointer"
                        >
                          {isAudioActive ? (
                            <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                          ) : (
                            <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRemoveItem(item.id)}
                          aria-label={`Remove ${item.title} from list`}
                          className="min-h-[38px] min-w-[34px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-red-400 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-3 rounded-xl border border-dashed border-[#3F3F46] bg-[#09090B] p-3.5 text-left hover:border-[#E6A93C] transition-colors cursor-pointer"
            >
              <Music2 className="h-5 w-5 text-emerald-400 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold text-[#FAFAFA]">Pick Music &amp; Videos</p>
                <p className="text-[11px] text-[#71717A] truncate">
                  MP3, M4A, AAC, FLAC, MP4, MKV, WEBM
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => void handleLinkFolder()}
              className="flex items-center gap-3 rounded-xl border border-dashed border-[#3F3F46] bg-[#09090B] p-3.5 text-left hover:border-[#E6A93C] transition-colors cursor-pointer"
            >
              <FolderOpen className="h-5 w-5 text-[#E6A93C] shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold text-[#FAFAFA]">Connect Storage Folder</p>
                <p className="text-[11px] text-[#71717A] truncate">
                  Browse Download, Music, or Movies folder directly
                </p>
              </div>
            </button>
          </div>
        )}
      </div>

      {/* Integrated Phone Video Theater Modal */}
      {activeVideoItem && activeVideoUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Playing ${activeVideoItem.title}`}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/95 p-3 sm:p-5"
          onClick={closeVideoPlayer}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl rounded-2xl border border-[#27272A] bg-[#09090B] overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#27272A] px-4 py-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Video className="h-4 w-4 text-[#E6A93C] shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#FAFAFA] truncate">
                    {activeVideoItem.title}
                  </p>
                  <p className="text-[11px] font-mono text-[#71717A] truncate">
                    Phone Storage · {formatFileSize(activeVideoItem.sizeBytes)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {videoItems.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => stepVideoQueue(-1)}
                      aria-label="Previous phone video"
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#27272A] bg-[#111114] text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer"
                    >
                      <SkipBack className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => stepVideoQueue(1)}
                      aria-label="Next phone video"
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#27272A] bg-[#111114] text-[#FAFAFA] hover:border-[#E6A93C] cursor-pointer"
                    >
                      <SkipForward className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={closeVideoPlayer}
                  aria-label="Close phone video player"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#27272A] bg-[#111114] text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="bg-black">
              {videoLoadError ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 px-4 text-center">
                  <p className="text-sm font-semibold text-red-300">{videoLoadError}</p>
                  <p className="text-xs text-[#A1A1AA]">
                    Some MKV/HEVC codecs depend on your device browser decoder. MP4 and WEBM play everywhere.
                  </p>
                </div>
              ) : (
                <div className="space-y-0">
                  <video
                    ref={phoneVideoRef}
                    key={activeVideoUrl}
                    src={activeVideoUrl}
                    controls
                    autoPlay
                    playsInline
                    onLoadedMetadata={() => {
                      const el = phoneVideoRef.current;
                      if (el) attachMediaBoostGraph(el, boostSettings);
                    }}
                    onPlay={() => {
                      setIsVideoPlaying(true);
                      const el = phoneVideoRef.current;
                      if (el) {
                        attachMediaBoostGraph(el, boostSettings);
                        resumeAudioBoostContext(el);
                      }
                    }}
                    onPause={() => setIsVideoPlaying(false)}
                    onError={() =>
                      setVideoLoadError('This video codec is not supported by your phone browser.')
                    }
                    onEnded={() => {
                      setIsVideoPlaying(false);
                      if (videoItems.length > 1) {
                        stepVideoQueue(1);
                      }
                    }}
                    className="w-full max-h-[70vh] bg-black object-contain"
                  />
                  <div className="border-t border-[#27272A] bg-[#0B0B0E] px-4 py-2.5">
                    <CoolBeatVolumePanel
                      volumePct={boostSettings.volumePct}
                      beatMode={boostSettings.beatMode}
                      isPlaying={isVideoPlaying}
                      mediaElement={phoneVideoRef.current}
                      compact
                      onChangeVolume={(volumePct) => {
                        const next: AudioBoostSettings = {
                          volumePct: Math.min(200, Math.max(0, Math.round(volumePct))),
                          beatMode: boostSettings.beatMode,
                        };
                        setBoostSettings(next);
                        saveAudioBoostSettings(next);
                        const el = phoneVideoRef.current;
                        if (el) {
                          attachMediaBoostGraph(el, next);
                          resumeAudioBoostContext(el);
                        }
                      }}
                      onChangeBeatMode={(beatMode: BeatMode) => {
                        const next: AudioBoostSettings = {
                          volumePct: boostSettings.volumePct,
                          beatMode,
                        };
                        setBoostSettings(next);
                        saveAudioBoostSettings(next);
                        const el = phoneVideoRef.current;
                        if (el) {
                          attachMediaBoostGraph(el, next);
                          resumeAudioBoostContext(el);
                        }
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
});
