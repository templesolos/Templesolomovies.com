import { useEffect, useMemo, useRef, useState } from 'react';
import { PartyPopper, Sparkles, X } from 'lucide-react';

export const CELEBRATION_DURATION_MS = 20_000;
const CELEBRATION_FADE_MS = 500;

const LIGHT_COLORS = [
  { core: '#FEF08A', glow: 'rgba(250, 204, 21, 0.92)' }, // Champagne Gold
  { core: '#FCA5A5', glow: 'rgba(239, 68, 68, 0.9)' },   // Festive Crimson
  { core: '#6EE7B7', glow: 'rgba(16, 185, 129, 0.9)' },  // Holly Emerald
  { core: '#7DD3FC', glow: 'rgba(56, 189, 248, 0.9)' },  // Winter Cyan
  { core: '#FDE68A', glow: 'rgba(245, 158, 11, 0.92)' }, // Warm Amber
];

const HORIZONTAL_BULB_COUNT = 22;
const VERTICAL_BULB_COUNT = 16;

interface SparkleParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  shape: 'circle' | 'rect';
  rotation: number;
  spin: number;
}

function CelebrationConfettiCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const palette = ['#F5C563', '#FEF08A', '#EF4444', '#10B981', '#38BDF8', '#FAFAFA'];
    const particles: SparkleParticle[] = [];

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 720;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const w0 = window.innerWidth || 1280;
    const h0 = window.innerHeight || 720;
    const initialCount = 46;
    for (let i = 0; i < initialCount; i += 1) {
      const fromSide = i % 3 === 0 ? 'left' : i % 3 === 1 ? 'right' : 'top';
      particles.push({
        x:
          fromSide === 'left'
            ? Math.random() * (w0 * 0.14)
            : fromSide === 'right'
              ? w0 - Math.random() * (w0 * 0.14)
              : Math.random() * w0,
        y: Math.random() * h0,
        vx:
          fromSide === 'left'
            ? 0.25 + Math.random() * 0.65
            : fromSide === 'right'
              ? -(0.25 + Math.random() * 0.65)
              : (Math.random() - 0.5) * 0.7,
        vy: 0.55 + Math.random() * 1.15,
        size: 3 + Math.random() * 4.2,
        color: palette[i % palette.length],
        alpha: 0.45 + Math.random() * 0.5,
        shape: i % 2 === 0 ? 'rect' : 'circle',
        rotation: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.08,
      });
    }

    let rafId: number | null = null;
    const tick = () => {
      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 720;
      ctx.clearRect(0, 0, w, h);

      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.spin;

        if (p.y > h + 16) {
          p.y = -12;
          p.x = Math.random() * w;
        }
        if (p.x < -16) p.x = w + 12;
        if (p.x > w + 16) p.x = -12;

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;

        if (p.shape === 'rect') {
          ctx.fillRect(-p.size * 0.6, -p.size * 0.35, p.size * 1.2, p.size * 0.7);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.48, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.removeEventListener('resize', resize);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 h-full w-full"
    />
  );
}

export interface CelebrationWishesOverlayProps {
  isOpen: boolean;
  monthName: string;
  isDecember: boolean;
  recipientName?: string;
  durationMs?: number;
  onComplete: () => void;
}

