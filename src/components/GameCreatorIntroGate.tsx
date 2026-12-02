import { useEffect, useState } from 'react';
import { ArrowRight, Crown, Gamepad2, Sparkles } from 'lucide-react';

interface GameCreatorIntroGateProps {
  gameTitle: string;
  eyebrow?: string;
  artworkSrc?: string;
  onEnter: () => void;
  durationMs?: number;
}

export function GameCreatorIntroGate({
  gameTitle,
  eyebrow = 'TEMPLE CINEMA ARCADE SIGNATURE',
  artworkSrc,
  onEnter,
  durationMs = 2600,
}: GameCreatorIntroGateProps) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const pct = Math.min(100, (elapsed / durationMs) * 100);
      setProgress(pct);
      if (elapsed >= durationMs) {
        onEnter();
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [durationMs, onEnter]);

  return (
    <div
      role="region"
      aria-label={`Game intro: ${gameTitle}`}
      className="relative overflow-hidden rounded-3xl border border-[#E6A93C]/40 bg-[#050507] p-6 sm:p-10 shadow-[0_28px_80px_rgba(0,0,0,0.85)]"
    >
      {/* Ambient Obsidian Gold Rim Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-56 w-[460px] -translate-x-1/2 rounded-full bg-[#E6A93C]/15 blur-[85px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#F5C563] to-transparent"
      />

      <div className="relative z-10 mx-auto max-w-2xl text-center space-y-6">
        <div className="inline-flex items-center gap-2 rounded-lg border border-[#E6A93C]/35 bg-[#E6A93C]/10 px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.2em] text-[#F5C563]">
          <Crown className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
          <span>{eyebrow}</span>
        </div>

        {artworkSrc && (
          <div className="mx-auto max-w-md overflow-hidden rounded-2xl border border-white/[0.12] aspect-[16/9] shadow-[0_18px_45px_rgba(0,0,0,0.7)]">
            <img
              src={artworkSrc}
              alt={gameTitle}
              className="h-full w-full object-cover"
              loading="eager"
              decoding="async"
            />
          </div>
        )}

        <div className="space-y-3">
          <div className="inline-flex items-center justify-center gap-2 text-xs font-mono uppercase tracking-[0.18em] text-[#A1A1AA]">
            <Gamepad2 className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
            <span>Initializing {gameTitle}</span>
          </div>

          <div className="rounded-2xl border border-[#E6A93C]/45 bg-gradient-to-b from-[#13110D] via-[#0B0B10] to-[#07070A] px-5 py-5 shadow-inner">
            <p className="font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.24em] text-[#E6A93C]/90 mb-1.5">
              Official Creator Edition
            </p>
            <h2 className="font-display text-lg sm:text-2xl md:text-3xl font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-[#FDE68A] via-[#F5C563] to-[#E6A93C]">
              Game created by MADUBA CHIGOZIE TEMPLE (SOLOS)
            </h2>
          </div>
        </div>

        {/* Sleek Initialization Bar + Instant Enter */}
        <div className="space-y-4">
          <div className="mx-auto max-w-sm">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#C8881E] via-[#F5C563] to-[#FDE68A] transition-[width] duration-75"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="mt-2 font-mono text-[11px] text-[#71717A] tabular-nums">
              Preparing arena graphics &amp; engine · {Math.max(0, Math.ceil(((100 - progress) / 100) * (durationMs / 1000)))}s
            </p>
          </div>

          <button
            type="button"
            onClick={onEnter}
            className="studio-btn-gold min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl px-6 py-2.5 text-sm font-bold cursor-pointer shadow-[0_12px_32px_rgba(230,169,60,0.28)]"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>Enter {gameTitle}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
