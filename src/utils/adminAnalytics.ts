export const ALLOWED_APP_RATING_TAGS = [
  'Streaming Speed',
  'Movies & K-Drama',
  'Design & UI',
  'Reels',
  'Calls & Chat',
  'Games & Lounge',
] as const;

export type AppRatingTag = (typeof ALLOWED_APP_RATING_TAGS)[number];

export const MAX_APP_RATING_COMMENT_LENGTH = 500;
export const MAX_APP_RATING_TAGS = 6;

export interface AppRatingInput {
  stars: number;
  comment?: string;
  tags?: string[];
}

export interface ValidatedAppRatingInput {
  stars: number;
  comment: string;
  tags: string[];
}

export type AppRatingValidationResult =
  | { ok: true; value: ValidatedAppRatingInput }
  | { ok: false; error: string };

export interface AppRatingRecord {
  ratingId: string;
  userId: string;
  userName: string;
  userAvatarUrl: string;
  stars: number;
  tags: string[];
  comment: string;
  appVersion?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AdminProfileSummary {
  uid: string;
  displayName: string;
  username: string;
  avatarUrl: string;
  role: 'user' | 'admin';
  isPrivate: boolean;
  followersCount: number;
  followingCount: number;
  reelsCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AdminReelSummary {
  reelId: string;
  authorUid: string;
  authorName: string;
  title: string;
  isAiGenerated: boolean | null;
  likesCount: number;
  viewsCount: number;
  commentsCount: number;
  createdAtMs: number;
}

export interface StarDistributionEntry {
  star: 1 | 2 | 3 | 4 | 5;
  count: number;
  pct: number;
}

export interface RatingTagSummary {
  tag: string;
  count: number;
  pct: number;
}

export interface RatingsBreakdown {
  total: number;
  average: number;
  countsByStar: Record<1 | 2 | 3 | 4 | 5, number>;
  percentagesByStar: Record<1 | 2 | 3 | 4 | 5, number>;
  distribution: StarDistributionEntry[];
  topTags: RatingTagSummary[];
  withCommentCount: number;
}

export interface UserAndReelStats {
  totalProfilesLoaded: number;
  privateCount: number;
  publicCount: number;
  adminProfilesCount: number;
  creatorsCount: number;
  totalFollowersSum: number;
  totalReelsLoaded: number;
  aiReelsCount: number;
  nonAiReelsCount: number;
  unspecifiedReelsCount: number;
  totalReelLikes: number;
  totalReelViews: number;
  totalReelComments: number;
  topCreators: AdminProfileSummary[];
  recentProfiles: AdminProfileSummary[];
}

export interface CatalogSourceBreakdown {
  totalVisibleMovies: number;
  vaultMovies: number;
  tmdbTrending: number;
  tmdbKdramas: number;
  tmdbUpcoming: number;
  archiveFreeMovies: number;
  aiMoviesCount: number;
}

export function validateAppRatingInput(input: AppRatingInput): AppRatingValidationResult {
  const rawStars = input?.stars;
  if (typeof rawStars !== 'number' || !Number.isInteger(rawStars) || rawStars < 1 || rawStars > 5) {
    return { ok: false, error: 'Please choose a star rating between 1 and 5.' };
  }

  const trimmedComment = typeof input.comment === 'string' ? input.comment.trim() : '';
  if (trimmedComment.length > MAX_APP_RATING_COMMENT_LENGTH) {
    return {
      ok: false,
      error: `Feedback must be ${MAX_APP_RATING_COMMENT_LENGTH} characters or fewer.`,
    };
  }

  const allowedSet = new Set<string>(ALLOWED_APP_RATING_TAGS);
  const dedupedTags: string[] = [];
  if (Array.isArray(input.tags)) {
    for (const candidate of input.tags) {
      if (typeof candidate !== 'string') continue;
      const clean = candidate.trim();
      if (!allowedSet.has(clean)) continue;
      if (!dedupedTags.includes(clean)) {
        dedupedTags.push(clean);
      }
      if (dedupedTags.length >= MAX_APP_RATING_TAGS) break;
    }
  }

  return {
    ok: true,
    value: {
      stars: rawStars,
      comment: trimmedComment,
      tags: dedupedTags,
    },
  };
}

export function computeRatingsBreakdown(ratings: AppRatingRecord[]): RatingsBreakdown {
  const countsByStar: Record<1 | 2 | 3 | 4 | 5, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };
  const tagCounts = new Map<string, number>();
  let sum = 0;
  let total = 0;
  let withCommentCount = 0;

  for (const rating of ratings) {
    const s = rating.stars;
    if (!Number.isInteger(s) || s < 1 || s > 5) continue;
    const starKey = s as 1 | 2 | 3 | 4 | 5;
    countsByStar[starKey] += 1;
    sum += s;
    total += 1;

    if (typeof rating.comment === 'string' && rating.comment.trim().length > 0) {
      withCommentCount += 1;
    }

    if (Array.isArray(rating.tags)) {
      const seen = new Set<string>();
      for (const rawTag of rating.tags) {
        const clean = typeof rawTag === 'string' ? rawTag.trim() : '';
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        tagCounts.set(clean, (tagCounts.get(clean) || 0) + 1);
      }
    }
  }

  const percentagesByStar: Record<1 | 2 | 3 | 4 | 5, number> = {
    1: total > 0 ? Math.round((countsByStar[1] / total) * 100) : 0,
    2: total > 0 ? Math.round((countsByStar[2] / total) * 100) : 0,
    3: total > 0 ? Math.round((countsByStar[3] / total) * 100) : 0,
    4: total > 0 ? Math.round((countsByStar[4] / total) * 100) : 0,
    5: total > 0 ? Math.round((countsByStar[5] / total) * 100) : 0,
  };

  const distribution: StarDistributionEntry[] = ([5, 4, 3, 2, 1] as const).map((star) => ({
    star,
    count: countsByStar[star],
    pct: percentagesByStar[star],
  }));

  const topTags: RatingTagSummary[] = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, count]) => ({
      tag,
      count,
      pct: total > 0 ? Math.round((count / total) * 100) : 0,
    }));

  const average = total > 0 ? Math.round((sum / total) * 100) / 100 : 0;

  return {
    total,
    average,
    countsByStar,
    percentagesByStar,
    distribution,
    topTags,
    withCommentCount,
  };
}

