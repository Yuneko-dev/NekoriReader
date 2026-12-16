import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatImageErrorDisplayUrl,
  installImageErrorCapture,
  isRewrittenLocalImageUrl,
  resolveCopyableImageUrl,
  unwrapResponsive,
} from '../src/widgets/image-errors.ts';

test('image URL helpers classify rewritten local assets and honor data-td-original', () => {
  const cached = 'https://img.nekori.reader/c42/OEBPS/images/fig%201.png';
  const legacyScheme = 'tsundoku-novel-image://OEBPS/images/fig%201.png';
  const remote = 'https://cdn.example.com/art/cover.jpg';

  assert.equal(isRewrittenLocalImageUrl(cached), true);
  assert.equal(isRewrittenLocalImageUrl(legacyScheme), true);
  assert.equal(isRewrittenLocalImageUrl(remote), false);

  assert.equal(formatImageErrorDisplayUrl(cached, null), 'OEBPS/images/fig 1.png');
  assert.equal(formatImageErrorDisplayUrl(legacyScheme, null), 'OEBPS/images/fig 1.png');
  assert.equal(formatImageErrorDisplayUrl(cached, remote), remote);
  assert.equal(formatImageErrorDisplayUrl(legacyScheme, remote), remote);
  assert.equal(formatImageErrorDisplayUrl(cached, 'javascript:alert(1)'), 'OEBPS/images/fig 1.png');
  assert.equal(formatImageErrorDisplayUrl(remote, null), remote);

  assert.equal(resolveCopyableImageUrl(cached, null), null);
  assert.equal(resolveCopyableImageUrl(legacyScheme, null), null);
  assert.equal(resolveCopyableImageUrl(cached, remote), remote);
  assert.equal(resolveCopyableImageUrl(legacyScheme, remote), remote);
  assert.equal(resolveCopyableImageUrl(remote, null), remote);
  assert.equal(resolveCopyableImageUrl('blob:https://nekori.reader/123', null), null);
  assert.equal(resolveCopyableImageUrl('file:///tmp/a.png', null), null);
});

test('installImageErrorCapture buffers early errors, drops loaded images, and cleans up listeners on dispose', () => {
  const listeners = new Map();
  const doc = {
    addEventListener(type, fn, capture) {
      listeners.set(`${type}:${Boolean(capture)}`, fn);
    },
    removeEventListener(type, fn, capture) {
      const key = `${type}:${Boolean(capture)}`;
      if (listeners.get(key) === fn) listeners.delete(key);
    },
  };
  const host = { root: { ownerDocument: doc } };
  const dispose = installImageErrorCapture(host, doc);
  const duplicateDispose = installImageErrorCapture(host, doc);
  assert.equal(listeners.size, 2);

  const imgA = { tagName: 'IMG' };
  const imgB = { tagName: 'IMG' };
  listeners.get('error:true')({ target: imgA });
  listeners.get('error:true')({ target: imgB });
  listeners.get('load:true')({ target: imgA });

  duplicateDispose();
  assert.equal(listeners.size, 2);

  dispose();
  assert.equal(listeners.size, 0);
});

test('unwrapResponsive strips srcset and picture wrapper once and preserves plain src fallback', () => {
  const attrs = new Map([
    ['src', 'https://cdn.example.com/fallback.jpg'],
    ['srcset', 'https://cdn.example.com/broken.webp 2x'],
    ['sizes', '100vw'],
  ]);
  let replacedWith = null;
  const pictureParent = {
    replaceChild(next, old) {
      assert.equal(old, picture);
      replacedWith = next;
      img.parentElement = pictureParent;
    },
  };
  const picture = { tagName: 'PICTURE', parentNode: pictureParent };
  const img = {
    tagName: 'IMG',
    parentElement: picture,
    currentSrc: 'https://cdn.example.com/broken.webp',
    src: '',
    hasAttribute: (name) => attrs.has(name),
    getAttribute: (name) => attrs.get(name) ?? null,
    removeAttribute: (name) => attrs.delete(name),
  };

  const unwrapped = new WeakSet();
  assert.equal(unwrapResponsive(img, unwrapped), true);
  assert.equal(replacedWith, img);
  assert.equal(attrs.has('srcset'), false);
  assert.equal(attrs.has('sizes'), false);
  assert.equal(img.src, 'https://cdn.example.com/fallback.jpg');
  assert.equal(unwrapResponsive(img, unwrapped), false);
});
