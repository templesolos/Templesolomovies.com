export const WHATSAPP_CHANNEL_URL =
  'https://whatsapp.com/channel/0029VbD1VkL9sBI2TwMNmg3I';

export const TELEGRAM_CHANNEL_URL = 'https://t.me/templesolosmovies';

export type MovieGenre = string;

export type HomeCategoryChip =
  | 'All'
  | 'Movies'
  | 'Series'
  | 'Music'
  | 'Anime'
  | 'Nollywood'
  | 'K-Drama'
  | 'AI Movies';

export type MovieQuality = '4K UHD' | '1080p HD' | '720p HD' | '480p HD' | '360p HD';

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  durationLabel: string;
  coverUrl: string;
  previewUrl: string | null;
  externalUrl: string;
  boomplayUrl: string;
  spotifyUrl: string;
  spotifyUri?: string;
  provider: 'spotify' | 'deezer' | 'boomplay';
}

export interface MusicArtist {
  id: string;
  name: string;
  imageUrl: string;
  followers?: number;
  genres?: string[];
  externalUrl: string;
  spotifyUrl: string;
  boomplayUrl: string;
  provider: 'spotify' | 'deezer' | 'boomplay';
}

export interface MusicAlbum {
  id: string;
  title: string;
  artist: string;
  coverUrl: string;
  releaseDate?: string;
  totalTracks?: number;
  externalUrl: string;
  spotifyUrl: string;
  boomplayUrl: string;
  provider: 'spotify' | 'deezer' | 'boomplay';
}

export type MusicSearchType = 'track' | 'artist' | 'album';

export interface SeriesEpisode {
  id: string;
  season: number;
  episode: number;
  title: string;
  duration: string;
  videoUrl: string;
  synopsis?: string;
}

export interface MovieMetadata {
  title: string;
  genre: MovieGenre;
  genres?: string[];
  language?: string;
  category?: Exclude<HomeCategoryChip, 'All'>;
  country?: string;
  year: number;
  duration: string;
  quality: MovieQuality;
  director: string;
  synopsis: string;
  imdbRating?: number;
  posterUrl: string;
  backdropUrl?: string;
  trailerUrl?: string;
  videoUrl: string;
  ageRating?: string;
  mediaKind?: 'video' | 'music';
  artist?: string;
  musicGenre?: string;
}

export interface Movie extends MovieMetadata {
  id: string;
  uploader: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  downloads: number;
  featured: boolean;
  isSeeded?: boolean;
  ownerUid?: string;
  vaultOrigin?: string;
  sourceType?: 'vault' | 'archive' | 'tmdb';
  externalId?: string;
  createdAt: string;
  cloudinaryPublicId?: string;
  posterPublicId?: string;
  videoPublicId?: string;
  cloudinaryUploaded?: boolean;
  episodes?: SeriesEpisode[];
  audioLanguages?: string[];
  subtitleLanguages?: string[];
}

export interface UpcomingMovie {
  id: string;
  title: string;
  genre: MovieGenre;
  genres?: string[];
  language?: string;
  releaseDate: string; // YYYY-MM-DD
  duration: string;
  quality: MovieQuality;
  director: string;
  synopsis: string;
  posterUrl: string;
  trailerUrl?: string;
  sourceType?: 'vault' | 'archive' | 'tmdb';
  externalId?: string;
  subscriberCount: number;
  createdAt: string;
}

