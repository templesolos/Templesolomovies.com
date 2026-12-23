import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isChunkLoadError } from '../src/utils/lazyWithRetry';

test('isChunkLoadError detects stale dynamic import failures and ignores normal errors', () => {
  assert.equal(
    isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://example.com/app.js')),
    true
  );
  assert.equal(isChunkLoadError(new Error('Loading chunk 42 failed')), true);
  assert.equal(isChunkLoadError(new Error("Unexpected token '<'")), true);
  assert.equal(isChunkLoadError(new Error('Permission denied')), false);
  assert.equal(isChunkLoadError(null), false);
});

test('appCatalogStorage exports all extracted catalog persistence and guest helpers', () => {
  const storageSrc = fs.readFileSync(path.resolve('src/utils/appCatalogStorage.ts'), 'utf8');
  assert.match(storageSrc, /export function loadCachedMovies/);
  assert.match(storageSrc, /export function saveCachedMovies/);
  assert.match(storageSrc, /export function mergeMoviesWithLocalPersistence/);
  assert.match(storageSrc, /export function parseDurationMinutes/);
  assert.match(storageSrc, /export function getOrCreateGuestId/);
  assert.match(storageSrc, /export function getOrCreateGuestName/);
});

test('SEO crawl files and vercel sitemap rewrite exception are properly configured', () => {
  const robots = fs.readFileSync(path.resolve('public/robots.txt'), 'utf8');
  assert.match(robots, /Sitemap:\s*https:\/\/templesolosmovies\.com\/sitemap\.xml/i);

  const sitemap = fs.readFileSync(path.resolve('public/sitemap.xml'), 'utf8');
  assert.match(sitemap, /<urlset[^>]*sitemaps\.org\/schemas\/sitemap\/0\.9/);
  assert.match(sitemap, /<loc>https:\/\/templesolosmovies\.com\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/templesolosmovies\.com\/reels<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/templesolosmovies\.com\/games<\/loc>/);

  const vercel = fs.readFileSync(path.resolve('vercel.json'), 'utf8');
  assert.match(vercel, /sitemap\\\\\.xml/);

  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
  assert.match(html, /<link rel="canonical" href="https:\/\/templesolosmovies\.com\/" \/>/);

  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  assert.match(appSrc, /from '\.\/utils\/lazyWithRetry'/);
  assert.match(appSrc, /from '\.\/utils\/soundChime'/);
  assert.match(appSrc, /from '\.\/utils\/appCatalogStorage'/);
  assert.doesNotMatch(appSrc, /^function lazyWithRetry/m);
  assert.doesNotMatch(appSrc, /^function playIncomingMessageChime/m);
  assert.doesNotMatch(appSrc, /^function loadCachedMovies/m);
});