export function CelebrationWishesOverlay({
  isOpen,
  monthName,
  isDecember,
  recipientName,
  durationMs = CELEBRATION_DURATION_MS,
  onComplete,
}: CelebrationWishesOverlayProps) {
  const [fadingOut, setFadingOut] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(Math.ceil(durationMs / 1000));
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const cleanName = useMemo(() => {
    const trimmed = (recipientName || '').trim();
    if (!trimmed || /^viewer\d+$/i.test(trimmed)) return '';
    return trimmed;
  }, [recipientName]);

  const horizontalBulbs = useMemo(
    () =>
      Array.from({ length: HORIZONTAL_BULB_COUNT }, (_, idx) => ({
        idx,
        color: LIGHT_COLORS[idx % LIGHT_COLORS.length],
        isAlt: idx % 2 === 1,
        delayMs: (idx % 5) * 140,
      })),
    []
  );

  const verticalBulbs = useMemo(
    () =>
      Array.from({ length: VERTICAL_BULB_COUNT }, (_, idx) => ({
        idx,
        color: LIGHT_COLORS[(idx + 2) % LIGHT_COLORS.length],
        isAlt: idx % 2 === 0,
        delayMs: (idx % 5) * 160,
      })),
    []
  );

  useEffect(() => {
    if (!isOpen) {
      setFadingOut(false);
      return;
    }

    const totalSec = Math.max(1, Math.ceil(durationMs / 1000));
    setFadingOut(false);
    setSecondsLeft(totalSec);

    const startedAt = Date.now();
    const tickInterval = window.setInterval(() => {
      const remainingMs = Math.max(0, durationMs - (Date.now() - startedAt));
      setSecondsLeft(Math.ceil(remainingMs / 1000));
    }, 250);

    const fadeTimer = window.setTimeout(
      () => setFadingOut(true),
      Math.max(0, durationMs - CELEBRATION_FADE_MS)
    );
    const doneTimer = window.setTimeout(() => {
      onCompleteRef.current();
    }, durationMs);

    return () => {
      window.clearInterval(tickInterval);
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [isOpen, durationMs]);

  if (!isOpen) return null;

  const heading = isDecember
    ? 'Merry Celebration & Festive Wishes!'
    : `Happy ${monthName} Celebration!`;
  const subline = cleanName
    ? `Cheers, ${cleanName}! Wishing you joy, warmth, breakthroughs, and unforgettable cinema moments.`
    : 'Wishing you joy, warmth, breakthroughs, and unforgettable cinema moments.';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Celebration wishes and festive screen lights"
      className={`pointer-events-none fixed inset-0 z-[92] overflow-hidden transition-opacity duration-500 ease-out ${
        fadingOut ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* Glowing Festive Edge Halo Around All 4 Borders */}
      <div
        aria-hidden="true"
        className="animate-celebration-edge-pulse pointer-events-none fixed inset-0"
        style={{
          boxShadow:
            'inset 0 0 36px 4px rgba(245, 197, 99, 0.42), inset 0 0 72px 8px rgba(239, 68, 68, 0.18), inset 0 0 96px 10px rgba(16, 185, 129, 0.14)',
        }}
      />

      {/* Perimeter Confetti & Sparkles */}
      <CelebrationConfettiCanvas />

      {/* Top Edge String Lights */}
      <div
        aria-hidden="true"
        className="fixed inset-x-0 top-0 flex items-center justify-between px-2 pt-[max(4px,env(safe-area-inset-top))]"
      >
        <div className="pointer-events-none absolute inset-x-0 top-[max(9px,calc(env(safe-area-inset-top)+5px))] h-px bg-gradient-to-r from-[#F5C563]/35 via-white/30 to-[#F5C563]/35" />
        {horizontalBulbs.map((b) => (
          <span
            key={`t-${b.idx}`}
            style={{
              backgroundColor: b.color.core,
              boxShadow: `0 0 10px 3px ${b.color.glow}, 0 0 22px 6px ${b.color.glow}`,
              animationDelay: `${b.delayMs}ms`,
            }}
            className={`relative h-2.5 w-2.5 sm:h-3 sm:w-3 rounded-full shrink-0 ${
              b.isAlt ? 'animate-celebration-bulb-b' : 'animate-celebration-bulb-a'
            }`}
          />
        ))}
      </div>

      {/* Bottom Edge String Lights */}
      <div
        aria-hidden="true"
        className="fixed inset-x-0 bottom-0 flex items-center justify-between px-2 pb-[max(4px,env(safe-area-inset-bottom))]"
      >
        <div className="pointer-events-none absolute inset-x-0 bottom-[max(9px,calc(env(safe-area-inset-bottom)+5px))] h-px bg-gradient-to-r from-[#F5C563]/35 via-white/30 to-[#F5C563]/35" />
        {horizontalBulbs.map((b) => (
          <span
            key={`b-${b.idx}`}
            style={{
              backgroundColor: b.color.core,
              boxShadow: `0 0 10px 3px ${b.color.glow}, 0 0 22px 6px ${b.color.glow}`,
              animationDelay: `${b.delayMs}ms`,
            }}
            className={`relative h-2.5 w-2.5 sm:h-3 sm:w-3 rounded-full shrink-0 ${
              b.isAlt ? 'animate-celebration-bulb-a' : 'animate-celebration-bulb-b'
            }`}
          />
        ))}
      </div>

      {/* Left Edge String Lights */}
      <div
        aria-hidden="true"
        className="fixed inset-y-6 left-0 flex flex-col items-center justify-between pl-[max(3px,env(safe-area-inset-left))]"
      >
        <div className="pointer-events-none absolute inset-y-0 left-[max(8px,calc(env(safe-area-inset-left)+5px))] w-px bg-gradient-to-b from-[#F5C563]/35 via-white/30 to-[#F5C563]/35" />
        {verticalBulbs.map((b) => (
          <span
            key={`l-${b.idx}`}
            style={{
              backgroundColor: b.color.core,
              boxShadow: `0 0 10px 3px ${b.color.glow}, 0 0 20px 5px ${b.color.glow}`,
              animationDelay: `${b.delayMs}ms`,
            }}
            className={`relative h-2.5 w-2.5 sm:h-3 sm:w-3 rounded-full shrink-0 ${
              b.isAlt ? 'animate-celebration-bulb-a' : 'animate-celebration-bulb-b'
            }`}
          />
        ))}
      </div>

      {/* Right Edge String Lights */}
      <div
        aria-hidden="true"
        className="fixed inset-y-6 right-0 flex flex-col items-center justify-between pr-[max(3px,env(safe-area-inset-right))]"
      >
        <div className="pointer-events-none absolute inset-y-0 right-[max(8px,calc(env(safe-area-inset-right)+5px))] w-px bg-gradient-to-b from-[#F5C563]/35 via-white/30 to-[#F5C563]/35" />
        {verticalBulbs.map((b) => (
          <span
            key={`r-${b.idx}`}
            style={{
              backgroundColor: b.color.core,
              boxShadow: `0 0 10px 3px ${b.color.glow}, 0 0 20px 5px ${b.color.glow}`,
              animationDelay: `${b.delayMs}ms`,
            }}
            className={`relative h-2.5 w-2.5 sm:h-3 sm:w-3 rounded-full shrink-0 ${
              b.isAlt ? 'animate-celebration-bulb-b' : 'animate-celebration-bulb-a'
            }`}
          />
        ))}
      </div>

      {/* Merry Celebration Wishes Banner (Top-Center, Non-Blocking) */}
      <div className="fixed inset-x-0 top-[max(1.5rem,calc(env(safe-area-inset-top)+1.5rem))] flex justify-center px-5">
        <div className="pointer-events-auto studio-glass animate-studio-rise relative w-full max-w-md overflow-hidden rounded-2xl border border-[#F5C563]/55 bg-[#07070B]/92 px-4 py-3.5 shadow-[0_20px_60px_rgba(0,0,0,0.85),0_0_40px_rgba(245,197,99,0.22)]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#EF4444] via-[#F5C563] to-[#10B981]"
          />

          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#F5C563]/45 bg-gradient-to-br from-[#F5C563]/25 via-[#EF4444]/15 to-[#10B981]/20 text-[#F5C563]">
              <PartyPopper className="h-5 w-5" aria-hidden="true" />
            </div>

            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[#F5C563] shrink-0" aria-hidden="true" />
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#F5C563]">
                  Celebration Mode · {secondsLeft}s
                </p>
              </div>
              <h2 className="font-display text-sm sm:text-base font-extrabold text-[#FAFAFA] leading-snug">
                {heading}
              </h2>
              <p className="text-xs leading-relaxed text-[#D4D4D8]">{subline}</p>
            </div>

            <button
              type="button"
              onClick={() => onCompleteRef.current()}
              aria-label="Dismiss celebration wishes"
              className="min-h-[36px] min-w-[36px] -mr-1 -mt-1 inline-flex items-center justify-center rounded-lg border border-white/[0.1] bg-[#121218]/90 text-[#A1A1AA] hover:border-[#F5C563]/60 hover:text-[#FAFAFA] cursor-pointer shrink-0 transition-colors"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* 20-second shrinking progress bar */}
          <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-white/[0.1]">
            <div
              style={{ animationDuration: `${durationMs}ms` }}
              className="animate-celebration-drain h-full w-full bg-gradient-to-r from-[#EF4444] via-[#F5C563] to-[#10B981]"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
