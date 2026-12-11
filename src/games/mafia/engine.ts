import type {
  MafiaConfig,
  MafiaFaction,
  MafiaGameState,
  MafiaMove,
  MafiaPlayer,
  MafiaRole,
  MafiaRoundAnnouncement,
  PublicMafiaState,
} from './types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function computeMafiaRoleCounts(playerCount: number): {
  mafia: number;
  doctor: number;
  detective: number;
  villager: number;
} {
  // About 1 Mafia per 4 players, balanced cleanly from 5 to 12 players
  const mafia = playerCount <= 6 ? 1 : playerCount <= 9 ? 2 : 3;
  const doctor = 1;
  const detective = 1;
  const villager = Math.max(0, playerCount - mafia - doctor - detective);
  return { mafia, doctor, detective, villager };
}

export function createMafiaGame(config: MafiaConfig): MafiaGameState {
  if (!config.players || config.players.length < 5 || config.players.length > 12) {
    throw new Error('Temple Mafia requires 5 to 12 players.');
  }

  const rand = mulberry32(config.seed ?? Math.floor(Date.now() % 1_000_000_000));
  const counts = computeMafiaRoleCounts(config.players.length);

  const deck: MafiaRole[] = [
    ...Array<MafiaRole>(counts.mafia).fill('mafia'),
    ...Array<MafiaRole>(counts.doctor).fill('doctor'),
    ...Array<MafiaRole>(counts.detective).fill('detective'),
    ...Array<MafiaRole>(counts.villager).fill('villager'),
  ];

  // Fisher-Yates shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }

  const players: MafiaPlayer[] = config.players.map((p, idx) => ({
    uid: p.uid,
    name: p.name.trim() || `Player ${idx + 1}`,
    seat: idx,
    alive: true,
    isBot: Boolean(p.isBot),
    connected: true,
  }));

  const roles: Record<string, MafiaRole> = {};
  players.forEach((p, idx) => {
    roles[p.uid] = deck[idx];
  });

  return {
    game: 'mafia',
    round: 1,
    phase: 'night',
    players,
    roles,
    nightKillVotes: {},
    doctorSaveTarget: null,
    detectiveInspectTarget: null,
    detectiveChecks: {},
    readyToVoteUids: [],
    dayVotes: {},
    lastAnnouncement: null,
    history: [],
    winner: null,
    winReason: null,
    revealedRoles: null,
    nightSeconds: config.nightSeconds ?? 30,
    discussionSeconds: config.discussionSeconds ?? 45,
    voteSeconds: config.voteSeconds ?? 30,
    moveCount: 0,
  };
}

function getLivingPlayers(state: MafiaGameState): MafiaPlayer[] {
  return state.players.filter((p) => p.alive);
}

export function checkGameOver(state: MafiaGameState): {
  isOver: boolean;
  winner: MafiaFaction | null;
  reason: string | null;
} {
  if (state.phase === 'finished' && state.winner) {
    return { isOver: true, winner: state.winner, reason: state.winReason };
  }

  const alive = getLivingPlayers(state);
  const aliveMafia = alive.filter((p) => state.roles[p.uid] === 'mafia').length;
  const aliveOthers = alive.length - aliveMafia;

  if (aliveMafia === 0) {
    return {
      isOver: true,
      winner: 'villagers',
      reason: 'All Mafia infiltrators have been banished from the Temple.',
    };
  }

  if (aliveMafia >= aliveOthers) {
    return {
      isOver: true,
      winner: 'mafia',
      reason: 'The Mafia now equal or outnumber the remaining townsfolk.',
    };
  }

  return { isOver: false, winner: null, reason: null };
}

export function areAllNightActionsSubmitted(state: MafiaGameState): boolean {
  if (state.phase !== 'night') return false;
  const alive = getLivingPlayers(state);
  const aliveMafia = alive.filter((p) => state.roles[p.uid] === 'mafia');
  const aliveDoctor = alive.find((p) => state.roles[p.uid] === 'doctor');
  const aliveDetective = alive.find((p) => state.roles[p.uid] === 'detective');

  const mafiaDone = aliveMafia.every((m) => Boolean(state.nightKillVotes[m.uid]));
  const docDone = !aliveDoctor || Boolean(state.doctorSaveTarget);
  const detDone = !aliveDetective || Boolean(state.detectiveInspectTarget);
  return mafiaDone && docDone && detDone;
}

