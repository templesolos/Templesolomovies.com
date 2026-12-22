import type {
  ConnectionDisconnectedReason,
  ConnectionState,
  IAgoraRTCClient,
  IAgoraRTCRemoteUser,
  IMicrophoneAudioTrack,
  NetworkQuality,
  UID,
} from 'agora-rtc-sdk-ng';
import { getFreshIdToken } from '../lib/firebase';
import { subscribeAgoraAudioAutoplayFailed } from '../utils/agoraAutoplay';
import { loadAgoraRTC } from '../utils/loadAgoraRtc';
import { isLowDataModeActive } from '../utils/lowDataMode';
import { getGameServerUrl, resolveApiUrl } from './cloudinary';

// AgoraRTC log level is applied lazily inside loadAgoraRTC().

export type VoiceGameType =
  | 'ludo'
  | 'whot'
  | 'football'
  | 'blocks'
  | 'ayo'
  | 'draughts'
  | 'dominoes'
  | 'pool'
  | 'mafia'
  | 'drawguess';
export type VoiceRoomMode = '1on1' | 'group' | 'team';
export type VoiceChannelScope = 'all' | 'team';
export type VoiceMicMode = 'open' | 'ptt';
export type MicPermissionState = 'prompt' | 'granted' | 'denied' | 'unavailable';
export type VoiceConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';
export type VoiceNetworkQuality = 'good' | 'fair' | 'poor';

export interface VoiceParticipantDirectoryEntry {
  uid: string;
  displayName: string;
  teamId?: string | null;
}

export interface VoiceParticipant {
  uid: string;
  displayName: string;
  teamId: string | null;
  channel: VoiceChannelScope;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  micMode: VoiceMicMode;
  joinedAt: number;
  /** True when the remote peer was locally muted ("Mute for me") */
  locallyMuted: boolean;
  /** True when currently detecting live audio speech energy */
  isSpeakingNow: boolean;
}

export interface VoiceManagerSnapshot {
  roomId: string | null;
  connected: boolean;
  connectionState: VoiceConnectionState;
  networkQuality: VoiceNetworkQuality;
  micPermission: MicPermissionState;
  listenOnly: boolean;
  muted: boolean;
  deafened: boolean;
  micMode: VoiceMicMode;
  pttActive: boolean;
  channel: VoiceChannelScope;
  myUid: string | null;
  myTeamId: string | null;
  localSpeaking: boolean;
  audioAutoplayBlocked: boolean;
  participants: VoiceParticipant[];
  errorMessage: string | null;
}

export interface JoinVoiceRoomOptions {
  gameType: VoiceGameType;
  roomCode: string;
  playerId: string;
  displayName: string;
  mode: VoiceRoomMode;
  teamId?: string | null;
  channel?: VoiceChannelScope;
  initialMuted?: boolean;
  micMode?: VoiceMicMode;
  requestMicImmediately?: boolean;
  participantDirectory?: VoiceParticipantDirectoryEntry[];
}

interface AgoraTokenApiResponse {
  token: string;
  appId: string;
  channelName: string;
  roomId: string;
  uid: string;
  userId?: string;
  expiresInSeconds: number;
  expiresAt: number;
  error?: string;
  code?: string;
}

interface RemoteParticipantRecord {
  uid: string;
  user: IAgoraRTCRemoteUser | null;
  hasAudioPublished: boolean;
  joinedAt: number;
  speakingHangoverUntil: number;
}

const SPEAK_LEVEL_THRESHOLD = 6;
const SPEAK_HANGOVER_MS = 320;
const SPEAK_DECAY_POLL_MS = 140;
const REFRESH_LEAD_MS = 10 * 60 * 1000; // Refresh 10 minutes before 1-hour token expiration

/**
 * Reusable Agora RTC Voice Chat Manager.
 * - Fetches short-lived (1h) Agora RTC tokens from `/api/agora-token` (Vercel or Express).
 * - Automatically refreshes tokens before expiry and handles Agora `token-privilege-will-expire`.
 * - Surfaces clear token/auth/room error messages while keeping gameplay running smoothly.
 */
