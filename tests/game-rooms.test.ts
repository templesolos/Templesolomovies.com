import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateGameRoomCode,
  isValidGameRoomCode,
  normalizeGameRoomCode,
} from '../src/services/gameRoomsService';
import {
  applyChessMove,
  createInitialChessState,
  findLegalMoveByCoords,
  replayCompactMoves,
} from '../src/utils/chessEngine';
import { createInitialDraughtsState } from '../src/games/draughts/engine';
import { createDrawGuessGame } from '../src/games/drawguess/engine';
import { createMafiaGame } from '../src/games/mafia/engine';

test('Chess & Arcade friend codes default to 4 uppercase letters', () => {
  for (let i = 0; i < 20; i += 1) {
    const code = generateGameRoomCode(4);
    assert.equal(code.length, 4);
    assert.match(code, /^[A-Z]{4}$/);
    assert.equal(isValidGameRoomCode(code), true);
  }
  assert.equal(normalizeGameRoomCode(' kpmx '), 'KPMX');
  assert.equal(isValidGameRoomCode('AB'), false);
});

test('Chess compact move replay stays deterministic for cloud & WS rooms', () => {
  const initial = createInitialChessState();
  const e4 = findLegalMoveByCoords(initial, 6, 4, 4, 4);
  assert.ok(e4);
  const afterE4 = applyChessMove(initial, e4);
  const e5 = findLegalMoveByCoords(afterE4, 1, 4, 3, 4);
  assert.ok(e5);

  const replayed = replayCompactMoves([
    { fromRow: 6, fromCol: 4, toRow: 4, toCol: 4, san: 'e4' },
    { fromRow: 1, fromCol: 4, toRow: 3, toCol: 4, san: 'e5' },
  ]);
  assert.equal(replayed.history.length, 2);
  assert.equal(replayed.turn, 'w');
});

test('Draughts, Draw & Guess (80s, 3 words, 3-10 players), and Mafia (5-12 players) engines initialize cleanly', () => {
  const draughts = createInitialDraughtsState();
  assert.equal(draughts.turn, 'white');

  const drawState = createDrawGuessGame({
    players: [
      { uid: 'u1', name: 'A', isBot: false },
      { uid: 'u2', name: 'B', isBot: false },
      { uid: 'u3', name: 'C', isBot: true },
    ],
    roundsPerPlayer: 2,
    turnSeconds: 80,
  });
  assert.equal(drawState.wordChoices.length, 3);
  assert.equal(drawState.secondsRemaining, 80);

  const mafiaState = createMafiaGame({
    players: [
      { uid: 'm1', name: 'P1', isBot: false },
      { uid: 'm2', name: 'P2', isBot: true },
      { uid: 'm3', name: 'P3', isBot: true },
      { uid: 'm4', name: 'P4', isBot: true },
      { uid: 'm5', name: 'P5', isBot: true },
    ],
  });
  assert.equal(mafiaState.players.length, 5);
});
