import { useEffect, useState } from 'react';
import { Radio, X } from 'lucide-react';
import {
  fetchFootballLiveData,
  type FootballMatchItem,
} from '../services/footballLive';

interface LiveScoreTickerProps {
  match: FootballMatchItem;
  onOpenFootballLive: () => void;
  onDismiss: () => void;
}

const REFRESH_INTERVAL_MS = 3 * 60 * 1000;

export function LiveScoreTicker({
  match,
  onOpenFootballLive,
  onDismiss,
}: LiveScoreTickerProps) {
  const [currentMatch, setCurrentMatch] = useState<FootballMatchItem>(match);

  useEffect(() => {
    setCurrentMatch(match);
  }, [match]);

  useEffect(() => {
    let active = true;
    const poll = () => {
      fetchFootballLiveData(false)
        .then((payload) => {
          if (!active) return;
          const all = [
            ...payload.liveMatches,
            ...payload.finishedMatches,
            ...payload.upcomingFixtures,
          ];
          const updated = all.find((item) => item.id === currentMatch.id);
          if (updated) {
            setCurrentMatch(updated);
          }
        })
        .catch(() => {
          // Keep last known score silently
        });
    };

    const timer = window.setInterval(poll, REFRESH_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [currentMatch.id]);

  const timeLabel =
    currentMatch.elapsed != null
      ? `${currentMatch.elapsed}'`
      : currentMatch.statusShort || 'LIVE';

  return (
    <aside
      aria-label="Pinned live football score"
      className="fixed right-3 top-[max(env(safe-area-inset-top),4.25rem)] z-[55] flex max-w-[calc(100vw-1.5rem)] items-center gap-1 rounded-2xl border border-[#F5C563]/45 bg-[#0B0B10]/95 p-1.5 pl-3 shadow-[0_14px_34px_rgba(0,0,0,0.65)] backdrop-blur-md"
    >
      <button
        type="button"
        onClick={onOpenFootballLive}
        className="flex min-w-0 items-center gap-2 text-left cursor-pointer"
        aria-label={`Open Football Live for ${currentMatch.home.name} vs ${currentMatch.away.name}`}
      >
        <Radio className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
        <span className="max-w-[110px] truncate text-[11px] font-bold text-white sm:max-w-[140px]">
          {currentMatch.home.name}
        </span>
        <span className="shrink-0 rounded-lg bg-[#050507] px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-[#F5C563]">
          {currentMatch.homeGoals ?? 0}–{currentMatch.awayGoals ?? 0}
        </span>
        <span className="max-w-[110px] truncate text-[11px] font-bold text-white sm:max-w-[140px]">
          {currentMatch.away.name}
        </span>
        <span className="shrink-0 font-mono text-[10px] font-bold tabular-nums text-emerald-300">
          {timeLabel}
        </span>
      </button>

      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss pinned score"
        className="ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-white/50 transition hover:bg-white/[0.08] hover:text-white cursor-pointer"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </aside>
  );
}