export class VoiceChatManager {
  private listeners = new Set<(snap: VoiceManagerSnapshot) => void>();
  private client: IAgoraRTCClient | null = null;
  private localAudioTrack: IMicrophoneAudioTrack | null = null;
  private trackPublished = false;

  private remoteUsers = new Map<string, RemoteParticipantRecord>();
  private directoryMap = new Map<string, { displayName: string; teamId: string | null }>();
  private localMuteSet = new Set<string>();
  private blockedUidSet = new Set<string>();

  private currentOptions: JoinVoiceRoomOptions | null = null;
  private roomId: string | null = null;
  private roomMode: VoiceRoomMode = 'group';
  private myUid: string | null = null;
  private myDisplayName = 'Player';
  private myTeamId: string | null = null;
  private channel: VoiceChannelScope = 'all';

  private connectionState: VoiceConnectionState = 'idle';
  private networkQuality: VoiceNetworkQuality = 'good';
  private micPermission: MicPermissionState = 'prompt';
  private muted = false;
  private deafened = false;
  private micMode: VoiceMicMode = 'open';
  private pttActive = false;
  private localSpeaking = false;
  private localSpeakingUntil = 0;
  private audioAutoplayBlocked = false;
  private errorMessage: string | null = null;

  private destroyed = false;
  private unsubAutoplay: (() => void) | null = null;
  private speakDecayTimer: number | null = null;
  private tokenRefreshTimer: number | null = null;
  private refreshRetryTimer: number | null = null;
  private refreshInFlight: Promise<void> | null = null;
  private lastJoinEpoch = 0;
  private joinedAtSelf = Date.now();

  constructor() {
    this.unsubAutoplay = subscribeAgoraAudioAutoplayFailed(() => {
      if (this.destroyed || this.connectionState === 'idle') return;
      if (!this.audioAutoplayBlocked) {
        this.audioAutoplayBlocked = true;
        this.emitSnapshot();
      }
    });
  }

  public resumeRemoteAudio(): void {
    this.audioAutoplayBlocked = false;
    for (const rec of this.remoteUsers.values()) {
      try {
        rec.user?.audioTrack?.play();
        this.applyRemoteAudioVolume(rec);
      } catch {
        // Ignore playback resume errors
      }
    }
    this.emitSnapshot();
  }

  public updateSelfProfile(displayName?: string, teamId?: string | null): void {
    let changed = false;
    const nextName = (displayName || '').trim() || 'Player';
    if (displayName !== undefined && nextName !== this.myDisplayName) {
      this.myDisplayName = nextName;
      changed = true;
    }
    if (teamId !== undefined && (teamId ?? null) !== this.myTeamId) {
      this.myTeamId = teamId ?? null;
      this.reapplyAllRemoteAudioVolumes();
      changed = true;
    }
    if (changed) {
      this.emitSnapshot();
    }
  }

