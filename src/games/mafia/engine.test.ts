import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMove,
  areAllNightActionsSubmitted,
  checkGameOver,
  computeMafiaRoleCounts,
  createMafiaGame,
  getLegalMoves,
  sanitizePublicMafiaState,
} from './engine.ts';

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    uid: `p${i + 1}`,
    name: `Player ${i + 1}`,
  }));
}

test('Assigns balanced roles (~1 Mafia per 4 players, 1 Doctor, 1 Detective) for 5-12 players', () => {
  const s5 = createMafiaGame({ players: makePlayers(5), seed: 101 });
  const roles5 = Object.values(s5.roles);
  assert.equal(roles5.filter((r) => r === 'mafia').length, 1);
  assert.equal(roles5.filter((r) => r === 'doctor').length, 1);
  assert.equal(roles5.filter((r) => r === 'detective').length, 1);
  assert.equal(roles5.filter((r) => r === 'villager').length, 2);

  const counts12 = computeMafiaRoleCounts(12);
  assert.equal(counts12.mafia, 3);
  assert.equal(counts12.doctor + counts12.detective + counts12.villager + counts12.mafia, 12);

  assert.throws(() => createMafiaGame({ players: makePlayers(4) }));
  assert.throws(() => createMafiaGame({ players: makePlayers(13) }));
});

test('Sanitize enforces strict secrecy: non-Mafia never sees Mafia list, Detective sees only own checks, revealedRoles is null until end', () => {
  const state = createMafiaGame({ players: makePlayers(8), seed: 42 });
  const mafiaUids = state.players.filter((p) => state.roles[p.uid] === 'mafia').map((p) => p.uid);
  const detectiveUid = state.players.find((p) => state.roles[p.uid] === 'detective')!.uid;
  const villagerUid = state.players.find((p) => state.roles[p.uid] === 'villager')!.uid;

  const villagerView = sanitizePublicMafiaState(state, villagerUid);
  assert.equal(villagerView.myRole, 'villager');
  assert.deepEqual(villagerView.fellowMafiaUids, []);
  assert.deepEqual(villagerView.mafiaNightVotes, {});
  assert.equal(villagerView.revealedRoles, null);

  const mafiaView = sanitizePublicMafiaState(state, mafiaUids[0]);
  assert.equal(mafiaView.myRole, 'mafia');
  assert.deepEqual(mafiaView.fellowMafiaUids.sort(), [...mafiaUids].sort());

  // Detective checks a Mafia player
  let cur = state;
  const checkRes = applyMove(cur, {
    type: 'night_check',
    playerUid: detectiveUid,
    targetUid: mafiaUids[0],
  });
  assert.equal(checkRes.ok, true);
  if (!checkRes.ok) return;
  cur = checkRes.state;

  // Before night ends, check isn't revealed even to villager
  const resAdv = applyMove(cur, { type: 'advance_phase', playerUid: 'system' });
  assert.equal(resAdv.ok, true);
  if (!resAdv.ok) return;
  cur = resAdv.state;

  const detAfter = sanitizePublicMafiaState(cur, detectiveUid);
  assert.equal(detAfter.myDetectiveChecks.length, 1);
  assert.equal(detAfter.myDetectiveChecks[0].isMafia, true);

  const vilAfter = sanitizePublicMafiaState(cur, villagerUid);
  assert.equal(vilAfter.myDetectiveChecks.length, 0);
});

test('Doctor save prevents night elimination and rejects illegal phase/role/dead moves', () => {
  let state = createMafiaGame({ players: makePlayers(6), seed: 7 });
  const mafiaUid = state.players.find((p) => state.roles[p.uid] === 'mafia')!.uid;
  const doctorUid = state.players.find((p) => state.roles[p.uid] === 'doctor')!.uid;
  const villagerUid = state.players.find((p) => state.roles[p.uid] === 'villager')!.uid;

  // Villager cannot kill at night
  const illegalKill = applyMove(state, {
    type: 'night_kill',
    playerUid: villagerUid,
    targetUid: doctorUid,
  });
  assert.equal(illegalKill.ok, false);

  // Mafia targets villager, Doctor saves the exact same villager
  const k = applyMove(state, { type: 'night_kill', playerUid: mafiaUid, targetUid: villagerUid });
  assert.equal(k.ok, true);
  if (!k.ok) return;
  state = k.state;

  const s = applyMove(state, { type: 'night_save', playerUid: doctorUid, targetUid: villagerUid });
  assert.equal(s.ok, true);
  if (!s.ok) return;
  state = s.state;

  const adv = applyMove(state, { type: 'advance_phase', playerUid: 'system' });
  assert.equal(adv.ok, true);
  if (!adv.ok) return;
  state = adv.state;

  assert.equal(state.phase, 'day_discuss');
  assert.equal(state.lastAnnouncement?.savedByDoctor, true);
  assert.equal(state.players.every((p) => p.alive), true);
});

