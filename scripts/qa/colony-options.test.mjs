import test from 'node:test';
import assert from 'node:assert/strict';
import { colonyBrowserOptions } from './colony-options.mjs';

test('public and touch overrides preserve existing landscape/reduced-motion scenarios', () => {
  assert.deepEqual(colonyBrowserOptions({}).context.viewport, { width: 1280, height: 800 });
  const inherited = colonyBrowserOptions({ touch: true, reducedMotion: true });
  assert.deepEqual(inherited.context, {
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  });
  const portrait = colonyBrowserOptions(
    { touch: true },
    { profile: 'touch', url: 'https://example.test:4175/' }
  );
  assert.deepEqual(portrait.context.viewport, { width: 390, height: 844 });
  assert.equal(portrait.url.origin, 'https://example.test:4175');
  assert.equal(colonyBrowserOptions({ touch: true }, { profile: 'desktop' }).touch, false);
});

test('bad target/profile and one-sided continuations fail before opening a browser', () => {
  for (const options of [
    { profile: 'ipad-real' },
    { url: 'file:///tmp/game' },
    { url: 'https://user:password@example.test/' },
    { resume: 'save.json' },
    { 'prior-report': 'report.json' },
  ])
    assert.throws(() => colonyBrowserOptions({}, options));
  assert.doesNotThrow(() =>
    colonyBrowserOptions({}, { resume: 'save.json', 'prior-report': 'report.json' })
  );
});

test('local source previews are explicit and cannot bypass public release identity checks', () => {
  assert.equal(
    colonyBrowserOptions({}, { 'dev-url': 'http://127.0.0.1:4913' }).devUrl.port,
    '4913'
  );
  for (const address of ['https://127.0.0.1:4913', 'http://example.com', 'http://u:p@localhost'])
    assert.throws(() => colonyBrowserOptions({}, { 'dev-url': address }));
  assert.throws(() =>
    colonyBrowserOptions({}, { 'dev-url': 'http://localhost', url: 'https://example.com' })
  );
});
