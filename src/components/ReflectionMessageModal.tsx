import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Sparkles, Volume2, VolumeX } from 'lucide-react';
import {
  createReflectionAmbientPlayer,
  type ReflectionAmbientPlayerHandle,
  type ReflectionAudioStatus,
} from '../utils/reflectionAmbientAudio';

export const REFLECTION_STORAGE_KEY = 'reflection_msg_2026';

// Popup auto-hides after Dec 31, 2026 (23:59:59.999 local time)
const POPUP_END_TIMESTAMP = new Date(2026, 11, 31, 23, 59, 59, 999).getTime();
// Menu item remains available until Jan 7, 2027 (23:59:59.999 local time)
const MENU_ITEM_END_TIMESTAMP = new Date(2027, 0, 7, 23, 59, 59, 999).getTime();

export function getReflectionLocalDateKey(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isReflectionPopupActive(now = new Date()): boolean {
  return now.getTime() <= POPUP_END_TIMESTAMP;
}

export function isReflectionMenuItemVisible(now = new Date()): boolean {
  return now.getTime() <= MENU_ITEM_END_TIMESTAMP;
}

export function hasSeenReflectionToday(now = new Date()): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const saved = window.localStorage.getItem(REFLECTION_STORAGE_KEY);
    return saved === getReflectionLocalDateKey(now);
  } catch {
    return false;
  }
}

export function markReflectionSeenToday(now = new Date()): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REFLECTION_STORAGE_KEY, getReflectionLocalDateKey(now));
  } catch {
    // Ignore restricted storage errors so UI never breaks
  }
}

function isTypingInField(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') {
    const area = el as HTMLTextAreaElement;
    return !area.readOnly && !area.disabled;
  }
  if (tag === 'INPUT') {
    const input = el as HTMLInputElement;
    if (input.readOnly || input.disabled) return false;
    const type = (input.type || 'text').toLowerCase();
    return ![
      'button',
      'submit',
      'reset',
      'checkbox',
      'radio',
      'file',
      'range',
      'color',
      'hidden',
    ].includes(type);
  }
  return false;
}

function isAnyDomMediaPlaying(): boolean {
  if (typeof document === 'undefined') return false;
  const videos = document.querySelectorAll('video');
  for (let i = 0; i < videos.length; i += 1) {
    const v = videos[i];
    if (!v.paused && !v.ended && v.readyState >= 2) {
      return true;
    }
  }
  return false;
}

interface ReflectionMessageModalProps {
  isOpen: boolean;
  isAudioBlocked?: boolean;
  onNext: () => void;
}