export function getLegalMoves(state: MafiaGameState, playerUid: string): MafiaMove[] {
  if (state.phase === 'finished') return [];
  const actor = state.players.find((p) => p.uid === playerUid);
  if (!actor || !actor.alive) return [];

  const living = getLivingPlayers(state);
  const role = state.roles[playerUid];

  if (state.phase === 'night') {
    if (role === 'mafia') {
      return living
        .filter((t) => state.roles[t.uid] !== 'mafia')
        .map((t) => ({ type: 'night_kill', playerUid, targetUid: t.uid }));
    }
    if (role === 'doctor') {
      return living.map((t) => ({ type: 'night_save', playerUid, targetUid: t.uid }));
    }
    if (role === 'detective') {
      return living
        .filter((t) => t.uid !== playerUid)
        .map((t) => ({ type: 'night_check', playerUid, targetUid: t.uid }));
    }
    return [];
  }

  if (state.phase === 'day_discuss') {
    if (state.readyToVoteUids.includes(playerUid)) return [];
    return [{ type: 'ready_for_vote', playerUid }];
  }

  if (state.phase === 'day_vote') {
    const moves: MafiaMove[] = living
      .filter((t) => t.uid !== playerUid)
      .map((t) => ({ type: 'day_vote', playerUid, targetUid: t.uid }));
    moves.push({ type: 'day_vote', playerUid, targetUid: 'skip' });
    return moves;
  }

  return [];
}

function finalizeWinnerState(
  state: MafiaGameState,
  winner: MafiaFaction,
  reason: string
): MafiaGameState {
  return {
    ...state,
    phase: 'finished',
    winner,
    winReason: reason,
    revealedRoles: { ...state.roles },
  };
}

function resolveNightPhase(state: MafiaGameState): MafiaGameState {
  const living = getLivingPlayers(state);
  const livingUids = new Set(living.map((p) => p.uid));

  // Tally Mafia kill votes
  const tally: Record<string, number> = {};
  for (const [mafiaUid, targetUid] of Object.entries(state.nightKillVotes)) {
    if (!livingUids.has(mafiaUid) || !livingUids.has(targetUid)) continue;
    tally[targetUid] = (tally[targetUid] || 0) + 1;
  }

  let killTargetUid: string | null = null;
  let topCount = 0;
  for (const [targetUid, count] of Object.entries(tally)) {
    if (count > topCount) {
      topCount = count;
      killTargetUid = targetUid;
    }
  }

  // Record Detective investigation result privately
  const nextDetectiveChecks: Record<string, MafiaGameState['detectiveChecks'][string]> = {
    ...state.detectiveChecks,
  };
  const aliveDetective = living.find((p) => state.roles[p.uid] === 'detective');
  if (
    aliveDetective &&
    state.detectiveInspectTarget &&
    livingUids.has(state.detectiveInspectTarget)
  ) {
    const targetPlayer = state.players.find((p) => p.uid === state.detectiveInspectTarget);
    if (targetPlayer) {
      const prev = nextDetectiveChecks[aliveDetective.uid] || [];
      nextDetectiveChecks[aliveDetective.uid] = [
        ...prev,
        {
          targetUid: targetPlayer.uid,
          targetName: targetPlayer.name,
          isMafia: state.roles[targetPlayer.uid] === 'mafia',
          round: state.round,
        },
      ];
    }
  }

  const savedByDoctor = Boolean(killTargetUid && state.doctorSaveTarget === killTargetUid);
  const victim =
    killTargetUid && !savedByDoctor
      ? state.players.find((p) => p.uid === killTargetUid) || null
      : null;

  const nextPlayers = state.players.map((p) =>
    victim && p.uid === victim.uid ? { ...p, alive: false } : p
  );

  const announcement: MafiaRoundAnnouncement = victim
    ? {
        round: state.round,
        headline: `${victim.name} was silenced in the night`,
        detail: `Dawn breaks over the Temple. ${victim.name} did not survive the shadows.`,
        eliminatedUid: victim.uid,
        eliminatedName: victim.name,
        eliminatedRole: null,
        savedByDoctor: false,
      }
    : savedByDoctor
      ? {
          round: state.round,
          headline: 'The Doctor guarded the night!',
          detail: 'Someone was marked by the Mafia, but the Temple Doctor saved them in time.',
          eliminatedUid: null,
          eliminatedName: null,
          eliminatedRole: null,
          savedByDoctor: true,
        }
      : {
          round: state.round,
          headline: 'A quiet night in the Temple',
          detail: 'Dawn breaks without a casualty. Discuss carefully before the vote.',
          eliminatedUid: null,
          eliminatedName: null,
          eliminatedRole: null,
          savedByDoctor: false,
        };

  let nextState: MafiaGameState = {
    ...state,
    phase: 'day_discuss',
    players: nextPlayers,
    nightKillVotes: {},
    doctorSaveTarget: null,
    detectiveInspectTarget: null,
    detectiveChecks: nextDetectiveChecks,
    readyToVoteUids: [],
    dayVotes: {},
    lastAnnouncement: announcement,
    history: [...state.history, announcement],
    moveCount: state.moveCount + 1,
  };

  const over = checkGameOver(nextState);
  if (over.isOver && over.winner && over.reason) {
    nextState = finalizeWinnerState(nextState, over.winner, over.reason);
  }
  return nextState;
}

