import { useEffect, useState, type ReactNode } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import {
  BookOpen,
  Bot,
  Check,
  Coins,
  Copy,
  Crown,
  Globe,
  Link2,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Trophy,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { loadTempleWallet, subscribeTempleWallet } from '../../services/templeCoinsService';

export type AiDifficulty = 'easy' | 'medium' | 'hard';

interface SearchableProfile {
  uid: string;
  displayName: string;
  username: string;
}

export function TempleSlowMoBanner({
  active,
  title,
  subtitle,
}: {
  active: boolean;
  title: string;
  subtitle?: string;
}) {
  if (!active) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-16 z-40 flex justify-center px-4"
    >
      <div className="rounded-2xl border border-[#F5C563]/70 bg-[#050507]/95 px-5 py-3 text-center shadow-[0_0_45px_rgba(230,169,60,0.45)] backdrop-blur-md transition-transform duration-500 scale-105">
        <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-[#F5C563]">
          Final Moment · Slow Motion
        </p>
        <p className="font-display text-lg font-extrabold text-[#FAFAFA] mt-0.5">{title}</p>
        {subtitle && <p className="text-xs text-[#D4D4D8] mt-0.5">{subtitle}</p>}
      </div>
    </div>
  );
}

export function TempleVictoryOverlay({
  open,
  title,
  subtitle,
  isWin,
  isDraw = false,
  coinsEarned,
  statsSummary,
  onPlayAgain,
  onBackToLobby,
  children,
}: {
  open: boolean;
  title: string;
  subtitle: string;
  isWin: boolean;
  isDraw?: boolean;
  coinsEarned?: number;
  statsSummary?: Array<{ label: string; value: string }>;
  onPlayAgain: () => void;
  onBackToLobby: () => void;
  children?: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-[#E6A93C]/60 bg-gradient-to-b from-[#17130D] via-[#0B0B10] to-[#050507] p-6 text-center shadow-[0_28px_80px_rgba(0,0,0,0.92)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 left-1/2 h-44 w-72 -translate-x-1/2 rounded-full bg-[#E6A93C]/20 blur-[70px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#F5C563] to-transparent"
        />

        <div className="relative z-10 space-y-4">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-[#E6A93C]/60 bg-[#E6A93C]/15 text-[#F5C563] shadow-[0_0_28px_rgba(230,169,60,0.35)]">
            {isDraw ? (
              <Sparkles className="h-8 w-8" aria-hidden="true" />
            ) : isWin ? (
              <Crown className="h-8 w-8" aria-hidden="true" />
            ) : (
              <Trophy className="h-8 w-8" aria-hidden="true" />
            )}
          </div>

          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[#E6A93C]">
              Temple Cinema Finale
            </p>
            <h2 className="mt-1 font-display text-2xl font-extrabold text-[#FAFAFA] text-balance">
              {title}
            </h2>
            <p className="mt-1 text-sm text-[#D4D4D8]">{subtitle}</p>
          </div>

          {typeof coinsEarned === 'number' && coinsEarned > 0 && (
            <div className="mx-auto inline-flex items-center gap-2 rounded-xl border border-[#E6A93C]/50 bg-[#E6A93C]/12 px-4 py-2 text-sm font-bold text-[#F5C563] tabular-nums">
              <Coins className="h-4 w-4" aria-hidden="true" />
              <span>+{coinsEarned} Temple Coins</span>
            </div>
          )}

          {statsSummary && statsSummary.length > 0 && (
            <div className="grid grid-cols-2 gap-2 text-left">
              {statsSummary.map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl border border-white/[0.08] bg-[#12121A] px-3 py-2"
                >
                  <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
                    {item.label}
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-[#FAFAFA] tabular-nums truncate">
                    {item.value}
                  </p>
                </div>
              ))}
            </div>
          )}

          {children}

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={onPlayAgain}
              className="studio-btn-gold min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Play Again</span>
            </button>
            <button
              type="button"
              onClick={onBackToLobby}
              className="min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#14141E] px-4 py-2.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C]/50 cursor-pointer"
            >
              <span>Change Mode</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TempleWalletBadge({ playerId }: { playerId: string }) {
  const [balance, setBalance] = useState<number>(() => loadTempleWallet(playerId).balance);

  useEffect(() => {
    setBalance(loadTempleWallet(playerId).balance);
    return subscribeTempleWallet(playerId, (w) => setBalance(w.balance));
  }, [playerId]);

  return (
    <div
      title="Temple Coins earned from matches"
      className="inline-flex items-center gap-1.5 rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/10 px-3 py-1.5 text-xs font-bold text-[#F5C563] tabular-nums shrink-0"
    >
      <Coins className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{balance.toLocaleString()}</span>
    </div>
  );
}

export function TempleRulesModal({
  open,
  title,
  subtitle,
  diagram,
  rules,
  tutorial,
  onClose,
}: {
  open: boolean;
  title: string;
  subtitle: string;
  diagram: ReactNode;
  rules: Array<{ heading: string; text: string }>;
  tutorial?: ReactNode;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'rules' | 'tutorial'>('rules');

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`How to Play ${title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4 backdrop-blur-md"
    >
      <div className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[#E6A93C]/45 bg-[#0B0B11] shadow-[0_28px_80px_rgba(0,0,0,0.92)]">
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#E6A93C]">
              Temple Scroll Guide
            </p>
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#FAFAFA] truncate">
              How to Play · {title}
            </h2>
            <p className="text-xs text-[#A1A1AA] truncate">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rules"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.1] bg-[#14141F] text-[#D4D4D8] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {tutorial && (
          <div className="flex items-center gap-2 border-b border-white/[0.06] px-5 py-2.5">
            <button
              type="button"
              onClick={() => setTab('rules')}
              className={`min-h-[38px] rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                tab === 'rules'
                  ? 'bg-[#E6A93C] text-[#050507]'
                  : 'bg-[#14141F] text-[#D4D4D8] hover:text-white'
              }`}
            >
              Rules &amp; Diagram
            </button>
            <button
              type="button"
              onClick={() => setTab('tutorial')}
              className={`min-h-[38px] rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                tab === 'tutorial'
                  ? 'bg-[#E6A93C] text-[#050507]'
                  : 'bg-[#14141F] text-[#D4D4D8] hover:text-white'
              }`}
            >
              Interactive Mini-Tutorial
            </button>
          </div>
        )}

        <div className="overflow-y-auto p-5 space-y-4">
          {tab === 'rules' || !tutorial ? (
            <>
              <div className="overflow-hidden rounded-2xl border border-[#E6A93C]/25 bg-[#07070B] p-4">
                {diagram}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {rules.map((r, idx) => (
                  <div
                    key={r.heading}
                    className="rounded-2xl border border-white/[0.08] bg-[#12121A] p-3.5"
                  >
                    <p className="text-xs font-bold text-[#F5C563]">
                      0{idx + 1}. {r.heading}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[#D4D4D8]">{r.text}</p>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-[#E6A93C]/30 bg-[#07070B] p-4">
              {tutorial}
            </div>
          )}
        </div>

        <div className="border-t border-white/[0.08] px-5 py-3 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="studio-btn-gold min-h-[44px] rounded-xl px-5 text-xs font-bold cursor-pointer"
          >
            Got It — Play
          </button>
        </div>
      </div>
    </div>
  );
}

export function TempleOnlineLobbyPanel({
  gameSlug,
  gameTitle,
  playerId,
  socketConnected,
  roomCode,
  searching,
  supportsPassAndPlay = true,
  difficulty,
  onChangeDifficulty,
  onStartAi,
  onStartPassAndPlay,
  onCreateOnlineRoom,
  onJoinOnlineRoom,
  onQuickMatch,
  onCancelQuickMatch,
  onOpenRules,
  extraSettingsSlot,
  onlineError,
}: {
  gameSlug: string;
  gameTitle: string;
  playerId: string;
  socketConnected: boolean;
  roomCode: string | null;
  searching: boolean;
  supportsPassAndPlay?: boolean;
  difficulty: AiDifficulty;
  onChangeDifficulty: (d: AiDifficulty) => void;
  onStartAi: () => void;
  onStartPassAndPlay?: () => void;
  onCreateOnlineRoom: () => void;
  onJoinOnlineRoom: (code: string) => void;
  onQuickMatch: () => void;
  onCancelQuickMatch: () => void;
  onOpenRules: () => void;
  extraSettingsSlot?: ReactNode;
  onlineError?: string | null;
}) {
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [profiles, setProfiles] = useState<SearchableProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [invitedMsg, setInvitedMsg] = useState<string | null>(null);

  const loadPlayers = async () => {
    setLoadingProfiles(true);
    try {
      const snap = await getDocs(query(collection(db, 'profiles'), limit(20)));
      const list: SearchableProfile[] = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            uid: d.id,
            displayName: String(data.displayName || 'Player'),
            username: String(data.username || 'player'),
          };
        })
        .filter((p) => p.uid !== playerId);
      setProfiles(list);
    } catch {
      setProfiles([]);
    } finally {
      setLoadingProfiles(false);
    }
  };

  const filteredProfiles = profiles.filter((p) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return p.displayName.toLowerCase().includes(q) || p.username.toLowerCase().includes(q);
  });

  const copyInvite = async (label?: string) => {
    const code = roomCode || '';
    if (!code) return;
    const url = `${window.location.origin}/?view=games&game=${encodeURIComponent(gameSlug)}&room=${encodeURIComponent(code)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setInvitedMsg(label || `Room ${code} link copied!`);
      window.setTimeout(() => {
        setCopied(false);
        setInvitedMsg(null);
      }, 2600);
    } catch {
      setInvitedMsg(`Share code: ${code}`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Offline AI + Pass & Play */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B11] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
              <h3 className="font-display text-base font-bold text-[#FAFAFA]">
                Offline Arena &amp; Bots
              </h3>
            </div>
            <button
              type="button"
              onClick={onOpenRules}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/10 px-3 text-xs font-semibold text-[#F5C563] hover:bg-[#E6A93C] hover:text-[#050507] cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>How to Play</span>
            </button>
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#A1A1AA]">
              Bot Difficulty
            </p>
            <div className="grid grid-cols-3 gap-2">
              {(['easy', 'medium', 'hard'] as AiDifficulty[]).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => onChangeDifficulty(lvl)}
                  className={`min-h-[42px] rounded-xl border text-xs font-bold capitalize transition-colors cursor-pointer ${
                    difficulty === lvl
                      ? 'border-[#E6A93C] bg-[#E6A93C] text-[#050507]'
                      : 'border-white/[0.08] bg-[#13131C] text-[#D4D4D8] hover:border-[#E6A93C]/45'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          {extraSettingsSlot}

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={onStartAi}
              className="studio-btn-gold min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold cursor-pointer"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              <span>Play vs AI ({difficulty})</span>
            </button>

            {supportsPassAndPlay && onStartPassAndPlay && (
              <button
                type="button"
                onClick={onStartPassAndPlay}
                className="min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#14141F] px-4 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C]/50 cursor-pointer"
              >
                <Users className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                <span>Pass &amp; Play (1 Phone)</span>
              </button>
            )}
          </div>
        </div>

        {/* Server-Authoritative Online Multiplayer */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B11] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
              <h3 className="font-display text-base font-bold text-[#FAFAFA]">
                Online Multiplayer (Server Synced)
              </h3>
            </div>
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                socketConnected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {socketConnected ? (
                <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{socketConnected ? 'Server Ready' : 'Connecting...'}</span>
            </span>
          </div>

          {onlineError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
              {onlineError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {!searching ? (
              <button
                type="button"
                onClick={onQuickMatch}
                disabled={!socketConnected}
                className="studio-btn-gold min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold cursor-pointer disabled:opacity-45"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>Quick Match</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onCancelQuickMatch}
                className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/15 px-4 text-xs font-bold text-amber-200 cursor-pointer"
              >
                <span>Searching... (Cancel)</span>
              </button>
            )}

            <button
              type="button"
              onClick={onCreateOnlineRoom}
              disabled={!socketConnected}
              className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#E6A93C]/45 bg-[#E6A93C]/12 px-4 text-xs font-bold text-[#F5C563] hover:bg-[#E6A93C] hover:text-[#050507] transition-colors cursor-pointer disabled:opacity-45"
            >
              <span>Create Room Code</span>
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (joinCode.trim().length >= 4) {
                onJoinOnlineRoom(joinCode.trim().toUpperCase());
              }
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 8))}
              placeholder="Enter Room Code (e.g. AB12)"
              aria-label={`Enter ${gameTitle} room code`}
              className="min-h-[44px] flex-1 rounded-xl border border-white/[0.1] bg-[#07070B] px-3 text-sm font-mono uppercase text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!socketConnected || joinCode.trim().length < 4}
              className="min-h-[44px] rounded-xl border border-white/[0.12] bg-[#151520] px-4 text-xs font-bold text-[#FAFAFA] hover:border-[#E6A93C]/50 cursor-pointer disabled:opacity-45"
            >
              Join
            </button>
          </form>

          {roomCode && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/10 px-3.5 py-2.5 text-xs">
              <div>
                <span className="text-[#A1A1AA]">Room Code: </span>
                <span className="font-mono font-bold text-[#F5C563] tracking-wider">
                  {roomCode}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void copyInvite()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E6A93C] px-2.5 py-1.5 text-[11px] font-bold text-[#050507] cursor-pointer"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Invite Link'}</span>
              </button>
            </div>
          )}

          {/* Search & Invite Temple Players */}
          <div className="pt-1 border-t border-white/[0.06] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs text-[#A1A1AA]">
                <Search className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                <span>Invite Temple Cinema Players</span>
              </div>
              <button
                type="button"
                onClick={() => void loadPlayers()}
                className="text-[11px] font-semibold text-[#F5C563] hover:underline cursor-pointer"
              >
                {loadingProfiles ? 'Loading...' : profiles.length ? 'Refresh' : 'Browse Players'}
              </button>
            </div>

            {profiles.length > 0 && (
              <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Filter by username..."
                  className="w-full rounded-lg border border-white/[0.08] bg-[#07070B] px-2.5 py-1.5 text-xs text-[#FAFAFA] focus:border-[#E6A93C] focus:outline-none"
                />
                {filteredProfiles.slice(0, 6).map((p) => (
                  <div
                    key={p.uid}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#12121A] px-2.5 py-1.5 text-xs"
                  >
                    <span className="truncate text-[#FAFAFA]">
                      {p.displayName}{' '}
                      <span className="text-[#71717A]">@{p.username}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!roomCode) onCreateOnlineRoom();
                        else void copyInvite(`Invite link copied for ${p.displayName}!`);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E6A93C]/40 px-2 py-1 text-[10px] font-bold text-[#F5C563] hover:bg-[#E6A93C] hover:text-[#050507] cursor-pointer shrink-0"
                    >
                      <Link2 className="h-3 w-3" aria-hidden="true" />
                      <span>{roomCode ? 'Copy Invite' : 'Create & Invite'}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}

            {invitedMsg && <p className="text-[11px] text-emerald-400">{invitedMsg}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
