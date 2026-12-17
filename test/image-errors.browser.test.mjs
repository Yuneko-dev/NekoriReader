import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import test from 'node:test';
import { browserTest, chromium, chromiumPath } from './browser-test-setup.mjs';
import { compileReaderCss } from './feedback-layout.fixture.mjs';

const packageDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

let compiledAssets;
function compileReaderAssets() {
  compiledAssets ??= Promise.all([
    build({
      absWorkingDir: packageDir,
      entryPoints: ['src/entries/reader.ts'],
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'chrome138',
      write: false,
      plugins: [{
        name: 'image-errors-inline-css',
        setup(builder) {
          builder.onResolve({ filter: /\.css\?inline$/ }, (args) => ({
            path: path.resolve(args.resolveDir, args.path.replace(/\?inline$/, '')),
            namespace: 'image-errors-css',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'image-errors-css' }, async (args) => ({
            contents: await readFile(args.path, 'utf8'),
            loader: 'text',
          }));
        },
      }],
    }).then((result) => result.outputFiles[0].text),
    compileReaderCss(),
  ]);
  return compiledAssets;
}

function makeConfig(overrides = {}) {
  return {
    documentId: 'img-error-doc',
    mode: 'reader',
    novel: { id: 'n1', name: 'Novel', path: '/novel' },
    chapter: { id: '1', name: 'Chapter 1', path: '/ch1', progress: 0 },
    nextChapter: null,
    chapters: [{ id: '1', name: 'Chapter 1', path: '/ch1', progress: 0 }],
    strings: {
      imageFailed: 'Image failed to load',
      imageRetry: 'Retry',
      imageCopyLink: 'Copy link',
    },
    autoSaveInterval: 5000,
    runtime: {
      editing: false, infinite: false, textSelectionBlocked: false, forcedLowercase: false,
      menuVisible: false, immersive: false, ttsState: 'stopped', loadingChapter: false,
      loadingNext: false, noMoreChapters: false,
    },
    ui: { bionicEnabled: false, ttsEnabled: false, labels: { tts: 'TTS', imageClose: 'Close' } },
    ...overrides,
  };
}

browserTest(test, 'early head capture, error reason, open shadow gesture ownership, retry clone-and-replace, copy link, and dispose', async () => {
  const [readerJs, readerCss] = await compileReaderAssets();
  const browser = await chromium.launch({ executablePath: chromiumPath });
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 800 } });
    let remoteStatus = 404;

    await page.route('https://reader.test/reader.js', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: readerJs }));
    await page.route('https://cdn.test/retryable.png', (route) => {
      if (remoteStatus !== 200) {
        return route.fulfill({ status: remoteStatus, body: 'missing' });
      }
      return route.fulfill({ status: 200, contentType: 'image/png', body: VALID_PNG });
    });
    await page.route('https://img.nekori.reader/c1/OEBPS/local%20art.png', (route) =>
      route.fulfill({ status: 404, body: 'missing file' }));

    const config = makeConfig();
    await page.setContent(`<!doctype html><html><head>
      <style>${readerCss}</style>
      <script>
        window.__messages = [];
        window.__readySent = false;
        window.__preReadyCommands = [];
        window.__reasons = {
          'https://cdn.test/retryable.png': ['HTTP 404', 'HTTP 503'],
          'https://img.nekori.reader/c1/OEBPS/local%20art.png': ['Missing local file'],
        };
        window.__reasonCalls = {};
        window.__nekoriNativeTransport = {
          onmessage: null,
          postMessage(raw) {
            const msg = JSON.parse(raw);
            window.__messages.push(msg);
            if (msg.kind === 'ready') {
              window.__readySent = true;
              return;
            }
            if (!window.__readySent && !(msg.kind === 'boot' || (msg.kind === 'event' && msg.method === 'reader.error'))) {
              window.__preReadyCommands.push(msg);
              return;
            }
            if (msg.kind === 'command' && msg.method === 'image.errorReason') {
              const url = msg.payload?.url;
              const list = window.__reasons[url] || [];
              const idx = window.__reasonCalls[url] || 0;
              window.__reasonCalls[url] = idx + 1;
              const reason = list[Math.min(idx, list.length - 1)] ?? null;
              queueMicrotask(() => {
                this.onmessage?.({
                  data: JSON.stringify({
                    protocolVersion: 1,
                    documentId: msg.documentId,
                    kind: 'result',
                    requestId: msg.requestId,
                    payload: reason,
                  }),
                });
              });
            }
          },
        };
      </script>
      <script id="nekori-reader-config" type="application/json">${JSON.stringify(config)}</script>
      <script src="https://reader.test/reader.js"></script>
    </head><body>
      <main id="nekori-reader" class="nekori-reader" data-nekori-reader-root>
        <nekori-chapter class="nekori-chapter" data-nekori-chapter-id="1">
          <p>Before image</p>
          <img id="remote" src="https://cdn.test/retryable.png" width="200" height="100" alt="Remote art">
          <img id="local" src="https://img.nekori.reader/c1/OEBPS/local%20art.png" alt="Local art">
        </nekori-chapter>
        <div id="reader-ui"></div>
      </main>
    </body></html>`);

    await page.waitForFunction(() => window.nekori !== undefined);
    await page.evaluate(() => window.nekori.ready);
    await page.waitForFunction(() => {
      const boxes = document.querySelectorAll('nekori-image-error');
      return boxes.length === 2 && boxes[0].shadowRoot?.querySelector('.msg')?.textContent?.includes('HTTP 404');
    });

    const initialState = await page.evaluate(() => {
      const remoteImg = document.getElementById('remote');
      const localImg = document.getElementById('local');
      const [remoteBox, localBox] = document.querySelectorAll('nekori-image-error');
      return {
        preReadyCommands: window.__preReadyCommands,
        remoteFailedAttr: remoteImg.getAttribute('data-nekori-image-failed'),
        remoteDisplay: getComputedStyle(remoteImg).display,
        remoteShadowMode: remoteBox.shadowRoot.mode,
        remoteMsg: remoteBox.shadowRoot.querySelector('.msg').textContent,
        remoteUrl: remoteBox.shadowRoot.querySelector('.url').textContent,
        remoteCopyHidden: remoteBox.shadowRoot.querySelectorAll('button')[1].hidden,
        localMsg: localBox.shadowRoot.querySelector('.msg').textContent,
        localUrl: localBox.shadowRoot.querySelector('.url').textContent,
        localCopyHidden: localBox.shadowRoot.querySelectorAll('button')[1].hidden,
      };
    });

    assert.deepEqual(initialState, {
      preReadyCommands: [],
      remoteFailedAttr: '1',
      remoteDisplay: 'none',
      remoteShadowMode: 'open',
      remoteMsg: 'Image failed to load · HTTP 404',
      remoteUrl: 'https://cdn.test/retryable.png',
      remoteCopyHidden: false,
      localMsg: 'Image failed to load · Missing local file',
      localUrl: 'OEBPS/local art.png',
      localCopyHidden: true,
    });

    // Verify open Shadow DOM gesture ownership: button tap -> blocked, box background -> surface.
    const gestureClaims = await page.evaluate(() => {
      const start = window.__messages.length;
      const box = document.querySelector('nekori-image-error');
      const [retryBtn, copyBtn] = box.shadowRoot.querySelectorAll('button');
      const card = box.shadowRoot.querySelector('.box');
      retryBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, isPrimary: true }));
      copyBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, isPrimary: true }));
      card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, isPrimary: true }));
      return window.__messages.slice(start)
        .filter((m) => m.kind === 'event' && m.method === 'gesture.claim')
        .map((m) => m.payload.owner);
    });
    assert.deepEqual(gestureClaims, ['blocked', 'blocked', 'surface']);

    // Verify Copy link emits clipboard.copy with { text, kind: 'image' }.
    const copyEvent = await page.evaluate(() => {
      const start = window.__messages.length;
      const box = document.querySelector('nekori-image-error');
      box.shadowRoot.querySelectorAll('button')[1].click();
      return window.__messages.slice(start).find((m) => m.kind === 'event' && m.method === 'clipboard.copy')?.payload;
    });
    assert.deepEqual(copyEvent, { text: 'https://cdn.test/retryable.png', kind: 'image' });

    // First retry fails again -> box hides while retrying, then re-shows with updated HTTP 503 reason.
    remoteStatus = 503;
    const firstRetryHidden = await page.evaluate(() => {
      const origImg = document.getElementById('remote');
      window.__origRemoteImg = origImg;
      const box = origImg.nextElementSibling;
      box.shadowRoot.querySelectorAll('button')[0].click();
      return {
        hiddenImmediately: box.hidden,
        replacedElement: document.getElementById('remote') !== origImg,
      };
    });
    assert.deepEqual(firstRetryHidden, { hiddenImmediately: true, replacedElement: true });

    await page.waitForFunction(() => {
      const box = document.getElementById('remote')?.nextElementSibling;
      return box?.tagName === 'NEKORI-IMAGE-ERROR' && !box.hidden &&
        box.shadowRoot?.querySelector('.msg')?.textContent === 'Image failed to load · HTTP 503';
    });

    // Second retry succeeds -> box is removed and cloned image loads cleanly.
    remoteStatus = 200;
    await page.evaluate(() => {
      const box = document.getElementById('remote').nextElementSibling;
      box.shadowRoot.querySelectorAll('button')[0].click();
    });
    await page.waitForFunction(() => {
      const img = document.getElementById('remote');
      return img && img.complete && img.naturalWidth > 0 && !img.hasAttribute('data-nekori-image-failed') &&
        img.nextElementSibling?.tagName !== 'NEKORI-IMAGE-ERROR';
    });

    // Dispose cleans up remaining boxes and attributes without leaking listeners.
    const afterDispose = await page.evaluate(() => {
      window.nekori.dispose();
      const localImg = document.getElementById('local');
      return {
        remainingBoxes: document.querySelectorAll('nekori-image-error').length,
        localFailedAttr: localImg.hasAttribute('data-nekori-image-failed'),
      };
    });
    assert.deepEqual(afterDispose, { remainingBoxes: 0, localFailedAttr: false });

    await page.close();
  } finally {
    await browser.close();
  }
});

