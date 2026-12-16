import assert from 'node:assert/strict';
import test from 'node:test';
import { isReaderCommandName, READER_COMMANDS } from '../src/protocol/reader-contract.ts';
import { formatImageAnnouncement } from '../src/tts/paragraphs.ts';
import { registerTtsDomCommands } from '../src/tts/highlight.ts';

test('tts.hasImages is registered in the reader command contract', () => {
  assert.equal(isReaderCommandName('tts.hasImages'), true);
  assert.equal(READER_COMMANDS.includes('tts.hasImages'), true);
});

test('formatImageAnnouncement matches #529 punctuation and localization rules', () => {
  assert.equal(formatImageAnnouncement('off', 'An illustration'), null);
  assert.equal(formatImageAnnouncement('image', 'A chart'), 'Image.');
  assert.equal(formatImageAnnouncement('alt', '  A sunset over the sea.  '), 'Image. A sunset over the sea.');
  assert.equal(formatImageAnnouncement('alt', 'Line one.\n  Line two!'), 'Image. Line one. Line two!');
  assert.equal(formatImageAnnouncement('alt', 'Really?'), 'Image. Really?');
  assert.equal(formatImageAnnouncement('alt', 'Trailing ellipsis…'), 'Image. Trailing ellipsis…');
  assert.equal(formatImageAnnouncement('alt', '   '), 'Image.');
  assert.equal(formatImageAnnouncement('alt', null), 'Image.');
  assert.equal(formatImageAnnouncement('image', null, 'Hình ảnh'), 'Hình ảnh.');
  assert.equal(formatImageAnnouncement('alt', 'Bản đồ', 'Hình ảnh.'), 'Hình ảnh. Bản đồ.');
  assert.equal(formatImageAnnouncement('image', null, '   '), 'Image.');
});

test('tts.extractText validates readImages payload values', () => {
  const commands = new Map();
  const root = { querySelector: () => null, querySelectorAll: () => [] };
  const host = {
    root,
    config: { strings: {} },
    strings: {},
    onCommand(name, handler) {
      commands.set(name, handler);
      return () => {};
    },
  };
  registerTtsDomCommands(host, null);
  assert.equal(commands.has('tts.hasImages'), true);
  assert.equal(commands.get('tts.hasImages')({}), false);
  assert.equal(commands.get('tts.extractText')({ readImages: 'off' }), '');
  assert.equal(commands.get('tts.extractText')({ readImages: 'image' }), '');
  assert.equal(commands.get('tts.extractText')({ readImages: 'alt' }), '');
  assert.throws(() => commands.get('tts.extractText')({ readImages: 'verbose' }), TypeError);
  assert.throws(() => commands.get('tts.extractText')({ readImages: 1 }), TypeError);
});
