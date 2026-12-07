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
        ? 'Group video call'
        : 'Group voice call'
      : callState.mode === 'video'
        ? 'Video call'
        : 'Voice call'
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

      {/* Invisible remote audio playback even while minimized or in audio mode */}
      {callState &&
        (callState.mode === 'audio' || isMinimized) &&
        remoteStreams.map((r) => (
          <StreamAudio key={`audio_only_${r.uid}`} stream={r.stream} />
        ))}

      {/* MINIMIZED FLOATING PIP BUBBLE */}
      {callState && callState.status !== 'ended' && isMinimized && (
        <div
          role="region"
          aria-label="Active call minimized"
          className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-3 sm:bottom-6 sm:right-6 z-[92] rounded-2xl border border-[#27272A] bg-[#111114]/95 shadow-2xl backdrop-blur-md overflow-hidden max-w-[210px]"
        >
          {callState.mode === 'video' && primaryRemote?.stream ? (
            <button
              type="button"
              onClick={() => setIsMinimized(false)}
              aria-label="Return to full-screen video call"
              className="relative block h-36 w-28 bg-black cursor-pointer"
            >
              <StreamVideo
                stream={primaryRemote.stream}
                muted
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-2 py-1.5 text-left">
                <p className="text-[10px] font-bold text-white truncate">{titleLabel}</p>
                <p className="font-mono text-[10px] text-emerald-400">
                  {callState.status === 'connected' ? formatCallTimer(elapsedSec) : 'Calling'}
                </p>
              </div>
            </button>
          ) : (
            <div className="flex items-center gap-2 p-2">
              <button
                type="button"
                onClick={() => setIsMinimized(false)}
                aria-label="Expand call"
                className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
              >
                <UserAvatar name={titleLabel} avatarUrl={displayAvatar} size="sm" />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-[#FAFAFA] truncate max-w-[90px]">
                    {titleLabel}
                  </p>
                  <p className="font-mono text-[10px] text-emerald-400">
                    {callState.status === 'connected' ? formatCallTimer(elapsedSec) : 'Ringing'}
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setIsMinimized(false)}
                aria-label="Maximize call"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full bg-[#18181B] text-[#FAFAFA] hover:bg-[#27272A] cursor-pointer shrink-0"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              {callState.status === 'ringing_incoming' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void acceptIncomingCall()}
                    aria-label="Accept call"
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full bg-emerald-500 text-white hover:bg-emerald-400 cursor-pointer shrink-0"
                  >
                    <Phone className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void declineIncomingCall('declined')}
                    aria-label="Decline call"
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full bg-red-600 text-white hover:bg-red-500 cursor-pointer shrink-0"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void endCurrentCall('hangup')}
                  aria-label="End call"
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full bg-red-600 text-white hover:bg-red-500 cursor-pointer shrink-0"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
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
          className="fixed inset-0 z-[95] h-[100dvh] w-full max-w-full overflow-hidden bg-[#09090B] text-[#FAFAFA] flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        >
          {/* INCOMING CALL SCREEN */}
          {callState.status === 'ringing_incoming' && (
            <div className="flex flex-1 flex-col items-center justify-between px-6 pt-24 pb-10 text-center">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#27272A] bg-[#18181B] px-3 py-1 text-xs font-semibold text-[#0084FF]">
                  {callState.mode === 'video' ? (
                    <Video className="h-3.5 w-3.5" />
                  ) : (
                    <Phone className="h-3.5 w-3.5" />
                  )}
                  <span>{callTypeBadge}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setIsMinimized(true)}
                  aria-label="Minimize to incoming call bar"
                  className="inline-flex items-center gap-1 rounded-full border border-[#27272A] bg-[#18181B] px-3 py-1 text-xs font-semibold text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span>Minimize to Bar</span>
                </button>
              </div>

              <div className="space-y-4">
                <div className="relative mx-auto inline-flex items-center justify-center">
                  <span className="absolute -inset-3 rounded-full bg-[#0084FF]/20 animate-ping" />
                  <UserAvatar
                    name={titleLabel}
                    avatarUrl={callState.callerAvatar}
                    size="xl"
                    className="h-28 w-28 text-3xl ring-4 ring-[#0084FF]/40 relative"
                  />
                </div>
                <div className="space-y-1">
                  <h2 className="font-display text-2xl font-extrabold text-[#FAFAFA] max-w-[300px] truncate mx-auto">
                    {callState.isGroup ? callState.groupName || 'Group Call' : callState.callerName}
                  </h2>
                  {callState.isGroup && (
                    <p className="text-xs text-[#A1A1AA]">
                      {callState.callerName} is inviting {callState.participantUids.length} members
                    </p>
                  )}
                  <p className="text-sm text-[#A1A1AA]">Incoming Temple {callTypeBadge.toLowerCase()}...</p>
                </div>
              </div>

              <div className="w-full max-w-xs space-y-6">
                <div className="flex items-center justify-around gap-6">
                  <div className="flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void declineIncomingCall('declined')}
                      aria-label="Decline call"
                      className="min-h-[60px] min-w-[60px] rounded-full bg-red-600 text-white shadow-xl hover:bg-red-500 active:scale-95 transition flex items-center justify-center cursor-pointer"
                    >
                      <PhoneOff className="h-6 w-6" />
                    </button>
                    <span className="text-xs font-semibold text-[#D4D4D8]">Decline</span>
                  </div>

                  <div className="flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void acceptIncomingCall()}
                      aria-label="Accept call"
                      className="min-h-[60px] min-w-[60px] rounded-full bg-emerald-500 text-white shadow-xl hover:bg-emerald-400 active:scale-95 transition flex items-center justify-center cursor-pointer"
                    >
                      {callState.mode === 'video' ? (
                        <Video className="h-6 w-6" />
                      ) : (
                        <Phone className="h-6 w-6" />
                      )}
                    </button>
                    <span className="text-xs font-semibold text-[#D4D4D8]">Accept</span>
                  </div>
                </div>

                {/* Block & Report safety actions */}
                <div className="flex items-center justify-center gap-4 pt-2 border-t border-[#27272A]/70">
                  <button
                    type="button"
                    onClick={() => void blockAndDeclineIncoming()}
                    className="min-h-[48px] px-3 inline-flex items-center gap-1.5 rounded-xl text-xs font-semibold text-red-400 hover:bg-red-500/10 cursor-pointer"
                  >
                    <ShieldBan className="h-4 w-4" />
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
                    className="min-h-[48px] px-3 inline-flex items-center gap-1.5 rounded-xl text-xs font-semibold text-[#E5A93B] hover:bg-[#E5A93B]/10 cursor-pointer"
                  >
                    <AlertTriangle className="h-4 w-4" />
                    <span>Report</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* OUTGOING / CONNECTING / CONNECTED CALL SCREEN */}
          {callState.status !== 'ringing_incoming' && (
            <>
              {/* Top Header Bar */}
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-[#09090B]/85 backdrop-blur-md border-b border-[#27272A]/60 shrink-0 z-20">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setIsMinimized(true)}
                    aria-label="Minimize call"
                    className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full bg-[#18181B] text-[#FAFAFA] hover:bg-[#27272A] cursor-pointer shrink-0"
                  >
                    <Minimize2 className="h-5 w-5" />
                  </button>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-400">
                        {callState.mode === 'video' && !cameraOff ? (
                          <Video className="h-3 w-3" />
                        ) : (
                          <Mic className="h-3 w-3" />
                        )}
                        <span>
                          {callState.status === 'connected'
                            ? 'Call in progress'
                            : callState.status === 'reconnecting'
                              ? 'Reconnecting (relay)...'
                              : callState.status === 'failed'
                                ? 'Connection failed'
                                : callState.status === 'connecting'
                                  ? 'Connecting'
                                  : callState.ringingRemote
                                    ? 'Ringing...'
                                    : 'Calling...'}
                        </span>
                      </span>
                      {callState.status === 'connected' && (
                        <span className="font-mono text-xs font-bold text-[#FAFAFA] tabular-nums">
                          {formatCallTimer(elapsedSec)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-[#A1A1AA] truncate max-w-[200px] mt-0.5">
                      {titleLabel}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isLowDataActive && (
                    <span className="rounded-lg border border-[#E5A93B]/40 bg-[#E5A93B]/15 px-2 py-1 text-[10px] font-bold text-[#E5A93B]">
                      Low Data
                    </span>
                  )}
                  {callState.isGroup && (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[#27272A] bg-[#18181B] px-2 py-1 text-[11px] font-semibold text-[#D4D4D8]">
                      <Users className="h-3.5 w-3.5 text-[#0084FF]" />
                      <span>{Math.min(8, callState.participantUids.length)}</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Weak Network Alert Banner */}
              {weakNetwork && callState.mode === 'video' && (
                <div className="flex items-center justify-between gap-2 bg-[#18181B] border-b border-[#E5A93B]/40 px-3 py-2 text-xs z-20 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <WifiOff className="h-4 w-4 text-[#E5A93B] shrink-0" />
                    <span className="text-[#FAFAFA] truncate">
                      Weak network detected. Audio-only saves data.
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={switchToAudioOnly}
                      className="min-h-[36px] rounded-lg bg-[#E5A93B] px-2.5 text-[11px] font-bold text-[#09090B] hover:bg-[#F5C563] cursor-pointer"
                    >
                      Switch to audio only
                    </button>
                    <button
                      type="button"
                      onClick={dismissWeakNetwork}
                      aria-label="Dismiss weak network notice"
                      className="h-8 w-8 inline-flex items-center justify-center rounded-full text-[#A1A1AA] hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Center Video Grid OR Audio Stage OR Failed Screen */}
              <div className="relative flex-1 min-h-0 overflow-hidden bg-[#09090B] p-2">
                {callState.status === 'failed' ? (
                  <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                    <div className="w-full max-w-sm rounded-2xl border border-red-500/35 bg-[#111114] p-6 space-y-5 shadow-2xl">
                      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-500/15 text-red-400">
                        <WifiOff className="h-7 w-7" aria-hidden="true" />
                      </div>
                      <div className="space-y-1.5">
                        <h3 className="font-display text-lg font-bold text-[#FAFAFA]">
                          {callState.errorMessage || "Couldn't connect. Check your network"}
                        </h3>
                        <p className="text-xs text-[#A1A1AA]">
                          Direct and relay TURN connections timed out after 15 seconds.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <button
                          type="button"
                          onClick={() => void retryCurrentCall()}
                          className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#E5A93B] px-5 py-2.5 text-sm font-bold text-[#09090B] hover:bg-[#F5C563] cursor-pointer"
                        >
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          <span>Retry</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void endCurrentCall('failed')}
                          className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-500/15 px-5 py-2.5 text-sm font-semibold text-red-200 hover:bg-red-500/25 cursor-pointer"
                        >
                          <PhoneOff className="h-4 w-4" aria-hidden="true" />
                          <span>End Call</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : callState.mode === 'video' ? (
                  <div
                    className={`grid h-full w-full gap-2 ${gridClassForCount(
                      Math.max(1, remoteStreams.length)
                    )}`}
                  >
                    {remoteStreams.length === 0 ? (
                      <div className="relative flex flex-col items-center justify-center rounded-2xl border border-[#27272A] bg-[#111114] p-6 text-center">
                        <UserAvatar
                          name={titleLabel}
                          avatarUrl={displayAvatar}
                          size="xl"
                          className="h-24 w-24 text-2xl mb-3"
                        />
                        <p className="font-display text-lg font-bold text-[#FAFAFA]">{titleLabel}</p>
                        <p className="text-xs text-[#A1A1AA] mt-1">
                          {callState.ringingRemote ? 'Ringing...' : 'Calling...'}
                        </p>
                      </div>
                    ) : (
                      remoteStreams.map((peer) => {
                        const peerHasVideo = Boolean(
                          peer.stream &&
                            peer.stream.getVideoTracks().some((t) => t.readyState === 'live') &&
                            !peer.cameraOff
                        );
                        return (
                          <div
                            key={peer.uid}
                            className="relative h-full w-full overflow-hidden rounded-2xl border border-[#27272A] bg-[#111114] flex items-center justify-center"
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
                                <div className="flex flex-col items-center justify-center gap-2 p-4 text-center">
                                  <UserAvatar
                                    name={peer.name}
                                    avatarUrl={peer.avatar}
                                    size="xl"
                                    className="h-20 w-20 text-xl"
                                  />
                                  <p className="text-sm font-bold text-[#FAFAFA] truncate max-w-[160px]">
                                    {peer.name}
                                  </p>
                                  <p className="text-[11px] text-[#71717A]">
                                    {peer.stream ? 'Camera off' : 'Connecting...'}
                                  </p>
                                </div>
                              </>
                            )}
                            <div className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-semibold text-white">
                              <span className="truncate max-w-[120px]">{peer.name}</span>
                              {peer.muted && <MicOff className="h-3 w-3 text-red-400" />}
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
                        className="absolute bottom-3 right-3 z-10 h-36 w-24 sm:h-44 sm:w-32 overflow-hidden rounded-2xl border-2 border-white/25 bg-[#18181B] shadow-2xl cursor-grab active:cursor-grabbing touch-none"
                      >
                        <StreamVideo
                          stream={localStream}
                          muted
                          mirrored={facingMode === 'user'}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute bottom-1 left-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          You
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  /* AUDIO CALL MODE */
                  <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                    {callState.isGroup ? (
                      <div className="w-full max-w-md space-y-5">
                        <div className="space-y-1">
                          <h2 className="font-display text-xl font-extrabold text-[#FAFAFA]">
                            {callState.groupName || 'Group Voice Call'}
                          </h2>
                          <p className="font-mono text-sm font-bold text-[#0084FF]">
                            {callState.status === 'connected'
                              ? formatCallTimer(elapsedSec)
                              : callState.ringingRemote
                                ? 'Ringing...'
                                : 'Calling...'}
                          </p>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {callState.participantUids.slice(0, 8).map((pUid) => {
                            const remote = remoteStreams.find((r) => r.uid === pUid);
                            const isSelf = pUid === user?.uid;
                            const isMuted = isSelf ? muted : Boolean(remote?.muted);
                            const name =
                              callState.participantNames[pUid] || remote?.name || 'Member';
                            const avatar =
                              callState.participantAvatars[pUid] || remote?.avatar || '';
                            return (
                              <div
                                key={pUid}
                                className="flex flex-col items-center gap-2 rounded-2xl border border-[#27272A] bg-[#111114] p-3"
                              >
                                <div className="relative">
                                  <UserAvatar name={name} avatarUrl={avatar} size="lg" />
                                  {isMuted && (
                                    <span className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-red-600 text-white flex items-center justify-center">
                                      <MicOff className="h-3 w-3" />
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs font-semibold text-[#FAFAFA] truncate max-w-full">
                                  {isSelf ? 'You' : name}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <UserAvatar
                          name={titleLabel}
                          avatarUrl={displayAvatar}
                          size="xl"
                          className="h-32 w-32 text-4xl mx-auto ring-4 ring-[#27272A]"
                        />
                        <div className="space-y-1">
                          <h2 className="font-display text-2xl font-extrabold text-[#FAFAFA] truncate max-w-[300px] mx-auto">
                            {titleLabel}
                          </h2>
                          <p className="font-mono text-base font-bold text-[#0084FF] tabular-nums">
                            {callState.status === 'connected'
                              ? formatCallTimer(elapsedSec)
                              : callState.status === 'reconnecting'
                                ? 'Reconnecting (relay)...'
                                : callState.status === 'connecting'
                                  ? 'Connecting...'
                                  : callState.ringingRemote
                                    ? 'Ringing...'
                                    : 'Calling...'}
                          </p>
                          {callState.audioOnlyFallback && (
                            <p className="text-[11px] font-medium text-[#E5A93B]">
                              Switched to audio only
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Bottom Controls Bar (min 48x48 touch targets) */}
              <div className="shrink-0 border-t border-[#27272A]/80 bg-[#111114]/95 px-3 py-3">
                <div className="mx-auto flex max-w-md flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                    className={`min-h-[52px] min-w-[52px] rounded-full flex items-center justify-center transition cursor-pointer ${
                      muted
                        ? 'bg-white text-[#09090B]'
                        : 'bg-[#18181B] text-[#FAFAFA] border border-[#27272A] hover:bg-[#27272A]'
                    }`}
                  >
                    {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleSpeaker()}
                    aria-label={speakerOn ? 'Turn speaker off' : 'Turn speaker on'}
                    className={`min-h-[52px] min-w-[52px] rounded-full flex items-center justify-center transition cursor-pointer ${
                      speakerOn
                        ? 'bg-[#0084FF]/20 text-[#0084FF] border border-[#0084FF]/40'
                        : 'bg-[#18181B] text-[#FAFAFA] border border-[#27272A] hover:bg-[#27272A]'
                    }`}
                  >
                    {speakerOn ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleCamera()}
                    aria-label={cameraOff ? 'Turn camera on' : 'Turn camera off'}
                    className={`min-h-[52px] min-w-[52px] rounded-full flex items-center justify-center transition cursor-pointer ${
                      cameraOff
                        ? 'bg-[#18181B] text-[#A1A1AA] border border-[#27272A] hover:text-white'
                        : 'bg-white text-[#09090B]'
                    }`}
                  >
                    {cameraOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                  </button>

                  {callState.mode === 'video' && !cameraOff && (
                    <button
                      type="button"
                      onClick={() => void flipCamera()}
                      aria-label="Flip camera"
                      className="min-h-[52px] min-w-[52px] rounded-full bg-[#18181B] text-[#FAFAFA] border border-[#27272A] hover:bg-[#27272A] flex items-center justify-center transition cursor-pointer"
                    >
                      <SwitchCamera className="h-5 w-5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void endCurrentCall('hangup')}
                    aria-label="End call"
                    className="min-h-[52px] min-w-[64px] px-5 rounded-full bg-red-600 text-white hover:bg-red-500 active:scale-95 flex items-center justify-center transition cursor-pointer shadow-lg"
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
