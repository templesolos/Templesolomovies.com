import { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Check,
  Copy,
  Globe,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useCall } from '../../contexts/CallContext';
import { resolveApiUrl } from '../../services/cloudinary';
import {
  enableCallNotifications,
  getPushDiagnosticsSnapshot,
  refreshFcmTokenSavedStatus,
  subscribePushDiagnostics,
  type PushDiagnosticsSnapshot,
} from '../../services/pushNotificationsService';
import {
  clearWebRtcIceLogs,
  getWebRtcIceDiagnosticsSnapshot,
  resolveClientIceServers,
  subscribeWebRtcIceDiagnostics,
  type WebRtcIceDiagnosticsSnapshot,
} from '../../utils/iceServers';

const DEBUG_STORAGE_KEY = 'tsm_debug_calls_v1';

function readInitialDebugOpen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('debugCalls') === '1' || params.get('debugcalls') === '1') {
      window.sessionStorage.setItem(DEBUG_STORAGE_KEY, '1');
      return true;
    }
    return window.sessionStorage.getItem(DEBUG_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function maskToken(token: string | null): string {
  if (!token) return 'none';
  if (token.length <= 18) return token;
  return `${token.slice(0, 10)}...${token.slice(-8)}`;
}

function formatLogTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

declare global {
  interface Window {
    __openCallDebug?: () => void;
  }
}

export function CallDebugPanel() {
  const { user, isAdmin, getIdToken } = useAuth();
  const { callDebugInfo, clearCallLogs, sendTestCallPush } = useCall();
  const [isOpen, setIsOpen] = useState<boolean>(() => readInitialDebugOpen());
  const [pushDiag, setPushDiag] = useState<PushDiagnosticsSnapshot>(() =>
    getPushDiagnosticsSnapshot()
  );
  const [iceDiag, setIceDiag] = useState<WebRtcIceDiagnosticsSnapshot>(() =>
    getWebRtcIceDiagnosticsSnapshot()
  );
  const [copiedToken, setCopiedToken] = useState(false);
  const [enablingNotifs, setEnablingNotifs] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [testingTurn, setTestingTurn] = useState(false);
  const [actionStatus, setActionStatus] = useState<string | null>(null);

  useEffect(() => subscribePushDiagnostics(setPushDiag), []);
  useEffect(() => subscribeWebRtcIceDiagnostics(setIceDiag), []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOpen = () => {
      try {
        window.sessionStorage.setItem(DEBUG_STORAGE_KEY, '1');
      } catch {
        // Ignore storage restrictions
      }
      setIsOpen(true);
      if (user?.uid) {
        void refreshFcmTokenSavedStatus(user.uid);
      }
    };
    window.__openCallDebug = handleOpen;
    window.addEventListener('temple:open-call-debug', handleOpen);
    return () => {
      window.removeEventListener('temple:open-call-debug', handleOpen);
      if (window.__openCallDebug === handleOpen) {
        delete window.__openCallDebug;
      }
    };
  }, [user?.uid]);

  if (!isOpen) return null;

  const combinedLastError =
    callDebugInfo.lastError ||
    callDebugInfo.lastListenerError ||
    pushDiag.lastPushError ||
    iceDiag.lastError ||
    null;

  const combinedLogs = [
    ...callDebugInfo.callLogs.map((l) => ({ ...l, source: 'CALL' })),
    ...iceDiag.logs.map((l) => ({ ...l, source: 'ICE' })),
  ].sort((a, b) => b.ts - a.ts);

  const handleClose = () => {
    setIsOpen(false);
    try {
      window.sessionStorage.removeItem(DEBUG_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
  };

  const handleCopyToken = async () => {
    if (!pushDiag.fcmToken || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(pushDiag.fcmToken);
      setCopiedToken(true);
      window.setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      setActionStatus('Clipboard blocked by browser.');
    }
  };

  const handleEnableNotifications = async () => {
    if (!user) {
      setActionStatus('Sign in first to register an FCM token.');
      return;
    }
    setEnablingNotifs(true);
    setActionStatus(null);
    try {
      const res = await enableCallNotifications({
        uid: user.uid,
        role: isAdmin ? 'admin' : 'user',
        getIdToken,
      });
      await refreshFcmTokenSavedStatus(user.uid);
      if (res.ok) {
        setActionStatus(`Notifications ready (${res.permission}).`);
      } else {
        setActionStatus(res.error || `Permission: ${res.permission}`);
      }
    } finally {
      setEnablingNotifs(false);
    }
  };

  const handleTestPush = async () => {
    if (!user) {
      setActionStatus('Sign in first to test call push.');
      return;
    }
    setSendingTest(true);
    setActionStatus(null);
    try {
      const res = await sendTestCallPush();
      setActionStatus(res.ok ? 'Test incoming call push sent.' : res.error || 'Push failed.');
    } finally {
      setSendingTest(false);
    }
  };

  const handleTestTurn = async () => {
    if (!user) {
      setActionStatus('Sign in first to fetch /api/turn-credentials.');
      return;
    }
    setTestingTurn(true);
    setActionStatus(null);
    try {
      const servers = await resolveClientIceServers({
        getIdToken,
        endpointUrl: resolveApiUrl('/api/turn-credentials'),
        forceRefresh: true,
      });
      const turnCount = servers.filter((s) =>
        (Array.isArray(s.urls) ? s.urls : [s.urls]).some((u) => /^turns?:/i.test(String(u)))
      ).length;
      setActionStatus(
        turnCount > 0
          ? `Metered TURN active (${turnCount} relay + STUN servers).`
          : 'No TURN servers returned — using public STUN fallback.'
      );
    } finally {
      setTestingTurn(false);
    }
  };

  const handleClearAllLogs = () => {
    clearCallLogs();
    clearWebRtcIceLogs();
  };

  const routeLabel =
    iceDiag.connectionType === 'turn'
      ? `Via TURN Relay${iceDiag.relayProtocol ? ` (${iceDiag.relayProtocol})` : ''}`
      : iceDiag.connectionType === 'direct'
        ? `Direct P2P (${iceDiag.localCandidateType || '?'} -> ${iceDiag.remoteCandidateType || '?'})`
        : 'Not connected';

  return (
    <div
      role="dialog"
      aria-label="Call, Push & WebRTC TURN Debug Diagnostics"
      className="fixed bottom-16 right-3 left-3 sm:left-auto sm:w-[400px] z-[85] text-xs select-text"
    >
      <div className="rounded-2xl border border-[#E5A93B]/50 bg-[#09090B]/95 shadow-2xl backdrop-blur-md overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-[#27272A] px-3.5 py-2.5 bg-[#111116]">
          <span className="flex items-center gap-2 font-semibold text-[#E5A93B]">
            <Activity className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Call, Push &amp; WebRTC Diagnostics</span>
          </span>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close diagnostics"
            className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-3.5 space-y-2.5 max-h-[72vh] overflow-y-auto font-mono text-[11px] text-[#E4E4E7]">
          {/* Call & Push Status */}
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-xl border border-[#27272A] bg-[#111114] p-2.5">
            <span className="text-[#A1A1AA]">Permission:</span>
            <span
              className={`text-right font-semibold ${
                pushDiag.permission === 'granted'
                  ? 'text-emerald-400'
                  : pushDiag.permission === 'denied'
                    ? 'text-red-400'
                    : 'text-amber-400'
              }`}
            >
              {pushDiag.permission}
            </span>

            <span className="text-[#A1A1AA]">UID:</span>
            <span className="text-right truncate text-[#FAFAFA]" title={callDebugInfo.uid || 'none'}>
              {callDebugInfo.uid || 'none'}
            </span>

            <span className="text-[#A1A1AA]">FCM Token:</span>
            <span className="flex items-center justify-end gap-1.5 truncate">
              <span className="truncate text-[#FAFAFA]" title={pushDiag.fcmToken || 'none'}>
                {maskToken(pushDiag.fcmToken)}
              </span>
              {pushDiag.fcmToken && (
                <button
                  type="button"
                  onClick={() => void handleCopyToken()}
                  aria-label="Copy FCM token"
                  className="inline-flex h-5 w-5 items-center justify-center rounded bg-[#18181B] text-[#E5A93B] hover:bg-[#27272A] cursor-pointer shrink-0"
                >
                  {copiedToken ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                </button>
              )}
            </span>

            <span className="text-[#A1A1AA]">FCM Saved:</span>
            <span
              className={`text-right font-semibold ${
                callDebugInfo.fcmTokenSaved || pushDiag.fcmTokenSaved
                  ? 'text-emerald-400'
                  : 'text-amber-400'
              }`}
            >
              {callDebugInfo.fcmTokenSaved || pushDiag.fcmTokenSaved ? 'yes' : 'no'}
            </span>

            <span className="text-[#A1A1AA]">SW Registered:</span>
            <span
              className={`text-right font-semibold ${
                pushDiag.swRegistered ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {pushDiag.swRegistered ? 'yes' : 'no'}
            </span>

            <span className="text-[#A1A1AA]">Call Listener:</span>
            <span
              className={`text-right font-semibold ${
                callDebugInfo.listenerActive ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {callDebugInfo.listenerActive ? 'active' : 'off'}
            </span>

            <span className="text-[#A1A1AA]">Agora State:</span>
            <span className="text-right text-[#FAFAFA]">{callDebugInfo.agoraConnectionState}</span>

            <span className="text-[#A1A1AA]">Call Status:</span>
            <span className="text-right text-[#FAFAFA]">{callDebugInfo.lastCallStatus}</span>
          </div>

          {/* WebRTC Game & ICE / TURN Status */}
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-xl border border-[#E5A93B]/25 bg-[#111114] p-2.5">
            <span className="text-[#A1A1AA]">ICE Source:</span>
            <span
              className={`text-right font-semibold ${
                iceDiag.turnServerCount > 0 ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {iceDiag.iceServerSource === 'unfetched'
                ? 'not fetched'
                : iceDiag.turnServerCount > 0
                  ? `Metered (${iceDiag.turnServerCount} TURN)`
                  : `STUN fallback (${iceDiag.stunServerCount})`}
            </span>

            <span className="text-[#A1A1AA]">ICE State:</span>
            <span
              className={`text-right font-semibold ${
                iceDiag.iceConnectionState === 'connected' ||
                iceDiag.iceConnectionState === 'completed'
                  ? 'text-emerald-400'
                  : iceDiag.iceConnectionState === 'failed'
                    ? 'text-red-400'
                    : 'text-[#FAFAFA]'
              }`}
            >
              {iceDiag.iceConnectionState}
            </span>

            <span className="text-[#A1A1AA]">ICE Route:</span>
            <span
              className={`text-right font-semibold ${
                iceDiag.connectionType === 'turn'
                  ? 'text-sky-400'
                  : iceDiag.connectionType === 'direct'
                    ? 'text-emerald-400'
                    : 'text-[#A1A1AA]'
              }`}
            >
              {routeLabel}
            </span>

            <span className="text-[#A1A1AA]">Active Peer:</span>
            <span
              className="text-right truncate text-[#FAFAFA]"
              title={iceDiag.activePeerLabel || 'none'}
            >
              {iceDiag.activePeerLabel || 'none'}
            </span>
          </div>

          {combinedLastError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/45 bg-red-500/10 p-2.5 text-[11px] text-red-300">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold text-red-200">Last Error</p>
                <p className="break-all">{combinedLastError}</p>
              </div>
            </div>
          )}

          {actionStatus && (
            <div className="rounded-lg border border-[#E5A93B]/35 bg-[#E5A93B]/10 px-2.5 py-1.5 text-[11px] text-[#F5C563]">
              {actionStatus}
            </div>
          )}

          <div className="flex flex-wrap gap-1.5 font-sans">
            <button
              type="button"
              disabled={enablingNotifs}
              onClick={() => void handleEnableNotifications()}
              className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#E5A93B] px-2.5 py-1.5 text-[11px] font-bold text-[#09090B] hover:bg-[#F5C563] cursor-pointer disabled:opacity-60"
            >
              <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{enablingNotifs ? 'Enabling...' : 'Enable Notifs'}</span>
            </button>
            <button
              type="button"
              disabled={testingTurn}
              onClick={() => void handleTestTurn()}
              className="min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5A93B]/50 bg-[#18181B] px-2.5 py-1.5 text-[11px] font-semibold text-[#E5A93B] hover:bg-[#27272A] cursor-pointer disabled:opacity-60"
            >
              <Globe className={`h-3.5 w-3.5 shrink-0 ${testingTurn ? 'animate-spin' : ''}`} />
              <span>Test TURN</span>
            </button>
            <button
              type="button"
              disabled={sendingTest}
              onClick={() => void handleTestPush()}
              className="min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5A93B]/50 bg-[#18181B] px-2.5 py-1.5 text-[11px] font-semibold text-[#E5A93B] hover:bg-[#27272A] cursor-pointer disabled:opacity-60"
            >
              {sendingTest ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
              ) : (
                <PhoneCall className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>Test Push</span>
            </button>
            <button
              type="button"
              onClick={handleClearAllLogs}
              title="Clear logs"
              aria-label="Clear debug logs"
              className="min-h-[34px] inline-flex items-center justify-center rounded-lg border border-[#27272A] bg-[#18181B] px-2.5 py-1.5 text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-[#71717A]">
              <span>Step &amp; ICE Logs ({combinedLogs.length})</span>
              <span>Newest first</span>
            </div>
            <div className="max-h-40 overflow-y-auto rounded-xl border border-[#27272A] bg-[#050507] p-2 space-y-1">
              {combinedLogs.length === 0 ? (
                <p className="text-[#71717A]">No call or WebRTC ICE events logged yet.</p>
              ) : (
                combinedLogs.map((entry) => (
                  <div
                    key={entry.id}
                    className={`text-[10px] leading-snug break-words ${
                      entry.level === 'error'
                        ? 'text-red-300'
                        : entry.level === 'warn'
                          ? 'text-amber-300'
                          : 'text-[#D4D4D8]'
                    }`}
                  >
                    <span className="text-[#71717A]">{formatLogTime(entry.ts)}</span>{' '}
                    <span className="font-semibold text-[#E5A93B]">
                      [{entry.source}:{entry.step}]
                    </span>{' '}
                    <span>{entry.detail}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