export function ReflectionMessageModal({
  isOpen,
  isAudioBlocked = false,
  onNext,
}: ReflectionMessageModalProps) {
  const [visible, setVisible] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [audioStatus, setAudioStatus] = useState<ReflectionAudioStatus>('idle');
  const [isAdvancing, setIsAdvancing] = useState(false);

  const playerRef = useRef<ReflectionAmbientPlayerHandle | null>(null);
  const blockedRef = useRef(false);
  const isMutedRef = useRef(false);
  const advancingRef = useRef(false);

  isMutedRef.current = isMuted;

  const computeAudioBlocked = useCallback((): boolean => {
    return Boolean(isAudioBlocked) || isAnyDomMediaPlaying() || isTypingInField();
  }, [isAudioBlocked]);

  blockedRef.current = computeAudioBlocked();

  // Soft fade-in when opened
  useEffect(() => {
    if (!isOpen) {
      setVisible(false);
      setIsAdvancing(false);
      advancingRef.current = false;
      return;
    }
    setIsMuted(false);
    isMutedRef.current = false;
    setAudioStatus('idle');
    const frame = window.requestAnimationFrame(() => {
      setVisible(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  // Create Web Audio ambient player while open; never autoplay before first user tap
  useEffect(() => {
    if (!isOpen) {
      playerRef.current?.stopImmediate();
      playerRef.current = null;
      return;
    }

    try {
      const player = createReflectionAmbientPlayer({
        isBlocked: () =>
          advancingRef.current || isMutedRef.current || computeAudioBlocked(),
        onStatusChange: (status) => setAudioStatus(status),
      });
      playerRef.current = player;

      return () => {
        player.stopImmediate();
        if (playerRef.current === player) {
          playerRef.current = null;
        }
      };
    } catch {
      setAudioStatus('unavailable');
      return undefined;
    }
  }, [isOpen, computeAudioBlocked]);

  // Immediately silence audio if a call, game, video, or typing starts
  useEffect(() => {
    if (!isOpen) return;

    const enforceAudioGuard = () => {
      if (computeAudioBlocked()) {
        playerRef.current?.stopImmediate();
        playerRef.current = null;
        setAudioStatus('idle');
      }
    };

    enforceAudioGuard();
    document.addEventListener('focusin', enforceAudioGuard, true);
    document.addEventListener('play', enforceAudioGuard, true);
    return () => {
      document.removeEventListener('focusin', enforceAudioGuard, true);
      document.removeEventListener('play', enforceAudioGuard, true);
    };
  }, [isOpen, computeAudioBlocked]);

  const handleFirstInteraction = useCallback(() => {
    if (!isOpen || advancingRef.current || isMutedRef.current) return;
    if (computeAudioBlocked()) return;
    if (audioStatus === 'playing' || audioStatus === 'unavailable') return;
    try {
      void playerRef.current?.startFromGesture();
    } catch {
      // Keep text UI unaffected if audio fails
    }
  }, [isOpen, audioStatus, computeAudioBlocked]);

  const handleToggleMute = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (advancingRef.current) return;

      try {
        if (!isMuted && audioStatus === 'idle') {
          if (!computeAudioBlocked()) {
            void playerRef.current?.startFromGesture();
          }
          return;
        }

        const nextMuted = !isMuted;
        setIsMuted(nextMuted);
        isMutedRef.current = nextMuted;
        playerRef.current?.setMuted(nextMuted);
        if (!nextMuted && !computeAudioBlocked()) {
          void playerRef.current?.startFromGesture();
        }
      } catch {
        // Keep text UI unaffected if audio fails
      }
    },
    [isMuted, audioStatus, computeAudioBlocked]
  );

  const handleNextTap = useCallback(
    async (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (advancingRef.current) return;
      advancingRef.current = true;
      setIsAdvancing(true);

      try {
        if (playerRef.current) {
          await Promise.race([
            playerRef.current.fadeOutAndStop(260),
            new Promise<void>((resolve) => window.setTimeout(resolve, 340)),
          ]);
          playerRef.current = null;
        }
      } catch {
        try {
          playerRef.current?.stopImmediate();
        } catch {
          // Ignore cleanup errors
        }
        playerRef.current = null;
      }

      markReflectionSeenToday();
      onNext();
    },
    [onNext]
  );

  if (!isOpen) return null;

  const showSoundOnIcon = audioStatus === 'playing' && !isMuted;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="temple-reflection-title"
      onPointerDown={handleFirstInteraction}
      onTouchStart={handleFirstInteraction}
      className={`fixed inset-0 z-[95] overflow-y-auto bg-[#040406]/95 backdrop-blur-md transition-opacity duration-500 ease-out pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] flex items-center justify-center ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* Subtle warm radial gold atmosphere */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_50%_18%,_rgba(230,169,60,0.14)_0%,_rgba(12,11,16,0.6)_48%,_transparent_80%)]"
      />

      <div className="studio-glass animate-studio-rise relative my-auto w-full max-w-xl overflow-hidden rounded-[24px] border border-[#E6A93C]/35 bg-[#07070B]/95 shadow-[0_32px_90px_rgba(0,0,0,0.9),0_0_56px_rgba(230,169,60,0.12)]">
        {/* Top Specular Gold Hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#F5C563] to-transparent"
        />

        {/* Top Bar with subtle label & small mute/unmute speaker button */}
        <div className="flex items-center justify-between gap-3 px-5 pt-5 sm:px-8 sm:pt-6">
          <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.2em] text-[#F5C563]/90">
            <Sparkles className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
            <span>Temple Cinema</span>
          </div>

          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={showSoundOnIcon ? 'Mute background music' : 'Unmute background music'}
            title={showSoundOnIcon ? 'Mute music' : 'Play calm music'}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full border border-white/[0.12] bg-[#0D0D13]/90 text-[#D4D4D8] hover:border-[#E6A93C]/60 hover:text-[#F5C563] transition-colors cursor-pointer"
          >
            {showSoundOnIcon ? (
              <Volume2 className="h-4 w-4 text-[#F5C563]" aria-hidden="true" />
            ) : (
              <VolumeX className="h-4 w-4 text-[#A1A1AA]" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Editorial Reflection Content */}
        <div className="px-5 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8 space-y-6">
          <header className="space-y-2 border-b border-white/[0.08] pb-4">
            <h1
              id="temple-reflection-title"
              className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#F5C563]"
            >
              A Message from Temple
            </h1>
          </header>

          <div className="space-y-4 text-[15px] sm:text-base leading-relaxed text-[#F4F4F5] font-normal">
            <p>When you love someone, you have to let them go.</p>
            <p>
              December 18 was a big lesson for me. I invested my time in the wrong things and the
              wrong people, and I have to live with that.
            </p>
            <p className="text-[#F5C563] font-medium">
              Yourself matters. Invest in yourself. Choose yourself. Be your dream.
            </p>
            <p>You can&apos;t get those times back, but you can control the present.</p>
          </div>

          <div className="pt-4 border-t border-white/[0.08] flex items-center justify-end">
            <button
              type="button"
              disabled={isAdvancing}
              onClick={(e) => void handleNextTap(e)}
              className="studio-btn-gold min-h-[48px] w-full sm:w-auto min-w-[150px] inline-flex items-center justify-center gap-2 rounded-xl px-7 py-3 text-sm font-bold text-[#050507] cursor-pointer active:scale-[0.98] disabled:opacity-75"
            >
              <span>Next</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
