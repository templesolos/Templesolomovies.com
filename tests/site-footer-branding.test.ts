import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  FOOTER_COPYRIGHT_TEXT,
  FOOTER_SEO_DESCRIPTION,
  TEMPLE_SOLO_SOCIALS,
} from '../src/components/SiteFooter';

test('Temple Solo footer carries exact SEO description and copyright text', () => {
  assert.equal(
    FOOTER_SEO_DESCRIPTION,
    'Temple Cinema - templesolomovies.com was created by Maduba Chigozie Temple, also known as Temple Solo. Watch Movies, Live Football, Games, Reels & Chat - Free HD Streaming.'
  );
  assert.equal(
    FOOTER_COPYRIGHT_TEXT,
    '© 2026 Temple Cinema - templesolomovies.com | Created & Owned by Maduba Chigozie Temple (Temple Solo) | All Rights Reserved'
  );
});

test('Temple Solo official social links use exact names', () => {
  assert.deepEqual(
    TEMPLE_SOLO_SOCIALS.map((s) => s.label),
    [
      'Facebook - Maduba Chigozie Temple (Temple Solo)',
      'YouTube - Temple Solo',
      "TikTok - Temple Solo's",
      'GitHub - templesolo',
    ]
  );
  assert.equal(
    TEMPLE_SOLO_SOCIALS.find((s) => s.id === 'github')?.href,
    'https://github.com/templesolo'
  );
});

test('SiteFooter contains Creator column signature and no Temple Movies TV brand', () => {
  const footerSrc = fs.readFileSync(path.resolve('src/components/SiteFooter.tsx'), 'utf8');
  assert.match(footerSrc, /Maduba Chigozie Temple/);
  assert.match(footerSrc, /Founder &amp; CEO - Temple Solo/);
  assert.match(footerSrc, /Verified Temple Solo Brand/);
  assert.match(footerSrc, /About Temple Cinema/);
  assert.match(footerSrc, /Quick Links/);
  assert.match(footerSrc, /Football Live/);
  assert.doesNotMatch(footerSrc, /Temple Movies TV/i);

  const readme = fs.readFileSync(path.resolve('README.md'), 'utf8');
  assert.doesNotMatch(readme, /Temple Movies TV/i);
  assert.doesNotMatch(readme, /github\.com\/templesolos\b/i);
  assert.match(readme, /https:\/\/github\.com\/templesolo\b/);

  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
  assert.doesNotMatch(html, /Temple Movies TV/i);
  assert.match(html, /application\/ld\+json/);
});