test('Day vote tie spares everyone; eliminating all Mafia awards Villagers victory and reveals roles', () => {
  let state = createMafiaGame({ players: makePlayers(5), seed: 12 });
  const mafiaUid = state.players.find((p) => state.roles[p.uid] === 'mafia')!.uid;
  const others = state.players.filter((p) => p.uid !== mafiaUid);

  // Advance night -> day_discuss -> day_vote
  let r = applyMove(state, { type: 'advance_phase', playerUid: 'system' });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  r = applyMove(r.state, { type: 'advance_phase', playerUid: 'system' });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  state = r.state;
  assert.equal(state.phase, 'day_vote');

  // Cast tied vote: 2 for others[0], 2 for mafiaUid, 1 skip
  state = (applyMove(state, { type: 'day_vote', playerUid: others[0].uid, targetUid: mafiaUid }) as { ok: true; state: typeof state }).state;
  state = (applyMove(state, { type: 'day_vote', playerUid: others[1].uid, targetUid: mafiaUid }) as { ok: true; state: typeof state }).state;
  state = (applyMove(state, { type: 'day_vote', playerUid: others[2].uid, targetUid: others[0].uid }) as { ok: true; state: typeof state }).state;
  state = (applyMove(state, { type: 'day_vote', playerUid: others[3].uid, targetUid: others[0].uid }) as { ok: true; state: typeof state }).state;
  const tieEnd = applyMove(state, { type: 'day_vote', playerUid: mafiaUid, targetUid: 'skip' });
  assert.equal(tieEnd.ok, true);
  if (!tieEnd.ok) return;
  state = tieEnd.state;

  // Tie => back to night, everyone still alive
  assert.equal(state.phase, 'night');
  assert.equal(state.players.every((p) => p.alive), true);
  assert.equal(state.revealedRoles, null);

  // Night 2 -> Day Vote 2 -> All 4 town vote Mafia out
  state = (applyMove(state, { type: 'advance_phase', playerUid: 'system' }) as { ok: true; state: typeof state }).state;
  state = (applyMove(state, { type: 'advance_phase', playerUid: 'system' }) as { ok: true; state: typeof state }).state;
  for (const t of others) {
    state = (applyMove(state, { type: 'day_vote', playerUid: t.uid, targetUid: mafiaUid }) as { ok: true; state: typeof state }).state;
  }
  const finalVote = applyMove(state, { type: 'day_vote', playerUid: mafiaUid, targetUid: 'skip' });
  assert.equal(finalVote.ok, true);
  if (!finalVote.ok) return;
  state = finalVote.state;

  assert.equal(state.phase, 'finished');
  assert.equal(state.winner, 'villagers');
  assert.ok(state.revealedRoles !== null);
  assert.deepEqual(getLegalMoves(state, others[0].uid), []);
  assert.equal(checkGameOver(state).winner, 'villagers');
  assert.equal(areAllNightActionsSubmitted(state), false);
});

test('Mafia wins immediately when living Mafia equal living townsfolk', () => {
  let state = createMafiaGame({ players: makePlayers(5), seed: 19 });
  const mafiaUid = state.players.find((p) => state.roles[p.uid] === 'mafia')!.uid;
  const others = state.players.filter((p) => p.uid !== mafiaUid);

  // Eliminate 3 townsfolk manually via valid phases? Easier: kill others[0] Night 1, others[1] Night 2, others[2] Night 3 -> 1 Mafia vs 1 Town => Mafia win!
  for (let i = 0; i < 3; i++) {
    const k = applyMove(state, {
      type: 'night_kill',
      playerUid: mafiaUid,
      targetUid: others[i].uid,
    });
    assert.equal(k.ok, true);
    if (!k.ok) return;
    state = k.state;

    const advDay = applyMove(state, { type: 'advance_phase', playerUid: 'system' });
    assert.equal(advDay.ok, true);
    if (!advDay.ok) return;
    state = advDay.state;

    if (i === 2) break;

    const advVote = applyMove(state, { type: 'advance_phase', playerUid: 'system' });
    assert.equal(advVote.ok, true);
    if (!advVote.ok) return;
    state = advVote.state;

    const advNight = applyMove(state, { type: 'advance_phase', playerUid: 'system' });
    assert.equal(advNight.ok, true);
    if (!advNight.ok) return;
    state = advNight.state;
  }

  assert.equal(state.phase, 'finished');
  assert.equal(state.winner, 'mafia');
  assert.ok(state.revealedRoles !== null);
});
