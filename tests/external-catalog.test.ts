import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractBestTmdbTrailerUrl,
  fetchExternalCatalog,
  fetchTmdbMovieDetails,
  fetchTmdbTvDetails,
  mapArchiveGenre,
  mapTmdbMovieToMovie,
  mapTmdbTvToMovie,
  mapTmdbUpcoming,
  searchExternalCatalog,
  selectBestArchiveMp4,
  stripHtmlAndClamp,
} from '../server/externalCatalog.ts';

function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void> | void) {
  return async () => {
    const prev: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(vars)) {
      prev[k] = process.env[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      await fn();
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };
}

test('selectBestArchiveMp4 selects full HD MPEG4 over 512kb fallback and encodes filename', () => {
  const best = selectBestArchiveMp4('night-of-the-living-dead', [
    { name: 'night_512kb.mp4', format: '512Kb MPEG4', size: 180_000_000, height: 360 },
    { name: 'Folder/Night Full 1080p.mp4', format: 'MPEG4', size: 950_000_000, height: 1080, length: '5760' },
    { name: 'tiny_sample.mp4', format: 'MPEG4', size: 120_000, height: 480 },
  ]);
  assert.ok(best);
  assert.equal(
    best.videoUrl,
    'https://archive.org/download/night-of-the-living-dead/Folder/Night%20Full%201080p.mp4'
  );
  assert.equal(best.fileName, 'Night Full 1080p.mp4');
  assert.equal(best.quality, '1080p HD');
  assert.equal(best.duration, '1h 36m');
  assert.equal(best.fileSizeBytes, 950_000_000);

  const fallback512 = selectBestArchiveMp4('charade_1963', [
    { name: 'charade_512kb.mp4', format: '512Kb MPEG4', size: 220_000_000, length: '1:53:00' },
  ]);
  assert.ok(fallback512);
  assert.equal(fallback512.videoUrl, 'https://archive.org/download/charade_1963/charade_512kb.mp4');
  assert.equal(fallback512.duration, '1h 53m');

  assert.equal(selectBestArchiveMp4('empty', [{ name: 'film.ogv', format: 'Ogg Video', size: 500_000_000 }]), null);
});

test('stripHtmlAndClamp & mapArchiveGenre sanitize markup and infer genres cleanly', () => {
  const cleaned = stripHtmlAndClamp('<p>A &amp; B <b>story</b> &nbsp; line</p>', 200);
  assert.equal(cleaned, 'A & B story line');
  assert.equal(stripHtmlAndClamp('', 50, 'Fallback'), 'Fallback');

  const horror = mapArchiveGenre(['Horror', 'Classic'], 'Night of the Living Dead');
  assert.equal(horror.genre, 'Horror');
  assert.ok(horror.genres.includes('Horror'));

  const scifi = mapArchiveGenre('Science Fiction', 'Plan 9 from Outer Space');
  assert.equal(scifi.genre, 'Sci-Fi');
});

test('TMDB mappers build trailer-only Movie & UpcomingMovie objects and filter adult items', () => {
  const trailer = extractBestTmdbTrailerUrl({
    results: [
      { site: 'Vimeo', type: 'Trailer', key: '123456', official: true },
      { site: 'YouTube', type: 'Teaser', key: 'teaserKey1', official: true },
      { site: 'YouTube', type: 'Trailer', key: 'officialTr1', official: true },
    ],
  });
  assert.equal(trailer, 'https://www.youtube.com/watch?v=officialTr1');

  assert.equal(mapTmdbMovieToMovie({ id: 99, title: 'Blocked', adult: true }), null);

  const mapped = mapTmdbMovieToMovie({
    id: 550,
    title: 'Global Premiere',
    overview: 'High stakes thriller.',
    poster_path: '/poster550.jpg',
    backdrop_path: '/backdrop550.jpg',
    release_date: '2026-09-10',
    vote_average: 8.36,
    popularity: 100,
    genre_ids: [28, 53],
    original_language: 'ko',
    runtime: 132,
    videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'ytTrailer99', official: true }] },
    credits: { crew: [{ job: 'Director', name: 'Park Director' }] },
  });
  assert.ok(mapped);
  assert.equal(mapped.id, 'tmdb-550');
  assert.equal(mapped.sourceType, 'tmdb');
  assert.equal(mapped.externalId, '550');
  assert.equal(mapped.category, 'K-Drama');
  assert.equal(mapped.genre, 'Action');
  assert.equal(mapped.director, 'Park Director');
  assert.equal(mapped.duration, '2h 12m');
  assert.equal(mapped.imdbRating, 8.4);
  assert.equal(mapped.videoUrl, '');
  assert.equal(mapped.trailerUrl, 'https://www.youtube.com/watch?v=ytTrailer99');
  assert.equal(mapped.posterUrl, 'https://image.tmdb.org/t/p/w500/poster550.jpg');
  assert.equal(mapped.backdropUrl, 'https://image.tmdb.org/t/p/w1280/backdrop550.jpg');

  const upcoming = mapTmdbUpcoming({
    id: 777,
    title: 'Future Horizon',
    release_date: '2027-03-15',
    genre_ids: [878],
    poster_path: '/future.jpg',
    popularity: 40,
  });
  assert.ok(upcoming);
  assert.equal(upcoming.id, 'tmdb-upcoming-777');
  assert.equal(upcoming.sourceType, 'tmdb');
  assert.equal(upcoming.genre, 'Sci-Fi');

  const kdrama = mapTmdbTvToMovie({
    id: 901,
    name: 'Seoul Nights',
    overview: 'A sweeping Korean romance drama.',
    poster_path: '/seoul.jpg',
    backdrop_path: '/seoul_bg.jpg',
    first_air_date: '2026-08-20',
    vote_average: 8.7,
    popularity: 120,
    genre_ids: [18, 10759],
    number_of_episodes: 16,
    created_by: [{ name: 'Kim Writer' }],
    videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'kdramaTr123', official: true }] },
  });
  assert.ok(kdrama);
  assert.equal(kdrama.id, 'tmdb-kdrama-901');
  assert.equal(kdrama.category, 'K-Drama');
  assert.equal(kdrama.language, 'Korean');
  assert.equal(kdrama.country, 'South Korea');
  assert.equal(kdrama.duration, '16 eps');
  assert.equal(kdrama.trailerUrl, 'https://www.youtube.com/watch?v=kdramaTr123');
});

