import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  RotateCcw,
  ShieldBan,
  SwitchCamera,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useCall } from '../../contexts/CallContext';
import { SafetyReportModal } from '../SafetyReportModal';
import { UserAvatar } from '../UserAvatar';
import { MediaPermissionModal } from './MediaPermissionModal';

function formatCallTimer(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function StreamVideo({
  stream,
  muted = false,
  mirrored = false,
  isRemoteAudio = false,
  className = '',
}: {
  stream: MediaStream | null;
  muted?: boolean;
  mirrored?: boolean;
  isRemoteAudio?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    if (stream) {
      void el.play().catch(() => {});
    }
  }, [stream]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      data-call-remote-media={isRemoteAudio ? 'true' : undefined}
      className={`${mirrored ? '-scale-x-100' : ''} ${className}`}
    />
  );
}

function StreamAudio({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    if (stream) {
      void el.play().catch(() => {});
    }
  }, [stream]);

  return <audio ref={ref} autoPlay playsInline data-call-remote-media="true" className="hidden" />;
}

function ActiveSpeakerBars() {
  return (
    <span className="inline-flex h-3 items-end gap-[2px]" aria-hidden="true">
      <span className="studio-eq-bar w-[2px] h-2 rounded-full bg-[#F5C563]" />
      <span className="studio-eq-bar w-[2px] h-3 rounded-full bg-[#F5C563] [animation-delay:140ms]" />
      <span className="studio-eq-bar w-[2px] h-2 rounded-full bg-[#F5C563] [animation-delay:280ms]" />
    </span>
  );
}

