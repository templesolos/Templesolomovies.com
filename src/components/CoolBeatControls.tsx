import { useEffect, useState } from 'react';
import { Flame, Sparkles, Volume2, VolumeX } from 'lucide-react';
import {
  sampleBeatVisualizer,
  type BeatMode,
} from '../utils/audioBoostEngine';

interface BeatVisualizerBarsProps {
  mediaElement?: HTMLMediaElement | null;
  isPlaying: boolean;
  beatMode: BeatMode;
  barCount?: number;
  heightClass?: string;
}

export function BeatVisualizerBars({
  mediaElement = null,
  isPlaying,
  beatMode,
  barCount = 14,
  heightClass = 'h-7',
}: BeatVisualizerBarsProps) {
  const [bars, setBars] = useState<number[]>(() => new Array<number>(barCount).fill(0.1));

  useEffect(() => {
    if (!isPlaying) {
      setBars(new Array<number>(barCount).fill(0.1));
      return;
    }

    let rafId = 0;
    let lastDraw = 0;
    const tick = (now: number) => {
      if (now - lastDraw >= 45) {
        lastDraw = now;
        const sampled = sampleBeatVisualizer(mediaElement, true, beatMode, barCount, now);
        setBars(sampled.bars);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [mediaElement, isPlaying, beatMode, barCount]);

  return (
    <div
      aria-hidden="true"
      className={`flex items-end gap-[3px] ${heightClass} px-1`}
    >
      {bars.map((val, idx) => {
        const pct = Math.round(Math.min(100, Math.max(12, val * 100)));
        const barColor =
          beatMode === 'club'
            ? val > 0.72
              ? 'bg-emerald-400'
              : 'bg-[#F5C563]'
            : val > 0.75
            ? 'bg-[#FDE68A]'
            : 'bg-[#E5A93B]';
        return (
          <span
            key={idx}
            className={`w-[4px] rounded-full transition-[height] duration-75 ${barColor}`}
            style={{
              height: `${pct}%`,
              opacity: isPlaying ? 0.95 : 0.35,
            }}
          />
        );
      })}
    </div>
  );
}

interface CoolBeatVolumePanelProps {
  volumePct: number;
  beatMode: BeatMode;
  isPlaying: boolean;
  mediaElement?: HTMLMediaElement | null;
  onChangeVolume: (pct: number) => void;
  onChangeBeatMode: (mode: BeatMode) => void;
  compact?: boolean;
}

const VOLUME_PRESETS = [
  { label: '100%', value: 100 },
  { label: '150%', value: 150 },
  { label: '200% MAX', value: 200 },
] as const;

const BEAT_OPTIONS: Array<{ id: BeatMode; label: string }> = [
  { id: 'off', label: 'Normal' },
  { id: 'cool', label: 'Cool Beat' },
  { id: 'club', label: 'Club Bass' },
];

export function CoolBeatVolumePanel({
  volumePct,
  beatMode,
  isPlaying,
  mediaElement = null,
  onChangeVolume,
  onChangeBeatMode,
  compact = false,
}: CoolBeatVolumePanelProps) {
  const isBoosted = volumePct > 100;
  const isMuted = volumePct === 0;

  return (
    <div
      className={`rounded-xl border ${
        isBoosted
          ? 'border-[#E5A93B]/50 bg-[#14120D]'
          : 'border-[#27272A] bg-[#0A0A0C]'
      } ${compact ? 'px-3 py-2.5 space-y-2' : 'p-3.5 space-y-3'}`}
    >
      {/* Top row: 200% Volume Booster indicator + Beat Visualizer */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => onChangeVolume(isMuted ? 150 : 0)}
            aria-label={isMuted ? 'Restore volume' : 'Mute volume'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#27272A] bg-[#111114] text-[#E5A93B] hover:border-[#E5A93B] cursor-pointer shrink-0"
          >
            {isMuted ? (
              <VolumeX className="h-4 w-4 text-[#A1A1AA]" aria-hidden="true" />
            ) : (
              <Volume2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-[#FAFAFA]">
                Extra Volume Boost
              </span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                  volumePct >= 180
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : isBoosted
                    ? 'bg-[#E5A93B]/20 text-[#F5C563] border border-[#E5A93B]/45'
                    : 'bg-[#18181B] text-[#A1A1AA] border border-[#27272A]'
                }`}
              >
                {volumePct}%{volumePct >= 200 ? ' MAX' : isBoosted ? ' BOOST' : ''}
              </span>
            </div>
          </div>
        </div>

        {/* Live Beat Bars */}
        <div className="flex items-center gap-2 shrink-0">
          <BeatVisualizerBars
            mediaElement={mediaElement}
            isPlaying={isPlaying}
            beatMode={beatMode}
            barCount={compact ? 10 : 16}
            heightClass={compact ? 'h-5' : 'h-7'}
          />
        </div>
      </div>

      {/* Slider + Quick Presets (100% / 150% / 200% MAX) */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
        <div className="flex-1 flex items-center gap-2.5 min-w-0">
          <input
            type="range"
            min={0}
            max={200}
            step={5}
            value={volumePct}
            onChange={(e) => onChangeVolume(Number(e.target.value))}
            aria-label="Extra volume boost up to 200 percent"
            className="w-full accent-[#E5A93B] cursor-pointer h-2"
          />
          <span className="font-mono text-[11px] tabular-nums text-[#E5A93B] w-10 text-right shrink-0">
            {volumePct}%
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {VOLUME_PRESETS.map((preset) => {
            const active = volumePct === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                onClick={() => onChangeVolume(preset.value)}
                className={`min-h-[34px] rounded-lg border px-2.5 py-1 font-mono text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                    : 'border-[#27272A] bg-[#111114] text-[#D4D4D8] hover:border-[#E5A93B]/60'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Cool Beat Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#27272A]/70">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
          {beatMode === 'club' ? (
            <Flame className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
          )}
          <span>Sound Beat EQ</span>
        </span>

        <div className="flex items-center gap-1.5">
          {BEAT_OPTIONS.map((opt) => {
            const active = beatMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeBeatMode(opt.id)}
                className={`min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? opt.id === 'club'
                      ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                      : 'border-[#E5A93B] bg-[#E5A93B]/20 text-[#F5C563]'
                    : 'border-[#27272A] bg-[#111114] text-[#A1A1AA] hover:text-[#FAFAFA]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