function resolveDayVotePhase(state: MafiaGameState): MafiaGameState {
  const living = getLivingPlayers(state);
  const livingUids = new Set(living.map((p) => p.uid));

  const tally: Record<string, number> = {};
  for (const [voterUid, targetUid] of Object.entries(state.dayVotes)) {
    if (!livingUids.has(voterUid)) continue;
    if (targetUid !== 'skip' && !livingUids.has(targetUid)) continue;
    tally[targetUid] = (tally[targetUid] || 0) + 1;
  }

  let maxVotes = 0;
  let leaders: string[] = [];
  for (const [targetUid, count] of Object.entries(tally)) {
    if (count > maxVotes) {
      maxVotes = count;
      leaders = [targetUid];
    } else if (count === maxVotes) {
      leaders.push(targetUid);
    }
  }

  // Tie or 'skip' wins or zero votes -> nobody is eliminated
  const eliminatedUid =
    maxVotes > 0 && leaders.length === 1 && leaders[0] !== 'skip' ? leaders[0] : null;
  const eliminatedPlayer = eliminatedUid
    ? state.players.find((p) => p.uid === eliminatedUid) || null
    : null;

  const nextPlayers = state.players.map((p) =>
    eliminatedPlayer && p.uid === eliminatedPlayer.uid ? { ...p, alive: false } : p
  );

  const announcement: MafiaRoundAnnouncement = eliminatedPlayer
    ? {
        round: state.round,
        headline: `${eliminatedPlayer.name} was exiled by the council`,
        detail: `The Temple council reached a verdict. ${eliminatedPlayer.name} now watches as a muted spirit.`,
        eliminatedUid: eliminatedPlayer.uid,
        eliminatedName: eliminatedPlayer.name,
        eliminatedRole: null,
        savedByDoctor: false,
      }
    : {
        round: state.round,
        headline: 'The council split — no one exiled',
        detail: 'A tied or skipped vote spared everyone. Night falls once more.',
        eliminatedUid: null,
        eliminatedName: null,
        eliminatedRole: null,
        savedByDoctor: false,
      };

  let nextState: MafiaGameState = {
    ...state,
    round: state.round + 1,
    phase: 'night',
    players: nextPlayers,
    nightKillVotes: {},
    doctorSaveTarget: null,
    detectiveInspectTarget: null,
    readyToVoteUids: [],
    dayVotes: {},
    lastAnnouncement: announcement,
    history: [...state.history, announcement],
    moveCount: state.moveCount + 1,
  };

  const over = checkGameOver(nextState);
  if (over.isOver && over.winner && over.reason) {
    nextState = finalizeWinnerState(nextState, over.winner, over.reason);
  }
  return nextState;
}