browserTest(test, 'unwrapResponsive and data-td-original retry fallback recover images cleanly', async () => {
  const [readerJs, readerCss] = await compileReaderAssets();
  const browser = await chromium.launch({ executablePath: chromiumPath });
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 800 } });

    await page.route('https://reader.test/reader.js', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: readerJs }));
    await page.route('https://cdn.test/broken.webp', (route) =>
      route.fulfill({ status: 404, body: 'missing' }));
    await page.route('https://cdn.test/fallback.png', (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: VALID_PNG }));
    await page.route('https://img.nekori.reader/c1/cached.png', (route) =>
      route.fulfill({ status: 404, body: 'missing cache' }));
    await page.route('https://origin.test/original.png', (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: VALID_PNG }));

    const config = makeConfig({ documentId: 'fallback-doc' });
    await page.setContent(`<!doctype html><html><head>
      <style>${readerCss}</style>
      <script>
        window.__messages = [];
        window.__readySent = false;
        window.__nekoriNativeTransport = {
          onmessage: null,
          postMessage(raw) {
            const msg = JSON.parse(raw);
            window.__messages.push(msg);
            if (msg.kind === 'ready') {
              window.__readySent = true;
              return;
            }
            if (!window.__readySent && !(msg.kind === 'boot' || (msg.kind === 'event' && msg.method === 'reader.error'))) {
              return;
            }
            if (msg.kind === 'command' && msg.method === 'image.errorReason') {
              queueMicrotask(() => {
                this.onmessage?.({
                  data: JSON.stringify({
                    protocolVersion: 1,
                    documentId: msg.documentId,
                    kind: 'result',
                    requestId: msg.requestId,
                    payload: null,
                  }),
                });
              });
            }
          },
        };
      </script>
      <script id="nekori-reader-config" type="application/json">${JSON.stringify(config)}</script>
      <script src="https://reader.test/reader.js"></script>
    </head><body>
      <main id="nekori-reader" class="nekori-reader" data-nekori-reader-root>
        <nekori-chapter class="nekori-chapter" data-nekori-chapter-id="1">
          <picture id="pic">
            <source srcset="https://cdn.test/broken.webp">
            <img id="responsive" src="https://cdn.test/fallback.png" alt="Responsive">
          </picture>
          <img id="rewritten" src="https://img.nekori.reader/c1/cached.png" data-td-original="https://origin.test/original.png" alt="Rewritten">
        </nekori-chapter>
        <div id="reader-ui"></div>
      </main>
    </body></html>`);

    await page.waitForFunction(() => window.nekori !== undefined);
    await page.evaluate(() => window.nekori.ready);

    // Responsive <picture> unwraps automatically to fallback.png and loads without showing an error box.
    await page.waitForFunction(() => {
      const img = document.getElementById('responsive');
      return img && !document.getElementById('pic') && img.complete && img.naturalWidth > 0;
    });

    // Rewritten cache URL fails -> displays data-td-original and enables Copy link.
    await page.waitForFunction(() => document.getElementById('rewritten')?.nextElementSibling?.tagName === 'NEKORI-IMAGE-ERROR');
    const rewrittenState = await page.evaluate(() => {
      const img = document.getElementById('rewritten');
      const box = img.nextElementSibling;
      const start = window.__messages.length;
      box.shadowRoot.querySelectorAll('button')[1].click();
      const copyPayload = window.__messages.slice(start)
        .find((m) => m.kind === 'event' && m.method === 'clipboard.copy')?.payload;
      return {
        url: box.shadowRoot.querySelector('.url').textContent,
        copyPayload,
      };
    });
    assert.deepEqual(rewrittenState, {
      url: 'https://origin.test/original.png',
      copyPayload: { text: 'https://origin.test/original.png', kind: 'image' },
    });

    // Clicking Retry falls back to data-td-original and loads cleanly.
    await page.evaluate(() => {
      const box = document.getElementById('rewritten').nextElementSibling;
      box.shadowRoot.querySelectorAll('button')[0].click();
    });
    await page.waitForFunction(() => {
      const img = document.getElementById('rewritten');
      return img && img.src === 'https://origin.test/original.png' &&
        img.complete && img.naturalWidth > 0 &&
        document.querySelectorAll('nekori-image-error').length === 0;
    });

    await page.close();
  } finally {
    await browser.close();
  }
});

