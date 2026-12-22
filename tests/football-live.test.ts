import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildYouTubeHighlightUrl,
  isFinishedMatchStatus,
  mapApiFootballFixture,
  sanitizeHttpsUrl,
} from '../server/footballLive';
import {
  buildYouTubeHighlightUrl as buildClientYouTubeHighlightUrl,
  matchesLeagueFilter,
} from '../src/services/footballLive';

const root = path.resolve(import.meta.dirname, '..');

test('sanitizeHttpsUrl allows only https URLs and blocks unsafe schemes', () => {
  assert.equal(sanitizeHttpsUrl('https://media.api-sports.io/football/teams/42.png'), 'https://media.api-sports.io/football/teams/42.png');
  assert.equal(sanitizeHttpsUrl('http://example.com/logo.png'), '');
  assert.equal(sanitizeHttpsUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeHttpsUrl('data:text/html,<script>alert(1)</script>'), '');
});

test('buildYouTubeHighlightUrl builds safe YouTube search links for played matches', () => {
  const url = buildYouTubeHighlightUrl('Arsenal', 'Chelsea', 'Premier League', '2026-12-21T20:00:00+00:00');
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'https:');
  assert.equal(parsed.hostname, 'www.youtube.com');
  assert.equal(parsed.pathname, '/results');
  assert.equal(parsed.searchParams.get('search_query'), 'Arsenal vs Chelsea highlights Premier League 2026-12-21');

  const clientFallback = buildClientYouTubeHighlightUrl({
    home: { name: 'Real Madrid', logo: '' },
    away: { name: 'Barcelona', logo: '' },
    league: 'La Liga',
    kickoffIso: '2026-12-21T19:00:00+00:00',
    youtubeHighlightUrl: 'javascript:alert(1)',
  });
  assert.match(clientFallback, /^https:\/\/www\.youtube\.com\/results\?search_query=/);
  assert.match(clientFallback, /Real%20Madrid%20vs%20Barcelona/);
});

test('mapApiFootballFixture maps valid records safely and attaches YouTube highlight link', () => {
  const match = mapApiFootballFixture({
    fixture: {
      id: 1001,
      date: '2026-12-21T20:00:00+00:00',
      status: { short: 'FT', long: 'Match Finished', elapsed: 90 },
      venue: { name: 'Emirates Stadium' },
    },
    league: {
      name: 'Premier League',
      country: 'England',
      logo: 'https://media.api-sports.io/football/leagues/39.png',
    },
    teams: {
      home: { name: 'Arsenal', logo: 'https://media.api-sports.io/football/teams/42.png' },
      away: { name: 'Chelsea', logo: 'http://insecure.example/49.png' },
    },
    goals: { home: 2, away: 1 },
  });

  assert.ok(match);
  assert.equal(match.home.name, 'Arsenal');
  assert.equal(match.away.logo, '');
  assert.equal(match.homeGoals, 2);
  assert.equal(match.awayGoals, 1);
  assert.equal(isFinishedMatchStatus(match.statusShort), true);
  assert.equal(isFinishedMatchStatus('2H'), false);
  assert.match(match.youtubeHighlightUrl, /^https:\/\/www\.youtube\.com\/results\?search_query=/);
  assert.equal(matchesLeagueFilter(match.league, 'Premier League'), true);
  assert.equal(matchesLeagueFilter(match.league, 'Serie A'), false);
});

test('api/football-live.js returns clean unconfigured response without ScoreBat or leaked secrets', async () => {
  const prevApiKey = process.env.API_FOOTBALL_KEY;
  delete process.env.API_FOOTBALL_KEY;

  try {
    const mod = await import('../api/football-live.js');
    const captured: { statusCode: number; body: Record<string, unknown> | null } = {
      statusCode: 0,
      body: null,
    };
    const req = { method: 'GET', query: {} };
    const res = {
      setHeader() {},
      status(code: number) {
        captured.statusCode = code;
        return this;
      },
      json(data: Record<string, unknown>) {
        captured.body = data;
        return this;
      },
    };
    await mod.default(req, res);
    assert.equal(captured.statusCode, 200);
    assert.ok(captured.body);
    assert.deepEqual(captured.body.configured, { apiFootball: false });
    assert.deepEqual(captured.body.liveMatches, []);
    assert.deepEqual(captured.body.upcomingFixtures, []);
    assert.deepEqual(captured.body.finishedMatches, []);
  } finally {
    if (prevApiKey !== undefined) process.env.API_FOOTBALL_KEY = prevApiKey;
  }
});

test('ScoreBat is fully removed and FootballLive follows server-side secret and safe link rules', () => {
  const files = [
    '.env.example',
    'server/footballLive.ts',
    'api/football-live.js',
    'src/services/footballLive.ts',
    'src/components/FootballLiveModal.tsx',
  ];

  for (const relPath of files) {
    const content = fs.readFileSync(path.join(root, relPath), 'utf8');
    assert.doesNotMatch(content, /scorebat/i, `${relPath} must not reference ScoreBat`);
  }

  const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const modal = fs.readFileSync(path.join(root, 'src/components/FootballLiveModal.tsx'), 'utf8');

  assert.match(envExample, /^API_FOOTBALL_KEY=""/m);
  assert.doesNotMatch(envExample, /VITE_API_FOOTBALL/);
  assert.doesNotMatch(modal, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(modal, /window\.open\(/);
  assert.doesNotMatch(modal, /API_FOOTBALL_KEY.*process\.env/);
  assert.match(modal, /Watch Highlight/);
});
