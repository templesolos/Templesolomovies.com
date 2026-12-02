import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Music, Share2, VolumeX, X } from 'lucide-react';
import solsticeCrestArt from '../assets/images/december_solstice_crest_1796253680111.jpg';
import {
  startMerryChristmasLoop,
  type MerryChristmasPlayerHandle,
} from '../utils/merryChristmasAudio';

const NEW_MONTH_SEEN_PREFIX = 'tsm_new_month_wish_seen_v1_';

export interface NewMonthEdition {
  monthKey: string;
  monthIndex: number;
  monthName: string;
  year: number;
  dayOfMonth: number;
  daysInMonth: number;
  isDecember: boolean;
}

export function getNewMonthEdition(now = new Date()): NewMonthEdition {
  const year = now.getFullYear();
  const monthIndex = now.getMonth();
  const monthNumber = monthIndex + 1;
  const monthKey = `${year}-${String(monthNumber).padStart(2, '0')}`;
  const monthName = now.toLocaleString('en-US', { month: 'long' });
  const dayOfMonth = now.getDate();
  const daysInMonth = new Date(year, monthNumber, 0).getDate();
  return {
    monthKey,
    monthIndex,
    monthName,
    year,
    dayOfMonth,
    daysInMonth,
    isDecember: monthIndex === 11,
  };
}

export function hasSeenNewMonthGreeting(monthKey: string): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(`${NEW_MONTH_SEEN_PREFIX}${monthKey}`) === '1';
  } catch {
    return false;
  }
}

