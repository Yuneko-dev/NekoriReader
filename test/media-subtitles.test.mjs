import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import test from 'node:test';
import { SubtitleManager } from '../src/media/subtitles.ts';

test('a failed remote subtitle does not prevent a later inline track from attaching', async () => {
  const messages = [];
  const requests = [];
  const document = {
    baseURI: 'https://reader.example/chapter',
    createElement: (tag) => ({ tag, track: {} }),
  };
  const host = { fetch: async (...args) => {
    requests.push(args);
    return new Response(null, { status: 404 });
  } };
  const manager = new SubtitleManager(host, document, (message) => messages.push(message));
  const elements = [];
  const media = { append: (element) => elements.push(element) };
  try {
    await manager.add([
      { label: 'French', url: 'https://reader.example/fr.vtt' },
      { lang: 'en', default: true, content: '00:00:01,000 --> 00:00:02,000\nHello' },
    ]);
    manager.attach(media);
    assert.equal(requests.length, 1);
    assert.equal(requests[0][1].headers.Referer, document.baseURI);
    assert.ok(messages.some((message) => message.includes('French') && message.includes('404')));
    assert.equal(elements.length, 1);
    const [{ src, ...track }] = elements;
    assert.deepEqual(track, {
      tag: 'track', kind: 'subtitles', label: 'Subtitles', srclang: 'en', track: { mode: 'showing' },
    });
    const blob = resolveObjectURL(src);
    assert.equal(blob.type, 'text/vtt');
    assert.equal(await blob.text(), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello');
  } finally {
    manager.dispose();
  }
  assert.equal(resolveObjectURL(elements[0].src), undefined);
  manager.attach(media);
  assert.equal(elements.length, 1);
});

test('a remote subtitle that resolves after attach() still attaches to the active media element', async () => {
  let resolveFetch;
  const fetchPromise = new Promise((resolve) => { resolveFetch = resolve; });
  const document = {
    baseURI: 'https://reader.example/chapter',
    createElement: (tag) => ({ tag, track: {} }),
  };
  const host = { fetch: () => fetchPromise };
  const manager = new SubtitleManager(host, document, () => {});
  const elements = [];
  const media = { append: (element) => elements.push(element) };
  try {
    const pendingAdd = manager.add([{ label: 'English', lang: 'en', default: true, url: 'https://reader.example/en.vtt' }]);
    manager.attach(media);
    assert.equal(elements.length, 0);

    resolveFetch(new Response('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nLate arrival', { status: 200 }));
    await pendingAdd;

    assert.equal(elements.length, 1);
    assert.equal(elements[0].label, 'English');
    assert.equal(elements[0].srclang, 'en');
    assert.equal(elements[0].track.mode, 'showing');
  } finally {
    manager.dispose();
  }
});

test('detach() prevents late remote subtitles from attaching to a removed media element', async () => {
  let resolveFetch;
  const fetchPromise = new Promise((resolve) => { resolveFetch = resolve; });
  const document = {
    baseURI: 'https://reader.example/chapter',
    createElement: (tag) => ({ tag, track: {} }),
  };
  const host = { fetch: () => fetchPromise };
  const manager = new SubtitleManager(host, document, () => {});
  const firstElements = [];
  const secondElements = [];
  const firstMedia = { append: (element) => firstElements.push(element) };
  const secondMedia = { append: (element) => secondElements.push(element) };
  try {
    const pendingAdd = manager.add([{ label: 'Japanese', lang: 'ja', url: 'https://reader.example/ja.vtt' }]);
    manager.attach(firstMedia);
    manager.detach();

    resolveFetch(new Response('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nDetached', { status: 200 }));
    await pendingAdd;

    assert.equal(firstElements.length, 0);
    manager.attach(secondMedia);
    assert.equal(secondElements.length, 1);
    assert.equal(secondElements[0].label, 'Japanese');
  } finally {
    manager.dispose();
  }
});
