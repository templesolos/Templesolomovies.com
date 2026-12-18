import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  REFLECTION_STORAGE_KEY,
  getReflectionLocalDateKey,
  hasSeenReflectionToday,
  isReflectionMenuItemVisible,
  isReflectionPopupActive,
  markReflectionSeenToday,
} from '../src/components/ReflectionMessageModal.tsx';

test('ReflectionMessageModal date cutoffs: popup auto-hides after Dec 31, 2026 and Menu item stays until Jan 7, 2027', () => {
  assert.equal(isReflectionPopupActive(new Date(2026, 11, 18, 12, 0, 0)), true);
  assert.equal(isReflectionPopupActive(new Date(2026, 11, 31, 23, 59, 59)), true);
  assert.equal(isReflectionPopupActive(new Date(2027, 0, 1, 0, 0, 0)), false);

  assert.equal(isReflectionMenuItemVisible(new Date(2026, 11, 31, 23, 59, 59)), true);
  assert.equal(isReflectionMenuItemVisible(new Date(2027, 0, 1, 10, 0, 0)), true);
  assert.equal(isReflectionMenuItemVisible(new Date(2027, 0, 7, 23, 59, 59)), true);
  assert.equal(isReflectionMenuItemVisible(new Date(2027, 0, 8, 0, 0, 0)), false);
});

test('ReflectionMessageModal localStorage daily persistence uses reflection_msg_2026 and handles storage errors safely', () => {
  const store = new Map<string, string>();
  const origWindow = globalThis.window;

  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    },
  };

  try {
    const dec18 = new Date(2026, 11, 18, 9, 30, 0);
    const dec19 = new Date(2026, 11, 19, 9, 30, 0);

    assert.equal(REFLECTION_STORAGE_KEY, 'reflection_msg_2026');
    assert.equal(hasSeenReflectionToday(dec18), false);

    markReflectionSeenToday(dec18);
    assert.equal(store.get('reflection_msg_2026'), getReflectionLocalDateKey(dec18));
    assert.equal(hasSeenReflectionToday(dec18), true);
    assert.equal(hasSeenReflectionToday(dec19), false);

    // Storage failure must never throw
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      },
    };
    assert.equal(hasSeenReflectionToday(dec18), false);
    assert.doesNotThrow(() => markReflectionSeenToday(dec18));
  } finally {
    if (origWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window: unknown }).window = origWindow;
    }
  }
});

test('ReflectionMessageModal contains the exact required title and message text', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ReflectionMessageModal.tsx'),
    'utf8'
  );
  assert.ok(src.includes('A Message from Temple'));
  assert.ok(src.includes('When you love someone, you have to let them go.'));
  assert.ok(
    src.includes(
      'December 18 was a big lesson for me. I invested my time in the wrong things and the'
    )
  );
  assert.ok(
    src.includes('wrong people, and I have to live with that.')
  );
  assert.ok(src.includes('Yourself matters. Invest in yourself. Choose yourself. Be your dream.'));
  assert.ok(src.includes("You can&apos;t get those times back, but you can control the present."));
});
