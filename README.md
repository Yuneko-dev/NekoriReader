# @nekori/reader

Shared TypeScript runtime for the Android WebView and Electron preview. This checkout builds without an Android or Electron source tree. Use Node 24 for the TypeScript source tests.

```sh
npm ci --ignore-scripts
npm run check
npm run browser
npm pack
```

The browser tests require an installed Chromium (or set `CHROMIUM_PATH`). Generated files and local npm archives are not committed. Install the **same** locally built archive in both consumers. For Android, copy the exported classic scripts (`reader.js`, `download.js`, `skeleton.js`) and styles (`styles.css` as `reader.css`, `skeleton.css`) into the generated `novel-reader/` asset directory. Use the matching offline media vendors without duplicating APK asset names. The package also exports `metafile.json` and `vendor/shipped-libraries.json` for dependency attribution. Relative metafile inputs refer to the package root, not the Android checkout. The ESM root export and CSS are for Electron. Rendering requires a browser document; module imports also work in Node.

## Feature flags

Pass `contentType` (`novel`, `image`, `mixed` or `video`) and optional `features` in `ReaderConfig` at document creation. For example, `features: { markShortChapter: false, widgets: true }`. Omitted flags retain prior behavior. `resolveReaderFeatures(config)` returns the same immutable snapshot exposed as `reader.features`. The available switches are widgets, player, scrollTracking, markShortChapter and sourceScript. A switch cannot manufacture missing capabilities; for example a download document cannot opt in to interactive widgets. Native document-start scripts and origin authorization remain host responsibilities, separate from the reader's post-ready source script.

Vendor binaries were imported from the existing Nekori Android reader at `94bf6ced1` (Video.js 10.0.1 and patched hls.js 1.7.3). They are byte-pinned inputs rather than downloaded at build time. See `THIRD_PARTY_NOTICES.md` and the vendor hash manifest. Verify a vendor replacement deliberately and regenerate its hashes and notices together.

## Embedding the runtime

The package exposes the reader factory and its host adapter. The embedding application supplies
the versioned Web Message Listener transport and the parsed document configuration; the runtime
does not discover native bridges from ambient globals. The transport forwards the native message
event's `data` value to `onmessage` and posts serialized protocol envelopes back to native:

```ts
import {
  createReader,
  createRuntimeHost,
  type NativeReaderTransport,
  type ReaderConfig,
} from '@nekori/reader';

declare const config: ReaderConfig; // Read and validate nekori-reader-config JSON.
declare const webMessageListener: {
  postMessage(message: string): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
};

const transport: NativeReaderTransport = {
  postMessage: (message) => webMessageListener.postMessage(message),
  onmessage: null,
};
webMessageListener.addEventListener('message', (event) => transport.onmessage?.(event));

const root = document.documentElement; // The reader root can be created later in the body.
const host = createRuntimeHost({ root, config, transport });
const reader = createReader({ root, host, config });
await reader.ready; // Controllers are initialized and native has received `ready`.
```

The native side must implement the same `protocolVersion: 1` envelopes and bind a fresh
`documentId` to the WebView document before accepting messages. Construct the host before page
source scripts run so its captured fetch and early message handling are in place. `createReader`
starts the host lifecycle; callers should dispose the returned reader when the document is torn
down. `host.fetch` uses the configured HTTP proxy while `host.fetchNative` bypasses that proxy for
browser-local resources and media sinks.

Android requires WebView **138.0.7204.181 or newer**. Reader, headless download and loading skeleton
assets are built independently; widget construction uses VanJS. Kotlin remains responsible for
chapter loading, speech synthesis, persistence, AI and protected-media policy.

Source scripts use `window.nekori`, whose declaration is included when importing this package:

```ts
import '@nekori/reader';

const reader = window.nekori;
if (!reader) throw new Error('The reader document has not started');
await reader.ready;
const player = reader.player;
if (!player) throw new Error('This document has no media player');
await player.playHls('https://example.com/video.m3u8');
```

The DOM hooks are `.nekori-reader`, `.nekori-chapter` and `data-nekori-chapter-id`. Existing
`--reader-*` font, color and margin variables remain available. User CSS/JS code and snippet
metadata are stored unchanged. Source custom assets run against the new API; LNReader source-data
operations remain handled by the separate native plugin runtime. The old frontend globals and event
aliases are not part of this package. Legacy offline chapter markers are decoded at the native load
boundary into in-memory chapter policy; the downloaded HTML is not rewritten. The package is private
and its `npm pack` command creates a local archive for inspection.

When the host owns speech preprocessing, provide `ttsNormalizationRules` as pattern/replacement
data. The Android adapter supplies its existing native rules so extraction, highlighting and seeks
use the same paragraph indices. Without host rules, the reusable runtime trims leaf-block text.
