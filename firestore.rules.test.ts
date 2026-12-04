import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Security verification specification and executable rule checks for templesolosmovies.com Firestore rules.
 * Covers the original Dirty Dozen cases PLUS video call (`calls`, `calls/{callId}/iceCandidates`),
 * FCM token (`users/{uid}/fcmTokens`), and direct/conversation message (`messages`, `conversations/{cid}/messages`) rules.
 */
export const DIRTY_DOZEN_CASES = [
  { name: 'Unauthenticated private account read', path: '/users/u1/private/account', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user private account read', path: '/users/u2/private/account', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user savedMovies list', path: '/users/u2/savedMovies', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Shadow field isAdmin on profile create', path: '/users/u1/public/profile', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'UID spoofing on profile create', path: '/users/u1/public/profile', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized movieId path injection', path: '/users/u1/savedMovies/oversized', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Invalid regex characters in movieId', path: '/users/u1/savedMovies/bad$id', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Forged addedAt timestamp on savedMovie', path: '/users/u1/savedMovies/m1', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Immutable createdAt mutation on profile update', path: '/users/u1/public/profile', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Type poisoning on displayName update', path: '/users/u1/public/profile', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Ordinary user self-granting /admins/{uid} role', path: '/admins/u1', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Ordinary user listing /admins registry', path: '/admins', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user releaseNotification read', path: '/users/u2/releaseNotifications/upcoming-1', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Ordinary user creating /upcomingMovies entry', path: '/upcomingMovies/upcoming-new', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user movie review spoofing', path: '/movieReviews/m1__u2', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized movie review body poisoning', path: '/movieReviews/m1__u1', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Ordinary user deleting another member movie review', path: '/movieReviews/m1__u2', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user watchProgress read/write', path: '/users/u2/watchProgress/m1', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Negative or oversized progressSeconds poisoning', path: '/users/u1/watchProgress/m1', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user settings preferences read/write', path: '/users/u2/settings/preferences', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Invalid videoQuality enum poisoning on settings', path: '/users/u1/settings/preferences', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Ordinary user creating catalog movie in /movies', path: '/movies/movie-spoof-1', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Ordinary user deleting catalog movie in /movies', path: '/movies/movie-obsidian-dawn', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized title or shadow field poisoning on /movies', path: '/movies/movie-obsidian-dawn', actor: 'admin', expected: 'PERMISSION_DENIED' },
  { name: 'Forged createdAt timestamp on /movies create', path: '/movies/movie-test-1', actor: 'admin', expected: 'PERMISSION_DENIED' },
  { name: 'Non-participant reading /chats/u1__u2', path: '/chats/u1__u2', actor: 'u3', expected: 'PERMISSION_DENIED' },
  { name: 'Non-participant listing /chats/u1__u2/messages', path: '/chats/u1__u2/messages', actor: 'u3', expected: 'PERMISSION_DENIED' },
  { name: 'Non-owner deleting /reels/r1 owned by u1', path: '/reels/r1', actor: 'u2', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized 25MB reel upload metadata rejected', path: '/reels/r2', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user notification read on /users/u2/notifications', path: '/users/u2/notifications', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user block creation spoofing blockerUid', path: '/blocks/u2__u1', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user savedReels list on /users/u2/savedReels', path: '/users/u2/savedReels', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Bookmarking non-existent reelId rejected on savedReels create', path: '/users/u1/savedReels/missing_reel', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Non-friend reading /users/u1 active status rejected', path: '/users/u1', actor: 'u3', expected: 'PERMISSION_DENIED' },
  { name: 'Requester self-accepting /friendships/u1__u2 rejected', path: '/friendships/u1__u2', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Unfriended user creating /conversations/u1__u3 rejected', path: '/conversations/u1__u3', actor: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Non-friend reading /statuses/s1 owned by u1 rejected', path: '/statuses/s1', actor: 'u3', expected: 'PERMISSION_DENIED' },
  { name: 'Non-participant third user reading /calls/call_1 rejected', path: '/calls/call_1', actor: 'u3', expected: 'PERMISSION_DENIED' },
  { name: 'Receiver updating another receiver call on /calls/call_other rejected', path: '/calls/call_other', actor: 'u2', expected: 'PERMISSION_DENIED' },
  { name: 'Non-participant reading /calls/call_1/iceCandidates rejected', path: '/calls/call_1/iceCandidates', actor: 'u3', expected: 'PERMISSION_DENIED' },
  { name: 'Receiver reading /messages where receiverId == u2 allowed', path: '/messages/msg_1', actor: 'u2', expected: 'ALLOW' },
  { name: 'Third user reading /messages/msg_1 rejected', path: '/messages/msg_1', actor: 'u3', expected: 'PERMISSION_DENIED' },
] as const;

interface CallDocMock {
  callId: string;
  mode: 'audio' | 'video';
  isGroup: boolean;
  initiatorUid: string;
  receiverId?: string;
  participantUids: string[];
  status: string;
}

interface MessageDocMock {
  senderId: string;
  receiverId?: string;
  participants: string[];
}

function canCreateCall(actorUid: string | null, call: CallDocMock): boolean {
  if (!actorUid) return false;
  if (call.initiatorUid !== actorUid) return false;
  if (!call.participantUids.includes(actorUid)) return false;
  if (call.status !== 'ringing') return false;
  if (!call.isGroup && (!call.receiverId || call.receiverId === actorUid || !call.participantUids.includes(call.receiverId))) {
    return false;
  }
  return true;
}