browserTest(test, 'player poster images are ignored and refresh prunes single-sided image/box removals', async () => {
  const [readerJs, readerCss] = await compileReaderAssets();
  const browser = await chromium.launch({ executablePath: chromiumPath });
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 800 } });

    await page.route('https://reader.test/reader.js', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: readerJs }));
    await page.route('https://cdn.test/poster-404.png', (route) =>
      route.fulfill({ status: 404, body: 'missing poster' }));
    await page.route('https://cdn.test/orphan-img.png', (route) =>
      route.fulfill({ status: 404, body: 'missing' }));
    await page.route('https://cdn.test/orphan-box.png', (route) =>
      route.fulfill({ status: 404, body: 'missing' }));

    const config = makeConfig({ documentId: 'prune-poster-doc' });
    await page.setContent(`<!doctype html><html><head>
      <style>${readerCss}</style>
      <script>
        window.__nekoriNativeTransport = {
          onmessage: null,
          postMessage(raw) {
            const msg = JSON.parse(raw);
            if (msg.kind === 'command' && msg.method === 'image.errorReason') {
              queueMicrotask(() => {
                this.onmessage?.({
                  data: JSON.stringify({
                    protocolVersion: 1,
                    documentId: msg.documentId,
                    kind: 'result',
                    requestId: msg.requestId,
                    payload: null,
                  }),
                });
              });
            }
          },
        };
        window.__sendCommand = (method, payload = {}) => {
          window.__nekoriNativeTransport.onmessage?.({
            data: JSON.stringify({
              protocolVersion: 1,
              documentId: 'prune-poster-doc',
              kind: 'command',
              requestId: 'cmd-' + Math.random().toString(36).slice(2),
              method,
              payload,
            }),
          });
        };
      </script>
      <script id="nekori-reader-config" type="application/json">${JSON.stringify(config)}</script>
      <script src="https://reader.test/reader.js"></script>
    </head><body>
      <main id="nekori-reader" class="nekori-reader" data-nekori-reader-root>
        <div id="nekori-player-container">
          <video-skin>
            <img id="poster" slot="poster" src="https://cdn.test/poster-404.png" alt="">
          </video-skin>
        </div>
        <nekori-chapter class="nekori-chapter" data-nekori-chapter-id="1">
          <img id="orphan-img" src="https://cdn.test/orphan-img.png" width="100%" height="24" alt="A">
          <img id="orphan-box" src="https://cdn.test/orphan-box.png" alt="B">
        </nekori-chapter>
        <div id="reader-ui"></div>
      </main>
    </body></html>`);

    await page.waitForFunction(() => window.nekori !== undefined);
    await page.evaluate(() => window.nekori.ready);
    await page.waitForFunction(() => document.querySelectorAll('nekori-image-error').length === 2);

    const initial = await page.evaluate(() => {
      const poster = document.getElementById('poster');
      const orphanImg = document.getElementById('orphan-img');
      const orphanImgBox = orphanImg.nextElementSibling;
      return {
        posterHasFailed: poster.hasAttribute('data-nekori-image-failed'),
        posterBoxes: document.querySelectorAll('#nekori-player-container nekori-image-error').length,
        percentBoxWidth: orphanImgBox.style.width,
        tinyBoxHeight: orphanImgBox.style.height,
        tinyBoxAspect: orphanImgBox.style.aspectRatio,
      };
    });
    assert.deepEqual(initial, {
      posterHasFailed: false,
      posterBoxes: 0,
      percentBoxWidth: '',
      tinyBoxHeight: '',
      tinyBoxAspect: '',
    });

    // Single-sided removals:
    // 1) Remove #orphan-img while leaving its error box connected -> ui.refresh removes the orphan box.
    // 2) Remove #orphan-box's error box and clear its src (e.g. edit mode) -> ui.refresh clears data-nekori-image-failed.
    const afterRefresh = await page.evaluate(() => {
      const imgA = document.getElementById('orphan-img');
      const boxA = imgA.nextElementSibling;
      imgA.remove();

      const imgB = document.getElementById('orphan-box');
      const boxB = imgB.nextElementSibling;
      boxB.remove();
      imgB.removeAttribute('src');

      window.__sendCommand('ui.refresh');
      return {
        boxAConnected: boxA.isConnected,
        totalBoxes: document.querySelectorAll('nekori-image-error').length,
        imgBFailedAttr: imgB.hasAttribute('data-nekori-image-failed'),
        imgBDisplay: getComputedStyle(imgB).display,
      };
    });
    assert.deepEqual(afterRefresh, {
      boxAConnected: false,
      totalBoxes: 0,
      imgBFailedAttr: false,
      imgBDisplay: 'block',
    });

    await page.close();
  } finally {
    await browser.close();
  }
});
