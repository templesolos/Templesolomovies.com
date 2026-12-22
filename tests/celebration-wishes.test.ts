import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CELEBRATION_DURATION_MS } from '../src/components/CelebrationWishesOverlay.tsx';

test('CelebrationWishesOverlay defaults to 20 seconds automatic duration', () => {
  assert.equal(CELEBRATION_DURATION_MS, 20_000);
});

test('Self-reflection popup is fully removed from App and MenuView', () => {
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const menuSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/menu/MenuView.tsx'),
    'utf8'
  );
  assert.ok(!appSrc.includes('ReflectionMessageModal'));
  assert.ok(!appSrc.includes('isReflectionModalOpen'));
  assert.ok(!menuSrc.includes('ReflectionMessageModal'));
  assert.ok(!menuSrc.includes('isReflectionMenuItemVisible'));
});

test('Closing December Wishes triggers CelebrationWishesOverlay', () => {
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('CelebrationWishesOverlay'));
  assert.ok(appSrc.includes('setIsCelebrationWishesOpen(true)'));
  assert.ok(appSrc.includes('durationMs={CELEBRATION_DURATION_MS}'));
});