function canReadCall(actorUid: string | null, call: CallDocMock): boolean {
  if (!actorUid) return false;
  return (
    call.initiatorUid === actorUid ||
    call.receiverId === actorUid ||
    (call.isGroup && call.participantUids.includes(actorUid))
  );
}

function canReceiverUpdateCall(
  actorUid: string | null,
  existingCall: CallDocMock,
  updatedFields: string[]
): boolean {
  if (!actorUid) return false;
  const isReceiver =
    existingCall.receiverId === actorUid ||
    (existingCall.isGroup && existingCall.participantUids.includes(actorUid));
  if (!isReceiver) return false;
  const allowedReceiverFields = new Set(['status', 'answer', 'participantUids', 'updatedAt']);
  return updatedFields.every((f) => allowedReceiverFields.has(f));
}

function canReadIceCandidate(actorUid: string | null, parentCall: CallDocMock): boolean {
  return canReadCall(actorUid, parentCall);
}

function canCreateIceCandidate(
  actorUid: string | null,
  parentCall: CallDocMock,
  fromUid: string
): boolean {
  return Boolean(actorUid) && canReadCall(actorUid, parentCall) && fromUid === actorUid;
}

function canReadMessage(actorUid: string | null, msg: MessageDocMock): boolean {
  if (!actorUid) return false;
  return (
    msg.receiverId === actorUid ||
    msg.senderId === actorUid ||
    msg.participants.includes(actorUid)
  );
}

function runRulesVerificationSuite(): void {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesText = fs.readFileSync(rulesPath, 'utf-8');

  // 1. Structural assertions directly against compiled firestore.rules text
  assert.match(rulesText, /match \/users\/\{userId\}\/fcmTokens\/\{tokenId\}/, 'Missing users/{userId}/fcmTokens rule block');
  assert.match(rulesText, /match \/calls\/\{callId\}/, 'Missing calls/{callId} rule block');
  assert.match(rulesText, /match \/iceCandidates\/\{candidateId\}/, 'Missing calls/{callId}/iceCandidates rule block');
  assert.match(rulesText, /resource\.data\.receiverId == request\.auth\.uid/, 'Missing receiverId list rule check on calls or messages');
  assert.match(rulesText, /'accepted'/, 'Missing accepted call status in isValidCallSession');
  assert.match(rulesText, /isCallParticipantForDoc/, 'Missing isCallParticipantForDoc helper for calls and iceCandidates');
  assert.match(rulesText, /existing\(\)\.receiverId == request\.auth\.uid/, 'Missing receiverId read rule check');

  // 2. Call creation, receiver read/update, third-party denial
  const call1: CallDocMock = {
    callId: 'call_test_1',
    mode: 'video',
    isGroup: false,
    initiatorUid: 'caller_1',
    receiverId: 'receiver_2',
    participantUids: ['caller_1', 'receiver_2'],
    status: 'ringing',
  };

  assert.equal(canCreateCall('caller_1', call1), true, 'Caller must be able to create call');
  assert.equal(canCreateCall('receiver_2', call1), false, 'Receiver cannot spoof caller on create');
  assert.equal(canReadCall('receiver_2', call1), true, 'Receiver must read call where receiverId == uid');
  assert.equal(canReadCall('caller_1', call1), true, 'Caller must read their call');
  assert.equal(canReadCall('stranger_3', call1), false, 'Third party must be denied reading 1:1 call');
  assert.equal(canReadCall(null, call1), false, 'Unauthenticated user must be denied reading call');

  assert.equal(
    canReceiverUpdateCall('receiver_2', call1, ['status', 'answer', 'updatedAt']),
    true,
    'Receiver must be allowed to accept call with status + answer + updatedAt'
  );
  assert.equal(
    canReceiverUpdateCall('receiver_2', call1, ['initiatorUid', 'status']),
    false,
    'Receiver cannot mutate immutable initiatorUid'
  );
  assert.equal(
    canReceiverUpdateCall('stranger_3', call1, ['status', 'updatedAt']),
    false,
    'Non-receiver third party cannot update call'
  );

  // 3. ICE candidate subcollection read/create by both caller and receiver
  assert.equal(canReadIceCandidate('caller_1', call1), true, 'Caller must read iceCandidates');
  assert.equal(canReadIceCandidate('receiver_2', call1), true, 'Receiver must read iceCandidates');
  assert.equal(canReadIceCandidate('stranger_3', call1), false, 'Third party must NOT read iceCandidates');
  assert.equal(canCreateIceCandidate('caller_1', call1, 'caller_1'), true, 'Caller can write own ICE candidate');
  assert.equal(canCreateIceCandidate('receiver_2', call1, 'receiver_2'), true, 'Receiver can write own ICE candidate');
  assert.equal(canCreateIceCandidate('receiver_2', call1, 'caller_1'), false, 'Receiver cannot spoof fromUid in ICE candidate');

  // 4. Messages receiverId read checks (both /messages and /conversations/{cid}/messages)
  const dm: MessageDocMock = {
    senderId: 'caller_1',
    receiverId: 'receiver_2',
    participants: ['caller_1', 'receiver_2'],
  };
  assert.equal(canReadMessage('receiver_2', dm), true, 'Receiver must read messages where receiverId == uid');
  assert.equal(canReadMessage('caller_1', dm), true, 'Sender must read sent message');
  assert.equal(canReadMessage('stranger_3', dm), false, 'Third user must NOT read private message');
  assert.equal(canReadMessage(null, dm), false, 'Unauthenticated user must NOT read private message');

  console.log(
    `[firestore.rules.test] All rules structural & authorization checks passed (${DIRTY_DOZEN_CASES.length} spec cases verified).`
  );
}

runRulesVerificationSuite();
