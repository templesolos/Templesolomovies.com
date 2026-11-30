import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractMentionUsernames,
  getUsernameChangeStatus,
  RESERVED_USERNAMES,
  validateUsername,
} from '../src/utils/username.ts';
import { mergeCommunitySnapshots } from '../src/utils/communitySnapshot.ts';
import {
  assertValidCloudMediaUrl,
  buildApprovedMovieFromSubmissionRecord,
} from '../src/utils/submissionHelpers.ts';
import { cleanReelCaption, isRawFilenameCaption } from '../src/utils/reelMedia.ts';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function extractFunctionBody(source: string, fnSignature: string): string {
  const start = source.indexOf(fnSignature);
  assert.notEqual(start, -1, `Expected to find ${fnSignature}`);
  const nextExport = source.indexOf('\nexport ', start + fnSignature.length);
  return nextExport === -1 ? source.slice(start) : source.slice(start, nextExport);
}

test('username validation: enforces format, length, dot rules, and reserved words', () => {
  assert.equal(validateUsername('Temple_Fan.99').valid, true);
  assert.equal(validateUsername('@Temple_Fan.99').normalized, 'temple_fan.99');

  assert.equal(validateUsername('ab').valid, false);
  assert.equal(validateUsername('a'.repeat(21)).valid, false);
  assert.equal(validateUsername('user name').valid, false);
  assert.equal(validateUsername('.leadingdot').valid, false);
  assert.equal(validateUsername('trailingdot.').valid, false);
  assert.equal(validateUsername('double..dot').valid, false);

  for (const reserved of ['admin', 'support', 'temple', 'templecinema', 'help', 'moderator', 'reels', 'menu', 'settings']) {
    assert.equal(RESERVED_USERNAMES.has(reserved), true);
    assert.equal(validateUsername(reserved).valid, false, `Expected ${reserved} to be rejected`);
  }
});

test('username cooldown & @mention extraction work accurately', () => {
  const recentChangeMs = Date.now() - 3 * 24 * 60 * 60 * 1000;
  const locked = getUsernameChangeStatus(recentChangeMs, true);
  assert.equal(locked.allowed, false);
  assert.ok(locked.daysRemaining >= 10 && locked.daysRemaining <= 12);
  assert.ok(locked.nextChangeDate instanceof Date);

  const oldChangeMs = Date.now() - 15 * 24 * 60 * 60 * 1000;
  const unlocked = getUsernameChangeStatus(oldChangeMs, true);
  assert.equal(unlocked.allowed, true);
  assert.equal(unlocked.nextChangeDate, null);

  const mentions = extractMentionUsernames('Hey @Daniel_99 and @sarah.tv check @ADMIN and @daniel_99!');
  assert.deepEqual(mentions, ['daniel_99', 'sarah.tv']);
});

test('mergeCommunitySnapshots shows other users messages and deduplicates optimistic writes', () => {
  const merged = mergeCommunitySnapshots({
    room: 'general',
    firestoreMessages: [
      {
        id: 'msg_other_1',
        room: 'general',
        userId: 'user_bob',
        username: 'Bob',
        text: 'Hello from Bob!',
        timestamp: '2026-11-30T10:00:00.000Z',
      },
      {
        id: 'msg_me_1',
        room: 'general',
        userId: 'user_alice',
        username: 'Alice',
        text: 'Hello everyone!',
        timestamp: '2026-11-30T10:01:00.000Z',
        clientId: 'cli_1',
      },
      {
        id: 'msg_wrong_room',
        room: 'requests',
        userId: 'user_bob',
        username: 'Bob',
        text: 'Wrong room',
        timestamp: '2026-11-30T10:02:00.000Z',
      },
    ],
    optimisticMessages: [
      {
        id: 'temp_cli_1',
        clientId: 'cli_1',
        room: 'general',
        userId: 'user_alice',
        username: 'Alice',
        text: 'Hello everyone!',
        timestamp: '2026-11-30T10:01:00.000Z',
        optimistic: true,
      },
      {
        id: 'temp_cli_2',
        clientId: 'cli_2',
        room: 'general',
        userId: 'user_alice',
        username: 'Alice',
        text: 'Still sending...',
        timestamp: '2026-11-30T10:03:00.000Z',
        optimistic: true,
      },
    ],
  });

  assert.equal(merged.length, 3);
  assert.deepEqual(
    merged.map((m) => m.id),
    ['msg_other_1', 'msg_me_1', 'temp_cli_2']
  );
  assert.equal(merged[0].userId, 'user_bob');
  assert.equal(Boolean(merged[1].optimistic), false);
  assert.equal(merged[2].optimistic, true);
});

