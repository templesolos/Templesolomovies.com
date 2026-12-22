import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ALLOWED_APP_RATING_TAGS,
  computeRatingsBreakdown,
  computeUserAndReelStats,
  formatCompactNumber,
  getStarSentimentLabel,
  MAX_APP_RATING_COMMENT_LENGTH,
  validateAppRatingInput,
  type AdminProfileSummary,
  type AdminReelSummary,
  type AppRatingRecord,
} from '../src/utils/adminAnalytics';

const root = path.resolve(import.meta.dirname, '..');

test('validateAppRatingInput accepts valid score, deduplicates allowed tags, trims comment', () => {
  const result = validateAppRatingInput({
    stars: 5,
    comment: '  Smooth streaming and crisp design!  ',
    tags: ['Design & UI', 'Design & UI', 'Unknown Tag', 'Reels'],
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.stars, 5);
  assert.equal(result.value.comment, 'Smooth streaming and crisp design!');
  assert.deepEqual(result.value.tags, ['Design & UI', 'Reels']);
});

test('validateAppRatingInput rejects invalid star values and oversized comments', () => {
  assert.equal(validateAppRatingInput({ stars: 0 }).ok, false);
  assert.equal(validateAppRatingInput({ stars: 6 }).ok, false);
  assert.equal(validateAppRatingInput({ stars: 3.5 }).ok, false);
  assert.equal(
    validateAppRatingInput({
      stars: 4,
      comment: 'a'.repeat(MAX_APP_RATING_COMMENT_LENGTH + 1),
    }).ok,
    false
  );
  assert.ok(ALLOWED_APP_RATING_TAGS.includes('Movies & K-Drama'));
});

test('computeRatingsBreakdown handles empty state safely', () => {
  const empty = computeRatingsBreakdown([]);
  assert.equal(empty.total, 0);
  assert.equal(empty.average, 0);
  assert.equal(empty.withCommentCount, 0);
  assert.deepEqual(empty.countsByStar, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
  assert.deepEqual(empty.topTags, []);
  assert.equal(empty.distribution.length, 5);
  assert.equal(empty.distribution[0].star, 5);
});

test('computeRatingsBreakdown computes exact average, distribution, and top tags', () => {
  const ratings: AppRatingRecord[] = [
    {
      ratingId: 'u1',
      userId: 'u1',
      userName: 'Ada',
      userAvatarUrl: '',
      stars: 5,
      tags: ['Design & UI', 'Reels'],
      comment: 'Legendary look',
      createdAtMs: 1000,
      updatedAtMs: 1000,
    },
    {
      ratingId: 'u2',
      userId: 'u2',
      userName: 'Bola',
      userAvatarUrl: '',
      stars: 4,
      tags: ['Design & UI', 'Streaming Speed'],
      comment: 'Fast loading',
      createdAtMs: 2000,
      updatedAtMs: 2000,
    },
    {
      ratingId: 'u3',
      userId: 'u3',
      userName: 'Chidi',
      userAvatarUrl: '',
      stars: 5,
      tags: ['Movies & K-Drama'],
      comment: '',
      createdAtMs: 3000,
      updatedAtMs: 3000,
    },
  ];

  const breakdown = computeRatingsBreakdown(ratings);
  assert.equal(breakdown.total, 3);
  assert.equal(breakdown.average, 4.67);
  assert.equal(breakdown.withCommentCount, 2);
  assert.equal(breakdown.countsByStar[5], 2);
  assert.equal(breakdown.countsByStar[4], 1);
  assert.equal(breakdown.percentagesByStar[5], 67);
  assert.equal(breakdown.percentagesByStar[4], 33);
  assert.equal(breakdown.topTags[0].tag, 'Design & UI');
  assert.equal(breakdown.topTags[0].count, 2);
});

test('computeUserAndReelStats breaks down privacy, creators, and AI reel tags accurately', () => {
  const profiles: AdminProfileSummary[] = [
    {
      uid: 'p1',
      displayName: 'Creator A',
      username: 'creator_a',
      avatarUrl: '',
      role: 'user',
      isPrivate: false,
      followersCount: 120,
      followingCount: 15,
      reelsCount: 4,
      createdAtMs: 100,
      updatedAtMs: 200,
    },
    {
      uid: 'p2',
      displayName: 'Admin B',
      username: 'admin_b',
      avatarUrl: '',
      role: 'admin',
      isPrivate: true,
      followersCount: 500,
      followingCount: 10,
      reelsCount: 1,
      createdAtMs: 300,
      updatedAtMs: 300,
    },
    {
      uid: 'p3',
      displayName: 'Viewer C',
      username: 'viewer_c',
      avatarUrl: '',
      role: 'user',
      isPrivate: false,
      followersCount: 12,
      followingCount: 8,
      reelsCount: 0,
      createdAtMs: 200,
      updatedAtMs: 200,
    },
  ];

  const reels: AdminReelSummary[] = [
    {
      reelId: 'r1',
      authorUid: 'p1',
      authorName: 'Creator A',
      title: 'AI trailer',
      isAiGenerated: true,
      likesCount: 20,
      viewsCount: 150,
      commentsCount: 4,
      createdAtMs: 1000,
    },
    {
      reelId: 'r2',
      authorUid: 'p1',
      authorName: 'Creator A',
      title: 'Studio clip',
      isAiGenerated: false,
      likesCount: 15,
      viewsCount: 80,
      commentsCount: 2,
      createdAtMs: 2000,
    },
    {
      reelId: 'r3',
      authorUid: 'p2',
      authorName: 'Admin B',
      title: 'Legacy clip',
      isAiGenerated: null,
      likesCount: 5,
      viewsCount: 30,
      commentsCount: 1,
      createdAtMs: 3000,
    },
  ];

  const stats = computeUserAndReelStats(profiles, reels);
  assert.equal(stats.totalProfilesLoaded, 3);
  assert.equal(stats.privateCount, 1);
  assert.equal(stats.publicCount, 2);
  assert.equal(stats.adminProfilesCount, 1);
  assert.equal(stats.creatorsCount, 2);
  assert.equal(stats.totalFollowersSum, 632);
  assert.equal(stats.aiReelsCount, 1);
  assert.equal(stats.nonAiReelsCount, 1);
  assert.equal(stats.unspecifiedReelsCount, 1);
  assert.equal(stats.totalReelLikes, 40);
  assert.equal(stats.totalReelViews, 260);
  assert.equal(stats.totalReelComments, 7);
  assert.equal(stats.topCreators[0].uid, 'p1');
  assert.equal(stats.recentProfiles[0].uid, 'p2');
});

test('formatting helpers return clean compact output', () => {
  assert.equal(formatCompactNumber(1240), '1,240');
  assert.equal(formatCompactNumber(14200), '14.2K');
  assert.equal(formatCompactNumber(1_500_000), '1.5M');
  assert.equal(getStarSentimentLabel(5), 'Legendary');
  assert.equal(getStarSentimentLabel(0), 'Select a rating');
});

test('rules, blueprint, MenuView, and modals maintain security and UX invariants', () => {
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const blueprint = fs.readFileSync(path.join(root, 'firebase-blueprint.json'), 'utf8');
  const menu = fs.readFileSync(path.join(root, 'src/components/menu/MenuView.tsx'), 'utf8');
  const adminModal = fs.readFileSync(path.join(root, 'src/components/AdminStatsModal.tsx'), 'utf8');
  const rateModal = fs.readFileSync(path.join(root, 'src/components/RateAppModal.tsx'), 'utf8');

  assert.match(rules, /function isValidAppRating\(data, ratingId\)/);
  assert.match(rules, /match \/appRatings\/\{ratingId\}/);
  assert.match(rules, /allow list: if isAdmin\(\);/);
  assert.match(blueprint, /"AppRating"/);
  assert.match(blueprint, /"\/appRatings\/\{ratingId\}"/);

  assert.match(menu, /Command Center/);
  assert.match(menu, /Rate My App/);
  assert.match(menu, /onOpenAdminStats/);
  assert.match(menu, /onOpenRateApp/);

  assert.doesNotMatch(adminModal, /window\.(alert|confirm|open)/);
  assert.doesNotMatch(rateModal, /window\.(alert|confirm|open)/);
});