export interface MovieReview {
  reviewId: string;
  movieId: string;
  userId: string;
  authorName: string;
  rating: number;
  headline: string;
  body: string;
  containsSpoilers: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface WatchProgressEntry {
  movieId: string;
  userId: string;
  progressSeconds: number;
  durationSeconds: number;
  updatedAtMs: number;
}

export type VideoQualitySetting = 'auto' | '360p' | '480p' | '720p' | '1080p';
export type DownloadQualitySetting = '360p' | '480p' | '720p' | '1080p';
export type DownloadQualityTier = '360p' | '720p' | '1080p' | '4K';

export interface DownloadTask {
  id: string;
  movieId: string;
  title: string;
  posterUrl: string;
  fileName: string;
  quality: DownloadQualityTier;
  status: 'downloading' | 'paused' | 'completed' | 'error';
  receivedBytes: number;
  totalBytes: number;
  speedBps: number;
  errorMessage?: string;
  sourceUrl?: string;
  offlineAvailable: boolean;
  updatedAt: number;
}

export interface MovieRequestItem {
  id: string;
  title: string;
  year?: number;
  country?: string;
  notes?: string;
  requestedBy: string;
  upvotes: number;
  status: 'pending' | 'added';
  createdAt: string;
}

export interface BrokenLinkReport {
  id: string;
  movieId: string;
  movieTitle: string;
  reason: string;
  details?: string;
  reportedBy: string;
  status: 'open' | 'resolved';
  createdAt: string;
}

export interface AppSettings {
  videoQuality: VideoQualitySetting;
  downloadQuality: DownloadQualitySetting;
  downloadWifiOnly: boolean;
  notificationsEnabled: boolean;
  callAlertsEnabled: boolean;
  messageAlertsEnabled: boolean;
  batterySaverEnabled: boolean;
}

export type ChatRoomId = 'general' | 'requests' | 'drops';

export interface MovieChatReference {
  id: string;
  title: string;
  genre: string;
  year: number;
  quality: string;
  posterUrl: string;
}

export interface ChatMessage {
  id: string;
  room: ChatRoomId;
  userId: string;
  username: string;
  authorUsername?: string;
  text: string;
  timestamp: string;
  isSystem?: boolean;
  deleted?: boolean;
  optimistic?: boolean;
  failed?: boolean;
  clientId?: string;
  movieRef?: MovieChatReference;
  likedBy?: string[];
  reactions?: Record<string, string[]>;
}

export interface OnlineUser {
  userId: string;
  username: string;
  room: ChatRoomId;
}

export interface WatchPartyParticipant {
  userId: string;
  username: string;
}

export interface WatchPartyState {
  roomCode: string;
  movieId: string;
  isPlaying: boolean;
  currentTime: number;
  updatedAt: number;
  hostUserId: string;
  hostName: string;
  participants: WatchPartyParticipant[];
}

export interface ChessRoomMovePayload {
  fromRow: number;
  fromCol: number;
  toRow: number;
  toCol: number;
  promotion?: 'q' | 'r' | 'b' | 'n';
  san: string;
  byColor: 'w' | 'b';
  ply: number;
}

export interface ChessRoomParticipant {
  userId: string;
  username: string;
  color: 'w' | 'b';
}

export interface ChessRoomSummary {
  roomCode: string;
  hostName: string;
  playersCount: number;
  status: 'waiting' | 'playing' | 'finished';
  createdAt: number;
}

export interface ChessRoomState {
  roomCode: string;
  hostUserId: string;
  hostName: string;
  players: ChessRoomParticipant[];
  moves: ChessRoomMovePayload[];
  turn: 'w' | 'b';
  status: 'waiting' | 'playing' | 'finished';
  resignedBy?: 'w' | 'b' | null;
  winner?: 'w' | 'b' | null;
  updatedAt: number;
}

export type ArcadeGameId =
  | 'ludo'
  | 'runner'
  | 'football'
  | 'blocks'
  | 'whot'
  | 'chess'
  | 'ayo'
  | 'draughts'
  | 'dominoes'
  | 'pool'
  | 'mafia'
  | 'drawguess';

export interface ArcadeRoomParticipant {
  userId: string;
  username: string;
  seatIndex: number;
  transport: 'online' | 'bluetooth';
}

export interface ArcadeRoomState {
  roomCode: string;
  gameId: ArcadeGameId;
  hostUserId: string;
  participants: ArcadeRoomParticipant[];
  updatedAt: number;
}

export type ServerWsEvent =
  | {
      type: 'server:version';
      version: string;
      builtAt?: string;
    }
  | {
      type: 'ws:init';
      movies: Movie[];
      messages: ChatMessage[];
      onlineUsers: OnlineUser[];
    }
  | {
      type: 'movie:created';
      movie: Movie;
    }
  | {
      type: 'movie:deleted';
      movieId: string;
    }
  | {
      type: 'movie:download_updated';
      movieId: string;
      downloads: number;
    }
  | {
      type: 'upcoming:created';
      upcoming: UpcomingMovie;
    }
  | {
      type: 'upcoming:deleted';
      releaseId: string;
    }
  | {
      type: 'upcoming:subscriber_updated';
      releaseId: string;
      subscriberCount: number;
    }
  | {
      type: 'chat:message';
      message: ChatMessage;
    }
  | {
      type: 'chat:like_updated';
      messageId: string;
      likedBy: string[];
    }
  | {
      type: 'chat:reaction_updated';
      messageId: string;
      reactions: Record<string, string[]>;
    }
  | {
      type: 'presence:update';
      onlineUsers: OnlineUser[];
    }
  | {
      type: 'party:state';
      party: WatchPartyState;
    }
  | {
      type: 'party:error';
      message: string;
    }
  | {
      type: 'chess:rooms';
      rooms: ChessRoomSummary[];
    }
  | {
      type: 'chess:state';
      room: ChessRoomState;
    }
  | {
      type: 'chess:left';
      roomCode: string;
    }
  | {
      type: 'chess:error';
      message: string;
    }
  | {
      type: 'arcade:state';
      room: ArcadeRoomState;
    }
  | {
      type: 'arcade:event';
      roomCode: string;
      gameId: ArcadeGameId;
      fromUserId: string;
      fromName: string;
      payload: Record<string, unknown>;
      ts: number;
    }
  | {
      type: 'arcade:signal';
      roomCode: string;
      gameId: ArcadeGameId;
      fromUserId: string;
      fromName: string;
      signal: Record<string, unknown>;
    }
  | {
      type: 'arcade:error';
      message: string;
    }
  | {
      type: 'call-offer';
      callId: string;
      fromUid: string;
      fromName: string;
      fromAvatar: string;
      toUid: string;
      mode: CallMode;
      isGroup: boolean;
      groupId?: string;
      groupName?: string;
      participantUids: string[];
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'call-answer';
      callId: string;
      fromUid: string;
      toUid: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'ice-candidate';
      callId: string;
      fromUid: string;
      toUid: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: 'call-ringing';
      callId: string;
      fromUid: string;
      toUid: string;
    }
  | {
      type: 'call-decline';
      callId: string;
      fromUid: string;
      toUid: string;
      reason?: 'declined' | 'privacy_blocked';
    }
  | {
      type: 'call-cancel';
      callId: string;
      fromUid: string;
      toUid: string;
    }
  | {
      type: 'call-end';
      callId: string;
      fromUid: string;
      toUid: string;
      reason?: string;
    }
  | {
      type: 'call-busy';
      callId: string;
      fromUid: string;
      toUid: string;
    }
  | {
      type: 'call-state';
      callId: string;
      fromUid: string;
      toUid: string;
      muted: boolean;
      cameraOff: boolean;
      mode?: CallMode;
    }
  | {
      type: 'call-timeout';
      callId: string;
      toUid: string;
    }
  | {
      type: 'call-error';
      callId?: string;
      message: string;
    };

export type ClientWsEvent =
  | {
      type: 'user:join';
      userId: string;
      username: string;
      room: ChatRoomId;
    }
  | {
      type: 'user:rename';
      username: string;
    }
  | {
      type: 'room:switch';
      room: ChatRoomId;
    }
  | {
      type: 'chat:send';
      id: string;
      room: ChatRoomId;
      userId: string;
      username: string;
      text: string;
      movieRef?: MovieChatReference;
    }
  | {
      type: 'chat:like';
      messageId: string;
      userId: string;
    }
  | {
      type: 'chat:react';
      messageId: string;
      userId: string;
      emoji: string;
    }
  | {
      type: 'party:join';
      roomCode: string;
      movieId?: string;
      userId: string;
      username: string;
    }
  | {
      type: 'party:leave';
      roomCode: string;
      userId: string;
    }
  | {
      type: 'party:sync';
      roomCode: string;
      movieId: string;
      isPlaying: boolean;
      currentTime: number;
      userId: string;
    }
  | {
      type: 'chess:list';
    }
  | {
      type: 'chess:create';
      userId: string;
      username: string;
      preferredColor?: 'w' | 'b' | 'random';
    }
  | {
      type: 'chess:join';
      roomCode: string;
      userId: string;
      username: string;
    }
  | {
      type: 'chess:move';
      roomCode: string;
      userId: string;
      move: ChessRoomMovePayload;
    }
  | {
      type: 'chess:resign';
      roomCode: string;
      userId: string;
    }
  | {
      type: 'chess:rematch';
      roomCode: string;
      userId: string;
    }
  | {
      type: 'chess:leave';
      roomCode: string;
      userId: string;
    }
  | {
      type: 'arcade:join';
      roomCode: string;
      gameId: ArcadeGameId;
      userId: string;
      username: string;
      transport?: 'online' | 'bluetooth';
    }
  | {
      type: 'arcade:event';
      roomCode: string;
      gameId: ArcadeGameId;
      userId: string;
      payload: Record<string, unknown>;
    }
  | {
      type: 'arcade:signal';
      roomCode: string;
      gameId: ArcadeGameId;
      userId: string;
      signal: Record<string, unknown>;
    }
  | {
      type: 'arcade:leave';
      roomCode: string;
      userId: string;
    }
  | {
      type: 'client:power_mode';
      lowPower: boolean;
      inBackground: boolean;
      refreshIntervalMs: number;
    }
  | {
      type: 'call:register';
      userId: string;
      username: string;
      idToken?: string;
    }
  | {
      type: 'call-offer';
      callId: string;
      fromUid: string;
      fromName: string;
      fromAvatar: string;
      toUid: string;
      mode: CallMode;
      isGroup: boolean;
      groupId?: string;
      groupName?: string;
      participantUids: string[];
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'call-answer';
      callId: string;
      fromUid: string;
      toUid: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'ice-candidate';
      callId: string;
      fromUid: string;
      toUid: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: 'call-ringing';
      callId: string;
      fromUid: string;
      toUid: string;
    }
  | {
      type: 'call-decline';
      callId: string;
      fromUid: string;
      toUid: string;
      reason?: 'declined' | 'privacy_blocked';
    }
  | {
      type: 'call-cancel';
      callId: string;
      fromUid: string;
      toUid: string;
    }
  | {
      type: 'call-end';
      callId: string;
      fromUid: string;
      toUid: string;
      reason?: string;
    }
  | {
      type: 'call-state';
      callId: string;
      fromUid: string;
      toUid: string;
      muted: boolean;
      cameraOff: boolean;
      mode?: CallMode;
    };

export interface MemberProfile {
  uid: string;
  displayName: string;
  username: string;
  bio: string;
  avatarUrl: string;
  coverPhoto?: string;
  birthday?: string;
  location?: string;
  relationship?: string;
  note?: string;
  favoriteGenre?: MovieGenre;
  followersCount: number;
  followingCount: number;
  reelsCount: number;
  role?: 'user' | 'admin';
  usernameChangedAtMs?: number;
  usernameConfirmed?: boolean;
  isPrivate?: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ReelPost {
  reelId: string;
  authorUid: string;
  authorName: string;
  authorUsername?: string;
  authorAvatarUrl: string;
  videoUrl: string;
  storagePath: string;
  caption: string;
  title?: string;
  thumbnailUrl?: string;
  movieId?: string;
  movieTitle?: string;
  moviePosterUrl?: string;
  durationSec: number;
  fileSizeBytes: number;
  likesCount: number;
  commentsCount: number;
  viewsCount: number;
  sharesCount: number;
  isAd?: boolean;
  isSponsored?: boolean;
  isVerified?: boolean;
  isCatalogReel?: boolean;
  isAiGenerated?: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SavedReelItem {
  reelId: string;
  userId: string;
  authorUid: string;
  authorName: string;
  authorUsername: string;
  authorAvatarUrl: string;
  videoUrl: string;
  caption: string;
  movieId: string;
  movieTitle: string;
  durationSec: number;
  viewsCount: number;
  savedAtMs: number;
}

export interface ReelComment {
  commentId: string;
  reelId: string;
  authorUid: string;
  authorName: string;
  authorUsername?: string;
  authorAvatarUrl: string;
  parentId?: string;
  text: string;
  deleted?: boolean;
  deletedAtMs?: number;
  optimistic?: boolean;
  failed?: boolean;
  clientId?: string;
  createdAtMs: number;
}

export interface SharedReelCard {
  reelId: string;
  caption: string;
  videoUrl: string;
  authorName: string;
  authorUid: string;
}

export interface SharedMovieCard {
  movieId: string;
  title: string;
  genre: string;
  year: number;
  quality: string;
  posterUrl: string;
}

export interface PrivateChatThread {
  chatId: string;
  participantA: string;
  participantB: string;
  participants: string[];
  participantNames: Record<string, string>;
  participantAvatars: Record<string, string>;
  lastMessageText: string;
  lastMessageType: 'text' | 'reel' | 'movie';
  lastSenderUid: string;
  lastMessageAtMs: number;
  unreadCounts: Record<string, number>;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PrivateChatMessage {
  messageId: string;
  chatId: string;
  participantA: string;
  participantB: string;
  participants: string[];
  senderUid: string;
  senderName: string;
  senderUsername?: string;
  text: string;
  deleted?: boolean;
  deletedAtMs?: number;
  optimistic?: boolean;
  failed?: boolean;
  clientId?: string;
  messageType: 'text' | 'reel' | 'movie';
  sharedReel?: SharedReelCard;
  sharedMovie?: SharedMovieCard;
  reactions: Record<string, string[]>;
  createdAtMs: number;
  updatedAtMs: number;
}

export type NotificationType =
  | 'follow'
  | 'like'
  | 'comment'
  | 'message'
  | 'mention'
  | 'submission_new'
  | 'submission_approved'
  | 'submission_rejected'
  | 'missed_call';

export interface UserNotificationItem {
  notificationId: string;
  recipientUid: string;
  actorUid: string;
  actorName: string;
  actorAvatarUrl: string;
  type: NotificationType;
  targetId?: string;
  previewText: string;
  read: boolean;
  createdAtMs: number;
}

export type SubmissionType = 'music' | 'movie_request' | 'movie';
export type SubmissionStatus = 'pending' | 'approved' | 'rejected';

export interface SubmissionRecord {
  id: string;
  type: SubmissionType;
  user_id: string;
  user_name: string;
  user_avatar: string;
  title: string;
  artist_or_year: string;
  description: string;
  file_url: string;
  cover_url: string;
  storage_path?: string;
  status: SubmissionStatus;
  reviewed_by?: string;
  reviewed_at_ms?: number;
  reject_reason?: string;
  music_genre?: string;
  duration?: string;
  quality?: MovieQuality;
  country?: string;
  file_name?: string;
  file_size_bytes?: number;
  mime_type?: string;
  cloudinary_public_id?: string;
  poster_public_id?: string;
  approved_movie_id?: string;
  upvotes?: number;
  created_at_ms: number;
  updated_at_ms: number;
}

export type MusicSubmissionStatus = 'pending' | 'approved' | 'rejected';

export interface MusicSubmission {
  submissionId: string;
  submitterUid: string;
  submitterName: string;
  submitterAvatarUrl: string;
  title: string;
  artist: string;
  musicGenre: string;
  director: string;
  year: number;
  duration: string;
  quality: MovieQuality;
  country?: string;
  synopsis: string;
  posterUrl: string;
  audioUrl: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  cloudinaryPublicId?: string;
  posterPublicId?: string;
  status: MusicSubmissionStatus;
  reviewNote?: string;
  approvedMovieId?: string;
  reviewedByUid?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export type CallPrivacySetting = 'everyone' | 'friends' | 'nobody';

export interface MessengerUser {
  id: string;
  name: string;
  avatar: string;
  isOnline: boolean;
  lastSeenMs: number;
  showActive: boolean;
  whoCanCallMe?: CallPrivacySetting;
  note?: string;
  noteUpdatedAtMs?: number;
  updatedAtMs: number;
}

export type FriendshipStatus = 'pending' | 'accepted';

export interface Friendship {
  friendshipId: string;
  userId: string;
  friendId: string;
  participantA: string;
  participantB: string;
  participants: string[];
  userNames: Record<string, string>;
  userAvatars: Record<string, string>;
  status: FriendshipStatus;
  createdAtMs: number;
  updatedAtMs: number;
}

export type ConversationMessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'emoji'
  | 'movie'
  | 'reel'
  | 'status_reply'
  | 'voice_note'
  | 'call_log';

export interface CallHistoryLog {
  mode: 'audio' | 'video';
  status: 'completed' | 'missed' | 'declined' | 'cancelled' | 'busy';
  durationSec: number;
  isGroup?: boolean;
  callId?: string;
}

export interface ConversationLastMessage {
  text: string;
  senderId: string;
  type: ConversationMessageType;
  seen: boolean;
  timestampMs: number;
}

export interface Conversation {
  id: string;
  participantA: string;
  participantB: string;
  participants: string[];
  participantNames: Record<string, string>;
  participantAvatars: Record<string, string>;
  lastMessage: ConversationLastMessage;
  unreadCount: Record<string, number>;
  typingBy: Record<string, number>;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface GroupConversation {
  id: string;
  name: string;
  avatar: string;
  creatorUid: string;
  participantUids: string[];
  participantNames: Record<string, string>;
  participantAvatars: Record<string, string>;
  lastMessage: ConversationLastMessage;
  unreadCount: Record<string, number>;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface GroupMessage {
  id: string;
  groupId: string;
  participantUids: string[];
  senderId: string;
  senderName: string;
  senderUsername?: string;
  senderAvatar: string;
  type: ConversationMessageType;
  content: string;
  mediaUrl?: string;
  attachmentName?: string;
  voiceDurationSec?: number;
  voiceWaveform?: number[];
  callHistory?: CallHistoryLog;
  sharedMovie?: SharedMovieCard;
  sharedReel?: SharedReelCard;
  deleted?: boolean;
  deletedAtMs?: number;
  clientId?: string;
  reactions: Record<string, string>;
  timestampMs: number;
  updatedAtMs: number;
  optimistic?: boolean;
  uploadProgressPct?: number;
  uploadFailed?: boolean;
}

export type CallMode = 'audio' | 'video';

export type CallSessionStatus =
  | 'ringing_outgoing'
  | 'ringing_incoming'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed'
  | 'ended';

export interface CallParticipantInfo {
  uid: string;
  displayName: string;
  avatarUrl: string;
  muted?: boolean;
  cameraOff?: boolean;
  connected?: boolean;
}

export interface CallSession {
  callId: string;
  channel?: string;
  type?: 'voice' | 'video';
  mode: CallMode;
  isGroup: boolean;
  groupId?: string;
  groupName?: string;
  initiatorUid: string;
  participantUids: string[];
  participants: CallParticipantInfo[];
  status: CallSessionStatus;
  iceTransportPolicy?: 'all' | 'relay';
  startedAtMs?: number;
  endedAtMs?: number;
  endReason?: 'completed' | 'missed' | 'declined' | 'cancelled' | 'busy' | 'failed';
}

export interface StatusReplyRef {
  statusId: string;
  statusType: 'image' | 'video' | 'text';
  previewText: string;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  participantA: string;
  participantB: string;
  participants: string[];
  senderId: string;
  receiverId?: string;
  senderName: string;
  senderUsername?: string;
  type: ConversationMessageType;
  content: string;
  mediaUrl?: string;
  attachmentName?: string;
  voiceDurationSec?: number;
  voiceWaveform?: number[];
  callHistory?: CallHistoryLog;
  sharedMovie?: SharedMovieCard;
  sharedReel?: SharedReelCard;
  statusReplyRef?: StatusReplyRef;
  deleted?: boolean;
  deletedAtMs?: number;
  clientId?: string;
  timestampMs: number;
  seen: boolean;
  reactions: Record<string, string>;
  updatedAtMs: number;
  optimistic?: boolean;
  uploadProgressPct?: number;
  uploadFailed?: boolean;
}

export type StatusType = 'image' | 'video' | 'text';
export type StatusReactionEmoji = '❤️' | '😂' | '😮' | '😢' | '👍' | '🔥';

export interface StatusViewerEntry {
  uid: string;
  name: string;
  avatar: string;
  viewedAtMs: number;
}

export interface UserStatus {
  id: string;
  userId: string;
  userName: string;
  userAvatar: string;
  type: StatusType;
  mediaUrl: string;
  storagePath?: string;
  text: string;
  bgColor: string;
  visibleToUids: string[];
  viewers: Record<string, StatusViewerEntry>;
  reactions: Record<string, StatusReactionEmoji>;
  createdAtMs: number;
  expiresAtMs: number;
  updatedAtMs: number;
}

export type PostAudience = 'public' | 'friends' | 'only_me';
export type PostMediaType = 'none' | 'image' | 'video';

export interface ProfilePostSharedSnapshot {
  authorId: string;
  authorName: string;
  authorAvatar: string;
  text: string;
  mediaUrl?: string;
  mediaType?: PostMediaType;
  createdAtMs: number;
}

export interface ProfilePostComment {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  text: string;
  parentCommentId?: string;
  createdAtMs: number;
  isSample?: boolean;
}

export interface ProfilePost {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  text: string;
  mediaUrl: string;
  mediaType: PostMediaType;
  storagePath?: string;
  audience: PostAudience;
  feeling?: string;
  taggedFriends?: string[];
  sharedPostId?: string;
  sharedSnapshot?: ProfilePostSharedSnapshot;
  likes: string[];
  commentsCount: number;
  createdAtMs: number;
  updatedAtMs: number;
  isSample?: boolean;
  sampleComments?: ProfilePostComment[];
}
