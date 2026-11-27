import {
  COLOR_ORDER,
  HOME_GOAL_COORD,
  HOME_LANE_COORDS,
  MAIN_TRACK_COORDS,
  SAFE_RING_INDICES,
  START_RING_INDEX,
  YARD_TOKEN_SPOTS,
  type Coord,
  type LudoColor,
  type LudoPlayerConfig,
  type LudoToken,
} from './types';

export function createInitialTokens(
  players: LudoPlayerConfig[],
  quickStartOneOut = false
): Record<LudoColor, LudoToken[]> {
  const result: Record<LudoColor, LudoToken[]> = {
    red: [],
    green: [],
    yellow: [],
    blue: [],
  };

  for (const color of COLOR_ORDER) {
    const active = players.some((p) => p.color === color && p.seat !== 'off');
    result[color] = [0, 1, 2, 3].map((id) => ({
      id,
      color,
      steps: active && quickStartOneOut && id === 0 ? 0 : -1,
    }));
  }

  return result;
}

export function getRingIndex(color: LudoColor, steps: number): number | null {
  if (steps < 0 || steps > 50) return null;
  return (START_RING_INDEX[color] + steps) % 52;
}

export function getTokenCoord(token: LudoToken): Coord {
  if (token.steps < 0) {
    return YARD_TOKEN_SPOTS[token.color][token.id];
  }
  if (token.steps <= 50) {
    const ringIdx = (START_RING_INDEX[token.color] + token.steps) % 52;
    return MAIN_TRACK_COORDS[ringIdx];
  }
  if (token.steps <= 55) {
    return HOME_LANE_COORDS[token.color][token.steps - 51];
  }
  return HOME_GOAL_COORD[token.color];
}

export function canTokenMove(token: LudoToken, dice: number): boolean {
  if (dice < 1 || dice > 6) return false;
  if (token.steps === 56) return false;
  if (token.steps === -1) return dice === 6;
  return token.steps + dice <= 56;
}

export function getValidTokenIds(tokens: LudoToken[], dice: number): number[] {
  return tokens.filter((t) => canTokenMove(t, dice)).map((t) => t.id);
}

export interface MoveOutcome {
  fromSteps: number;
  toSteps: number;
  capturedTokens: Array<{ color: LudoColor; id: number }>;
  reachedHome: boolean;
  landedSafe: boolean;
  bonusTurn: boolean;
}

export function simulateTokenMove(
  allTokens: Record<LudoColor, LudoToken[]>,
  activePlayers: LudoColor[],
  color: LudoColor,
  tokenId: number,
  dice: number
): MoveOutcome | null {
  const token = allTokens[color][tokenId];
  if (!token || !canTokenMove(token, dice)) return null;

  const fromSteps = token.steps;
  const toSteps = fromSteps === -1 ? 0 : fromSteps + dice;
  const reachedHome = toSteps === 56;
  const ringIdx = getRingIndex(color, toSteps);
  const landedSafe = ringIdx !== null && SAFE_RING_INDICES.has(ringIdx);
  const capturedTokens: Array<{ color: LudoColor; id: number }> = [];

  if (ringIdx !== null && !landedSafe) {
    // Check opponents at that ring coordinate
    for (const oppColor of activePlayers) {
      if (oppColor === color) continue;
      for (const oppToken of allTokens[oppColor]) {
        const oppRingIdx = getRingIndex(oppColor, oppToken.steps);
        if (oppRingIdx === ringIdx) {
          capturedTokens.push({ color: oppColor, id: oppToken.id });
        }
      }
    }
  }

  const bonusTurn = dice === 6 || capturedTokens.length > 0 || reachedHome;

  return {
    fromSteps,
    toSteps,
    capturedTokens,
    reachedHome,
    landedSafe,
    bonusTurn,
  };
}

export function pickSmartBotTokenId(
  allTokens: Record<LudoColor, LudoToken[]>,
  activePlayers: LudoColor[],
  botColor: LudoColor,
  dice: number
): number | null {
  const validIds = getValidTokenIds(allTokens[botColor], dice);
  if (validIds.length === 0) return null;
  if (validIds.length === 1) return validIds[0];

  let bestId = validIds[0];
  let bestScore = -Infinity;

  for (const id of validIds) {
    const token = allTokens[botColor][id];
    const sim = simulateTokenMove(allTokens, activePlayers, botColor, id, dice);
    if (!sim) continue;

    let score = 0;

    // 1. Finishing at home triangle
    if (sim.reachedHome) score += 260;

    // 2. Capturing an opponent token
    if (sim.capturedTokens.length > 0) score += 210 * sim.capturedTokens.length;

    // 3. Leaving yard on 6 (especially if fewer than 2 tokens active)
    if (sim.fromSteps === -1) {
      const outCount = allTokens[botColor].filter((t) => t.steps >= 0 && t.steps < 56).length;
      score += outCount === 0 ? 220 : outCount === 1 ? 140 : 85;
    }

    // 4. Entering safe home stretch (cannot be captured anymore)
    if (sim.fromSteps <= 50 && sim.toSteps >= 51) score += 130;

    // 5. Landing on a safe star/start square
    if (sim.landedSafe) score += 75;

    // 6. Leaving a safe square slightly penalized unless capturing/finishing
    const fromRing = getRingIndex(botColor, sim.fromSteps);
    if (fromRing !== null && SAFE_RING_INDICES.has(fromRing) && sim.capturedTokens.length === 0) {
      score -= 18;
    }

    // 7. Escaping threat (opponent 1..6 steps behind current position)
    if (fromRing !== null && !SAFE_RING_INDICES.has(fromRing)) {
      let threatenedNow = false;
      for (const oppColor of activePlayers) {
        if (oppColor === botColor) continue;
        for (const oppToken of allTokens[oppColor]) {
          const oppRing = getRingIndex(oppColor, oppToken.steps);
          if (oppRing === null) continue;
          const gap = (fromRing - oppRing + 52) % 52;
          if (gap >= 1 && gap <= 6) threatenedNow = true;
        }
      }
      if (threatenedNow) score += 62;
    }

    // 8. Check if destination puts token right in front of an opponent
    const destRing = getRingIndex(botColor, sim.toSteps);
    if (destRing !== null && !SAFE_RING_INDICES.has(destRing)) {
      for (const oppColor of activePlayers) {
        if (oppColor === botColor) continue;
        for (const oppToken of allTokens[oppColor]) {
          const oppRing = getRingIndex(oppColor, oppToken.steps);
          if (oppRing === null) continue;
          const gap = (destRing - oppRing + 52) % 52;
          if (gap >= 1 && gap <= 6) score -= 32;
        }
      }
    }

    // 9. Advance furthest active token tie-breaker
    score += Math.max(0, token.steps) * 0.7;
    // Small random tie-breaker so bots feel natural
    score += Math.random() * 2;

    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }

  return bestId;
}

export function isPlayerFinished(tokens: LudoToken[]): boolean {
  return tokens.every((t) => t.steps === 56);
}
