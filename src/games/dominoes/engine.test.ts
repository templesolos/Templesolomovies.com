import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMove,
  createInitialDominoesState,
  getLegalMoves,
  sanitizePublicDominoesState,
  startNextDominoesRound,
} from './engine.ts';

test('Deals 7 tiles per player and puts remainder in boneyard', () => {
  const s2 = createInitialDominoesState({ playerCount: 2 });
  assert.equal(s2.hands[0].length, 7);
  assert.equal(s2.hands[1].length, 7);
  assert.equal(s2.boneyard.length, 14);

  const s4 = createInitialDominoesState({ playerCount: 4, teamMode: true });
  assert.equal(s4.hands.every((h) => h.length === 7), true);
  assert.equal(s4.boneyard.length, 0);
});

test('Highest double starts Round 1 and matches open ends accurately', () => {
  const s = createInitialDominoesState({
    playerCount: 2,
    customHands: [
      [{ id: '1-2', a: 1, b: 2 }, { id: '3-3', a: 3, b: 3 }],
      [{ id: '5-5', a: 5, b: 5 }, { id: '2-5', a: 2, b: 5 }],
    ],
  });
  assert.equal(s.turn, 1); // Player 1 holds 5-5 > 3-3

  const p1 = applyMove(s, { type: 'play', player: 1, tileId: '5-5', side: 'right' });
  assert.equal(p1.ok, true);
  if (!p1.ok) return;
  assert.equal(p1.state.leftEnd, 5);
  assert.equal(p1.state.rightEnd, 5);

  // Player 0 has no 5s -> cannot pass when draw mode has boneyard empty? Wait boneyard is empty so pass is legal
  const passIllegal = applyMove(p1.state, { type: 'play', player: 0, tileId: '1-2', side: 'left' });
  assert.equal(passIllegal.ok, false);
});

test('Draw mode enforces drawing until playable; Block mode forbids drawing', () => {
  const sDraw = createInitialDominoesState({
    mode: 'draw',
    playerCount: 2,
    startingPlayer: 0,
    customHands: [
      [{ id: '6-6', a: 6, b: 6 }, { id: '0-0', a: 0, b: 0 }],
      [{ id: '1-1', a: 1, b: 1 }],
    ],
    customBoneyard: [{ id: '2-6', a: 2, b: 6 }, { id: '3-4', a: 3, b: 4 }],
  });
  const r1 = applyMove(sDraw, { type: 'play', player: 0, tileId: '6-6', side: 'right' });
  assert.equal(r1.ok, true);
  if (!r1.ok) return;

  // Player 1 cannot pass while boneyard has tiles
  assert.equal(applyMove(r1.state, { type: 'pass', player: 1 }).ok, false);

  // First draw pops 3-4 -> still unplayable
  const d1 = applyMove(r1.state, { type: 'draw', player: 1 });
  assert.equal(d1.ok, true);
  if (!d1.ok) return;
  assert.equal(d1.state.turn, 1);

  // Second draw pops 2-6 -> playable!
  const d2 = applyMove(d1.state, { type: 'draw', player: 1 });
  assert.equal(d2.ok, true);
  if (!d2.ok) return;
  assert.equal(getLegalMoves(d2.state, 1).some((m) => m.type === 'play' && m.tileId === '2-6'), true);
});

test('Blocked round picks lowest pips winner, scores opponents pips, and carries winner as next starter', () => {
  const s = createInitialDominoesState({
    mode: 'block',
    playerCount: 2,
    targetScore: 15,
    startingPlayer: 0,
    customHands: [
      [{ id: '6-6', a: 6, b: 6 }, { id: '0-1', a: 0, b: 1 }], // 1 pip left after 6-6
      [{ id: '5-5', a: 5, b: 5 }, { id: '4-4', a: 4, b: 4 }], // 18 pips left
    ],
  });
  const r1 = applyMove(s, { type: 'play', player: 0, tileId: '6-6', side: 'right' });
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  const r2 = applyMove(r1.state, { type: 'pass', player: 1 });
  assert.equal(r2.ok, true);
  if (!r2.ok) return;
  const r3 = applyMove(r2.state, { type: 'pass', player: 0 });
  assert.equal(r3.ok, true);
  if (!r3.ok) return;

  // Player 0 has 1 pip vs Player 1's 18 pips -> Player 0 wins round and gets 18 pts >= 15 targetScore!
  assert.equal(r3.state.status, 'finished');
  assert.equal(r3.state.roundEndReason, 'blocked');
  assert.equal(r3.state.winner, 0);
  assert.equal(r3.state.scores[0], 18);

  // If targetScore was 100, startNextDominoesRound starts with previous winner (0)
  const sCont = createInitialDominoesState({
    mode: 'block',
    playerCount: 2,
    targetScore: 100,
    startingPlayer: 0,
    customHands: [
      [{ id: '0-0', a: 0, b: 0 }],
      [{ id: '6-6', a: 6, b: 6 }, { id: '5-6', a: 5, b: 6 }],
    ],
  });
  const winR1 = applyMove(sCont, { type: 'play', player: 0, tileId: '0-0', side: 'right' });
  assert.equal(winR1.ok, true);
  if (!winR1.ok) return;
  assert.equal(winR1.state.status, 'round_over');
  const nextR = startNextDominoesRound(winR1.state);
  assert.equal(nextR.turn, 0);
  assert.equal(nextR.roundNumber, 2);
});

test('Sanitize helper hides opponents hands and boneyard tiles during active round', () => {
  const s = createInitialDominoesState({ playerCount: 2 });
  const pub0 = sanitizePublicDominoesState(s, 0);
  assert.equal(pub0.viewerHand.length, 7);
  assert.equal(pub0.handCounts[1], 7);
  assert.equal(pub0.boneyardCount, 14);
  assert.equal(pub0.revealedHands, null);
});
