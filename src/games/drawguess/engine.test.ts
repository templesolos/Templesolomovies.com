import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMove,
  checkGameOver,
  createDrawGuessGame,
  getMaskedWordHint,
  sanitizePublicDrawGuessState,
} from './engine.ts';

const PLAYERS = [
  { uid: 'u1', name: 'Amara' },
  { uid: 'u2', name: 'Kofi' },
  { uid: 'u3', name: 'Zainab' },
];

test('Initializes 3-10 player game with 80s default timer and 3 word choices visible only to drawer', () => {
  const state = createDrawGuessGame({ players: PLAYERS, seed: 55 });
  assert.equal(state.phase, 'choosing_word');
  assert.equal(state.turnSeconds, 80);
  assert.equal(state.wordChoices.length, 3);

  const drawerView = sanitizePublicDrawGuessState(state, 'u1');
  const guesserView = sanitizePublicDrawGuessState(state, 'u2');
  assert.equal(drawerView.wordChoices.length, 3);
  assert.equal(guesserView.wordChoices.length, 0);
  assert.equal(guesserView.secretWord, null);

  assert.throws(() => createDrawGuessGame({ players: PLAYERS.slice(0, 2) }));
});

test('Rejects non-drawer picking word or guessing wrong phase, and preserves secret word from guessers', () => {
  const state = createDrawGuessGame({ players: PLAYERS, seed: 77 });
  const badPick = applyMove(state, {
    type: 'pick_word',
    playerUid: 'u2',
    word: state.wordChoices[0],
  });
  assert.equal(badPick.ok, false);

  const chosen = state.wordChoices[1];
  const okPick = applyMove(state, { type: 'pick_word', playerUid: 'u1', word: chosen });
  assert.equal(okPick.ok, true);
  if (!okPick.ok) return;

  const drawerView = sanitizePublicDrawGuessState(okPick.state, 'u1');
  const guesserView = sanitizePublicDrawGuessState(okPick.state, 'u2');
  assert.equal(drawerView.secretWord, chosen);
  assert.equal(guesserView.secretWord, null);
  assert.equal(guesserView.wordLength, chosen.replace(/\s+/g, '').length);

  // Drawer cannot guess own word
  const drawerGuess = applyMove(okPick.state, {
    type: 'submit_guess',
    playerUid: 'u1',
    text: chosen,
  });
  assert.equal(drawerGuess.ok, false);
});

test('Awards points on exact guess, blocks duplicate solves, detects close guesses, and reveals when all solve', () => {
  let state = createDrawGuessGame({ players: PLAYERS, roundsPerPlayer: 1, seed: 99 });
  const chosen = state.wordChoices[0];
  state = (applyMove(state, { type: 'pick_word', playerUid: 'u1', word: chosen }) as { ok: true; state: typeof state }).state;

  // Close guess (drop last letter)
  const nearText = chosen.slice(0, -1) + (chosen.endsWith('X') ? 'Y' : 'X');
  const closeRes = applyMove(state, { type: 'submit_guess', playerUid: 'u2', text: nearText });
  assert.equal(closeRes.ok, true);
  if (!closeRes.ok) return;
  assert.equal(closeRes.guessResult, 'close');
  state = closeRes.state;

  // u2 solves accurately
  const u2Solve = applyMove(state, {
    type: 'submit_guess',
    playerUid: 'u2',
    text: `  ${chosen.toLowerCase()}  `,
  });
  assert.equal(u2Solve.ok, true);
  if (!u2Solve.ok) return;
  assert.equal(u2Solve.guessResult, 'correct');
  state = u2Solve.state;

  // u2 cannot solve twice
  const dupSolve = applyMove(state, { type: 'submit_guess', playerUid: 'u2', text: chosen });
  assert.equal(dupSolve.ok, false);

  // u3 solves -> everyone solved -> moves to round_reveal & reveals word
  const u3Solve = applyMove(state, { type: 'submit_guess', playerUid: 'u3', text: chosen });
  assert.equal(u3Solve.ok, true);
  if (!u3Solve.ok) return;
  state = u3Solve.state;

  assert.equal(state.phase, 'round_reveal');
  assert.ok(state.players.find((p) => p.uid === 'u1')!.score >= 50);
  assert.ok(state.players.find((p) => p.uid === 'u2')!.score > 40);
  assert.equal(sanitizePublicDrawGuessState(state, 'u2').secretWord, chosen);
});

test('Progressive timer reveals letter hints and ends match after final turn', () => {
  let state = createDrawGuessGame({ players: PLAYERS, roundsPerPlayer: 1, seed: 123 });
  state = (applyMove(state, { type: 'pick_word', playerUid: 'u1', word: state.wordChoices[0] }) as { ok: true; state: typeof state }).state;

  const tMid = applyMove(state, { type: 'tick_timer', playerUid: 'system', secondsRemaining: 15 });
  assert.equal(tMid.ok, true);
  if (!tMid.ok) return;
  state = tMid.state;

  const hint = getMaskedWordHint(state.secretWord, state.revealedHintIndices);
  assert.ok(hint.length > 0);
  if ((state.secretWord?.length ?? 0) > 2) {
    assert.ok(state.revealedHintIndices.length >= 1);
  }

  // Advance across all 3 turns to finish
  for (let t = 0; t < 3; t++) {
    if (state.phase === 'choosing_word') {
      state = (applyMove(state, { type: 'advance_turn', playerUid: 'system' }) as { ok: true; state: typeof state }).state;
    }
    if (state.phase === 'drawing') {
      state = (applyMove(state, { type: 'advance_turn', playerUid: 'system' }) as { ok: true; state: typeof state }).state;
    }
    if (state.phase === 'round_reveal') {
      state = (applyMove(state, { type: 'advance_turn', playerUid: 'system' }) as { ok: true; state: typeof state }).state;
    }
  }

  assert.equal(state.phase, 'finished');
  assert.equal(checkGameOver(state).isOver, true);
});