export function computeUserAndReelStats(
  profiles: AdminProfileSummary[],
  reels: AdminReelSummary[]
): UserAndReelStats {
  let privateCount = 0;
  let adminProfilesCount = 0;
  let creatorsCount = 0;
  let totalFollowersSum = 0;

  for (const p of profiles) {
    if (p.isPrivate) privateCount += 1;
    if (p.role === 'admin') adminProfilesCount += 1;
    if (p.reelsCount > 0) creatorsCount += 1;
    totalFollowersSum += Math.max(0, Number.isFinite(p.followersCount) ? p.followersCount : 0);
  }

  let aiReelsCount = 0;
  let nonAiReelsCount = 0;
  let unspecifiedReelsCount = 0;
  let totalReelLikes = 0;
  let totalReelViews = 0;
  let totalReelComments = 0;

  for (const r of reels) {
    if (r.isAiGenerated === true) aiReelsCount += 1;
    else if (r.isAiGenerated === false) nonAiReelsCount += 1;
    else unspecifiedReelsCount += 1;

    totalReelLikes += Math.max(0, Number.isFinite(r.likesCount) ? r.likesCount : 0);
    totalReelViews += Math.max(0, Number.isFinite(r.viewsCount) ? r.viewsCount : 0);
    totalReelComments += Math.max(0, Number.isFinite(r.commentsCount) ? r.commentsCount : 0);
  }

  const topCreators = [...profiles]
    .sort(
      (a, b) =>
        b.reelsCount - a.reelsCount ||
        b.followersCount - a.followersCount ||
        a.displayName.localeCompare(b.displayName)
    )
    .slice(0, 6);

  const recentProfiles = [...profiles]
    .sort((a, b) => b.createdAtMs - a.createdAtMs || b.updatedAtMs - a.updatedAtMs)
    .slice(0, 12);

  return {
    totalProfilesLoaded: profiles.length,
    privateCount,
    publicCount: Math.max(0, profiles.length - privateCount),
    adminProfilesCount,
    creatorsCount,
    totalFollowersSum,
    totalReelsLoaded: reels.length,
    aiReelsCount,
    nonAiReelsCount,
    unspecifiedReelsCount,
    totalReelLikes,
    totalReelViews,
    totalReelComments,
    topCreators,
    recentProfiles,
  };
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return Math.round(value).toLocaleString('en-US');
}

export function formatRelativeTimeShort(timestampMs: number, nowMs = Date.now()): string {
  if (!timestampMs || !Number.isFinite(timestampMs) || timestampMs <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86_400 * 30) return `${Math.floor(diffSec / 86_400)}d ago`;
  return new Date(timestampMs).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function getStarSentimentLabel(stars: number): string {
  if (stars >= 5) return 'Legendary';
  if (stars === 4) return 'Strong';
  if (stars === 3) return 'Solid';
  if (stars === 2) return 'Needs polish';
  if (stars === 1) return 'Rough';
  return 'Select a rating';
}
