import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const vendorUrl = (name) => new URL(`../vendor/${name}`, import.meta.url);

test('vendor/videojs.min.js defines all required custom element tagNames (not just CSS selectors)', async () => {
  const source = await readFile(vendorUrl('videojs.min.js'), 'utf8');
  const definedTags = new Set(
    [...source.matchAll(/tagName\s*=\s*"([a-z0-9-]+)"/g)].map((match) => match[1]),
  );
  for (const tag of [
    'video-player',
    'live-video-player',
    'video-skin',
    'live-video-skin',
    'hlsjs-video',
    'dash-video',
    'media-i18n',
    'media-text',
    'media-container',
    'media-fullscreen-button',
    'media-live-button',
    'media-error-dialog',
    'media-hotkey',
    'media-quality-radio-group',
    'media-audio-track-radio-group',
    'media-captions-radio-group',
  ]) {
    assert.ok(definedTags.has(tag), `vendor/videojs.min.js must define custom element tagName "${tag}"`);
  }
  assert.ok(!source.includes('toggleRemotePlayback'), 'remote playback must remain stripped from vendor/videojs.min.js');
});

test('vendor/hls.min.js retains Nekori download capture hooks and matches sha256.json', async () => {
  const hashes = JSON.parse(await readFile(vendorUrl('sha256.json'), 'utf8'));
  for (const name of ['hls.min.js', 'videojs.min.js']) {
    const bytes = await readFile(vendorUrl(name));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes[name], `sha256 mismatch for ${name}`);
  }
  const hlsSource = await readFile(vendorUrl('hls.min.js'), 'utf8');
  assert.ok(hlsSource.includes('nekoriCaptureFragments'), 'missing nekoriCaptureFragments hook');
  assert.ok(/\.video\.nekoriInitSegment\s*=/.test(hlsSource), 'missing tracks.video.nekoriInitSegment hook');
});