export function markNewMonthGreetingSeen(monthKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${NEW_MONTH_SEEN_PREFIX}${monthKey}`, '1');
  } catch {
    // Ignore storage restriction
  }
}

interface WishPillar {
  id: 'breakthroughs' | 'prosperity' | 'legacy';
  indexLabel: string;
  title: string;
  blessing: string;
  closingNote: string;
}

function getWishPillars(monthName: string, isDecember: boolean): WishPillar[] {
  if (isDecember) {
    return [
      {
        id: 'breakthroughs',
        indexLabel: '01',
        title: 'Breakthroughs & Precision',
        blessing:
          'May this December crown every quiet hour of your discipline with decisive breakthroughs, bold launches, and uncommon clarity in every move you make.',
        closingNote:
          'What took months of patience is poised to arrive with speed and excellence.',
      },
      {
        id: 'prosperity',
        indexLabel: '02',
        title: 'Abundance & Prosperity',
        blessing:
          'May every table you sit at multiply in value, every partnership honor your craft, and every opportunity waiting in the wings open right on time.',
        closingNote:
          'From Lagos to London and everywhere you stream, may December overflow with favor.',
      },
      {
        id: 'legacy',
        indexLabel: '03',
        title: 'Peace, Joy & Legacy',
        blessing:
          'May you close out the year surrounded by sound health, deeply aligned people, and momentum strong enough to define the chapter ahead.',
        closingNote:
          'Finish extraordinary. Step forward into greatness.',
      },
    ];
  }

  return [
    {
      id: 'breakthroughs',
      indexLabel: '01',
      title: 'Breakthroughs & Precision',
      blessing: `May ${monthName} reward every quiet hour of your discipline with decisive breakthroughs, clear vision, and standout execution.`,
      closingNote: 'Step into the new month with clarity and conviction.',
    },
    {
      id: 'prosperity',
      indexLabel: '02',
      title: 'Abundance & Prosperity',
      blessing: `May every room you enter in ${monthName} multiply in value, honor your craft, and unlock timely prosperity.`,
      closingNote: 'Wishing every creator and member an abundant month ahead.',
    },
    {
      id: 'legacy',
      indexLabel: '03',
      title: 'Peace, Joy & Legacy',
      blessing: `May ${monthName} bring lasting peace, sound health, and unshakable momentum for everything you are building next.`,
      closingNote: 'Welcome to a legendary new chapter.',
    },
  ];
}

function playHarmonicSolsticeChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 987.77, 1174.66]; // Cmaj9 harmonic shimmer
    const start = ctx.currentTime;

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const noteStart = start + idx * 0.065;
      osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, noteStart);
      gain.gain.setValueAtTime(0.0001, noteStart);
      gain.gain.exponentialRampToValueAtTime(0.055 / (1 + idx * 0.2), noteStart + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + 0.72);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(noteStart);
      osc.stop(noteStart + 0.76);
    });

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1400);
  } catch {
    // Ignore browser audio block
  }
}

interface OrbitalMote {
  angle: number;
  radiusRatio: number;
  speed: number;
  size: number;
  alpha: number;
}

function AstrolabeHorizonCanvas({ pointerOffset }: { pointerOffset: { x: number; y: number } }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef(pointerOffset);
  pointerRef.current = pointerOffset;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const motes: OrbitalMote[] = Array.from({ length: 34 }, (_, idx) => ({
      angle: (idx / 34) * Math.PI * 2,
      radiusRatio: 0.22 + ((idx * 17) % 100) / 145,
      speed: (idx % 2 === 0 ? 1 : -1) * (0.08 + ((idx * 13) % 19) * 0.008),
      size: 0.8 + (idx % 3) * 0.55,
      alpha: 0.22 + (idx % 5) * 0.11,
    }));

    let rafId: number | null = null;
    const startTime = performance.now();

    const drawFrame = (now: number) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = canvas.clientWidth || 640;
      const height = canvas.clientHeight || 280;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const elapsed = (now - startTime) / 1000;
      const cx = width * 0.5 + pointerRef.current.x * 12;
      const cy = height * 0.22 + pointerRef.current.y * 8;
      const maxRadius = Math.max(width, height) * 0.52;

      // Precision golden celestial astrolabe arcs
      const rings = [0.42, 0.62, 0.84];
      rings.forEach((ratio, idx) => {
        ctx.beginPath();
        ctx.strokeStyle =
          idx === 1 ? 'rgba(245, 197, 99, 0.2)' : 'rgba(230, 169, 60, 0.11)';
        ctx.lineWidth = idx === 1 ? 1.15 : 0.85;
        ctx.arc(cx, cy, maxRadius * ratio, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Subtle drifting orbital motes
      for (const mote of motes) {
        const theta = mote.angle + (prefersReduced ? 0 : elapsed * mote.speed);
        const rx = maxRadius * mote.radiusRatio;
        const ry = rx * 0.56;
        const mx = cx + Math.cos(theta) * rx;
        const my = cy + Math.sin(theta) * ry;
        if (mx < -10 || mx > width + 10 || my < -10 || my > height + 10) continue;

        ctx.beginPath();
        ctx.fillStyle = `rgba(245, 197, 99, ${mote.alpha})`;
        ctx.arc(mx, my, mote.size, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    };

    if (prefersReduced) {
      drawFrame(startTime);
      return;
    }

    const tick = (now: number) => {
      drawFrame(now);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}

interface NewMonthDecemberModalProps {
  isOpen: boolean;
  recipientName?: string;
  onClose: () => void;
  onNotify?: (message: string) => void;
}

export function NewMonthDecemberModal({
  isOpen,
  recipientName,
  onClose,
  onNotify,
}: NewMonthDecemberModalProps) {
  const edition = useMemo(() => getNewMonthEdition(), []);
  const pillars = useMemo(
    () => getWishPillars(edition.monthName, edition.isDecember),
    [edition.isDecember, edition.monthName]
  );

  const [activePillarIndex, setActivePillarIndex] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [musicCancelled, setMusicCancelled] = useState(false);
  const [audioState, setAudioState] = useState<'playing' | 'awaiting-gesture' | 'stopped'>('stopped');
  const [copiedShare, setCopiedShare] = useState(false);
  const [pointerOffset, setPointerOffset] = useState({ x: 0, y: 0 });
  const playerRef = useRef<MerryChristmasPlayerHandle | null>(null);

  const normalizedName = useMemo(() => {
    const trimmed = (recipientName || '').trim();
    if (!trimmed || /^viewer\d+$/i.test(trimmed)) return '';
    return trimmed;
  }, [recipientName]);

  // Reset cancellation whenever the greeting opens fresh
  useEffect(() => {
    if (isOpen) {
      setMusicCancelled(false);
    }
  }, [isOpen]);

  // Auto-play "We Wish You a Merry Christmas & Happy New Year" while open until cancelled
  useEffect(() => {
    if (!isOpen || musicCancelled) {
      playerRef.current?.stop();
      playerRef.current = null;
      setAudioState('stopped');
      return;
    }

    const player = startMerryChristmasLoop((nextState) => {
      setAudioState(nextState);
    });
    playerRef.current = player;

    return () => {
      player.stop();
      if (playerRef.current === player) {
        playerRef.current = null;
      }
    };
  }, [isOpen, musicCancelled]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        playerRef.current?.stop();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleCancelOrResumeSong = useCallback(async () => {
    if (!musicCancelled && audioState === 'awaiting-gesture' && playerRef.current) {
      await playerRef.current.unlockAndResume();
      return;
    }
    setMusicCancelled((prev) => !prev);
  }, [audioState, musicCancelled]);

  const handleCloseWithStop = useCallback(() => {
    playerRef.current?.stop();
    onClose();
  }, [onClose]);

  const handleEnterApp = useCallback(() => {
    if (!musicCancelled) {
      playHarmonicSolsticeChime();
    }
    playerRef.current?.stop();
    onClose();
    onNotify?.(
      edition.isDecember
        ? 'Happy New Month — wishing you an extraordinary, prosperous December!'
        : `Happy New Month — wishing you an extraordinary ${edition.monthName}!`
    );
  }, [edition.isDecember, edition.monthName, musicCancelled, onClose, onNotify]);

  const handleShareWishes = useCallback(async () => {
    if (!musicCancelled) {
      playHarmonicSolsticeChime();
    }
    const shareTitle = edition.isDecember
      ? 'Happy New Month & Prosperous December'
      : `Happy New Month — ${edition.monthName} ${edition.year}`;
    const shareText = edition.isDecember
      ? 'Happy New Month & Welcome to a Prosperous December! May this final chapter of the year crown your hard work with breakthroughs, abundance, peace, and unstoppable momentum. — Sent from Temple Cinema'
      : `Happy New Month & Welcome to ${edition.monthName} ${edition.year}! May this month crown your craft with breakthroughs, abundance, and peace. — Sent from Temple Cinema`;
    const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          url: shareUrl,
        });
        onNotify?.('December wishes shared!');
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
      }
    }

    try {
      await navigator.clipboard.writeText(`${shareText} ${shareUrl}`.trim());
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2200);
      onNotify?.('December wishes copied — ready to share with friends!');
    } catch {
      onNotify?.('Happy New Month & Prosperous December!');
    }
  }, [edition.isDecember, edition.monthName, edition.year, musicCancelled, onNotify]);

  if (!isOpen) return null;

  const activePillar = pillars[activePillarIndex] || pillars[0];
  const dayStr = String(edition.dayOfMonth).padStart(2, '0');
  const daysTotalStr = String(edition.daysInMonth).padStart(2, '0');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-month-heading"
      onClick={handleCloseWithStop}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-[#030305]/85 backdrop-blur-md p-3 sm:p-5 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const x = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
          const y = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
          setPointerOffset({ x, y });
        }}
        onPointerLeave={() => setPointerOffset({ x: 0, y: 0 })}
        className="studio-glass animate-studio-rise relative w-full max-w-3xl overflow-hidden rounded-[24px] border border-[#E6A93C]/35 bg-[#060609] shadow-[0_32px_90px_rgba(0,0,0,0.85),0_0_60px_rgba(230,169,60,0.12)] my-auto"
      >
        {/* Top Specular Gold Hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-30 h-[2px] bg-gradient-to-r from-transparent via-[#F5C563] to-transparent"
        />

        {/* Top-Right Controls: Christmas Song Control + Close */}
        <div className="absolute right-3.5 top-3.5 z-30 flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCancelOrResumeSong()}
            aria-label={
              musicCancelled
                ? 'Play We Wish You a Merry Christmas song'
                : audioState === 'awaiting-gesture'
                  ? 'Tap to play We Wish You a Merry Christmas song'
                  : 'Stop holiday song'
            }
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-white/[0.14] bg-[#050507]/82 backdrop-blur-md px-3.5 py-2 text-[11px] font-semibold text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#F5C563] transition-colors cursor-pointer"
          >
            {musicCancelled ? (
              <>
                <VolumeX className="h-4 w-4 text-[#71717A] shrink-0" aria-hidden="true" />
                <span>Play Song</span>
              </>
            ) : audioState === 'awaiting-gesture' ? (
              <>
                <Music className="h-4 w-4 text-[#F5C563] shrink-0" aria-hidden="true" />
                <span>Tap for Holiday Song</span>
              </>
            ) : (
              <>
                <Music className="h-4 w-4 text-[#F5C563] shrink-0" aria-hidden="true" />
                <span>Stop Song</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleCloseWithStop}
            aria-label="Close New Month greeting"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.14] bg-[#050507]/75 backdrop-blur-md text-[#FAFAFA] hover:border-[#E6A93C] hover:text-[#F5C563] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 16:9 Architectural Hero Stage */}
        <div className="relative aspect-[16/9] sm:aspect-[21/10] w-full overflow-hidden bg-[#050507]">
          {imageFailed ? (
            <div
              aria-hidden="true"
              className="h-full w-full bg-[radial-gradient(ellipse_at_50%_20%,_rgba(230,169,60,0.24)_0%,_rgba(16,14,22,0.92)_58%,_#050507_100%)]"
            />
          ) : (
            <img
              src={solsticeCrestArt}
              alt="Temple Cinema December solstice crest"
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(true)}
              style={{
                transform: `scale(1.04) translate3d(${pointerOffset.x * -5}px, ${pointerOffset.y * -4}px, 0)`,
              }}
              className="h-full w-full object-cover object-center transition-transform duration-300 ease-out opacity-85"
            />
          )}

          {/* Orbital Celestial Canvas Overlay */}
          <AstrolabeHorizonCanvas pointerOffset={pointerOffset} />

          {/* Multi-Stop Editorial Scrim */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#060609] via-[#060609]/60 to-[#060609]/35"
          />

          {/* Headline Composition */}
          <div className="absolute inset-x-5 bottom-4 sm:inset-x-8 sm:bottom-6 z-20 space-y-2">
            <p className="font-mono text-[11px] sm:text-xs tracking-[0.18em] uppercase text-[#F5C563] tabular-nums">
              {edition.monthName} {edition.year} · Day {dayStr} of {daysTotalStr} · Temple Cinema
            </p>
            <h2
              id="new-month-heading"
              className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-[#FAFAFA] leading-[1.08] max-w-2xl text-balance"
            >
              {edition.isDecember
                ? 'Happy New Month & A Prosperous December'
                : `Happy New Month — A Prosperous ${edition.monthName}`}
            </h2>
            <p className="text-xs sm:text-sm text-[#D4D4D8] max-w-xl">
              {normalizedName
                ? `Honoring you, ${normalizedName} — and every creator, visionary, and member opening Temple Cinema today.`
                : 'To every creator, dreamer, and member stepping into this new chapter with Temple Cinema.'}
            </p>
          </div>
        </div>

        {/* Interactive Blessing Pillars & Actions */}
        <div className="px-5 py-5 sm:px-8 sm:py-6 space-y-5 bg-[#060609]">
          {/* Segmented Pillar Switcher */}
          <div
            role="tablist"
            aria-label="New month blessings"
            className="grid grid-cols-1 sm:grid-cols-3 gap-2 border-b border-white/[0.08] pb-4"
          >
            {pillars.map((pillar, idx) => {
              const selected = idx === activePillarIndex;
              return (
                <button
                  key={pillar.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActivePillarIndex(idx)}
                  className={`min-h-[46px] flex items-center gap-2.5 rounded-xl px-3.5 py-2 text-left transition-all cursor-pointer border whitespace-nowrap ${
                    selected
                      ? 'border-[#E6A93C]/65 bg-[#E6A93C]/12 text-[#FAFAFA] shadow-[0_6px_20px_rgba(230,169,60,0.12)]'
                      : 'border-white/[0.07] bg-[#0B0B10] text-[#A1A1AA] hover:border-white/[0.18] hover:text-[#FAFAFA]'
                  }`}
                >
                  <span
                    className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                      selected ? 'text-[#F5C563]' : 'text-[#71717A]'
                    }`}
                  >
                    {pillar.indexLabel}.
                  </span>
                  <span className="text-xs font-semibold truncate">{pillar.title}</span>
                </button>
              );
            })}
          </div>

          {/* Active Pillar Verse */}
          <div key={activePillar.id} className="animate-studio-rise space-y-2.5 min-h-[84px]">
            <p className="text-sm sm:text-base leading-relaxed text-[#F4F4F5] font-medium max-w-2xl">
              “{activePillar.blessing}”
            </p>
            <p className="text-xs text-[#F5C563]/90 font-medium tracking-wide">
              {activePillar.closingNote}
            </p>
          </div>

          {/* Footer Action Row */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-white/[0.08]">
            <div className="flex items-center justify-between sm:justify-start gap-3">
              <button
                type="button"
                onClick={() => void handleShareWishes()}
                className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#0E0E14] px-4 py-2 text-xs font-semibold text-[#E4E4E7] hover:border-[#E6A93C]/60 hover:text-[#F5C563] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedShare ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                    <span className="text-emerald-300">Wishes Copied</span>
                  </>
                ) : (
                  <>
                    <Share2 className="h-4 w-4 text-[#F5C563]" aria-hidden="true" />
                    <span>Share December Wishes</span>
                  </>
                )}
              </button>

              <span className="font-mono text-[11px] text-[#71717A] whitespace-nowrap">
                {edition.monthName} Edition · {edition.year}
              </span>
            </div>

            <button
              type="button"
              onClick={handleEnterApp}
              className="studio-btn-gold min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl px-6 py-2.5 text-sm font-bold whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98]"
            >
              <span>
                {edition.isDecember ? 'Enter Prosperous December' : `Enter ${edition.monthName}`}
              </span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
