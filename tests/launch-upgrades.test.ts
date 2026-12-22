import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { getAdaptiveMovieHlsUrl } from '../src/services/cloudinary.ts';
import {
  getRecordedTelemetryEvents,
  recordTelemetryEvent,
} from '../src/utils/telemetry.ts';

test('getAdaptiveMovieHlsUrl derives valid Cloudinary HLS (.m3u8) URLs and ignores non-Cloudinary links', () => {
  const mp4 =
    'https://res.cloudinary.com/vf22y3nx/video/upload/v1796049852/temple-cinema/movies/sample.mp4';
  assert.equal(
    getAdaptiveMovieHlsUrl(mp4),
    'https://res.cloudinary.com/vf22y3nx/video/upload/sp_auto/v1796049852/temple-cinema/movies/sample.m3u8'
  );
  const alreadyHls =
    'https://res.cloudinary.com/vf22y3nx/video/upload/sp_auto/v1796049852/temple-cinema/movies/sample.m3u8';
  assert.equal(getAdaptiveMovieHlsUrl(alreadyHls), alreadyHls);
  assert.equal(getAdaptiveMovieHlsUrl('https://example.com/movie.mp4'), null);
});

test('telemetry buffers Web Vitals and error events safely without crashing', () => {
  const before = getRecordedTelemetryEvents().length;
  recordTelemetryEvent({
    type: 'vital',
    name: 'LCP',
    value: 1420,
    path: '/',
    ts: Date.now(),
  });
  const after = getRecordedTelemetryEvents();
  assert.ok(after.length >= before);
  assert.equal(after[after.length - 1]?.name, 'LCP');
});

test('firestore.rules allows public get on valid reel IDs for shared links while keeping writes auth-gated', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  const reelsBlock = rules.slice(rules.indexOf('match /reels/{reelId}'), rules.indexOf('match /comments/{commentId}'));
  assert.match(reelsBlock, /allow get:\s*if isValidId\(reelId\);/);
  assert.match(reelsBlock, /allow list:\s*if true;/);
  assert.match(reelsBlock, /allow create:\s*if isSignedIn\(\)/);
  assert.match(reelsBlock, /allow delete:\s*if isSignedIn\(\)/);
});

test('appRouting.ts routes ?game= and ?room= deep-links directly into the Arcade view', () => {
  const routingSrc = fs.readFileSync('src/utils/appRouting.ts', 'utf8');
  assert.match(routingSrc, /if \(params\.get\('game'\) \|\| params\.get\('room'\)\) \{\s*return 'games';/);
});