export function applyMove(
  state: MafiaGameState,
  move: MafiaMove
): { ok: true; state: MafiaGameState } | { ok: false; error: string } {
  if (state.phase === 'finished') {
    return { ok: false, error: 'Game has already finished.' };
  }

  if (move.type === 'advance_phase') {
    if (state.phase === 'night') {
      return { ok: true, state: resolveNightPhase(state) };
    }
    if (state.phase === 'day_discuss') {
      return {
        ok: true,
        state: {
          ...state,
          phase: 'day_vote',
          readyToVoteUids: [],
          dayVotes: {},
          moveCount: state.moveCount + 1,
        },
      };
    }
    if (state.phase === 'day_vote') {
      return { ok: true, state: resolveDayVotePhase(state) };
    }
    return { ok: false, error: 'Cannot advance from current phase.' };
  }

  const actor = state.players.find((p) => p.uid === move.playerUid);
  if (!actor) return { ok: false, error: 'Player not found in this Temple Mafia match.' };
  if (!actor.alive) return { ok: false, error: 'Eliminated spectators cannot act.' };

  const actorRole = state.roles[actor.uid];

  if (move.type === 'night_kill') {
    if (state.phase !== 'night') return { ok: false, error: 'Night kill only allowed at night.' };
    if (actorRole !== 'mafia') return { ok: false, error: 'Only Mafia can vote for a night target.' };
    const target = state.players.find((p) => p.uid === move.targetUid && p.alive);
    if (!target) return { ok: false, error: 'Target must be an alive player.' };
    if (state.roles[target.uid] === 'mafia') {
      return { ok: false, error: 'Mafia cannot target another Mafia member.' };
    }
    return {
      ok: true,
      state: {
        ...state,
        nightKillVotes: { ...state.nightKillVotes, [actor.uid]: target.uid },
        moveCount: state.moveCount + 1,
      },
    };
  }

  if (move.type === 'night_save') {
    if (state.phase !== 'night') return { ok: false, error: 'Doctor save only allowed at night.' };
    if (actorRole !== 'doctor') return { ok: false, error: 'Only the Doctor can protect a player.' };
    const target = state.players.find((p) => p.uid === move.targetUid && p.alive);
    if (!target) return { ok: false, error: 'Target must be an alive player.' };
    return {
      ok: true,
      state: {
        ...state,
        doctorSaveTarget: target.uid,
        moveCount: state.moveCount + 1,
      },
    };
  }

  if (move.type === 'night_check') {
    if (state.phase !== 'night') return { ok: false, error: 'Detective check only allowed at night.' };
    if (actorRole !== 'detective') return { ok: false, error: 'Only the Detective can investigate.' };
    if (move.targetUid === actor.uid) {
      return { ok: false, error: 'Detective must investigate another player.' };
    }
    const target = state.players.find((p) => p.uid === move.targetUid && p.alive);
    if (!target) return { ok: false, error: 'Target must be an alive player.' };
    return {
      ok: true,
      state: {
        ...state,
        detectiveInspectTarget: target.uid,
        moveCount: state.moveCount + 1,
      },
    };
  }

  if (move.type === 'ready_for_vote') {
    if (state.phase !== 'day_discuss') {
      return { ok: false, error: 'Ready for vote is only valid during day discussion.' };
    }
    if (state.readyToVoteUids.includes(actor.uid)) {
      return { ok: false, error: 'Already marked ready for vote.' };
    }
    const nextReady = [...state.readyToVoteUids, actor.uid];
    const livingCount = getLivingPlayers(state).length;
    const majority = Math.floor(livingCount / 2) + 1;
    if (nextReady.length >= majority) {
      return {
        ok: true,
        state: {
          ...state,
          phase: 'day_vote',
          readyToVoteUids: [],
          dayVotes: {},
          moveCount: state.moveCount + 1,
        },
      };
    }
    return {
      ok: true,
      state: {
        ...state,
        readyToVoteUids: nextReady,
        moveCount: state.moveCount + 1,
      },
    };
  }

  if (move.type === 'day_vote') {
    if (state.phase !== 'day_vote') {
      return { ok: false, error: 'Voting is only open during the day vote phase.' };
    }
    if (move.targetUid !== 'skip') {
      if (move.targetUid === actor.uid) {
        return { ok: false, error: 'You cannot vote to eliminate yourself.' };
      }
      const target = state.players.find((p) => p.uid === move.targetUid && p.alive);
      if (!target) {
        return { ok: false, error: 'Vote target must be a living player.' };
      }
    }
    const nextDayVotes = { ...state.dayVotes, [actor.uid]: move.targetUid };
    const living = getLivingPlayers(state);
    const nextState: MafiaGameState = {
      ...state,
      dayVotes: nextDayVotes,
      moveCount: state.moveCount + 1,
    };
    const everyoneVoted = living.every((p) => Boolean(nextDayVotes[p.uid]));
    if (everyoneVoted) {
      return { ok: true, state: resolveDayVotePhase(nextState) };
    }
    return { ok: true, state: nextState };
  }

  return { ok: false, error: 'Unsupported move type.' };
}

/**
 * STRICT SECRECY PROJECTION:
 * Never send other players' roles, doctor/detective targets, or detective findings
 * to unauthorized phones while the match is running.
 */
