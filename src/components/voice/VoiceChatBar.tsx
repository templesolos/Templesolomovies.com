import { useState } from 'react';
import {
  AlertCircle,
  Ban,
  Flag,
  HeadphoneOff,
  Headphones,
  Lock,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Shield,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { SafetyReportModal } from '../SafetyReportModal';
import { SpeakingAvatarRing } from './SpeakingAvatarRing';
import type { UseGameVoiceChatResult } from '../../hooks/useGameVoiceChat';
import {
  saveGlobalVoicePreferences,
  type GlobalVoicePreferences,
} from '../../services/voicePreferencesService';

interface VoiceChatBarProps {
  voice: UseGameVoiceChatResult;
  supportsTeamChannel?: boolean;
  compact?: boolean;
  roomLabel?: string;
}

export function VoiceChatBar({
  voice,
  supportsTeamChannel = false,
  compact = false,
  roomLabel,
}: VoiceChatBarProps) {
  const {
    snapshot,
    preferences,
    awaitingStrangerConsent,
    micDenied,
    requiresSignIn,
    forceMuted,
    forceMuteReason,
    audioAutoplayBlocked,
    toggleMute,
    toggleDeafen,
    setMicMode,
    setPttActive,
    setChannel,
    togglePlayerMuteForMe,
    requestMicPermission,
    enableVoiceForStrangerRoom,
    setGlobalVoiceDisabled,
    blockRemotePlayer,
    retryVoice,
    resumeRemoteAudio,
  } = voice;

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    uid: string;
    name: string;
  } | null>(null);
  const [safetyToast, setSafetyToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setSafetyToast(msg);
    window.setTimeout(() => setSafetyToast(null), 2600);
  };

  if (preferences.voiceDisabledGlobally) {
    return (
      <div className="studio-glass flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-[#A1A1AA]">
          <MicOff className="h-4 w-4 text-[#71717A] shrink-0" aria-hidden="true" />
          <span>Voice chat is disabled in your safety settings.</span>
        </div>
        <button
          type="button"
          onClick={() => setGlobalVoiceDisabled(false)}
          className="min-h-[40px] rounded-xl border border-[#E6A93C]/45 bg-[#E6A93C]/12 px-3.5 text-xs font-semibold text-[#F5C563] hover:bg-[#E6A93C] hover:text-[#050507] transition-colors cursor-pointer"
        >
          Re-enable Voice
        </button>
      </div>
    );
  }

  if (requiresSignIn) {
    return (
      <div className="studio-glass flex flex-wrap items-center justify-between gap-2 rounded-2xl border-[#E6A93C]/30 px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2.5 text-[#D4D4D8] min-w-0">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#E6A93C]/35 bg-[#E6A93C]/10 text-[#F5C563] shrink-0">
            <Lock className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="font-semibold text-[#FAFAFA] truncate">{roomLabel || 'Room Voice'}</p>
            <p className="text-[11px] text-[#A1A1AA] truncate">
              Sign in with your Temple Cinema account to join live squad voice.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('temple:open-auth'));
            }
          }}
          className="studio-btn-gold min-h-[40px] rounded-xl px-3.5 text-xs font-bold cursor-pointer shrink-0"
        >
          Sign In for Voice
        </button>
      </div>
    );
  }

  const remoteParticipants = snapshot.participants.filter((p) => p.uid !== snapshot.myUid);
  const activeSpeakersCount = snapshot.participants.filter((p) => p.isSpeakingNow).length;
  const isPoorNet =
    snapshot.networkQuality === 'poor' || snapshot.connectionState === 'reconnecting';
  const mySpeaking =
    snapshot.localSpeaking &&
    !snapshot.muted &&
    !snapshot.deafened &&
    (snapshot.micMode === 'open' || snapshot.pttActive);

  const updatePref = (patch: Partial<GlobalVoicePreferences>) => {
    saveGlobalVoicePreferences(patch);
  };

  const statusLine = forceMuted
    ? forceMuteReason || 'Mic locked for this phase'
    : snapshot.connectionState === 'connecting'
      ? 'Connecting voice...'
      : snapshot.connectionState === 'reconnecting'
        ? 'Reconnecting voice...'
        : snapshot.deafened
          ? 'Audio deafened'
          : snapshot.listenOnly
            ? `Listen-only · ${snapshot.participants.length} in channel`
            : snapshot.micMode === 'ptt'
              ? snapshot.pttActive
                ? 'Transmitting (Push-to-Talk)...'
                : 'Hold Talk (or V) to speak'
              : snapshot.muted
                ? 'Mic muted · Open Mic ready'
                : activeSpeakersCount > 0
                  ? `${activeSpeakersCount} speaking`
                  : `${snapshot.participants.length} connected`;

  return (
    <div className="relative space-y-2">
      {/* Browser Autoplay Blocked Notice */}
      {audioAutoplayBlocked && !snapshot.deafened && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E6A93C]/50 bg-[#171209] px-3 py-2 text-xs text-[#FDE68A]">
          <div className="flex items-center gap-2 min-w-0">
            <Volume2 className="h-4 w-4 text-[#F5C563] shrink-0" aria-hidden="true" />
            <span className="truncate font-medium">
              Browser paused squad audio — tap to hear teammates.
            </span>
          </div>
          <button
            type="button"
            onClick={resumeRemoteAudio}
            className="studio-btn-gold min-h-[36px] rounded-lg px-3 text-[11px] font-bold cursor-pointer shrink-0"
          >
            Tap to Hear Squad
          </button>
        </div>
      )}

      {/* Polite Mic Permission Banner (listen-only continues seamlessly) */}
      {micDenied && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-950/25 px-3 py-2 text-xs text-amber-100">
          <div className="flex items-center gap-2 min-w-0">
            <Headphones className="h-4 w-4 text-[#F5C563] shrink-0" aria-hidden="true" />
            <span className="truncate">
              Mic blocked — playing normally in listen-only mode.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void requestMicPermission()}
            className="min-h-[36px] rounded-lg border border-[#E6A93C]/50 bg-[#E6A93C]/15 px-3 text-[11px] font-bold text-[#F5C563] hover:bg-[#E6A93C] hover:text-[#050507] cursor-pointer shrink-0"
          >
            Allow Mic
          </button>
        </div>
      )}

      {/* Stranger Safety Banner: Voice Off By Default */}
      {awaitingStrangerConsent && !micDenied && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.1] bg-[#0D0D14] px-3 py-2 text-xs text-[#D4D4D8]">
          <div className="flex items-center gap-2 min-w-0">
            <Shield className="h-4 w-4 text-[#E6A93C] shrink-0" aria-hidden="true" />
            <span className="truncate">
              Matched with new player(s) — your mic starts muted for safety.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void enableVoiceForStrangerRoom()}
            className="studio-btn-gold min-h-[36px] rounded-lg px-3 text-[11px] font-bold cursor-pointer shrink-0"
          >
            Turn On Mic
          </button>
        </div>
      )}

      {/* Main Compact Voice Controls Bar */}
      <div
        className={`studio-glass relative overflow-hidden flex flex-wrap items-center justify-between gap-2 rounded-2xl ${
          compact ? 'px-3 py-2' : 'px-3.5 py-2.5'
        }`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#E6A93C]/45 to-transparent"
        />

        {/* Left: Status + Speaking Ring + Network Indicator */}
        <div className="flex items-center gap-2.5 min-w-0">
          <SpeakingAvatarRing speaking={mySpeaking} muted={snapshot.muted || snapshot.deafened || forceMuted}>
            <div className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E6A93C]/45 bg-[#14141E] text-[#F5C563]">
              <Radio className="h-4 w-4" aria-hidden="true" />
            </div>
          </SpeakingAvatarRing>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#FAFAFA] truncate">
                {roomLabel || 'Room Voice'}
              </span>
              {isPoorNet && (
                <span
                  title="Poor voice connection — game continues uninterrupted"
                  className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-amber-300"
                >
                  <WifiOff className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {snapshot.connectionState === 'reconnecting'
                      ? 'Reconnecting'
                      : 'Poor voice'}
                  </span>
                </span>
              )}
            </div>
            <p className="text-[11px] font-mono tabular-nums text-[#A1A1AA] truncate">
              {statusLine}
            </p>
          </div>
        </div>

        {/* Right: Primary Touch Controls (>=44px height) */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Open Mic vs Push-to-Talk Selector */}
          <button
            type="button"
            onClick={() =>
              void setMicMode(snapshot.micMode === 'open' ? 'ptt' : 'open')
            }
            title={
              snapshot.micMode === 'open'
                ? 'Switch to Push-to-Talk'
                : 'Switch to Open Mic'
            }
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#13131C] px-3 text-[11px] font-semibold text-[#D4D4D8] hover:border-[#E6A93C]/50 hover:text-[#FAFAFA] cursor-pointer"
          >
            <span>{snapshot.micMode === 'ptt' ? 'PTT Mode' : 'Open Mic'}</span>
          </button>

          {/* Push-to-Talk Hold Button */}
          {snapshot.micMode === 'ptt' ? (
            <button
              type="button"
              disabled={snapshot.deafened || forceMuted}
              onPointerDown={() => void setPttActive(true)}
              onPointerUp={() => void setPttActive(false)}
              onPointerLeave={() => void setPttActive(false)}
              onPointerCancel={() => void setPttActive(false)}
              aria-label="Hold to talk"
              className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold select-none transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                snapshot.pttActive && !forceMuted
                  ? 'border-[#F5C563] bg-[#E6A93C] text-[#050507] shadow-[0_0_16px_rgba(230,169,60,0.45)]'
                  : 'border-[#E6A93C]/45 bg-[#E6A93C]/12 text-[#F5C563] hover:bg-[#E6A93C]/20'
              }`}
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              <span>{forceMuted ? 'Locked' : snapshot.pttActive ? 'Talking...' : 'Hold to Talk (V)'}</span>
            </button>
          ) : (
            /* Mute / Unmute Mic Button */
            <button
              type="button"
              disabled={forceMuted}
              onClick={() => void toggleMute()}
              aria-label={snapshot.muted ? 'Unmute microphone' : 'Mute microphone'}
              className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                forceMuted || snapshot.muted || snapshot.deafened || snapshot.listenOnly
                  ? 'border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                  : 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
              }`}
            >
              {forceMuted || snapshot.muted || snapshot.deafened || snapshot.listenOnly ? (
                <>
                  <MicOff className="h-4 w-4" aria-hidden="true" />
                  <span>{forceMuted ? 'Locked' : snapshot.listenOnly ? 'Enable Mic' : 'Muted'}</span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>Mic On</span>
                </>
              )}
            </button>
          )}

          {/* Speaker On/Off (Deafen) Button */}
          <button
            type="button"
            onClick={toggleDeafen}
            aria-label={snapshot.deafened ? 'Turn speaker on' : 'Deafen speaker'}
            title={snapshot.deafened ? 'Un-deafen (hear players)' : 'Deafen (mute all audio)'}
            className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
              snapshot.deafened
                ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                : 'border-white/[0.1] bg-[#13131C] text-[#D4D4D8] hover:border-[#E6A93C]/50 hover:text-[#FAFAFA]'
            }`}
          >
            {snapshot.deafened ? (
              <HeadphoneOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Headphones className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {snapshot.deafened ? 'Deafened' : 'Speaker'}
            </span>
          </button>

          {/* Football Team / All Channel Toggle */}
          {supportsTeamChannel && (
            <div
              role="group"
              aria-label="Football voice channel"
              className="inline-flex rounded-xl border border-white/[0.1] bg-[#07070B] p-0.5"
            >
              <button
                type="button"
                onClick={() => setChannel('team')}
                className={`min-h-[38px] rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                  snapshot.channel === 'team'
                    ? 'bg-[#E6A93C] text-[#050507]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                }`}
              >
                Team
              </button>
              <button
                type="button"
                onClick={() => setChannel('all')}
                className={`min-h-[38px] rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                  snapshot.channel === 'all'
                    ? 'bg-[#E6A93C] text-[#050507]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                }`}
              >
                All Pitch
              </button>
            </div>
          )}

          {/* Participants & Safety Drawer Toggle */}
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-expanded={drawerOpen}
            aria-label="Voice participants and safety controls"
            className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
              drawerOpen
                ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#F5C563]'
                : 'border-white/[0.1] bg-[#13131C] text-[#D4D4D8] hover:border-[#E6A93C]/50'
            }`}
          >
            <Users className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
            <span className="tabular-nums">{snapshot.participants.length}</span>
          </button>
        </div>
      </div>

      {/* Expandable Participants, Per-Player Mute, & Safety Controls */}
      {drawerOpen && (
        <div className="studio-glass rounded-2xl border-[#E6A93C]/35 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
            <div>
              <p className="text-xs font-bold text-[#FAFAFA]">
                Voice Channel Players ({snapshot.participants.length})
              </p>
              <p className="text-[11px] text-[#A1A1AA]">
                Low-data Opus audio · Echo &amp; noise cancellation active
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close voice drawer"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#14141F] text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {remoteParticipants.length === 0 ? (
            <p className="py-2 text-center text-xs text-[#71717A]">
              Waiting for other players to enter this voice channel...
            </p>
          ) : (
            <div className="space-y-2 max-h-[220px] overflow-y-auto">
              {remoteParticipants.map((p) => (
                <div
                  key={p.uid}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#111119] px-3 py-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <SpeakingAvatarRing
                      speaking={p.isSpeakingNow}
                      muted={p.muted}
                      locallyMuted={p.locallyMuted}
                    >
                      <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.12] bg-[#1A1A26] font-mono text-xs font-bold text-[#F5C563]">
                        {p.displayName.slice(0, 2).toUpperCase()}
                      </span>
                    </SpeakingAvatarRing>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#FAFAFA] truncate">
                        {p.displayName}
                      </p>
                      <p className="text-[10px] font-mono text-[#A1A1AA]">
                        {p.locallyMuted
                          ? 'Muted for you'
                          : p.muted
                            ? 'Mic off'
                            : p.isSpeakingNow
                              ? 'Speaking'
                              : 'Listening'}
                        {supportsTeamChannel && p.teamId ? ` · ${p.teamId.toUpperCase()}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => togglePlayerMuteForMe(p.uid)}
                      title={p.locallyMuted ? 'Unmute player for me' : 'Mute player for me'}
                      className={`min-h-[40px] inline-flex items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold cursor-pointer ${
                        p.locallyMuted
                          ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                          : 'border-white/[0.1] bg-[#181824] text-[#D4D4D8] hover:border-[#E6A93C]'
                      }`}
                    >
                      {p.locallyMuted ? (
                        <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                      )}
                      <span>{p.locallyMuted ? 'Unmute' : 'Mute'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setReportTarget({ uid: p.uid, name: p.displayName })}
                      title={`Report ${p.displayName}`}
                      aria-label={`Report ${p.displayName}`}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-white/[0.1] bg-[#181824] text-amber-300 hover:border-amber-400 cursor-pointer"
                    >
                      <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        void blockRemotePlayer(p.uid);
                        showToast(`Blocked ${p.displayName} from voice & matches.`);
                      }}
                      title={`Block ${p.displayName}`}
                      aria-label={`Block ${p.displayName}`}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-white/[0.1] bg-[#181824] text-rose-400 hover:border-rose-500 cursor-pointer"
                    >
                      <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Safety Preferences Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-2.5 text-[11px]">
            <label className="inline-flex items-center gap-2 text-[#D4D4D8] cursor-pointer">
              <input
                type="checkbox"
                checked={preferences.autoOffForStrangers}
                onChange={(e) =>
                  updatePref({ autoOffForStrangers: e.target.checked })
                }
                className="accent-[#E6A93C]"
              />
              <span>Keep mic muted by default with strangers</span>
            </label>

            <button
              type="button"
              onClick={() => setGlobalVoiceDisabled(true)}
              className="min-h-[38px] rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer"
            >
              Disable Voice Completely
            </button>
          </div>
        </div>
      )}

      {safetyToast && (
        <div className="rounded-xl border border-[#E6A93C]/45 bg-[#09090E] px-3 py-2 text-xs font-medium text-[#F5C563]">
          {safetyToast}
        </div>
      )}

      {snapshot.errorMessage && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/45 bg-rose-950/35 px-3 py-2 text-xs text-rose-100"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" aria-hidden="true" />
            <span className="break-words">{snapshot.errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => void retryVoice()}
            className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-rose-400/50 bg-rose-500/20 px-3 text-[11px] font-bold text-rose-100 hover:bg-rose-500/35 cursor-pointer shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {reportTarget && (
        <SafetyReportModal
          isOpen={true}
          reporterUid={auth.currentUser?.uid || snapshot.myUid || 'guest'}
          targetType="user"
          targetId={reportTarget.uid}
          targetAuthorUid={reportTarget.uid}
          targetLabel={reportTarget.name}
          onClose={() => setReportTarget(null)}
          onSubmitted={(msg) => showToast(msg)}
        />
      )}
    </div>
  );
}
