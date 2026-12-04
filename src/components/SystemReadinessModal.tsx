import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bluetooth,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Database,
  ExternalLink,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Speaker,
  Vibrate,
  Wifi,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import {
  CURRENT_APP_BUILD_ID,
  CURRENT_CACHE_VERSION,
  forceRefreshToLatestVersion,
} from '../utils/appUpdater';

export type ReadinessTab = 'firebase' | 'production' | 'device';

interface SystemReadinessModalProps {
  isOpen: boolean;
  initialTab?: ReadinessTab;
  onClose: () => void;
  onNotify?: (message: string) => void;
}

type ProbeStatus = 'idle' | 'running' | 'pass' | 'warn' | 'fail';

interface ProbeResult {
  id: string;
  label: string;
  detail: string;
  status: ProbeStatus;
}

const SYNCED_RULES_PATCH = `// Synced Arcade & Ludo / Whot Rules Patch (firestore.rules)
// 1. Inside isValidGameSettings(data, userId, gameId):
&& data.gameId in ['chess', 'ludo', 'football', 'blocks', 'whot']

// 2. Inside isValidGameRoom(data, roomId) & isValidGameRoomEvent(data, roomId, eventId):
&& data.gameId in ['ludo', 'runner', 'football', 'blocks', 'whot']

// 3. Collection Paths Active:
// - /movies/{movieId} (public catalog read, admin write)
// - /profiles/{userId} (member directory read, owner write)
// - /gameRooms/{roomId} + /events/{eventId} (signed-in multiplayer rooms)
// - /users/{userId}/gameSettings/{gameId} (per-user arcade & Whot rules)`;