test('realtime Firestore listeners do NOT filter by sender or current user UID', () => {
  const communitySrc = readSrc('src/services/communityChatService.ts');
  const communityFn = extractFunctionBody(communitySrc, 'export function subscribeCommunityMessages(');
  assert.match(communityFn, /where\('room',\s*'==',\s*room\)/);
  assert.doesNotMatch(communityFn, /where\(['"](userId|authorUid|senderUid|senderId)['"]/);

  const socialSrc = readSrc('src/services/socialService.ts');
  const reelCommentsFn = extractFunctionBody(socialSrc, 'export function subscribeReelComments(');
  assert.match(reelCommentsFn, /collection\(db,\s*'reels',\s*reelId,\s*'comments'\)/);
  assert.doesNotMatch(reelCommentsFn, /where\(['"](userId|authorUid|senderUid|senderId)['"]/);

  const chatMessagesFn = extractFunctionBody(socialSrc, 'export function subscribeChatMessages(');
  assert.match(chatMessagesFn, /collection\(db,\s*'chats',\s*chatId,\s*'messages'\)/);
  assert.doesNotMatch(chatMessagesFn, /where\(['"](userId|authorUid|senderUid|senderId)['"]/);

  const messengerSrc = readSrc('src/services/messengerService.ts');
  const convFn = extractFunctionBody(messengerSrc, 'export function subscribeConversationMessages(');
  assert.match(convFn, /collection\(db,\s*'conversations',\s*conversationId,\s*'messages'\)/);
  assert.doesNotMatch(convFn, /where\(['"](userId|authorUid|senderUid|senderId)['"]/);

  const groupFn = extractFunctionBody(messengerSrc, 'export function subscribeGroupMessages(');
  assert.match(groupFn, /collection\(db,\s*'groupConversations',\s*groupId,\s*'messages'\)/);
  assert.doesNotMatch(groupFn, /where\(['"](userId|authorUid|senderUid|senderId)['"]/);
});

test('submissions validation rejects local/blob URLs and converts approved movie & music submissions', () => {
  assert.throws(() => assertValidCloudMediaUrl('blob:https://example.com/123', true), /blob/i);
  assert.throws(() => assertValidCloudMediaUrl('file:///tmp/movie.mp4', true), /blob/i);
  assert.equal(
    assertValidCloudMediaUrl('https://firebasestorage.googleapis.com/v0/b/app/o/movie.mp4', true),
    'https://firebasestorage.googleapis.com/v0/b/app/o/movie.mp4'
  );

  const approvedMovie = buildApprovedMovieFromSubmissionRecord({
    id: 'subv_1',
    type: 'movie',
    user_id: 'uid_1',
    user_name: 'Director Sam',
    user_avatar: '',
    title: 'Lagos Midnight',
    artist_or_year: '2026',
    description: 'Action thriller.',
    file_url: 'https://firebasestorage.googleapis.com/v0/b/app/o/lagos.mp4',
    cover_url: 'https://firebasestorage.googleapis.com/v0/b/app/o/lagos.jpg',
    status: 'approved',
    created_at_ms: Date.now(),
    updated_at_ms: Date.now(),
  });
  assert.equal(approvedMovie.mediaKind, 'video');
  assert.equal(approvedMovie.category, 'Movies');
  assert.equal(approvedMovie.year, 2026);
  assert.equal(approvedMovie.videoUrl, 'https://firebasestorage.googleapis.com/v0/b/app/o/lagos.mp4');

  const approvedMusic = buildApprovedMovieFromSubmissionRecord({
    id: 'subm_1',
    type: 'music',
    user_id: 'uid_2',
    user_name: 'Artist Ada',
    user_avatar: '',
    title: 'Temple Praise',
    artist_or_year: 'Ada',
    description: 'Worship single.',
    file_url: 'https://firebasestorage.googleapis.com/v0/b/app/o/praise.mp3',
    cover_url: 'https://firebasestorage.googleapis.com/v0/b/app/o/praise.jpg',
    music_genre: 'Gospel',
    status: 'approved',
    created_at_ms: Date.now(),
    updated_at_ms: Date.now(),
  });
  assert.equal(approvedMusic.mediaKind, 'music');
  assert.equal(approvedMusic.category, 'Music');
  assert.equal(approvedMusic.genre, 'Temple Music');
});

test('reel caption cleaner hides raw filenames and hex strings while preserving real captions', () => {
  assert.equal(isRawFilenameCaption('Gen V bab4e35027eb.mp4'), true);
  assert.equal(isRawFilenameCaption('VID_20261130_120001'), true);
  assert.equal(cleanReelCaption('Gen V bab4e35027eb.mp4'), '');
  assert.equal(cleanReelCaption('Behind the scenes in Lagos!'), 'Behind the scenes in Lagos!');
});
