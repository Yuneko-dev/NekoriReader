import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { browserTest, chromium, chromiumPath } from './browser-test-setup.mjs';

const distUrl = (relativePath) => new URL(`../dist/${relativePath}`, import.meta.url);
const vendorUrl = (relativePath) => new URL(`../vendor/${relativePath}`, import.meta.url);

async function startVendorServer() {
  const [hlsJs, videoJs, readerJs, downloadJs, readerCss] = await Promise.all([
    readFile(vendorUrl('hls.min.js')),
    readFile(vendorUrl('videojs.min.js')),
    readFile(distUrl('assets/reader.js')),
    readFile(distUrl('assets/download.js')),
    readFile(distUrl('styles/reader.css')),
  ]);
  const sink = { container: '', chunks: [], committed: false, deleted: false };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const name = url.pathname.slice(1);
    if (name === 'hls.min.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(hlsJs);
      return;
    }
    if (name === 'videojs.min.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(videoJs);
      return;
    }
    if (name === 'reader.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(readerJs);
      return;
    }
    if (name === 'download.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(downloadJs);
      return;
    }
    if (name === 'reader.css') {
      response.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' }).end(readerCss);
      return;
    }
    if (name === 'iframe-embed') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><html><body>embed</body></html>');
      return;
    }
    if (name === 'sample.m3u8') {
      response.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }).end(
        '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:2.0,\n/seg0.ts\n#EXT-X-ENDLIST\n',
      );
      return;
    }
    if (name === 'sample.mp4' || name === 'seg0.ts') {
      response.writeHead(200, {
        'Content-Type': name.endsWith('.mp4') ? 'video/mp4' : 'video/mp2t',
        'Content-Length': '16',
      }).end(Buffer.alloc(16, 0x47));
      return;
    }
    if (name === 'proxy') {
      const target = new URL(url.searchParams.get('url') || '/sample.mp4', 'http://127.0.0.1');
      if (target.pathname === '/sample.mp4') {
        response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '16' }).end(Buffer.alloc(16, 0x55));
        return;
      }
    }
    if (name === 'download/sink') {
      if (request.method === 'DELETE') {
        sink.deleted = true;
      } else if (request.method === 'POST' && url.searchParams.has('container')) {
        sink.container = url.searchParams.get('container') || '';
        sink.chunks = [];
        sink.committed = false;
      } else if (request.method === 'POST') {
        sink.committed = true;
      } else if (request.method === 'PUT') {
        const parts = [];
        for await (const chunk of request) parts.push(chunk);
        sink.chunks.push(Buffer.concat(parts));
      }
      response.writeHead(200).end();
      return;
    }
    if (name === 'reader' || name === 'reader-live') {
      const live = name === 'reader-live';
      const config = {
        documentId: `vendor-media-${name}`,
        mode: 'reader',
        contentType: 'video',
        novel: { id: 'novel-1', name: 'Novel', path: '/novel' },
        chapter: { id: 'chapter-1', name: 'Episode 1', path: '/ep/1', progress: 0 },
        nextChapter: { id: 'chapter-2', name: 'Episode 2', path: '/ep/2', progress: 0 },
        chapters: [],
        strings: {
          videoResumeTitle: 'Continue watching?',
          videoResumeQuestion: 'Resume from',
          videoResumeContinue: 'Continue',
          videoResumeRestart: 'Restart',
          videoNextUp: 'Up next',
          videoNextPlay: 'Play now',
          videoSkipIntro: 'Skip intro',
          close: 'Close',
        },
        autoSaveInterval: 5000,
        proxyEndpoint: '/proxy',
        runtime: {
          editing: false, infinite: false, textSelectionBlocked: false, forcedLowercase: false,
          menuVisible: true, immersive: false, ttsState: 'stopped', loadingChapter: false,
          loadingNext: false, noMoreChapters: false,
        },
        player: {
          mode: 'playback',
          video: {
            type: 'm3u8',
            path: '/ep/1',
            progress: 0,
            disableProgress: live,
            debug: false,
            direct: false,
          },
        },
      };
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html>
        <html lang="vi">
          <head><link rel="stylesheet" href="/reader.css"></head>
          <body>
            <main id="nekori-reader"></main>
            <script id="nekori-reader-config" type="application/json">${JSON.stringify(config)}</script>
            <script>
              window.__events = [];
              window.__nekoriNativeTransport = {
                postMessage(message) {
                  const envelope = JSON.parse(message);
                  if (envelope.kind === 'event') window.__events.push([envelope.method, envelope.payload]);
                },
                onmessage: null,
              };
            </script>
            <script src="/hls.min.js"></script>
            <script src="/videojs.min.js"></script>
            <script src="/reader.js"></script>
          </body>
        </html>`);
      return;
    }
    if (name === 'download-doc') {
      const config = {
        documentId: 'vendor-download-doc',
        mode: 'download',
        contentType: 'video',
        novel: { id: 'novel-1', name: 'Novel', path: '/novel' },
        chapter: { id: 'chapter-1', name: 'Episode 1', path: '/ep/1', progress: 0 },
        nextChapter: null,
        chapters: [],
        strings: {},
        autoSaveInterval: 5000,
        proxyEndpoint: '/proxy',
        runtime: {
          editing: false, infinite: false, textSelectionBlocked: false, forcedLowercase: false,
          menuVisible: true, immersive: false, ttsState: 'stopped', loadingChapter: false,
          loadingNext: false, noMoreChapters: false,
        },
        player: {
          mode: 'download',
          downloadEndpoint: '/download',
          video: {
            type: 'video-file',
            url: '/sample.mp4',
            path: '/ep/1',
            progress: 0,
            direct: true,
          },
        },
      };
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html>
        <html>
          <body>
            <main id="nekori-reader"></main>
            <script id="nekori-reader-config" type="application/json">${JSON.stringify(config)}</script>
            <script>
              window.__events = [];
              window.__nekoriNativeTransport = {
                postMessage(message) {
                  const envelope = JSON.parse(message);
                  if (envelope.kind === 'event') window.__events.push([envelope.method, envelope.payload]);
                },
                onmessage: null,
              };
            </script>
            <script src="/hls.min.js"></script>
            <script src="/download.js"></script>
          </body>
        </html>`);
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    sink,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

