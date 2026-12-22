import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REEL_360P_TRANSFORM,
  REEL_720P_TRANSFORM,
  applyUploaderReelQuality,
  deriveCloudinaryPosterUrl,
  describeVideoPlaybackError,
  getReelVideoFallbackUrl,
  getReelVideoUrlForQuality,
  hasBaked360pReelTransform,
  resolveEffectiveReelQuality,
  stripReelVideoTransform,
} from '../src/utils/reelMedia.ts';

const RAW_REEL_URL =
  'https://res.cloudinary.com/vf22y3nx/video/upload/v1796049852/temple-cinema/reels/die5gbfh1soyqsefvm6b.mp4';
const TRANSFORMED_360P_URL = `https://res.cloudinary.com/vf22y3nx/video/upload/${REEL_360P_TRANSFORM}/v1796049852/temple-cinema/reels/die5gbfh1soyqsefvm6b.mp4`;
const TRANSFORMED_720P_URL = `https://res.cloudinary.com/vf22y3nx/video/upload/${REEL_720P_TRANSFORM}/v1796049852/temple-cinema/reels/die5gbfh1soyqsefvm6b.mp4`;

test('resolveEffectiveReelQuality defaults to 360p unless viewer explicitly picks 720p', () => {
  assert.equal(resolveEffectiveReelQuality('360p', false), '360p');
  assert.equal(resolveEffectiveReelQuality('360p', true), '360p');
  assert.equal(resolveEffectiveReelQuality('original', false), '360p');
  assert.equal(resolveEffectiveReelQuality('720p', false), '720p');
  assert.equal(resolveEffectiveReelQuality('720p', true), '720p');
});

test('getReelVideoUrlForQuality switches cleanly between 360p and 720p without double transforms', () => {
  assert.equal(getReelVideoUrlForQuality(RAW_REEL_URL, '360p'), TRANSFORMED_360P_URL);
  assert.equal(getReelVideoUrlForQuality(TRANSFORMED_360P_URL, '360p'), TRANSFORMED_360P_URL);
  assert.equal(getReelVideoUrlForQuality(TRANSFORMED_720P_URL, '360p'), TRANSFORMED_360P_URL);
  assert.equal(getReelVideoUrlForQuality(RAW_REEL_URL, '720p'), TRANSFORMED_720P_URL);
  assert.equal(getReelVideoUrlForQuality(TRANSFORMED_360P_URL, '720p'), TRANSFORMED_720P_URL);
  assert.equal(getReelVideoUrlForQuality(TRANSFORMED_720P_URL, '720p'), TRANSFORMED_720P_URL);

  const nonCloudinary = 'https://example.com/videos/clip.mp4';
  assert.equal(getReelVideoUrlForQuality(nonCloudinary, '360p'), nonCloudinary);
  assert.equal(getReelVideoUrlForQuality(nonCloudinary, '720p'), nonCloudinary);
});

test('applyUploaderReelQuality and hasBaked360pReelTransform match uploader selection', () => {
  const baked360 = applyUploaderReelQuality(RAW_REEL_URL, '360p');
  assert.equal(baked360, TRANSFORMED_360P_URL);
  assert.equal(hasBaked360pReelTransform(baked360), true);
  assert.equal(hasBaked360pReelTransform(RAW_REEL_URL), false);
  assert.equal(applyUploaderReelQuality(RAW_REEL_URL, '720p'), TRANSFORMED_720P_URL);
  assert.equal(applyUploaderReelQuality(RAW_REEL_URL, 'original'), RAW_REEL_URL);
  assert.equal(applyUploaderReelQuality(baked360, '360p'), TRANSFORMED_360P_URL);
});

test('stripReelVideoTransform removes known reel transforms cleanly', () => {
  assert.equal(stripReelVideoTransform(TRANSFORMED_360P_URL), RAW_REEL_URL);
  assert.equal(stripReelVideoTransform(TRANSFORMED_720P_URL), RAW_REEL_URL);
  assert.equal(stripReelVideoTransform(RAW_REEL_URL), RAW_REEL_URL);
});

test('getReelVideoFallbackUrl steps down from 720p to 360p and alternates safely', () => {
  assert.equal(getReelVideoFallbackUrl(RAW_REEL_URL, TRANSFORMED_720P_URL), TRANSFORMED_360P_URL);
  assert.equal(getReelVideoFallbackUrl(RAW_REEL_URL, TRANSFORMED_360P_URL), RAW_REEL_URL);
  assert.equal(getReelVideoFallbackUrl(TRANSFORMED_360P_URL, TRANSFORMED_720P_URL), TRANSFORMED_360P_URL);
  assert.equal(getReelVideoFallbackUrl(RAW_REEL_URL, RAW_REEL_URL), TRANSFORMED_360P_URL);
  assert.equal(getReelVideoFallbackUrl('https://example.com/a.mp4', 'https://example.com/a.mp4'), null);
});

test('deriveCloudinaryPosterUrl avoids duplicate transforms on 360p and 720p URLs', () => {
  const expected =
    'https://res.cloudinary.com/vf22y3nx/video/upload/so_0,w_640,c_limit,f_jpg,q_auto:good/v1796049852/temple-cinema/reels/die5gbfh1soyqsefvm6b.jpg';
  assert.equal(deriveCloudinaryPosterUrl(RAW_REEL_URL), expected);
  assert.equal(deriveCloudinaryPosterUrl(TRANSFORMED_360P_URL), expected);
  assert.equal(deriveCloudinaryPosterUrl(TRANSFORMED_720P_URL), expected);
});

test('describeVideoPlaybackError returns clear user-friendly messages', () => {
  assert.match(describeVideoPlaybackError({ code: 2 }), /network/i);
  assert.match(describeVideoPlaybackError({ code: 3 }), /decoding/i);
  assert.match(describeVideoPlaybackError({ code: 4 }), /format/i);
  assert.match(describeVideoPlaybackError(null), /retry/i);
});
