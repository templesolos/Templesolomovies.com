export type MafiaRole = 'mafia' | 'doctor' | 'detective' | 'villager';

export type MafiaFaction = 'mafia' | 'villagers';

export type MafiaPhase = 'night' | 'day_discuss' | 'day_vote' | 'finished';

export interface MafiaPlayer {
  uid: string;
  name: string;
  seat: number;
  alive: boolean;
  isBot?: boolean;
  connected?: boolean;
}

export interface MafiaConfig {
  players: Array<{ uid: string; name: string; isBot?: boolean }>;
  discussionSeconds?: number;
  voteSeconds?: number;
  nightSeconds?: number;
  seed?: number;
}

export interface MafiaDetectiveCheck {
  targetUid: string;
  targetName: string;
  isMafia: boolean;
  round: number;
}

export interface MafiaRoundAnnouncement {
  round: number;
  headline: string;
  detail: string;
  eliminatedUid: string | null;
  eliminatedName: string | null;
  eliminatedRole?: MafiaRole | null;
  savedByDoctor: boolean;
}

export interface MafiaGameState {
  game: 'mafia';
  round: number;
  phase: MafiaPhase;
  players: MafiaPlayer[];
  /** Hidden server map: playerUid -> role. Stripped by sanitizePublicMafiaState. */
  roles: Record<string, MafiaRole>;
  /** Night votes cast by living Mafia: mafiaUid -> targetUid. Stripped for non-Mafia. */
  nightKillVotes: Record<string, string>;
  /** Doctor's chosen save target for current night. Stripped from clients. */
  doctorSaveTarget: string | null;
  /** Detective's chosen inspect target for current night. Stripped from clients. */
  detectiveInspectTarget: string | null;
  /** Stored per-detective inspection results. Stripped for other players. */
  detectiveChecks: Record<string, MafiaDetectiveCheck[]>;
  /** Living players marked ready to jump straight from day discussion to vote. */
  readyToVoteUids: string[];
  /** Day elimination votes: voterUid -> targetUid | 'skip'. */
  dayVotes: Record<string, string>;
  lastAnnouncement: MafiaRoundAnnouncement | null;
  history: MafiaRoundAnnouncement[];
  winner: MafiaFaction | null;
  winReason: string | null;
  /** Only populated once phase === 'finished'. */
  revealedRoles: Record<string, MafiaRole> | null;
  nightSeconds: number;
  discussionSeconds: number;
  voteSeconds: number;
  moveCount: number;
}

export interface PublicMafiaState {
  game: 'mafia';
  round: number;
  phase: MafiaPhase;
  players: MafiaPlayer[];
  myUid: string;
  myRole: MafiaRole | null;
  /** Non-empty ONLY if viewer is Mafia (lists all Mafia uids) or game is finished. */
  fellowMafiaUids: string[];
  /** Viewer's own detective investigation results (ONLY if viewer is Detective). */
  myDetectiveChecks: MafiaDetectiveCheck[];
  /** Viewer's own current night submission target, if any. */
  myNightActionTarget: string | null;
  /** For Mafia viewers during night: current Mafia teammates' votes. */
  mafiaNightVotes: Record<string, string>;
  readyToVoteUids: string[];
  dayVotes: Record<string, string>;
  lastAnnouncement: MafiaRoundAnnouncement | null;
  history: MafiaRoundAnnouncement[];
  winner: MafiaFaction | null;
  winReason: string | null;
  /** Strictly null until phase === 'finished'. */
  revealedRoles: Record<string, MafiaRole> | null;
  nightSeconds: number;
  discussionSeconds: number;
  voteSeconds: number;
  moveCount: number;
  /** Total counts without exposing who is who during active play. */
  aliveCount: number;
  totalMafiaCount: number;
}

export type MafiaMove =
  | { type: 'night_kill'; playerUid: string; targetUid: string }
  | { type: 'night_save'; playerUid: string; targetUid: string }
  | { type: 'night_check'; playerUid: string; targetUid: string }
  | { type: 'ready_for_vote'; playerUid: string }
  | { type: 'day_vote'; playerUid: string; targetUid: string } // targetUid can be 'skip'
  | { type: 'advance_phase'; playerUid: string }; // host/system phase transition