test(
  'fetchExternalCatalog & searchExternalCatalog work gracefully without TMDB keys and populate Archive.org films',
  withEnv({ TMDB_API_KEY: undefined, TMDB_READ_ACCESS_TOKEN: undefined }, async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://archive.org/advancedsearch.php')) {
        return new Response(
          JSON.stringify({
            response: {
              docs: [
                {
                  identifier: 'nosferatu_1922',
                  title: 'Nosferatu',
                  description: 'Classic silent vampire film.',
                  year: '1922',
                  creator: 'F. W. Murnau',
                  subject: ['Horror', 'Silent'],
                  downloads: 48000,
                  avg_rating: 4.5,
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://archive.org/metadata/nosferatu_1922/files')) {
        return new Response(
          JSON.stringify({
            result: [{ name: 'nosferatu.mp4', format: 'MPEG4', size: 650_000_000, height: 720, length: 5640 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected external call without TMDB key: ${url}`);
    }) as typeof fetch;

    try {
      const catalog = await fetchExternalCatalog(true);
      assert.equal(catalog.tmdbConfigured, false);
      assert.deepEqual(catalog.tmdbTrending, []);
      assert.deepEqual(catalog.tmdbKdramas, []);
      assert.deepEqual(catalog.tmdbUpcoming, []);
      assert.equal(catalog.archiveMovies.length, 1);
      assert.equal(catalog.archiveMovies[0].id, 'ia-nosferatu_1922');
      assert.equal(catalog.archiveMovies[0].sourceType, 'archive');
      assert.equal(
        catalog.archiveMovies[0].videoUrl,
        'https://archive.org/download/nosferatu_1922/nosferatu.mp4'
      );

      const search = await searchExternalCatalog('nosferatu_test_nokey');
      assert.equal(search.tmdbConfigured, false);
      assert.equal(search.movies.length, 1);
      assert.equal(search.movies[0].title, 'Nosferatu');
    } finally {
      globalThis.fetch = originalFetch;
    }
  })
);

test(
  'fetchExternalCatalog & fetchTmdbMovieDetails integrate TMDB when TMDB_API_KEY is configured',
  withEnv({ TMDB_API_KEY: 'tmdb_test_secret_key', TMDB_READ_ACCESS_TOKEN: undefined }, async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://archive.org/advancedsearch.php')) {
        return new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 });
      }
      if (url.includes('/trending/movie/week')) {
        return new Response(
          JSON.stringify({
            results: [{ id: 101, title: 'Trend Hit', genre_ids: [28], release_date: '2026-06-01', vote_average: 8.1 }],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/movie/upcoming')) {
        return new Response(
          JSON.stringify({
            results: [{ id: 202, title: 'Next Summer', genre_ids: [12], release_date: '2099-07-04', popularity: 90 }],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/movie/101') || url.includes('/movie/303')) {
        const is303 = url.includes('/movie/303');
        return new Response(
          JSON.stringify({
            id: is303 ? 303 : 101,
            title: is303 ? 'Detail Check' : 'Trend Hit',
            overview: 'Action thriller.',
            runtime: 118,
            vote_average: 8.2,
            genres: [{ id: 28, name: 'Action' }],
            videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'abc123XYZ', official: true }] },
            credits: { crew: [{ job: 'Director', name: 'Jane Director' }] },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/discover/tv')) {
        return new Response(
          JSON.stringify({
            results: [{ id: 902, name: 'Busan Hearts', genre_ids: [18], first_air_date: '2026-09-01', vote_average: 8.5 }],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/tv/902')) {
        return new Response(
          JSON.stringify({
            id: 902,
            name: 'Busan Hearts',
            overview: 'Korean drama series.',
            number_of_episodes: 12,
            vote_average: 8.5,
            genres: [{ id: 18, name: 'Drama' }],
            videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'busanTr99', official: true }] },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    try {
      const catalog = await fetchExternalCatalog(true);
      assert.equal(catalog.tmdbConfigured, true);
      assert.equal(catalog.tmdbTrending.length, 1);
      assert.equal(catalog.tmdbTrending[0].trailerUrl, 'https://www.youtube.com/watch?v=abc123XYZ');
      assert.equal(catalog.tmdbKdramas.length, 1);
      assert.equal(catalog.tmdbKdramas[0].id, 'tmdb-kdrama-902');
      assert.equal(catalog.tmdbKdramas[0].trailerUrl, 'https://www.youtube.com/watch?v=busanTr99');
      assert.equal(catalog.tmdbUpcoming.length, 1);
      assert.equal(catalog.tmdbUpcoming[0].id, 'tmdb-upcoming-202');

      const detail = await fetchTmdbMovieDetails('tmdb-303');
      assert.ok(detail);
      assert.equal(detail.title, 'Detail Check');
      assert.equal(detail.director, 'Jane Director');

      const tvDetail = await fetchTmdbTvDetails('tmdb-kdrama-902');
      assert.ok(tvDetail);
      assert.equal(tvDetail.title, 'Busan Hearts');
      assert.equal(tvDetail.duration, '12 eps');
    } finally {
      globalThis.fetch = originalFetch;
    }
  })
);

test(
  'Vercel api/external-catalog.js is standalone ESM, keeps secrets off client, and responds cleanly',
  withEnv({ TMDB_API_KEY: undefined, TMDB_READ_ACCESS_TOKEN: undefined }, async () => {
    const apiSource = fs.readFileSync(path.resolve(process.cwd(), 'api/external-catalog.js'), 'utf8');
    const relativeImports = [...apiSource.matchAll(/from\s+['"](\.[^'"]+)['"]/g)];
    assert.equal(relativeImports.length, 0, 'api/external-catalog.js must have zero relative imports');

    const walk = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else if (/\.(ts|tsx|js)$/.test(entry.name)) out.push(full);
      }
      return out;
    };
    for (const file of [...walk(path.resolve(process.cwd(), 'src')), ...walk(path.resolve(process.cwd(), 'public'))]) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(content.includes('TMDB_API_KEY'), false, `TMDB_API_KEY leaked in ${file}`);
      assert.equal(content.includes('TMDB_READ_ACCESS_TOKEN'), false, `TMDB_READ_ACCESS_TOKEN leaked in ${file}`);
    }

    const { default: handler } = await import('../api/external-catalog.js');
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 })) as typeof fetch;

    let statusCode = 0;
    let body: Record<string, unknown> = {};
    const res = {
      setHeader() {},
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(data: unknown) {
        body = data as Record<string, unknown>;
      },
      end() {},
    };

    try {
      await handler({ method: 'GET', query: { action: 'catalog' } }, res);
      assert.equal(statusCode, 200);
      assert.equal(body.tmdbConfigured, false);
      assert.ok(Array.isArray(body.archiveMovies));
      assert.ok(Array.isArray(body.tmdbKdramas));

      statusCode = 0;
      await handler({ method: 'GET', query: { action: 'tmdb', id: '550' } }, res);
      assert.equal(statusCode, 404);
    } finally {
      globalThis.fetch = originalFetch;
    }
  })
);

test(
  'TMDB catalog preserves last-known-good items across transient failures and mergeExternalCatalog never wipes sections',
  withEnv({ TMDB_API_KEY: 'tmdb_persist_key', TMDB_READ_ACCESS_TOKEN: undefined }, async () => {
    const { mergeExternalCatalog } = await import('../src/services/externalCatalog.ts');
    const prev = {
      archiveMovies: [{ id: 'ia-1', title: 'Archive One' }] as never[],
      tmdbTrending: [{ id: 'tmdb-1', title: 'Trending One' }] as never[],
      tmdbKdramas: [{ id: 'tmdb-kdrama-1', title: 'Drama One' }] as never[],
      tmdbUpcoming: [{ id: 'tmdb-upcoming-1', title: 'Upcoming One' }] as never[],
      tmdbConfigured: true,
    };
    const merged = mergeExternalCatalog(prev, {
      archiveMovies: [],
      tmdbTrending: [],
      tmdbKdramas: [],
      tmdbUpcoming: [],
      tmdbConfigured: true,
    });
    assert.equal(merged.archiveMovies.length, 1);
    assert.equal(merged.tmdbTrending.length, 1);
    assert.equal(merged.tmdbKdramas.length, 1);
    assert.equal(merged.tmdbUpcoming.length, 1);

    const originalFetch = globalThis.fetch;
    try {
      // First fetch succeeds and populates lastGoodCatalog
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.startsWith('https://archive.org/')) {
          return new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 });
        }
        if (url.includes('/trending/movie/week')) {
          return new Response(
            JSON.stringify({
              results: [{ id: 801, title: 'Sticky Movie', genre_ids: [28], release_date: '2026-10-01', vote_average: 8.4 }],
            }),
            { status: 200 }
          );
        }
        if (url.includes('/discover/tv')) {
          return new Response(
            JSON.stringify({
              results: [{ id: 802, name: 'Sticky KDrama', genre_ids: [18], first_air_date: '2026-10-02', vote_average: 8.6 }],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }) as typeof fetch;

      const good = await fetchExternalCatalog(true);
      assert.equal(good.tmdbTrending.length, 1);
      assert.equal(good.tmdbTrending[0].title, 'Sticky Movie');
      assert.equal(good.tmdbKdramas.length, 1);

      // Next fetch fails transiently across all TMDB endpoints
      globalThis.fetch = (async () => new Response('Upstream error', { status: 503 })) as typeof fetch;
      const afterFailure = await fetchExternalCatalog(true);
      assert.equal(afterFailure.tmdbConfigured, true);
      assert.equal(afterFailure.tmdbTrending.length, 1);
      assert.equal(afterFailure.tmdbTrending[0].title, 'Sticky Movie');
      assert.equal(afterFailure.tmdbKdramas.length, 1);
      assert.equal(afterFailure.tmdbKdramas[0].title, 'Sticky KDrama');
    } finally {
      globalThis.fetch = originalFetch;
    }
  })
);

