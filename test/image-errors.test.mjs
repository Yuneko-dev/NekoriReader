import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import {
  formatImageErrorDisplayUrl,
  installImageErrorCapture,
  isRewrittenLocalImageUrl,
  resolveCopyableImageUrl,
  sizeLike,
  unwrapResponsive,
} from '../src/widgets/image-errors.ts';

const cssHook = registerHooks({
  load(url, context, next) {
    if (!new URL(url).pathname.endsWith('.css')) return next(url, context);
    return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(new URL(url), 'utf8')) };
  },
});
const { startReaderDocument } = await import('../src/entries/bootstrap.ts');
cssHook.deregister();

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

test('sizeLike rejects percentages, units, and tiny dimensions while preserving readable numeric sizes', () => {
  const apply = (attrs) => {
    const img = { getAttribute: (name) => attrs[name] ?? null };
    const box = { style: {} };
    sizeLike(img, box);
    return box.style;
  };

  assert.deepEqual(apply({ width: '100%', height: '50%' }), {});
  assert.deepEqual(apply({ width: '300px', height: 'auto' }), {});
  assert.deepEqual(apply({ width: '16', height: '16' }), {});
  assert.deepEqual(apply({ width: '199', height: '99' }), {});
  assert.deepEqual(apply({ width: '300', height: '24' }), { width: '300px' });
  assert.deepEqual(apply({ width: '64', height: '180' }), { minHeight: '180px' });
  assert.deepEqual(apply({ width: ' 320 ', height: ' 240 ' }), { width: '320px', aspectRatio: '320 / 240' });
});

test('startReaderDocument skips installImageErrors when widgets feature is disabled', () => {
  const config = {
    documentId: 'no-widgets-doc',
    mode: 'reader',
    features: { widgets: false },
    novel: { id: 'n1', name: 'Novel', path: '/novel' },
    chapter: { id: '1', name: 'Ch 1', path: '/ch1', progress: 0 },
    nextChapter: null,
    chapters: [],
    strings: {},
    autoSaveInterval: 5000,
    runtime: {
      editing: false, infinite: false, textSelectionBlocked: false, forcedLowercase: false,
      menuVisible: false, immersive: false, ttsState: 'stopped', loadingChapter: false,
      loadingNext: false, noMoreChapters: false,
    },
  };
  let imageErrorsInstalled = false;
  const view = {
    __nekoriNativeTransport: { onmessage: null, postMessage() {} },
    fetch: async () => new Response(),
    Request,
    Headers,
  };
  const root = { ownerDocument: null, querySelector: () => null, querySelectorAll: () => [] };
  const configEl = {
    tagName: 'SCRIPT',
    getAttribute: (name) => (name === 'type' ? 'application/json' : null),
    textContent: JSON.stringify(config),
  };
  const doc = {
    defaultView: view,
    readyState: 'loading',
    body: root,
    documentElement: root,
    addEventListener() {},
    removeEventListener() {},
    querySelector: (selector) => (selector === '#nekori-reader-config' ? configEl : null),
  };
  root.ownerDocument = doc;

  const reader = startReaderDocument(doc, undefined, () => {
    imageErrorsInstalled = true;
    return () => {};
  });
  reader.ready.catch(() => {});
  reader.dispose();
  assert.equal(imageErrorsInstalled, false);
});