  public subscribe(listener: (snap: VoiceManagerSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public updateParticipantDirectory(entries?: VoiceParticipantDirectoryEntry[]): void {
    if (!entries) return;
    let changed = false;
    for (const entry of entries) {
      const uid = String(entry.uid || '').trim();
      if (!uid) continue;
      const nextName = String(entry.displayName || '').trim() || 'Player';
      const nextTeam = entry.teamId ?? null;
      const prev = this.directoryMap.get(uid);
      if (!prev || prev.displayName !== nextName || prev.teamId !== nextTeam) {
        this.directoryMap.set(uid, { displayName: nextName, teamId: nextTeam });
        changed = true;
      }
    }
    if (changed) {
      this.reapplyAllRemoteAudioVolumes();
      this.emitSnapshot();
    }
  }

  public getSnapshot(): VoiceManagerSnapshot {
    const now = Date.now();
    const participants: VoiceParticipant[] = [];

    if (this.myUid && this.connectionState !== 'idle') {
      const transmitting = this.isTransmittingAudio();
      participants.push({
        uid: this.myUid,
        displayName: this.myDisplayName || 'You',
        teamId: this.myTeamId,
        channel: this.channel,
        muted: !transmitting,
        deafened: this.deafened,
        speaking: this.localSpeaking && transmitting,
        micMode: this.micMode,
        joinedAt: this.joinedAtSelf,
        locallyMuted: false,
        isSpeakingNow: this.localSpeaking && transmitting && now < this.localSpeakingUntil,
      });
    }

    for (const rec of this.remoteUsers.values()) {
      if (this.blockedUidSet.has(rec.uid)) continue;
      const meta = this.directoryMap.get(rec.uid);
      const locallyMuted = this.localMuteSet.has(rec.uid);
      const isSpeaking =
        rec.hasAudioPublished &&
        now < rec.speakingHangoverUntil &&
        !locallyMuted &&
        !this.deafened;

      participants.push({
        uid: rec.uid,
        displayName: meta?.displayName || `Player ${rec.uid.slice(0, 4).toUpperCase()}`,
        teamId: meta?.teamId ?? null,
        channel: this.roomMode === 'team' ? this.channel : 'all',
        muted: !rec.hasAudioPublished,
        deafened: false,
        speaking: isSpeaking,
        micMode: 'open',
        joinedAt: rec.joinedAt,
        locallyMuted,
        isSpeakingNow: isSpeaking,
      });
    }

    return {
      roomId: this.roomId,
      connected: this.connectionState === 'connected',
      connectionState: this.connectionState,
      networkQuality: this.networkQuality,
      micPermission: this.micPermission,
      listenOnly: !this.localAudioTrack,
      muted: this.muted,
      deafened: this.deafened,
      micMode: this.micMode,
      pttActive: this.pttActive,
      channel: this.channel,
      myUid: this.myUid,
      myTeamId: this.myTeamId,
      localSpeaking: this.localSpeaking,
      audioAutoplayBlocked: this.audioAutoplayBlocked,
      participants,
      errorMessage: this.errorMessage,
    };
  }

  private emitSnapshot(): void {
    if (this.destroyed) return;
    const snap = this.getSnapshot();
    for (const cb of this.listeners) {
      try {
        cb(snap);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  private isTransmittingAudio(): boolean {
    if (!this.localAudioTrack || this.deafened || this.muted) return false;
    if (this.micMode === 'ptt') return this.pttActive;
    return true;
  }

  private applyLocalTrackState(): void {
    const transmitting = this.isTransmittingAudio();
    if (this.localAudioTrack) {
      void this.localAudioTrack.setMuted(!transmitting).catch(() => {});
    }
    if (!transmitting && this.localSpeaking) {
      this.localSpeaking = false;
      this.localSpeakingUntil = 0;
    }
  }

  private shouldHearRemoteUid(remoteUid: string): boolean {
    if (this.deafened || this.localMuteSet.has(remoteUid) || this.blockedUidSet.has(remoteUid)) {
      return false;
    }
    if (this.roomMode === 'team' && this.channel === 'team') {
      const remoteMeta = this.directoryMap.get(remoteUid);
      if (this.myTeamId && remoteMeta?.teamId && remoteMeta.teamId !== this.myTeamId) {
        return false;
      }
    }
    return true;
  }

  private applyRemoteAudioVolume(rec: RemoteParticipantRecord): void {
    const track = rec.user?.audioTrack;
    if (!track) return;
    try {
      track.setVolume(this.shouldHearRemoteUid(rec.uid) ? 100 : 0);
    } catch {
      // Ignore track state race
    }
  }

  private reapplyAllRemoteAudioVolumes(): void {
    for (const rec of this.remoteUsers.values()) {
      this.applyRemoteAudioVolume(rec);
    }
  }

  private startSpeakDecayMonitor(): void {
    if (this.speakDecayTimer !== null || typeof window === 'undefined') return;
    this.speakDecayTimer = window.setInterval(() => {
      if (this.destroyed) return;
      const now = Date.now();
      let changed = false;

      if (this.localSpeaking && now >= this.localSpeakingUntil) {
        this.localSpeaking = false;
        changed = true;
      }

      for (const rec of this.remoteUsers.values()) {
        if (rec.speakingHangoverUntil > 0 && now >= rec.speakingHangoverUntil) {
          rec.speakingHangoverUntil = 0;
          changed = true;
        }
      }

      if (changed) {
        this.emitSnapshot();
      }
    }, SPEAK_DECAY_POLL_MS);
  }

  public async requestMicrophoneAccess(): Promise<boolean> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.micPermission = 'unavailable';
      this.emitSnapshot();
      return false;
    }

    if (this.localAudioTrack) {
      this.micPermission = 'granted';
      await this.publishLocalTrackIfConnected();
      this.applyLocalTrackState();
      this.emitSnapshot();
      return true;
    }

    try {
      const AgoraRTC = await loadAgoraRTC();
      const encoderConfig = isLowDataModeActive() ? 'speech_low_quality' : 'speech_standard';
      const track = await AgoraRTC.createMicrophoneAudioTrack({
        AEC: true,
        ANS: true,
        AGC: true,
        DTX: true,
        encoderConfig,
      });

      if (this.destroyed) {
        track.stop();
        track.close();
        return false;
      }

      this.localAudioTrack = track;
      this.micPermission = 'granted';
      this.applyLocalTrackState();
      await this.publishLocalTrackIfConnected();
      this.emitSnapshot();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '');
      const name = err instanceof Error ? err.name : '';
      if (
        name === 'NotAllowedError' ||
        name === 'PermissionDeniedError' ||
        name === 'SecurityError' ||
        /permission denied|notallowed/i.test(msg)
      ) {
        this.micPermission = 'denied';
      } else {
        this.micPermission = 'unavailable';
      }
      this.emitSnapshot();
      return false;
    }
  }

  private async publishLocalTrackIfConnected(): Promise<void> {
    if (!this.client || !this.localAudioTrack || this.trackPublished) return;
    if (this.connectionState !== 'connected') return;
    try {
      await this.client.publish([this.localAudioTrack]);
      this.trackPublished = true;
    } catch (err) {
      console.warn('[AgoraVoice] Could not publish microphone track:', err);
    }
  }

  private async fetchAgoraToken(
    opts: JoinVoiceRoomOptions,
    forceFreshAuth = false
  ): Promise<AgoraTokenApiResponse> {
    const idToken = await getFreshIdToken(forceFreshAuth).catch(() => null);
    if (!idToken) {
      throw new Error('Please log in to your Temple Cinema account to join voice chat.');
    }

    const primaryEndpoint = resolveApiUrl('/api/agora-token');
    const gameServerBase = getGameServerUrl();
    const requestPayload = JSON.stringify({
      channelName: opts.roomCode,
      roomId: opts.roomCode,
      roomCode: opts.roomCode,
      gameType: opts.gameType,
      userId: opts.playerId,
    });

    let res: Response;
    try {
      res = await fetch(primaryEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: requestPayload,
      });
      if (
        res.status === 404 &&
        gameServerBase &&
        !primaryEndpoint.startsWith(gameServerBase)
      ) {
        res = await fetch(`${gameServerBase}/api/agora-token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: requestPayload,
        });
      }
    } catch {
      throw new Error(
        'Network error while requesting voice token. Check your connection and tap Retry.'
      );
    }

    let data: AgoraTokenApiResponse | null = null;
    try {
      data = (await res.json()) as AgoraTokenApiResponse;
    } catch {
      throw new Error(`Voice token server returned an unexpected response (HTTP ${res.status}).`);
    }

    if (!res.ok || !data?.token || !data?.appId) {
      const serverMsg =
        data?.error ||
        (res.status === 401
          ? 'Please log in to your Temple Cinema account to use voice chat.'
          : res.status === 403
            ? 'Only players in this game room can join voice chat.'
            : `Could not obtain voice token (HTTP ${res.status}).`);
      throw new Error(serverMsg);
    }

    return data;
  }

  public async retryJoin(): Promise<void> {
    if (!this.currentOptions || this.destroyed) return;
    await this.joinRoom(this.currentOptions);
  }

  public async joinRoom(opts: JoinVoiceRoomOptions): Promise<void> {
    if (this.destroyed) return;
    const epoch = ++this.lastJoinEpoch;

    // Tear down any previous channel cleanly before joining the next one
    await this.leaveAgoraClientOnly();

    this.currentOptions = opts;
    this.roomMode = opts.mode;
    this.myDisplayName = opts.displayName || 'Player';
    this.myTeamId = opts.teamId ?? null;
    this.channel = opts.channel ?? (opts.mode === 'team' ? 'team' : 'all');
    this.muted = Boolean(opts.initialMuted);
    this.micMode = opts.micMode || 'open';
    this.connectionState = 'connecting';
    this.audioAutoplayBlocked = false;
    this.errorMessage = null;
    this.joinedAtSelf = Date.now();
    this.updateParticipantDirectory(opts.participantDirectory);
    this.emitSnapshot();

    try {
      // Request mic permission politely if user isn't starting muted; denial falls back to listen-only
      if (opts.requestMicImmediately !== false && !this.muted) {
        await this.requestMicrophoneAccess();
      }
      if (this.destroyed || epoch !== this.lastJoinEpoch) return;

      // 1. Fetch verified 1-hour Agora RTC token from /api/agora-token BEFORE joining voice
      const tokenRes = await this.fetchAgoraToken(opts, false);
      if (this.destroyed || epoch !== this.lastJoinEpoch) return;

      this.roomId = tokenRes.channelName;
      this.myUid = tokenRes.uid;

      // 2. Create Agora RTC client & attach real-time event listeners
      const AgoraRTC = await loadAgoraRTC();
      const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
      this.client = client;
      this.attachClientListeners(client, epoch);

      // 3. Join the Agora RTC channel using the server-issued token and App ID
      await client.join(tokenRes.appId, tokenRes.channelName, tokenRes.token, tokenRes.uid);
      if (this.destroyed || epoch !== this.lastJoinEpoch) {
        await client.leave().catch(() => {});
        return;
      }

      client.enableAudioVolumeIndicator();
      this.connectionState = 'connected';
      this.errorMessage = null;

      // Publish microphone track if permission was granted
      if (this.localAudioTrack) {
        this.applyLocalTrackState();
        await this.publishLocalTrackIfConnected();
      }

      // 4. Schedule automatic token refresh before the 1-hour token expires
      this.scheduleTokenRefresh(tokenRes.expiresAt);
      this.startSpeakDecayMonitor();
      this.emitSnapshot();
    } catch (err) {
      if (this.destroyed || epoch !== this.lastJoinEpoch) return;
      this.connectionState = 'disconnected';
      this.errorMessage =
        err instanceof Error
          ? err.message
          : 'Could not connect to voice chat (game continues normally).';
      await this.leaveAgoraClientOnly();
      this.emitSnapshot();
    }
  }

  private attachClientListeners(client: IAgoraRTCClient, epoch: number): void {
    const isStale = () => this.destroyed || epoch !== this.lastJoinEpoch || this.client !== client;

    client.on('user-joined', (user) => {
      if (isStale()) return;
      const uid = String(user.uid);
      if (!this.remoteUsers.has(uid)) {
        this.remoteUsers.set(uid, {
          uid,
          user,
          hasAudioPublished: user.hasAudio,
          joinedAt: Date.now(),
          speakingHangoverUntil: 0,
        });
        this.emitSnapshot();
      }
    });

    client.on('user-left', (user) => {
      if (isStale()) return;
      const uid = String(user.uid);
      this.remoteUsers.delete(uid);
      this.emitSnapshot();
    });

    client.on('user-published', async (user, mediaType) => {
      if (isStale() || mediaType !== 'audio') return;
      const uid = String(user.uid);
      try {
        await client.subscribe(user, 'audio');
        if (isStale()) return;
        const existing = this.remoteUsers.get(uid);
        const rec: RemoteParticipantRecord = existing || {
          uid,
          user,
          hasAudioPublished: true,
          joinedAt: Date.now(),
          speakingHangoverUntil: 0,
        };
        rec.user = user;
        rec.hasAudioPublished = true;
        this.remoteUsers.set(uid, rec);

        user.audioTrack?.play();
        this.applyRemoteAudioVolume(rec);
        this.emitSnapshot();
      } catch (err) {
        console.warn('[AgoraVoice] Failed subscribing to remote audio:', err);
      }
    });

    client.on('user-unpublished', (user, mediaType) => {
      if (isStale() || mediaType !== 'audio') return;
      const uid = String(user.uid);
      const rec = this.remoteUsers.get(uid);
      if (rec) {
        rec.hasAudioPublished = false;
        rec.speakingHangoverUntil = 0;
        this.emitSnapshot();
      }
    });

    client.on('volume-indicator', (volumes: Array<{ level: number; uid: UID }>) => {
      if (isStale()) return;
      const now = Date.now();
      let changed = false;

      for (const entry of volumes) {
        const uidStr = String(entry.uid);
        const isMe = entry.uid === 0 || (this.myUid !== null && uidStr === this.myUid);

        if (isMe) {
          if (entry.level > SPEAK_LEVEL_THRESHOLD && this.isTransmittingAudio()) {
            this.localSpeakingUntil = now + SPEAK_HANGOVER_MS;
            if (!this.localSpeaking) {
              this.localSpeaking = true;
              changed = true;
            }
          }
        } else {
          const rec = this.remoteUsers.get(uidStr);
          if (rec && entry.level > SPEAK_LEVEL_THRESHOLD && this.shouldHearRemoteUid(uidStr)) {
            const wasSpeaking = now < rec.speakingHangoverUntil;
            rec.speakingHangoverUntil = now + SPEAK_HANGOVER_MS;
            if (!wasSpeaking) changed = true;
          }
        }
      }

      if (changed) {
        this.emitSnapshot();
      }
    });

    client.on('network-quality', (stats: NetworkQuality) => {
      if (isStale()) return;
      const worst = Math.max(stats.uplinkNetworkQuality, stats.downlinkNetworkQuality);
      let nextQuality: VoiceNetworkQuality = 'good';
      if (worst >= 4) nextQuality = 'poor';
      else if (worst === 3) nextQuality = 'fair';

      if (nextQuality !== this.networkQuality) {
        this.networkQuality = nextQuality;
        this.emitSnapshot();
      }
    });

    client.on(
      'connection-state-change',
      (curState: ConnectionState, _revState: ConnectionState, reason?: ConnectionDisconnectedReason) => {
        if (isStale()) return;
        if (curState === 'CONNECTED') {
          this.connectionState = 'connected';
          this.errorMessage = null;
        } else if (curState === 'RECONNECTING') {
          this.connectionState = 'reconnecting';
          this.networkQuality = 'poor';
        } else if (curState === 'DISCONNECTED') {
          this.connectionState = 'disconnected';
          if (reason && reason !== 'LEAVE') {
            this.errorMessage = 'Voice disconnected — tap Retry to reconnect.';
          }
        }
        this.emitSnapshot();
      }
    );

    // SDK notifies ~30 seconds before token expires
    client.on('token-privilege-will-expire', () => {
      if (isStale()) return;
      void this.refreshAgoraToken();
    });

    // If device slept past expiration, obtain a fresh token & rejoin automatically
    client.on('token-privilege-did-expire', () => {
      if (isStale() || !this.currentOptions) return;
      void this.joinRoom(this.currentOptions);
    });
  }

  private scheduleTokenRefresh(expiresAtMs: number): void {
    if (this.tokenRefreshTimer) {
      window.clearTimeout(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
    if (this.refreshRetryTimer) {
      window.clearTimeout(this.refreshRetryTimer);
      this.refreshRetryTimer = null;
    }

    const msUntilExpiry = expiresAtMs - Date.now();
    // Refresh 10 minutes before the 1-hour expiry (or at half-TTL for shorter lifetimes)
    const refreshDelay = Math.max(
      30_000,
      msUntilExpiry > REFRESH_LEAD_MS * 1.5
        ? msUntilExpiry - REFRESH_LEAD_MS
        : Math.floor(msUntilExpiry * 0.75)
    );

    this.tokenRefreshTimer = window.setTimeout(() => {
      void this.refreshAgoraToken();
    }, refreshDelay);
  }

  private async refreshAgoraToken(): Promise<void> {
    if (this.destroyed || !this.currentOptions || !this.client) return;
    if (this.refreshInFlight) return this.refreshInFlight;

    const opts = this.currentOptions;
    const targetClient = this.client;

    this.refreshInFlight = (async () => {
      try {
        const fresh = await this.fetchAgoraToken(opts, true);
        if (this.destroyed || this.client !== targetClient) return;
        await targetClient.renewToken(fresh.token);
        this.errorMessage = null;
        this.scheduleTokenRefresh(fresh.expiresAt);
        this.emitSnapshot();
      } catch (err) {
        if (this.destroyed || this.client !== targetClient) return;
        const msg =
          err instanceof Error ? err.message : 'Failed to refresh voice chat token.';
        this.errorMessage = `Voice token refresh failed: ${msg}`;
        this.emitSnapshot();

        // Retry once after 15s before token actually expires
        if (this.refreshRetryTimer) {
          window.clearTimeout(this.refreshRetryTimer);
        }
        this.refreshRetryTimer = window.setTimeout(() => {
          if (!this.destroyed && this.client === targetClient) {
            void this.refreshAgoraToken();
          }
        }, 15_000);
      } finally {
        this.refreshInFlight = null;
      }
    })();

    return this.refreshInFlight;
  }

  public async setMuted(nextMuted: boolean): Promise<void> {
    this.muted = nextMuted;
    if (!nextMuted && !this.localAudioTrack) {
      await this.requestMicrophoneAccess();
    }
    this.applyLocalTrackState();
    this.emitSnapshot();
  }

  public setDeafened(nextDeafened: boolean): void {
    this.deafened = nextDeafened;
    this.applyLocalTrackState();
    this.reapplyAllRemoteAudioVolumes();
    this.emitSnapshot();
  }

  public async setMicMode(mode: VoiceMicMode): Promise<void> {
    this.micMode = mode;
    if (mode === 'open' && !this.muted && !this.localAudioTrack) {
      await this.requestMicrophoneAccess();
    }
    this.applyLocalTrackState();
    this.emitSnapshot();
  }

  public async setPttActive(active: boolean): Promise<void> {
    if (this.pttActive === active) return;
    this.pttActive = active;
    if (active && this.micMode === 'ptt' && !this.localAudioTrack) {
      await this.requestMicrophoneAccess();
    }
    if (active && this.muted) {
      this.muted = false;
    }
    this.applyLocalTrackState();
    this.emitSnapshot();
  }

  public setRemotePlayerMuted(uid: string, mutedForMe: boolean): void {
    if (mutedForMe) {
      this.localMuteSet.add(uid);
    } else {
      this.localMuteSet.delete(uid);
    }
    const rec = this.remoteUsers.get(uid);
    if (rec) {
      this.applyRemoteAudioVolume(rec);
    }
    this.emitSnapshot();
  }

  public setBlockedUids(blocked: Set<string>): void {
    this.blockedUidSet = new Set(blocked);
    this.reapplyAllRemoteAudioVolumes();
    this.emitSnapshot();
  }

  public setChannel(channel: VoiceChannelScope): void {
    const resolved: VoiceChannelScope = this.roomMode === 'team' ? channel : 'all';
    if (this.channel === resolved) return;
    this.channel = resolved;
    this.reapplyAllRemoteAudioVolumes();
    this.emitSnapshot();
  }

  private async leaveAgoraClientOnly(): Promise<void> {
    if (this.tokenRefreshTimer) {
      window.clearTimeout(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
    if (this.refreshRetryTimer) {
      window.clearTimeout(this.refreshRetryTimer);
      this.refreshRetryTimer = null;
    }

    const oldClient = this.client;
    this.client = null;
    this.trackPublished = false;

    if (oldClient) {
      try {
        oldClient.removeAllListeners();
        await oldClient.leave();
      } catch {
        // Ignore leave errors on stale clients
      }
    }
    this.remoteUsers.clear();
  }

  public leaveRoom(): void {
    this.lastJoinEpoch += 1;
    void this.leaveAgoraClientOnly();
    this.roomId = null;
    this.connectionState = 'idle';
    this.localSpeaking = false;
    this.localSpeakingUntil = 0;
    this.audioAutoplayBlocked = false;
    this.pttActive = false;
    this.errorMessage = null;
    this.emitSnapshot();
  }

  public destroy(): void {
    this.destroyed = true;
    this.unsubAutoplay?.();
    this.unsubAutoplay = null;
    this.leaveRoom();
    if (this.speakDecayTimer !== null) {
      window.clearInterval(this.speakDecayTimer);
      this.speakDecayTimer = null;
    }
    if (this.localAudioTrack) {
      try {
        this.localAudioTrack.stop();
        this.localAudioTrack.close();
      } catch {
        // Ignore cleanup errors
      }
      this.localAudioTrack = null;
    }
    this.listeners.clear();
  }
}