export function CallOverlay() {
  const { user } = useAuth();
  const {
    callState,
    localStream,
    remoteStreams,
    isMinimized,
    muted,
    speakerOn,
    cameraOff,
    facingMode,
    elapsedSec,
    isLowDataActive,
    weakNetwork,
    audioAutoplayBlocked,
    speakingUids,
    permissionModal,
    reportTarget,
    setReportTarget,
    setIsMinimized,
    acceptIncomingCall,
    declineIncomingCall,
    endCurrentCall,
    retryCurrentCall,
    blockAndDeclineIncoming,
    toggleMute,
    toggleSpeaker,
    toggleCamera,
    flipCamera,
    switchToAudioOnly,
    dismissWeakNetwork,
    resumeCallAudio,
  } = useCall();

  // Draggable PiP Self-View offset inside video mode
  const [selfOffset, setSelfOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStartRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    if (!callState) {
      setSelfOffset({ x: 0, y: 0 });
    }
  }, [callState?.callId]);

  const titleLabel = callState
    ? callState.isGroup
      ? callState.groupName || 'Group Call'
      : callState.callerUid === user?.uid
        ? callState.participantNames[
            callState.participantUids.find((u) => u !== user?.uid) || ''
          ] || 'Friend'
        : callState.callerName
    : '';

  const primaryRemote = remoteStreams[0] || null;
  const displayAvatar = callState
    ? callState.isGroup
      ? ''
      : callState.callerUid === user?.uid
        ? callState.participantAvatars[
            callState.participantUids.find((u) => u !== user?.uid) || ''
          ] || ''
        : callState.callerAvatar
    : '';

  const callTypeBadge = callState
    ? callState.isGroup
      ? callState.mode === 'video'
        ? 'Group Video Call'
        : 'Group Voice Call'
      : callState.mode === 'video'
        ? 'Video Call'
        : 'Voice Call'
    : '';

  const gridClassForCount = (count: number): string => {
    if (count <= 1) return 'grid-cols-1 grid-rows-1';
    if (count === 2) return 'grid-cols-1 sm:grid-cols-2 grid-rows-2 sm:grid-rows-1';
    if (count <= 4) return 'grid-cols-2 grid-rows-2';
    if (count <= 6) return 'grid-cols-2 sm:grid-cols-3 grid-rows-3 sm:grid-rows-2';
    return 'grid-cols-2 sm:grid-cols-4 grid-rows-4 sm:grid-rows-2';
  };

  const hasLocalVideo = Boolean(
    localStream && localStream.getVideoTracks().some((t) => t.readyState === 'live') && !cameraOff
  );
  const hasAnyRemoteVideo = remoteStreams.some(
    (peer) =>
      !peer.cameraOff &&
      Boolean(peer.stream && peer.stream.getVideoTracks().some((t) => t.readyState === 'live'))
  );
  const isVideoStage = Boolean(callState && (callState.mode === 'video' || hasLocalVideo || hasAnyRemoteVideo));

  const primaryRemoteUid = primaryRemote?.uid || callState?.participantUids.find((u) => u !== user?.uid) || '';
  const isPrimarySpeaking = Boolean(primaryRemoteUid && speakingUids[primaryRemoteUid]);

  const statusText = callState
    ? callState.status === 'connected'
      ? 'Live'
      : callState.status === 'reconnecting'
        ? 'Reconnecting'
        : callState.status === 'failed'
          ? 'Connection failed'
          : callState.status === 'connecting'
            ? 'Connecting'
            : callState.ringingRemote
              ? 'Ringing'
              : 'Calling'
    : '';

  return (
    <>
      {permissionModal && (
        <MediaPermissionModal
          isOpen
          mode={permissionModal.mode}
          denied={permissionModal.denied}
          targetLabel={permissionModal.targetLabel}
          onContinue={permissionModal.onContinue}
          onRetry={permissionModal.onRetry}
          onClose={permissionModal.onDismiss}
        />
      )}

      {reportTarget && user && (
        <SafetyReportModal
          isOpen
          reporterUid={user.uid}
          targetType="user"
          targetId={reportTarget.callId}
          targetAuthorUid={reportTarget.uid}
          targetLabel={reportTarget.name}
          onClose={() => setReportTarget(null)}
        />
      )}

      {/* Invisible remote audio playback even while minimized or in audio stage */}
      {callState &&
        (!isVideoStage || isMinimized) &&
        remoteStreams.map((r) => (
          <StreamAudio key={`audio_only_${r.uid}`} stream={r.stream} />
        ))}

      {/* MINIMIZED FLOATING PIP BUBBLE */}
      {callState && callState.status !== 'ended' && isMinimized && (
        <div
          role="region"
          aria-label="Active call minimized"
          className="studio-dock fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-3 sm:bottom-6 sm:right-6 z-[92] rounded-2xl overflow-hidden max-w-[240px]"
        >
          {isVideoStage && primaryRemote?.stream ? (
            <button
              type="button"
              onClick={() => setIsMinimized(false)}
              aria-label="Return to full-screen video call"
              className="relative block h-40 w-32 bg-[#050507] cursor-pointer"
            >
              <StreamVideo
                stream={primaryRemote.stream}
                muted
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#050507] via-[#050507]/75 to-transparent px-2.5 py-2 text-left">
                <p className="text-[11px] font-bold text-[#FAFAFA] truncate">{titleLabel}</p>
                <p className="font-mono text-[10px] font-semibold tabular-nums text-[#F5C563]">
                  {callState.status === 'connected' ? formatCallTimer(elapsedSec) : statusText}
                </p>
              </div>
            </button>
          ) : (
            <div className="flex items-center gap-2.5 p-2.5">
              <button
                type="button"
                onClick={() => setIsMinimized(false)}
                aria-label="Expand call"
                className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
              >
                <UserAvatar
                  name={titleLabel}
                  avatarUrl={displayAvatar}
                  size="sm"
                  className={isPrimarySpeaking ? 'ring-2 ring-[#F5C563]' : 'ring-1 ring-[#E6A93C]/40'}
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#FAFAFA] truncate max-w-[96px]">
                    {titleLabel}
                  </p>
                  <p className="font-mono text-[10px] font-semibold tabular-nums text-[#F5C563]">
                    {callState.status === 'connected' ? formatCallTimer(elapsedSec) : statusText}
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setIsMinimized(false)}
                aria-label="Maximize call"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#14141C] text-[#FAFAFA] hover:border-[#E6A93C]/50 cursor-pointer shrink-0"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
              {callState.status === 'ringing_incoming' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void acceptIncomingCall()}
                    aria-label="Accept call"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-emerald-500 text-white hover:bg-emerald-400 cursor-pointer shrink-0"
                  >
                    <Phone className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void declineIncomingCall('declined')}
                    aria-label="Decline call"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-500 cursor-pointer shrink-0"
                  >
                    <PhoneOff className="h-4 w-4" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void endCurrentCall('hangup')}
                  aria-label="End call"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-500 cursor-pointer shrink-0"
                >
                  <PhoneOff className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* FULL-SCREEN CALL OVERLAY */}
      {callState && callState.status !== 'ended' && !isMinimized && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={callTypeBadge}
          className="fixed inset-0 z-[95] h-[100dvh] w-full max-w-full overflow-hidden bg-[#050507] studio-stage-aura text-[#FAFAFA] flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        >
          {/* Specular Champagne Brass Top Edge */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#E6A93C]/65 to-transparent z-30"
          />

          {/* INCOMING CALL SCREEN */}
          {callState.status === 'ringing_incoming' && (
            <div className="relative flex flex-1 flex-col items-center justify-between px-6 pt-16 pb-10 text-center">
              <div className="flex w-full max-w-md items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-[#F5C563]">
                  {callState.mode === 'video' ? (
                    <Video className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{callTypeBadge}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMinimized(true)}
                  aria-label="Minimize incoming call"
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#111118]/90 px-3.5 text-xs font-semibold text-[#D4D4D8] hover:border-[#E6A93C]/50 hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  <Minimize2 className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                  <span>Minimize</span>
                </button>
              </div>

              <div className="space-y-6 my-auto">
                <div className="relative mx-auto inline-flex items-center justify-center">
                  <span
                    aria-hidden="true"
                    className="studio-speaker-ring absolute -inset-6 rounded-full border border-[#E6A93C]/30"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute -inset-2.5 rounded-full border border-[#F5C563]/45"
                  />
                  <UserAvatar
                    name={titleLabel}
                    avatarUrl={callState.callerAvatar}
                    size="xl"
                    className="h-32 w-32 text-4xl ring-2 ring-[#E6A93C]/70 relative shadow-[0_24px_60px_rgba(0,0,0,0.85)]"
                  />
                </div>

                <div className="space-y-1.5">
                  <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#FAFAFA] max-w-[320px] truncate mx-auto">
                    {callState.isGroup ? callState.groupName || 'Group Call' : callState.callerName}
                  </h2>
                  {callState.isGroup && (
                    <p className="font-mono text-xs text-[#D4D4D8] tabular-nums">
                      {callState.callerName} · {callState.participantUids.length} members
                    </p>
                  )}
                  <p className="text-sm text-[#A1A1AA]">
                    Incoming Temple Cinema {callTypeBadge.toLowerCase()}
                  </p>
                </div>
              </div>

              <div className="w-full max-w-xs space-y-6">
                <div className="flex items-center justify-around gap-6">
                  <div className="flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void declineIncomingCall('declined')}
                      aria-label="Decline call"
                      className="min-h-[64px] min-w-[64px] rounded-full bg-rose-600 text-white shadow-[0_12px_30px_rgba(225,29,72,0.4)] hover:bg-rose-500 active:scale-95 transition flex items-center justify-center cursor-pointer"
                    >
                      <PhoneOff className="h-6 w-6" aria-hidden="true" />
                    </button>
                    <span className="text-xs font-semibold text-[#D4D4D8]">Decline</span>
                  </div>

                  <div className="flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void acceptIncomingCall()}
                      aria-label="Accept call"
                      className="min-h-[64px] min-w-[64px] rounded-full bg-emerald-500 text-[#050507] shadow-[0_12px_32px_rgba(16,185,129,0.42)] hover:bg-emerald-400 active:scale-95 transition flex items-center justify-center cursor-pointer"
                    >
                      {callState.mode === 'video' ? (
                        <Video className="h-6 w-6" aria-hidden="true" />
                      ) : (
                        <Phone className="h-6 w-6" aria-hidden="true" />
                      )}
                    </button>
                    <span className="text-xs font-semibold text-[#FAFAFA]">Accept</span>
                  </div>
                </div>

                <div className="flex items-center justify-center gap-4 pt-3 border-t border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => void blockAndDeclineIncoming()}
                    className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 rounded-xl text-xs font-semibold text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                  >
                    <ShieldBan className="h-4 w-4" aria-hidden="true" />
                    <span>Block</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setReportTarget({
                        uid: callState.callerUid,
                        name: callState.callerName,
                        callId: callState.callId,
                      })
                    }
                    className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 rounded-xl text-xs font-semibold text-[#F5C563] hover:bg-[#E6A93C]/10 transition-colors cursor-pointer"
                  >
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    <span>Report</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* OUTGOING / CONNECTING / CONNECTED CALL SCREEN */}
          {callState.status !== 'ringing_incoming' && (
            <>
              {/* Top Header Bar (Clean Obsidian Metadata, Zero Pill Slop) */}
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[#06060A]/90 backdrop-blur-md border-b border-white/[0.08] shrink-0 z-20">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setIsMinimized(true)}
                    aria-label="Minimize call"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/[0.1] bg-[#12121A] text-[#FAFAFA] hover:border-[#E6A93C]/50 cursor-pointer shrink-0"
                  >
                    <Minimize2 className="h-4 w-4 text-[#E6A93C]" aria-hidden="true" />
                  </button>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
                      <span
                        className={`inline-flex items-center gap-1.5 font-semibold ${
                          callState.status === 'connected'
                            ? 'text-emerald-400'
                            : callState.status === 'failed'
                              ? 'text-rose-400'
                              : 'text-[#F5C563]'
                        }`}
                      >
                        {isVideoStage && !cameraOff ? (
                          <Video className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <Mic className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>{statusText}</span>
                      </span>
                      {callState.status === 'connected' && (
                        <>
                          <span aria-hidden="true" className="text-white/25">·</span>
                          <span className="font-bold text-[#F5C563]">
                            {formatCallTimer(elapsedSec)}
                          </span>
                        </>
                      )}
                      {callState.isGroup && (
                        <>
                          <span aria-hidden="true" className="text-white/25">·</span>
                          <span className="inline-flex items-center gap-1 text-[#A1A1AA]">
                            <Users className="h-3 w-3 text-[#E6A93C]" aria-hidden="true" />
                            <span>{Math.min(8, callState.participantUids.length)}</span>
                          </span>
                        </>
                      )}
                    </div>
                    <p className="font-display text-sm font-bold text-[#FAFAFA] truncate max-w-[230px] sm:max-w-[360px]">
                      {titleLabel}
                    </p>
                  </div>
                </div>

                {isLowDataActive && (
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#E6A93C] shrink-0">
                    Low Data
                  </span>
                )}
              </div>

              {/* Browser Autoplay Blocked Recovery Banner */}
              {audioAutoplayBlocked && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#171209] border-b border-[#E6A93C]/50 px-4 py-2 text-xs z-20 shrink-0">
                  <div className="flex items-center gap-2 min-w-0 text-[#FDE68A]">
                    <Volume2 className="h-4 w-4 text-[#F5C563] shrink-0" aria-hidden="true" />
                    <span className="truncate font-medium">
                      Your browser paused call audio playback.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void resumeCallAudio()}
                    className="studio-btn-gold min-h-[38px] rounded-xl px-3.5 text-xs font-bold cursor-pointer shrink-0"
                  >
                    Tap to Enable Call Audio
                  </button>
                </div>
              )}

              {/* Weak Network Alert Banner */}
              {weakNetwork && isVideoStage && (
                <div className="flex items-center justify-between gap-2 bg-[#111118] border-b border-[#E6A93C]/35 px-4 py-2 text-xs z-20 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <WifiOff className="h-4 w-4 text-[#E6A93C] shrink-0" aria-hidden="true" />
                    <span className="text-[#E4E4E7] truncate">
                      Weak connection detected · Audio-only keeps voice clear.
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={switchToAudioOnly}
                      className="studio-btn-gold min-h-[36px] rounded-lg px-3 text-[11px] font-bold cursor-pointer"
                    >
                      Audio Only
                    </button>
                    <button
                      type="button"
                      onClick={dismissWeakNetwork}
                      aria-label="Dismiss weak network notice"
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* Center Video Grid OR Audio Stage OR Failed Screen */}
              <div className="relative flex-1 min-h-0 overflow-hidden p-3 sm:p-4">
                {callState.status === 'failed' ? (
                  <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                    <div className="studio-glass w-full max-w-sm rounded-2xl border-rose-500/35 p-6 space-y-5">
                      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-500/35 bg-rose-500/15 text-rose-400">
                        <WifiOff className="h-7 w-7" aria-hidden="true" />
                      </div>
                      <div className="space-y-1.5">
                        <h3 className="font-display text-lg font-bold text-[#FAFAFA]">
                          {callState.errorMessage || "Couldn't connect. Check your network"}
                        </h3>
                        <p className="text-xs text-[#A1A1AA] leading-relaxed">
                          {/agora|token|http\s*5\d\d|configured|server/i.test(
                            callState.errorMessage || ''
                          )
                            ? 'Could not obtain a live call session from the server. Tap Retry or try again shortly.'
                            : /sign in|expired|authorized|participant/i.test(
                                  callState.errorMessage || ''
                                )
                              ? 'Your account session could not be verified for this call. Sign in again and retry.'
                              : 'Direct and relay connections timed out. Verify your connection and retry.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <button
                          type="button"
                          onClick={() => void retryCurrentCall()}
                          className="studio-btn-gold min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold cursor-pointer"
                        >
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          <span>Retry</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void endCurrentCall('failed')}
                          className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-5 py-2.5 text-sm font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                        >
                          <PhoneOff className="h-4 w-4" aria-hidden="true" />
                          <span>End Call</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : isVideoStage ? (
                  <div
                    className={`grid h-full w-full gap-2.5 ${gridClassForCount(
                      Math.max(1, remoteStreams.length)
                    )}`}
                  >
                    {remoteStreams.length === 0 ? (
                      <div className="studio-card relative flex flex-col items-center justify-center rounded-2xl p-6 text-center">
                        <div className="relative mb-4">
                          <span
                            aria-hidden="true"
                            className="studio-speaker-ring absolute -inset-3 rounded-full border border-[#E6A93C]/35"
                          />
                          <UserAvatar
                            name={titleLabel}
                            avatarUrl={displayAvatar}
                            size="xl"
                            className="relative h-24 w-24 text-2xl ring-2 ring-[#E6A93C]/50"
                          />
                        </div>
                        <p className="font-display text-xl font-bold text-[#FAFAFA]">{titleLabel}</p>
                        <p className="font-mono text-xs text-[#F5C563] mt-1">
                          {statusText}...
                        </p>
                      </div>
                    ) : (
                      remoteStreams.map((peer) => {
                        const peerHasVideo = Boolean(
                          peer.stream &&
                            peer.stream.getVideoTracks().some((t) => t.readyState === 'live') &&
                            !peer.cameraOff
                        );
                        const peerSpeaking = Boolean(speakingUids[peer.uid]);
                        return (
                          <div
                            key={peer.uid}
                            className={`relative h-full w-full overflow-hidden rounded-2xl border bg-[#0B0B11] flex items-center justify-center transition-all duration-200 ${
                              peerSpeaking && !peer.muted
                                ? 'border-[#F5C563] ring-1 ring-[#F5C563]/45 shadow-[0_0_28px_rgba(245,197,99,0.22)]'
                                : 'border-white/[0.09]'
                            }`}
                          >
                            {peerHasVideo ? (
                              <StreamVideo
                                stream={peer.stream}
                                isRemoteAudio
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <>
                                <StreamAudio stream={peer.stream} />
                                <div className="flex flex-col items-center justify-center gap-2.5 p-4 text-center">
                                  <div className="relative">
                                    {peerSpeaking && !peer.muted && (
                                      <span
                                        aria-hidden="true"
                                        className="studio-speaker-ring absolute -inset-2.5 rounded-full border border-[#F5C563]/60"
                                      />
                                    )}
                                    <UserAvatar
                                      name={peer.name}
                                      avatarUrl={peer.avatar}
                                      size="xl"
                                      className="relative h-20 w-20 text-xl ring-1 ring-white/[0.14]"
                                    />
                                  </div>
                                  <p className="font-display text-sm font-bold text-[#FAFAFA] truncate max-w-[180px]">
                                    {peer.name}
                                  </p>
                                  <p className="font-mono text-[11px] text-[#A1A1AA]">
                                    {peer.stream ? 'Camera off' : 'Connecting'}
                                  </p>
                                </div>
                              </>
                            )}
                            <div className="absolute bottom-2.5 left-2.5 flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#050507]/82 backdrop-blur-md px-2.5 py-1 text-[11px] font-semibold text-[#FAFAFA]">
                              <span className="truncate max-w-[140px]">{peer.name}</span>
                              {peer.muted ? (
                                <MicOff className="h-3 w-3 text-rose-400 shrink-0" aria-hidden="true" />
                              ) : peerSpeaking ? (
                                <ActiveSpeakerBars />
                              ) : null}
                            </div>
                          </div>
                        );
                      })
                    )}

                    {/* Draggable Self-View PiP */}
                    {hasLocalVideo && (
                      <div
                        style={{
                          transform: `translate(${selfOffset.x}px, ${selfOffset.y}px)`,
                        }}
                        onPointerDown={(e) => {
                          dragStartRef.current = {
                            startX: e.clientX,
                            startY: e.clientY,
                            origX: selfOffset.x,
                            origY: selfOffset.y,
                          };
                          try {
                            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                          } catch {
                            // Ignore
                          }
                        }}
                        onPointerMove={(e) => {
                          if (!dragStartRef.current) return;
                          const dx = e.clientX - dragStartRef.current.startX;
                          const dy = e.clientY - dragStartRef.current.startY;
                          setSelfOffset({
                            x: Math.max(-220, Math.min(0, dragStartRef.current.origX + dx)),
                            y: Math.max(-320, Math.min(0, dragStartRef.current.origY + dy)),
                          });
                        }}
                        onPointerUp={() => {
                          dragStartRef.current = null;
                        }}
                        className="absolute bottom-4 right-4 z-10 h-40 w-28 sm:h-48 sm:w-32 overflow-hidden rounded-2xl border border-[#E6A93C]/60 bg-[#0B0B11] shadow-[0_18px_40px_rgba(0,0,0,0.75)] cursor-grab active:cursor-grabbing touch-none"
                      >
                        <StreamVideo
                          stream={localStream}
                          muted
                          mirrored={facingMode === 'user'}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute bottom-1.5 left-1.5 rounded-md bg-[#050507]/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#F5C563]">
                          You
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  /* AUDIO CALL STAGE */
                  <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                    {callState.isGroup ? (
                      <div className="w-full max-w-lg space-y-6">
                        <div className="space-y-1.5">
                          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#E6A93C]">
                            Group Voice Room
                          </p>
                          <h2 className="font-display text-2xl font-extrabold text-[#FAFAFA]">
                            {callState.groupName || 'Group Voice Call'}
                          </h2>
                          <p className="font-mono text-sm font-bold tabular-nums text-[#F5C563]">
                            {callState.status === 'connected' ? formatCallTimer(elapsedSec) : `${statusText}...`}
                          </p>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {callState.participantUids.slice(0, 8).map((pUid) => {
                            const remote = remoteStreams.find((r) => r.uid === pUid);
                            const isSelf = pUid === user?.uid;
                            const isMuted = isSelf ? muted : Boolean(remote?.muted);
                            const isSpeaking = !isMuted && Boolean(speakingUids[pUid]);
                            const name =
                              callState.participantNames[pUid] || remote?.name || 'Member';
                            const avatar =
                              callState.participantAvatars[pUid] || remote?.avatar || '';
                            return (
                              <div
                                key={pUid}
                                className={`studio-card flex flex-col items-center gap-2.5 rounded-2xl p-3.5 transition-all ${
                                  isSpeaking
                                    ? 'border-[#F5C563] shadow-[0_0_24px_rgba(245,197,99,0.2)]'
                                    : ''
                                }`}
                              >
                                <div className="relative">
                                  {isSpeaking && (
                                    <span
                                      aria-hidden="true"
                                      className="studio-speaker-ring absolute -inset-2 rounded-full border border-[#F5C563]/65"
                                    />
                                  )}
                                  <UserAvatar name={name} avatarUrl={avatar} size="lg" className="relative" />
                                  {isMuted && (
                                    <span className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow">
                                      <MicOff className="h-3 w-3" aria-hidden="true" />
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center justify-center gap-1.5 max-w-full">
                                  <p className="text-xs font-semibold text-[#FAFAFA] truncate">
                                    {isSelf ? 'You' : name}
                                  </p>
                                  {isSpeaking && <ActiveSpeakerBars />}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-5">
                        <div className="relative mx-auto inline-flex items-center justify-center">
                          {(isPrimarySpeaking || callState.status !== 'connected') && (
                            <span
                              aria-hidden="true"
                              className="studio-speaker-ring absolute -inset-5 rounded-full border border-[#E6A93C]/35"
                            />
                          )}
                          <span
                            aria-hidden="true"
                            className={`absolute -inset-2 rounded-full border transition-colors ${
                              isPrimarySpeaking ? 'border-[#F5C563]' : 'border-white/[0.08]'
                            }`}
                          />
                          <UserAvatar
                            name={titleLabel}
                            avatarUrl={displayAvatar}
                            size="xl"
                            className="relative h-32 w-32 text-4xl ring-2 ring-[#E6A93C]/50 shadow-[0_24px_60px_rgba(0,0,0,0.85)]"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-[#FAFAFA] truncate max-w-[300px] mx-auto">
                            {titleLabel}
                          </h2>
                          <div className="flex items-center justify-center gap-2 font-mono text-base font-bold text-[#F5C563] tabular-nums">
                            {isPrimarySpeaking && <ActiveSpeakerBars />}
                            <span>
                              {callState.status === 'connected'
                                ? formatCallTimer(elapsedSec)
                                : `${statusText}...`}
                            </span>
                          </div>
                          {callState.audioOnlyFallback && (
                            <p className="text-xs font-medium text-[#E6A93C]">
                              Switched to audio only
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Bottom Obsidian Controls Dock */}
              <div className="shrink-0 px-4 pb-4 pt-1 flex justify-center">
                <div className="studio-dock rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                    className={`min-h-[52px] min-w-[52px] rounded-xl flex items-center justify-center transition cursor-pointer ${
                      muted
                        ? 'bg-[#FAFAFA] text-[#050507] shadow'
                        : 'bg-[#14141D] text-[#FAFAFA] border border-white/[0.1] hover:border-[#E6A93C]/50'
                    }`}
                  >
                    {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleSpeaker()}
                    aria-label={speakerOn ? 'Turn speaker off' : 'Turn speaker on'}
                    className={`min-h-[52px] min-w-[52px] rounded-xl flex items-center justify-center transition cursor-pointer ${
                      speakerOn
                        ? 'bg-[#E6A93C]/18 text-[#F5C563] border border-[#E6A93C]/60'
                        : 'bg-[#14141D] text-[#FAFAFA] border border-white/[0.1] hover:border-[#E6A93C]/50'
                    }`}
                  >
                    {speakerOn ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleCamera()}
                    aria-label={cameraOff ? 'Turn camera on' : 'Turn camera off'}
                    className={`min-h-[52px] min-w-[52px] rounded-xl flex items-center justify-center transition cursor-pointer ${
                      cameraOff
                        ? 'bg-[#14141D] text-[#A1A1AA] border border-white/[0.1] hover:text-[#FAFAFA] hover:border-[#E6A93C]/50'
                        : 'bg-[#FAFAFA] text-[#050507] shadow'
                    }`}
                  >
                    {cameraOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                  </button>

                  {isVideoStage && !cameraOff && (
                    <button
                      type="button"
                      onClick={() => void flipCamera()}
                      aria-label="Flip camera"
                      className="min-h-[52px] min-w-[52px] rounded-xl bg-[#14141D] text-[#FAFAFA] border border-white/[0.1] hover:border-[#E6A93C]/50 flex items-center justify-center transition cursor-pointer"
                    >
                      <SwitchCamera className="h-5 w-5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void endCurrentCall('hangup')}
                    aria-label="End call"
                    className="min-h-[52px] min-w-[68px] px-5 rounded-xl bg-rose-600 text-white hover:bg-rose-500 active:scale-95 flex items-center justify-center transition cursor-pointer shadow-[0_8px_22px_rgba(225,29,72,0.38)]"
                  >
                    <PhoneOff className="h-5 w-5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