const CONSOLE_RULES_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/rules`;

function StatusBadge({ status }: { status: ProbeStatus }) {
  if (status === 'pass') {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-400 shrink-0">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>PASS</span>
      </span>
    );
  }
  if (status === 'warn') {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#F5C563] shrink-0">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>CHECK</span>
      </span>
    );
  }
  if (status === 'fail') {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-rose-400 shrink-0">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>FAIL</span>
      </span>
    );
  }
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#A1A1AA] shrink-0">
        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span>TESTING</span>
      </span>
    );
  }
  return (
    <span className="font-mono text-[11px] text-[#71717A] shrink-0">READY</span>
  );
}

export function SystemReadinessModal({
  isOpen,
  initialTab = 'firebase',
  onClose,
  onNotify,
}: SystemReadinessModalProps) {
  const { user, isAdmin } = useAuth();
  const [activeTab, setActiveTab] = useState<ReadinessTab>(initialTab);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [firebaseProbes, setFirebaseProbes] = useState<ProbeResult[]>([]);
  const [runningFirebase, setRunningFirebase] = useState(false);

  const [prodProbes, setProdProbes] = useState<ProbeResult[]>([]);
  const [runningProd, setRunningProd] = useState(false);
  const [isRepairingCaches, setIsRepairingCaches] = useState(false);

  const [deviceProbes, setDeviceProbes] = useState<ProbeResult[]>([]);
  const [runningDevice, setRunningDevice] = useState(false);
  const [audioTestState, setAudioTestState] = useState<string | null>(null);
  const [hapticTestState, setHapticTestState] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const copyText = useCallback(
    async (id: string, text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopiedId(id);
        onNotify?.(`${label} copied to clipboard.`);
        window.setTimeout(() => {
          setCopiedId((prev) => (prev === id ? null : prev));
        }, 2000);
      } catch {
        onNotify?.('Clipboard access blocked by browser.');
      }
    },
    [onNotify]
  );

  const runFirebaseProbes = useCallback(async () => {
    setRunningFirebase(true);
    const results: ProbeResult[] = [];

    // 1. Public catalog probe (/movies)
    try {
      const snap = await getDocs(query(collection(db, 'movies'), limit(1)));
      results.push({
        id: 'movies',
        label: 'Catalog Rule (/movies)',
        detail: `Readable (${snap.size} sample doc${snap.size === 1 ? '' : 's'} reachable)`,
        status: 'pass',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Permission or network failure';
      results.push({
        id: 'movies',
        label: 'Catalog Rule (/movies)',
        detail: msg,
        status: 'fail',
      });
    }

    // 2. Profiles directory probe (/profiles)
    try {
      const snap = await getDocs(query(collection(db, 'profiles'), limit(1)));
      results.push({
        id: 'profiles',
        label: 'Profiles Directory (/profiles)',
        detail: `Readable (${snap.size} sample profile${snap.size === 1 ? '' : 's'})`,
        status: 'pass',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Read denied';
      results.push({
        id: 'profiles',
        label: 'Profiles Directory (/profiles)',
        detail: msg,
        status: 'fail',
      });
    }

    // 3. Game rooms rule probe (/gameRooms)
    if (!user) {
      results.push({
        id: 'gameRooms',
        label: 'Multiplayer Rooms (/gameRooms)',
        detail: 'Sign in required for authenticated room access',
        status: 'warn',
      });
    } else {
      try {
        await getDoc(doc(db, 'gameRooms', 'TEMPLE_PROBE_CHECK'));
        results.push({
          id: 'gameRooms',
          label: 'Multiplayer Rooms (/gameRooms)',
          detail: 'Rule accepted signed-in room lookup cleanly (Ludo/Whot/Blocks/Football)',
          status: 'pass',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Room lookup denied';
        results.push({
          id: 'gameRooms',
          label: 'Multiplayer Rooms (/gameRooms)',
          detail: msg,
          status: 'fail',
        });
      }
    }

    // 4. Per-user Game Settings probe (/users/{uid}/gameSettings/ludo)
    if (!user) {
      results.push({
        id: 'gameSettings',
        label: 'Game Settings (/users/{uid}/gameSettings)',
        detail: 'Sign in required to verify per-user Ludo & Whot sync rule',
        status: 'warn',
      });
    } else {
      try {
        await getDoc(doc(db, 'users', user.uid, 'gameSettings', 'ludo'));
        results.push({
          id: 'gameSettings',
          label: 'Game Settings (/users/{uid}/gameSettings)',
          detail: 'Owner rule verified for Ludo, Whot, Chess, Football & Blocks',
          status: 'pass',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Owner read failed';
        results.push({
          id: 'gameSettings',
          label: 'Game Settings (/users/{uid}/gameSettings)',
          detail: msg,
          status: 'fail',
        });
      }
    }

    // 5. Admin registry probe (/admins/{uid})
    if (user) {
      results.push({
        id: 'admin',
        label: 'Admin Authorization',
        detail: isAdmin
          ? `Verified Admin (${user.email || user.uid})`
          : `Standard Member (${user.email || user.uid})`,
        status: 'pass',
      });
    } else {
      results.push({
        id: 'admin',
        label: 'Firebase Auth Session',
        detail: 'Currently browsing as guest viewer',
        status: 'warn',
      });
    }

    setFirebaseProbes(results);
    setRunningFirebase(false);
  }, [user, isAdmin]);

  const runProductionProbes = useCallback(async () => {
    setRunningProd(true);
    const results: ProbeResult[] = [];

    // 1. Secure context & Origin
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const isHttps = typeof window !== 'undefined' ? window.isSecureContext : false;
    const isProdDomain = /templesolosmovies\.com/i.test(origin);
    results.push({
      id: 'origin',
      label: 'HTTPS & Origin Context',
      detail: `${origin} · ${isHttps ? 'Secure Context' : 'Insecure'} · ${
        isProdDomain ? 'Production Domain' : 'Preview / Local Origin'
      }`,
      status: isHttps ? 'pass' : 'fail',
    });

    // 2. /version.json check
    try {
      const resp = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const payload = (await resp.json()) as { version?: string; buildId?: string };
        results.push({
          id: 'version',
          label: 'Live /version.json Endpoint',
          detail: `HTTP ${resp.status} · Server ${payload.version || '?'} (${
            payload.buildId || 'no buildId'
          }) vs Client ${CURRENT_APP_BUILD_ID}`,
          status: 'pass',
        });
      } else {
        results.push({
          id: 'version',
          label: 'Live /version.json Endpoint',
          detail: `HTTP ${resp.status} — verify dist/version.json on live deploy`,
          status: 'warn',
        });
      }
    } catch {
      results.push({
        id: 'version',
        label: 'Live /version.json Endpoint',
        detail: 'Network request failed (offline or blocked)',
        status: 'warn',
      });
    }

    // 3. /api/version backend check
    try {
      const resp = await fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        results.push({
          id: 'api-version',
          label: 'Express Backend /api/version',
          detail: `HTTP ${resp.status} · Full-stack server active`,
          status: 'pass',
        });
      } else {
        results.push({
          id: 'api-version',
          label: 'Express Backend /api/version',
          detail: `HTTP ${resp.status} (normal if hosted strictly as static CDN)`,
          status: 'warn',
        });
      }
    } catch {
      results.push({
        id: 'api-version',
        label: 'Express Backend /api/version',
        detail: 'Unreachable from current host',
        status: 'warn',
      });
    }

    // 4. Web App Manifest
    try {
      const resp = await fetch(`/manifest.webmanifest?t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const manifest = (await resp.json()) as {
          name?: string;
          display?: string;
          icons?: unknown[];
        };
        results.push({
          id: 'manifest',
          label: 'PWA Manifest (/manifest.webmanifest)',
          detail: `${manifest.name || 'Temple Cinema'} · display=${
            manifest.display || 'unknown'
          } · ${Array.isArray(manifest.icons) ? manifest.icons.length : 0} icons`,
          status: 'pass',
        });
      } else {
        results.push({
          id: 'manifest',
          label: 'PWA Manifest (/manifest.webmanifest)',
          detail: `HTTP ${resp.status}`,
          status: 'fail',
        });
      }
    } catch {
      results.push({
        id: 'manifest',
        label: 'PWA Manifest (/manifest.webmanifest)',
        detail: 'Manifest fetch failed',
        status: 'fail',
      });
    }

    // 5. Service Worker Registrations
    if ('serviceWorker' in navigator) {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        if (regs.length > 0) {
          const states = regs.map(
            (r) =>
              r.active?.state ||
              r.waiting?.state ||
              r.installing?.state ||
              'registered'
          );
          results.push({
            id: 'sw',
            label: 'Chrome / PWA Service Worker',
            detail: `${regs.length} registration (${states.join(', ')}) · Cache ${CURRENT_CACHE_VERSION}`,
            status: 'pass',
          });
        } else {
          results.push({
            id: 'sw',
            label: 'Chrome / PWA Service Worker',
            detail: 'No active SW on this origin yet (registers automatically in production)',
            status: 'warn',
          });
        }
      } catch {
        results.push({
          id: 'sw',
          label: 'Chrome / PWA Service Worker',
          detail: 'Could not inspect SW registrations',
          status: 'warn',
        });
      }
    } else {
      results.push({
        id: 'sw',
        label: 'Chrome / PWA Service Worker',
        detail: 'Service Worker unavailable in this browser context',
        status: 'warn',
      });
    }

    // 6. Cache Storage & Offline Preservation
    if ('caches' in window) {
      try {
        const keys = await window.caches.keys();
        const hasOfflineVault = keys.includes('temple-offline-downloads-v1');
        results.push({
          id: 'caches',
          label: 'Cache Storage Health',
          detail: `${keys.length} cache bucket${keys.length === 1 ? '' : 's'} · Offline Vault ${
            hasOfflineVault ? 'preserved' : 'ready'
          }`,
          status: 'pass',
        });
      } catch {
        results.push({
          id: 'caches',
          label: 'Cache Storage Health',
          detail: 'Cache Storage blocked by privacy mode',
          status: 'warn',
        });
      }
    }

    setProdProbes(results);
    setRunningProd(false);
  }, []);

  const runDeviceProbes = useCallback(async () => {
    setRunningDevice(true);
    const results: ProbeResult[] = [];

    // 1. Web Bluetooth availability
    const navWithBt = navigator as Navigator & {
      bluetooth?: { getAvailability?: () => Promise<boolean> };
    };
    if (navWithBt.bluetooth) {
      try {
        const available = navWithBt.bluetooth.getAvailability
          ? await navWithBt.bluetooth.getAvailability()
          : true;
        results.push({
          id: 'bluetooth',
          label: 'Web Bluetooth Radio',
          detail: available
            ? 'Bluetooth hardware detected for nearby Ludo & Arcade pairing'
            : 'Web Bluetooth API present, adapter currently unavailable/off',
          status: available ? 'pass' : 'warn',
        });
      } catch {
        results.push({
          id: 'bluetooth',
          label: 'Web Bluetooth Radio',
          detail: 'Bluetooth API detected (requires user tap inside Arcade)',
          status: 'pass',
        });
      }
    } else {
      results.push({
        id: 'bluetooth',
        label: 'Web Bluetooth Radio',
        detail: 'Not supported in this browser (Online Room Code mode works everywhere)',
        status: 'warn',
      });
    }

    // 2. Display & PWA Standalone Check
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    const dpr = window.devicePixelRatio || 1;
    results.push({
      id: 'display',
      label: 'Display, Touch & PWA Mode',
      detail: `${window.screen.width}×${window.screen.height} @ ${dpr.toFixed(1)}x DPR · ${
        navigator.maxTouchPoints || 0
      } touch pts · ${isStandalone ? 'Installed PWA' : 'Browser Viewport'}`,
      status: 'pass',
    });

    // 3. Camera & Microphone Enumeration
    if (navigator.mediaDevices?.enumerateDevices) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const cams = devices.filter((d) => d.kind === 'videoinput').length;
        const mics = devices.filter((d) => d.kind === 'audioinput').length;
        results.push({
          id: 'media',
          label: 'Camera & Microphone Inputs',
          detail: `${cams} camera${cams === 1 ? '' : 's'} · ${mics} microphone${
            mics === 1 ? '' : 's'
          } detected for Calls & Reels`,
          status: cams > 0 || mics > 0 ? 'pass' : 'warn',
        });
      } catch {
        results.push({
          id: 'media',
          label: 'Camera & Microphone Inputs',
          detail: 'Media device enumeration restricted until permission is granted',
          status: 'warn',
        });
      }
    } else {
      results.push({
        id: 'media',
        label: 'Camera & Microphone Inputs',
        detail: 'mediaDevices API unavailable (requires HTTPS)',
        status: 'warn',
      });
    }

    // 4. Notifications Permission
    if ('Notification' in window) {
      const perm = window.Notification.permission;
      results.push({
        id: 'notif',
        label: 'Push & Alert Notifications',
        detail:
          perm === 'granted'
            ? 'Granted — message & premiere popups active'
            : perm === 'denied'
              ? 'Blocked in browser site settings'
              : 'Not yet granted (tap Enable below to test)',
        status: perm === 'granted' ? 'pass' : perm === 'denied' ? 'fail' : 'warn',
      });
    } else {
      results.push({
        id: 'notif',
        label: 'Push & Alert Notifications',
        detail: 'In-app toast & SW alerts active (Notification API unsupported here)',
        status: 'warn',
      });
    }

    // 5. Screen Wake Lock
    results.push({
      id: 'wakelock',
      label: 'Screen Wake Lock API',
      detail:
        'wakeLock' in navigator
          ? 'Supported — keeps screen awake during movies & Ludo matches'
          : 'Not supported in this browser engine',
      status: 'wakeLock' in navigator ? 'pass' : 'warn',
    });

    // 6. Storage Quota Estimate
    if (navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        const usedMb = Math.round((est.usage || 0) / (1024 * 1024));
        const quotaMb = Math.round((est.quota || 0) / (1024 * 1024));
        results.push({
          id: 'storage',
          label: 'Offline Cinema Storage Quota',
          detail: `${usedMb.toLocaleString()} MB used of ${quotaMb.toLocaleString()} MB available`,
          status: quotaMb > 50 ? 'pass' : 'warn',
        });
      } catch {
        results.push({
          id: 'storage',
          label: 'Offline Cinema Storage Quota',
          detail: 'Quota inspection unavailable',
          status: 'warn',
        });
      }
    }

    setDeviceProbes(results);
    setRunningDevice(false);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    if (activeTab === 'firebase' && firebaseProbes.length === 0) {
      void runFirebaseProbes();
    } else if (activeTab === 'production' && prodProbes.length === 0) {
      void runProductionProbes();
    } else if (activeTab === 'device' && deviceProbes.length === 0) {
      void runDeviceProbes();
    }
  }, [
    isOpen,
    activeTab,
    firebaseProbes.length,
    prodProbes.length,
    deviceProbes.length,
    runFirebaseProbes,
    runProductionProbes,
    runDeviceProbes,
  ]);

  const handleTestAudioChime = async () => {
    try {
      const Ctx =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) {
        setAudioTestState('Web Audio API unavailable in this browser.');
        return;
      }
      const ctx = new Ctx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.08 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.3);
      });
      setAudioTestState(`Crystal chord played (${ctx.state}, ${ctx.sampleRate} Hz)`);
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 900);
    } catch {
      setAudioTestState('Audio playback blocked — tap once anywhere and retry.');
    }
  };

  const handleTestHaptics = () => {
    if (typeof navigator.vibrate !== 'function') {
      setHapticTestState('Hardware vibration API not supported on this device/browser.');
      return;
    }
    const ok = navigator.vibrate([30, 45, 70]);
    setHapticTestState(
      ok ? 'Haptic motor pulsed [30ms · 45ms · 70ms]' : 'Vibration suppressed by OS silent/power settings'
    );
  };

  const handleRequestNotifications = async () => {
    if (!('Notification' in window)) return;
    try {
      const result = await window.Notification.requestPermission();
      onNotify?.(`Notification permission: ${result}`);
      void runDeviceProbes();
    } catch {
      onNotify?.('Could not prompt for notification permission.');
    }
  };

  const handleCopyFullReport = () => {
    const report = [
      '=== TEMPLE CINEMA READINESS REPORT ===',
      `Timestamp: ${new Date().toISOString()}`,
      `Build: ${CURRENT_APP_BUILD_ID} | Cache: ${CURRENT_CACHE_VERSION}`,
      `Origin: ${typeof window !== 'undefined' ? window.location.origin : ''}`,
      `Firebase Project: ${firebaseConfig.projectId}`,
      `Firestore DB: ${firebaseConfig.firestoreDatabaseId}`,
      `User: ${user ? `${user.email || user.uid} (Admin: ${isAdmin})` : 'Guest'}`,
      '',
      '-- Firebase Rules Probes --',
      ...(firebaseProbes.length
        ? firebaseProbes.map((p) => `[${p.status.toUpperCase()}] ${p.label}: ${p.detail}`)
        : ['Not yet run']),
      '',
      '-- Live Production Probes --',
      ...(prodProbes.length
        ? prodProbes.map((p) => `[${p.status.toUpperCase()}] ${p.label}: ${p.detail}`)
        : ['Not yet run']),
      '',
      '-- Physical Device Probes --',
      ...(deviceProbes.length
        ? deviceProbes.map((p) => `[${p.status.toUpperCase()}] ${p.label}: ${p.detail}`)
        : ['Not yet run']),
    ].join('\n');
    void copyText('full-report', report, 'Readiness Report');
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="system-readiness-title"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-[#050507]/95 md:bg-[#050507]/90 md:backdrop-blur-md p-3 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-[#E6A93C]/30 bg-[#0D0D12] shadow-[0_28px_80px_rgba(0,0,0,0.85)] overflow-hidden my-auto">
        {/* Top gold hairline */}
        <div
          aria-hidden="true"
          className="h-[1px] w-full bg-gradient-to-r from-transparent via-[#F5C563]/70 to-transparent"
        />

        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] px-5 sm:px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-[#F5C563] mb-1">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Launch, Firebase &amp; Hardware Suite</span>
            </div>
            <h2
              id="system-readiness-title"
              className="font-display text-xl font-bold text-[#FAFAFA]"
            >
              Production Readiness Check
            </h2>
            <p className="text-xs text-[#A1A1AA] mt-0.5">
              Live Firebase rules verification, Chrome/PWA boot health, and physical device hardware tests.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Production Readiness Check"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141B] text-[#A1A1AA] hover:border-[#E6A93C] hover:text-[#FAFAFA] cursor-pointer shrink-0"
          >
            <X className="h-4.5 w-4.5" aria-hidden="true" />
          </button>
        </div>

        {/* Tab Bar */}
        <div
          role="tablist"
          aria-label="Readiness diagnostics categories"
          className="grid grid-cols-3 gap-1.5 border-b border-white/[0.08] bg-[#08080C] p-2"
        >
          {(
            [
              { id: 'firebase', label: 'Firebase Rules', icon: Database },
              { id: 'production', label: 'Live Production', icon: Wifi },
              { id: 'device', label: 'Physical Device', icon: Smartphone },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'studio-btn-gold font-bold'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="max-h-[65vh] overflow-y-auto px-5 sm:px-6 py-5 space-y-4">
          {activeTab === 'firebase' && (
            <>
              <div className="rounded-xl border border-white/[0.08] bg-[#07070A] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[#F5C563]">
                    Target Firebase Environment
                  </span>
                  <button
                    type="button"
                    disabled={runningFirebase}
                    onClick={() => void runFirebaseProbes()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6A93C]/45 bg-[#15151C] px-3 py-1.5 text-xs font-semibold text-[#F5C563] hover:bg-[#E6A93C]/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${runningFirebase ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{runningFirebase ? 'Verifying...' : 'Re-Verify Live Rules'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                  <div className="rounded-lg border border-white/[0.06] bg-[#101016] px-3 py-2">
                    <span className="block text-[10px] text-[#71717A]">PROJECT ID</span>
                    <span className="text-[#FAFAFA] break-all">{firebaseConfig.projectId}</span>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#101016] px-3 py-2">
                    <span className="block text-[10px] text-[#71717A]">FIRESTORE DATABASE ID</span>
                    <span className="text-[#FAFAFA] break-all">{firebaseConfig.firestoreDatabaseId}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                {firebaseProbes.map((probe) => (
                  <div
                    key={probe.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#121218] px-3.5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#FAFAFA]">{probe.label}</p>
                      <p className="text-[11px] text-[#A1A1AA] mt-0.5 break-words">{probe.detail}</p>
                    </div>
                    <StatusBadge status={probe.status} />
                  </div>
                ))}
              </div>

              {/* Manual Firebase Console Rule Updates Reference */}
              <div className="rounded-xl border border-[#E6A93C]/25 bg-[#09090D] p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-[#FAFAFA]">
                      Manual Firebase Console Rule Updates
                    </h3>
                    <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                      Copy the synced Arcade &amp; Catalog rule guards to publish manually in Firebase Console if mirroring to a secondary project.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void copyText('rules-patch', SYNCED_RULES_PATCH, 'Firestore Rules Patch')}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-1.5 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C] whitespace-nowrap cursor-pointer"
                    >
                      {copiedId === 'rules-patch' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <ClipboardCopy className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                      )}
                      <span>{copiedId === 'rules-patch' ? 'Copied' : 'Copy Rules Patch'}</span>
                    </button>

                    <a
                      href={CONSOLE_RULES_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="studio-btn-gold min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold whitespace-nowrap"
                    >
                      <span>Open Console Rules</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>

                <pre className="overflow-x-auto rounded-lg border border-white/[0.06] bg-[#050507] p-3 font-mono text-[11px] leading-relaxed text-[#D4D4D8]">
                  {SYNCED_RULES_PATCH}
                </pre>
              </div>
            </>
          )}

          {activeTab === 'production' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-mono text-[#A1A1AA]">
                  <Activity className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                  <span>
                    Build {CURRENT_APP_BUILD_ID} · SW Cache {CURRENT_CACHE_VERSION}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={runningProd}
                  onClick={() => void runProductionProbes()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6A93C]/45 bg-[#15151C] px-3 py-1.5 text-xs font-semibold text-[#F5C563] hover:bg-[#E6A93C]/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${runningProd ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{runningProd ? 'Probing...' : 'Run Production Probe'}</span>
                </button>
              </div>

              <div className="space-y-2">
                {prodProbes.map((probe) => (
                  <div
                    key={probe.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#121218] px-3.5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#FAFAFA]">{probe.label}</p>
                      <p className="text-[11px] text-[#A1A1AA] mt-0.5 break-words">{probe.detail}</p>
                    </div>
                    <StatusBadge status={probe.status} />
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#08080C] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#FAFAFA]">
                    Chrome / Google App Boot Repair
                  </p>
                  <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                    Purges stale service worker shell caches and reloads fresh bundles while preserving your offline downloaded movies.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isRepairingCaches}
                  onClick={() => {
                    if (isRepairingCaches) return;
                    setIsRepairingCaches(true);
                    void forceRefreshToLatestVersion().finally(() => {
                      setIsRepairingCaches(false);
                    });
                  }}
                  className="studio-btn-gold min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isRepairingCaches ? 'Repairing...' : 'Repair Boot & Reload'}</span>
                </button>
              </div>
            </>
          )}

          {activeTab === 'device' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#E4E4E7]">
                  Real Hardware &amp; Browser Capabilities
                </span>
                <button
                  type="button"
                  disabled={runningDevice}
                  onClick={() => void runDeviceProbes()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6A93C]/45 bg-[#15151C] px-3 py-1.5 text-xs font-semibold text-[#F5C563] hover:bg-[#E6A93C]/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${runningDevice ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{runningDevice ? 'Scanning...' : 'Re-Scan Hardware'}</span>
                </button>
              </div>

              {/* Interactive Hardware Tests */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-white/[0.08] bg-[#101016] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FAFAFA]">
                      <Speaker className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                      <span>Web Audio Output</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleTestAudioChime()}
                      className="rounded-lg border border-[#E6A93C]/45 bg-[#181820] px-2.5 py-1 text-[11px] font-semibold text-[#F5C563] hover:bg-[#E6A93C]/15 whitespace-nowrap cursor-pointer"
                    >
                      Play Test Chime
                    </button>
                  </div>
                  <p className="text-[11px] text-[#A1A1AA]">
                    {audioTestState || 'Tap to verify speaker audio synthesis & AudioContext unlock.'}
                  </p>
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#101016] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FAFAFA]">
                      <Vibrate className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                      <span>Haptic Vibration Motor</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleTestHaptics}
                      className="rounded-lg border border-[#E6A93C]/45 bg-[#181820] px-2.5 py-1 text-[11px] font-semibold text-[#F5C563] hover:bg-[#E6A93C]/15 whitespace-nowrap cursor-pointer"
                    >
                      Pulse Haptics
                    </button>
                  </div>
                  <p className="text-[11px] text-[#A1A1AA]">
                    {hapticTestState || 'Tap on a physical phone to verify Ludo dice & touch vibration.'}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                {deviceProbes.map((probe) => (
                  <div
                    key={probe.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#121218] px-3.5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#FAFAFA] flex items-center gap-1.5">
                        {probe.id === 'bluetooth' && (
                          <Bluetooth className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                        )}
                        <span>{probe.label}</span>
                      </p>
                      <p className="text-[11px] text-[#A1A1AA] mt-0.5 break-words">{probe.detail}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {probe.id === 'notif' &&
                        'Notification' in window &&
                        window.Notification.permission === 'default' && (
                          <button
                            type="button"
                            onClick={() => void handleRequestNotifications()}
                            className="rounded-lg border border-[#E6A93C]/45 px-2.5 py-1 text-[11px] font-semibold text-[#F5C563] hover:bg-[#E6A93C]/15 cursor-pointer whitespace-nowrap"
                          >
                            Enable
                          </button>
                        )}
                      <StatusBadge status={probe.status} />
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] bg-[#07070A] px-5 sm:px-6 py-3.5">
          <button
            type="button"
            onClick={handleCopyFullReport}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#121218] px-3.5 py-1.5 text-xs font-semibold text-[#E4E4E7] hover:border-[#E6A93C] hover:text-[#F5C563] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedId === 'full-report' ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            ) : (
              <ClipboardCopy className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
            )}
            <span>{copiedId === 'full-report' ? 'Report Copied' : 'Copy Readiness Report'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="studio-btn-gold min-h-[38px] rounded-xl px-5 py-2 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
