import assert from 'node:assert/strict';
import test from 'node:test';
import { isFeatureConfig, resolveReaderFeatures } from '../src/runtime/features.ts';

const config = {
  mode: 'reader',
  runtime: { infinite: false },
  scrollTracking: {},
  markShortChapterAsRead: true,
  pluginJavaScript: 'void 0',
};
const normal = { widgets: true, player: false, scrollTracking: true, markShortChapter: true, sourceScript: true };

for (const contentType of ['novel', 'image', 'mixed']) {
  test(contentType + ' preserves existing reader behavior', () => {
    assert.deepEqual(resolveReaderFeatures({ ...config, contentType }), normal);
  });
}

test('legacy host and video chapter choose identical player capabilities', () => {
  const playback = { ...config, player: { mode: 'playback' } };
  const expected = { ...normal, player: true, scrollTracking: false, markShortChapter: false };
  assert.deepEqual(resolveReaderFeatures(playback), expected);
  assert.deepEqual(resolveReaderFeatures({ ...playback, contentType: 'video' }), expected);
  assert.equal(resolveReaderFeatures({ ...config, contentType: 'video' }).player, false);
});

test('video contentType without player config disables scroll tracking and short-chapter marking', () => {
  assert.deepEqual(
    resolveReaderFeatures({ ...config, contentType: 'video', player: undefined }),
    { ...normal, player: false, scrollTracking: false, markShortChapter: false },
  );
});

test('download mode keeps media but cannot enable interactive features', () => {
  const result = resolveReaderFeatures({ ...config, mode: 'download', player: { mode: 'download' },
    features: { widgets: true, scrollTracking: true, markShortChapter: true } });
  assert.deepEqual(result, { ...normal, player: true, widgets: false, scrollTracking: false, markShortChapter: false });
});

test('per-document overrides cannot leak or manufacture host capabilities', () => {
  const features = { widgets: false, player: true, sourceScript: false, scrollTracking: false };
  const result = resolveReaderFeatures({ ...config, features });
  features.widgets = true;
  assert.ok(Object.isFrozen(result));
  assert.deepEqual(result, { ...normal, widgets: false, sourceScript: false, scrollTracking: false });
  assert.deepEqual(resolveReaderFeatures(config), normal);
  assert.equal(resolveReaderFeatures({ ...config, runtime: { infinite: true } }).markShortChapter, false);
  assert.equal(resolveReaderFeatures({ ...config, layout: { enabled: true } }).markShortChapter, false);
});

test('unknown or nonboolean feature flags fail validation', () => {
  for (const value of [[], null, 'foo', { player: 1 }, { typo: true }]) assert.equal(isFeatureConfig(value), false);
  assert.ok(isFeatureConfig({ player: false }));
});