browserTest(test, 'real vendor/hls.min.js + vendor/videojs.min.js + dist/reader.js register all elements and mount all player modes', async () => {
  const server = await startVendorServer();
  const browser = await chromium.launch({ executablePath: chromiumPath });
  try {
    const page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.stack || String(error)));

    await page.goto(`${server.origin}/reader`);
    await page.waitForFunction(() => window.nekori !== undefined);
    await page.evaluate(() => window.nekori.ready);

    // 1. Verify all required real custom elements and hls.js 1.7.5 runtime APIs.
    const runtimeCheck = await page.evaluate(() => {
      const requiredTags = [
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
      ];
      const missingTags = requiredTags.filter((tag) => !customElements.get(tag));
      const Hls = window.Hls;
      const probe = new Hls({ nekoriCaptureFragments: true, autoStartLoad: false });
      const hlsApis = {
        version: Hls.version,
        supported: Hls.isSupported(),
        hasCapLevelController: typeof Hls.DefaultConfig?.capLevelController === 'function',
        hasPauseBuffering: typeof probe.pauseBuffering === 'function',
        hasResumeBuffering: typeof probe.resumeBuffering === 'function',
        hasInFlightFragments: 'inFlightFragments' in probe && typeof probe.inFlightFragments === 'object',
        captureConfigPreserved: probe.config.nekoriCaptureFragments === true,
        events: {
          FRAG_DECRYPTED: Boolean(Hls.Events?.FRAG_DECRYPTED),
          FRAG_PARSING_INIT_SEGMENT: Boolean(Hls.Events?.FRAG_PARSING_INIT_SEGMENT),
          BUFFER_APPENDING: Boolean(Hls.Events?.BUFFER_APPENDING),
          FRAG_PARSED: Boolean(Hls.Events?.FRAG_PARSED),
          FRAG_BUFFERED: Boolean(Hls.Events?.FRAG_BUFFERED),
        },
      };
      probe.destroy();
      return { missingTags, hlsApis };
    });
    assert.deepEqual(runtimeCheck.missingTags, []);
    assert.deepEqual(runtimeCheck.hlsApis, {
      version: '1.7.5',
      supported: true,
      hasCapLevelController: true,
      hasPauseBuffering: true,
      hasResumeBuffering: true,
      hasInFlightFragments: true,
      captureConfigPreserved: true,
      events: {
        FRAG_DECRYPTED: true,
        FRAG_PARSING_INIT_SEGMENT: true,
        BUFFER_APPENDING: true,
        FRAG_PARSED: true,
        FRAG_BUFFERED: true,
      },
    });

    // 2. Mount direct video and inspect real Video.js 10.9.0 shadow DOM decoration + control stripping + i18n.
    await page.evaluate(() => window.nekori.player.playDirect('/sample.mp4'));
    await page.waitForFunction(() => document.querySelector('video-skin')?.shadowRoot?.querySelector('media-fullscreen-button')?.getAttribute('aria-label') === 'Toàn màn hình');
    const directState = await page.evaluate(() => {
      const i18n = document.querySelector('#nekori-player-container > media-i18n');
      const player = i18n?.querySelector(':scope > video-player');
      const skin = player?.querySelector(':scope > video-skin');
      const shadow = skin?.shadowRoot;
      const container = shadow?.querySelector('media-container');
      const controlsTarget = shadow?.querySelector('.video-controls-secondary') || shadow?.querySelector('.video-controls-primary');
      return {
        hasI18n: Boolean(i18n),
        hasPlayer: Boolean(player),
        hasSkin: Boolean(skin),
        hasVideo: Boolean(skin?.querySelector('video')),
        hasContainer: Boolean(container),
        theme: container?.dataset.theme,
        borderRadiusStyle: container?.getAttribute('style')?.includes('--media-border-radius:0;--media-video-border-radius:0'),
        hasControlsTarget: Boolean(controlsTarget),
        skipInControls: Boolean(controlsTarget?.querySelector('.nekori-skip-intro')),
        hasResumeOverlay: Boolean(shadow?.querySelector('.nekori-overlay')),
        hasNextUp: Boolean(shadow?.querySelector('.nekori-nextup')),
        forbiddenControls: shadow?.querySelectorAll('media-cast-button, media-airplay-button, media-pip-button').length,
        forbiddenHotkeys: shadow?.querySelectorAll('media-hotkey[action="togglePictureInPicture"]').length,
        forbiddenPipIcons: shadow?.querySelectorAll('media-icon[name="pip-enter"], media-icon[name="pip-exit"]').length,
        statusIndicatorsWithPip: [...(shadow?.querySelectorAll('media-status-indicator[actions]') || [])]
          .filter((el) => (el.getAttribute('actions') || '').includes('togglePictureInPicture')).length,
        fullscreenLabel: shadow?.querySelector('media-fullscreen-button')?.getAttribute('aria-label'),
        settingsLabel: shadow?.querySelector('media-text[token="menu.settings"]')?.textContent?.trim(),
        readerErrors: window.__events.filter(([method]) => method === 'reader.error'),
      };
    });
    assert.deepEqual(directState, {
      hasI18n: true,
      hasPlayer: true,
      hasSkin: true,
      hasVideo: true,
      hasContainer: true,
      theme: 'default',
      borderRadiusStyle: true,
      hasControlsTarget: true,
      skipInControls: true,
      hasResumeOverlay: true,
      hasNextUp: true,
      forbiddenControls: 0,
      forbiddenHotkeys: 0,
      forbiddenPipIcons: 0,
      statusIndicatorsWithPip: 0,
      fullscreenLabel: 'Toàn màn hình',
      settingsLabel: 'Cài đặt',
      readerErrors: [],
    });

    // 3. Mount HLS VOD and verify real hlsjs-video element + engine config (nekoriCaptureFragments forced false).
    await page.evaluate(() => window.nekori.player.playHls('/sample.m3u8', { maxBufferLength: 17, nekoriCaptureFragments: true }));
    await page.waitForFunction(() => Boolean(document.querySelector('hlsjs-video')?.engine));
    const hlsState = await page.evaluate(() => {
      const video = document.querySelector('hlsjs-video');
      return {
        hasEngine: Boolean(video?.engine),
        maxBufferLength: video?.engine?.config?.maxBufferLength,
        captureForcedOff: video?.engine?.config?.nekoriCaptureFragments === false,
        readerErrors: window.__events.filter(([method]) => method === 'reader.error'),
      };
    });
    assert.deepEqual(hlsState, {
      hasEngine: true,
      maxBufferLength: 17,
      captureForcedOff: true,
      readerErrors: [],
    });

    // 4. Mount DASH and verify real dash-video element + dash.js engine settings & DRM hook.
    await page.evaluate(() => window.nekori.player.playDash(`${location.origin}/manifest.mpd`, {
      settings: { streaming: { buffer: { bufferTimeDefault: 19 } } },
    }));
    await page.waitForFunction(() => Boolean(document.querySelector('dash-video')?.engine));
    const dashState = await page.evaluate(() => {
      const video = document.querySelector('dash-video');
      return {
        hasEngine: Boolean(video?.engine),
        bufferTimeDefault: video?.engine?.getSettings?.()?.streaming?.buffer?.bufferTimeDefault,
        hasSetProtectionData: typeof video?.engine?.setProtectionData === 'function',
        readerErrors: window.__events.filter(([method]) => method === 'reader.error'),
      };
    });
    assert.deepEqual(dashState, {
      hasEngine: true,
      bufferTimeDefault: 19,
      hasSetProtectionData: true,
      readerErrors: [],
    });

    // 5. Mount iframe player.
    await page.evaluate(() => window.nekori.player.playIframe('/iframe-embed'));
    await page.waitForFunction(() => Boolean(document.querySelector('#nekori-player-container iframe')));
    const iframeState = await page.evaluate(() => ({
      src: document.querySelector('#nekori-player-container iframe')?.getAttribute('src'),
      readerErrors: window.__events.filter(([method]) => method === 'reader.error'),
    }));
    assert.equal(iframeState.src, `${server.origin}/iframe-embed`);
    assert.deepEqual(iframeState.readerErrors, []);

    // 6. Mount live player (live-video-player + live-video-skin) and verify shadow DOM decoration + stripping.
    await page.goto(`${server.origin}/reader-live`);
    await page.waitForFunction(() => window.nekori !== undefined);
    await page.evaluate(() => window.nekori.ready);
    await page.evaluate(() => window.nekori.player.playHls('/sample.m3u8'));
    await page.waitForFunction(() => Boolean(document.querySelector('live-video-skin')?.shadowRoot));
    const liveState = await page.evaluate(() => {
      const skin = document.querySelector('media-i18n > live-video-player > live-video-skin');
      const shadow = skin?.shadowRoot;
      return {
        hasLiveSkin: Boolean(skin),
        hasContainer: Boolean(shadow?.querySelector('media-container')),
        skipCount: shadow?.querySelectorAll('.nekori-skip-intro').length,
        forbiddenControls: shadow?.querySelectorAll('media-cast-button, media-airplay-button, media-pip-button').length,
        readerErrors: window.__events.filter(([method]) => method === 'reader.error'),
      };
    });
    assert.deepEqual(liveState, {
      hasLiveSkin: true,
      hasContainer: true,
      skipCount: 1,
      forbiddenControls: 0,
      readerErrors: [],
    });

    // 7. Boot real dist/assets/download.js + vendor/hls.min.js and complete direct download to native sink.
    const downloadPage = await browser.newPage();
    downloadPage.on('pageerror', (error) => pageErrors.push(error.stack || String(error)));
    await downloadPage.goto(`${server.origin}/download-doc`);
    await downloadPage.waitForFunction(() => window.__events?.some(([method]) => method === 'media.download.complete' || method === 'media.download.error'));
    const downloadEvents = await downloadPage.evaluate(() => window.__events);
    assert.ok(downloadEvents.some(([method]) => method === 'media.download.complete'), JSON.stringify(downloadEvents));
    assert.equal(server.sink.container, 'mp4');
    assert.equal(server.sink.committed, true);
    assert.equal(Buffer.concat(server.sink.chunks).byteLength, 16);
    await downloadPage.close();

    assert.deepEqual(pageErrors, []);
    await page.close();
  } finally {
    await browser.close();
    await server.close();
  }
});