export function sanitizePublicMafiaState(
  state: MafiaGameState,
  viewerUid: string
): PublicMafiaState {
  const viewerRole = state.roles[viewerUid] ?? null;
  const isMafiaViewer = viewerRole === 'mafia';
  const isDetectiveViewer = viewerRole === 'detective';
  const isFinished = state.phase === 'finished';

  const fellowMafiaUids =
    isMafiaViewer || isFinished
      ? Object.entries(state.roles)
          .filter(([, r]) => r === 'mafia')
          .map(([uid]) => uid)
      : [];

  let myNightActionTarget: string | null = null;
  if (state.phase === 'night') {
    if (viewerRole === 'mafia') {
      myNightActionTarget = state.nightKillVotes[viewerUid] || null;
    } else if (viewerRole === 'doctor') {
      myNightActionTarget = state.doctorSaveTarget;
    } else if (viewerRole === 'detective') {
      myNightActionTarget = state.detectiveInspectTarget;
    }
  }

  const totalMafiaCount = Object.values(state.roles).filter((r) => r === 'mafia').length;

  return {
    game: 'mafia',
    round: state.round,
    phase: state.phase,
    players: state.players.map((p) => ({ ...p })),
    myUid: viewerUid,
    myRole: viewerRole,
    fellowMafiaUids,
    myDetectiveChecks: isDetectiveViewer ? [...(state.detectiveChecks[viewerUid] || [])] : [],
    myNightActionTarget,
    mafiaNightVotes: isMafiaViewer && state.phase === 'night' ? { ...state.nightKillVotes } : {},
    readyToVoteUids: [...state.readyToVoteUids],
    dayVotes: { ...state.dayVotes },
    lastAnnouncement: state.lastAnnouncement ? { ...state.lastAnnouncement } : null,
    history: state.history.map((h) => ({ ...h })),
    winner: state.winner,
    winReason: state.winReason,
    revealedRoles: isFinished ? { ...state.roles } : null,
    nightSeconds: state.nightSeconds,
    discussionSeconds: state.discussionSeconds,
    voteSeconds: state.voteSeconds,
    moveCount: state.moveCount,
    aliveCount: getLivingPlayers(state).length,
    totalMafiaCount,
  };
}

/** AI Simulation helper for Offline Solo & Disconnect Bot Takeovers */
export function fillBotNightActions(state: MafiaGameState, onlyBotPlayers = true): MafiaGameState {
  if (state.phase !== 'night') return state;
  let current = state;
  const living = getLivingPlayers(current);

  for (const player of living) {
    if (onlyBotPlayers && !player.isBot) continue;
    const role = current.roles[player.uid];
    if (role === 'mafia' && !current.nightKillVotes[player.uid]) {
      const targets = living.filter((p) => current.roles[p.uid] !== 'mafia');
      if (targets.length > 0) {
        const pick = targets[(current.round + player.seat) % targets.length];
        const res = applyMove(current, {
          type: 'night_kill',
          playerUid: player.uid,
          targetUid: pick.uid,
        });
        if (res.ok) current = res.state;
      }
    } else if (role === 'doctor' && !current.doctorSaveTarget) {
      const pick = living[(current.round * 2 + player.seat) % living.length];
      const res = applyMove(current, {
        type: 'night_save',
        playerUid: player.uid,
        targetUid: pick.uid,
      });
      if (res.ok) current = res.state;
    } else if (role === 'detective' && !current.detectiveInspectTarget) {
      const checkedSet = new Set(
        (current.detectiveChecks[player.uid] || []).map((c) => c.targetUid)
      );
      const unchecked = living.filter((p) => p.uid !== player.uid && !checkedSet.has(p.uid));
      const pool = unchecked.length > 0 ? unchecked : living.filter((p) => p.uid !== player.uid);
      if (pool.length > 0) {
        const pick = pool[(current.round + player.seat) % pool.length];
        const res = applyMove(current, {
          type: 'night_check',
          playerUid: player.uid,
          targetUid: pick.uid,
        });
        if (res.ok) current = res.state;
      }
    }
  }
  return current;
}

export function fillBotDayVotes(state: MafiaGameState, onlyBotPlayers = true): MafiaGameState {
  if (state.phase !== 'day_vote') return state;
  let current = state;
  const living = getLivingPlayers(current);

  for (const bot of living) {
    if (current.phase !== 'day_vote') break;
    if (onlyBotPlayers && !bot.isBot) continue;
    if (current.dayVotes[bot.uid]) continue;

    const role = current.roles[bot.uid];
    const candidates =
      role === 'mafia'
        ? living.filter((p) => p.uid !== bot.uid && current.roles[p.uid] !== 'mafia')
        : living.filter((p) => p.uid !== bot.uid);

    let targetUid = 'skip';
    if (role === 'detective') {
      const caught = (current.detectiveChecks[bot.uid] || []).find(
        (c) => c.isMafia && living.some((p) => p.uid === c.targetUid)
      );
      if (caught) targetUid = caught.targetUid;
    }

    if (targetUid === 'skip' && candidates.length > 0) {
      const idx = (current.round + bot.seat * 3) % (candidates.length + 1);
      targetUid = idx < candidates.length ? candidates[idx].uid : 'skip';
    }

    const res = applyMove(current, {
      type: 'day_vote',
      playerUid: bot.uid,
      targetUid,
    });
    if (res.ok) current = res.state;
  }

  return current;
}
