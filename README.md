# @nekori/reader

Shared TypeScript reader for the Android WebView and Electron preview. This repository owns the
document runtime: chapter DOM, scrolling and paged layouts, widgets, TTS highlighting and media.
The host supplies chapters, speech synthesis, persistence, AI services and protected-media policy.

## Build and test

Use Node 24 and npm from this repository root. No Android or Electron checkout is required.
Source and test links in this README refer to the repository, not the installed tarball.

```sh
npm ci --ignore-scripts
npm run check
npm run browser
npm pack
```

- `npm run check` runs TypeScript, ESLint, the build and [Node tests](test-unit.mjs). The
  [consumer test](test/package-consumer.test.mjs) packs the package, installs it and VanJS in a
  temporary offline consumer and type-checks the public API.
- `npm run browser` runs the separate [Playwright suite](browser-tests.mjs) in Chromium. Set
  `CHROMIUM_PATH` to an executable or run `npx playwright install chromium`. The runner also
  checks standard Windows Chrome paths. These tests don't exercise a native WebView bridge.
- `npm run build` replaces `dist/`. `npm pack` runs the build again via `prepack` and makes a
  local archive of this private package. Keep `dist/` and tarballs out of version control.

## Package exports

[package.json](package.json) defines the import paths; [build.mjs](build.mjs) targets Chrome 138.
Asset names below are relative to `@nekori/reader/`. Load CSS separately from the JS.

| Export | Use |
| --- | --- |
| `@nekori/reader` | ESM and declarations: factories, config and envelope parsers, errors, protocol version, content types, feature resolver and API types. See [src/index.ts](src/index.ts). |
| `reader.js`, `styles.css` | Classic auto-start script for reader and error documents; Android names the stylesheet `reader.css`. |
| `download.js` | Classic auto-start script for headless media downloads. Set `mode: 'download'` in the config. |
| `skeleton.js`, `skeleton.css` | Standalone placeholder using `#nekori-skeleton-config` JSON and `#skeleton`; no reader session. |
| `vendor/*` | Offline `hls.min.js`, `videojs.min.js`, `sha256.json` and `shipped-libraries.json`. |
| `metafile.json` | Combined esbuild `inputs` for the three classic scripts, relative to the package root. Used for dependency attribution. |

## Starting a document

Choose one startup path per document. Both require a browser DOM. The ESM entry can also be
imported in Node without starting a reader.

### Android classic scripts

Android requires WebView **138.0.7204.181 or newer** with Web Message Listener support. Register
`window.__nekoriNativeTransport` before loading the document and emit a
`<script id="nekori-reader-config" type="application/json">` containing serialized, HTML-safe
[ReaderConfig](src/protocol/reader-config.ts) before the entry script. For video playback load
`hls.min.js` then `videojs.min.js` first; the download document needs only the HLS vendor.

[Bootstrap](src/entries/bootstrap.ts) reads the config and transport. The `reader.js` entry also
installs gesture ownership outside download mode. The script may run in the head: initialization
waits for `[data-nekori-reader-root]` or `#nekori-reader` through `DOMContentLoaded` if needed.
Android uses `.nekori-reader`, `<nekori-chapter class="nekori-chapter" data-nekori-chapter-id="…">`
and a direct child `div#reader-ui` of the reader root for widgets. Use `--reader-*` properties for
fonts, colors and margins.

### ESM host

Pass an explicit transport to `createRuntimeHost`. It must accept serialized envelopes via
`postMessage` and forward incoming messages as `{ data }` to the assigned `onmessage` callback.
Use `readReaderConfig(document)` for the JSON script or `parseReaderConfig(value)` for an object.

```ts
import {
  createReader, createRuntimeHost, readReaderConfig, type NativeReaderTransport,
} from '@nekori/reader';

declare const transport: NativeReaderTransport; // Supplied by the embedding application.
const config = readReaderConfig(document);
const root = document.documentElement;
const host = createRuntimeHost({ root, config, transport });
const reader = createReader({ root, host, config });
await reader.ready;
// On document teardown, call reader.dispose().
```

Create the host before source scripts run so it captures the original browser fetch. The
[session](src/runtime/session.ts) uses `protocolVersion: 1` and a fresh `documentId` per document.
The host must authorize the frame and origin. `createReader` exposes `window.nekori` during boot,
initializes controllers, then sends `ready` and flushes queued events. `reader.ready` does not
wait for media playback. `reader.dispose()` releases controllers, removes the global and closes
the session. See the [message contract](src/protocol/reader-contract.ts) and [API](src/protocol/reader-api.ts).

## Feature flags

`contentType` is optional (`novel`, `image`, `mixed`, `video`). At creation,
[`resolveReaderFeatures(config)`](src/runtime/features.ts) computes the frozen `reader.features`
snapshot. `document.configure` does not rebuild controllers.
Use `features: { markShortChapter: false }` to disable a feature; `true` still requires the
conditions below. For these checks, video means `contentType: 'video'` **or** a `player` config.

| Flag | Enabled by default when |
| --- | --- |
| `widgets` | Mode is `reader` or `error`. Includes style, snippet, selection, editing and TTS DOM commands. |
| `player` | A player config is present, including in download mode. |
| `scrollTracking` | Non-download, non-video document with `scrollTracking` config. |
| `markShortChapter` | Non-video `reader` with `markShortChapterAsRead: true`, paged layout disabled and `runtime.infinite` false. |
| `sourceScript` | `pluginJavaScript` is nonempty. Runs after readiness, separately from native document-start scripts and user snippets. |

When speech preprocessing belongs to the host, supply `ttsNormalizationRules` as pattern/replacement
pairs to align paragraph extraction, highlighting and seeks with the native queue. Without rules the
reader trims leaf-block text.

## Source scripts and media

Source scripts run as classic scripts. Use `window.nekori` directly; importing the package in a
TypeScript project supplies its global declaration. For a source-managed video:

```js
void (async () => {
  const reader = window.nekori;
  if (!reader) throw new Error('The reader document has not started');
  await reader.ready;
  if (!reader.player) throw new Error('This document has no media player');
  await reader.player.playHls('https://example.com/video.m3u8');
})().catch(console.error);
```

`window.nekori.fetch` uses the configured HTTP proxy. Without `proxyEndpoint` it emits `reader.error`
and rejects. `fetchNative` belongs to the host adapter, not the source API. Plugin data operations
and decoding legacy offline chapter markers remain outside the renderer.

For `player.video.direct: true` the runtime dispatches `m3u8`, `mpd`, `video-file` or `iframe`
itself. Headless downloads support direct files and supported HLS streams only. Playback failures
use `reader.error`; download failures use `media.download.error`.

## Android pin and vendor updates

Android's `app/tools/reader-runtime/package.json` pins a Git commit as `file:.reader/<sha>.tgz`.
Its `npm run setup` fetches that commit, builds and packs it in a temporary checkout, then installs
against the Android host lockfile. Gradle copies the installed exports. Editing this checkout or
packing it locally does not change Android's pin. Coordinate the revision and archive integrity
with the preview consumer when upgrading. Even README and notice changes can change the tarball.

The media files originated in Nekori Android at `94bf6ced1`. The build verifies both binaries
against [vendor/sha256.json](vendor/sha256.json) before copying `vendor/`. Android separately
compares both binaries and `shipped-libraries.json` byte for byte with its own files. Update those
files, hashes and [third-party notices](THIRD_PARTY_NOTICES.md) together when replacing a vendor.
The reader itself is [Apache-2.0 licensed](LICENSE).
