import type { ReaderHost, ReaderLayout, Unsubscribe } from '../protocol/reader-api.ts';

export const IMAGE_ERROR_TAG = 'nekori-image-error';
export const IMAGE_FAILED_ATTR = 'data-nekori-image-failed';

const ASSET_URL_PREFIX = 'https://img.nekori.reader/';
const NOVEL_IMAGE_SCHEME = 'tsundoku-novel-image://';
const DEFAULT_FAILED_LABEL = 'Image failed to load';
const DEFAULT_RETRY_LABEL = 'Retry';
const DEFAULT_COPY_LABEL = 'Copy link';
const EXCLUDED_IMAGE_CONTAINERS = [
  '#nekori-image-modal',
  '#nekori-player-container',
  '#nekori-tts-controller',
  '#nekori-next-chapter',
  'nekori-chapter-summary',
  'nekori-reader-feedback',
  IMAGE_ERROR_TAG,
].join(',');
const NUMERIC_PIXEL_ATTR = /^\d+(?:\.\d+)?$/;
const MIN_BOX_WIDTH_PX = 200;
const MIN_BOX_HEIGHT_PX = 100;

const IMAGE_ERROR_CSS = `
:host {
  display: block;
  box-sizing: border-box;
  max-inline-size: 100%;
  margin-block: 0.75em;
  break-inside: avoid;
  page-break-inside: avoid;
  writing-mode: horizontal-tb;
  color: var(--reader-text-color, CanvasText);
  font-family: system-ui, sans-serif;
  font-size: 0.9rem;
  line-height: 1.4;
  text-align: center;
  text-indent: 0;
}
:host([hidden]) {
  display: none !important;
}
.box {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  inline-size: 100%;
  min-block-size: 100px;
  block-size: 100%;
  padding: 16px;
  border: 1px dashed color-mix(in srgb, currentColor 30%, transparent);
  border-radius: 12px;
  background: color-mix(in srgb, currentColor 6%, transparent);
}
.msg {
  font-weight: 600;
  opacity: 0.85;
}
.url {
  opacity: 0.7;
  font-size: 0.85em;
  word-break: break-all;
  max-inline-size: 100%;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: center;
}
button {
  font: inherit;
  color: inherit;
  background: color-mix(in srgb, currentColor 12%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 35%, transparent);
  border-radius: 16px;
  padding: 6px 14px;
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
button:active {
  background: color-mix(in srgb, currentColor 22%, transparent);
}
`;

interface CaptureHandle {
  attach(onError: (img: HTMLImageElement) => void, onLoad: (img: HTMLImageElement) => void): HTMLImageElement[];
  detach(): void;
}

interface ErrorBoxState {
  img: HTMLImageElement;
  box: HTMLElement;
  msg: HTMLElement;
  urlEl: HTMLElement;
  retryButton: HTMLButtonElement;
  copyButton: HTMLButtonElement;
  copyUrl: string | null;
  controller: AbortController;
  retrying: boolean;
}

export interface ImageErrorsController {
  scan(scope?: ParentNode): void;
  refresh(): void;
  dispose(): void;
}

const captures = new WeakMap<ReaderHost, CaptureHandle>();

/** Install synchronously from <head> so images failing before createWidgets mounts are buffered. */
export function installImageErrorCapture(host: ReaderHost, documentRoot?: Document): Unsubscribe {
  if (captures.has(host)) return () => {};
  const doc = documentRoot ?? host.root?.ownerDocument;
  if (!doc || typeof doc.addEventListener !== 'function') return () => {};

  const buffered = new Set<HTMLImageElement>();
  let errorHandler: ((img: HTMLImageElement) => void) | null = null;
  let loadHandler: ((img: HTMLImageElement) => void) | null = null;

  const onError = (event: Event): void => {
    const img = asImageElement(event.target);
    if (!img) return;
    if (errorHandler) errorHandler(img);
    else buffered.add(img);
  };
  const onLoad = (event: Event): void => {
    const img = asImageElement(event.target);
    if (!img) return;
    if (loadHandler) loadHandler(img);
    else buffered.delete(img);
  };

  doc.addEventListener('error', onError, true);
  doc.addEventListener('load', onLoad, true);

  captures.set(host, {
    attach(nextError, nextLoad) {
      errorHandler = nextError;
      loadHandler = nextLoad;
      const pending = Array.from(buffered);
      buffered.clear();
      return pending;
    },
    detach() {
      errorHandler = null;
      loadHandler = null;
    },
  });

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    doc.removeEventListener('error', onError, true);
    doc.removeEventListener('load', onLoad, true);
    buffered.clear();
    errorHandler = null;
    loadHandler = null;
    captures.delete(host);
  };
}

export function isRewrittenLocalImageUrl(url: string): boolean {
  return url.startsWith(ASSET_URL_PREFIX) || url.startsWith(NOVEL_IMAGE_SCHEME);
}

export function formatImageErrorDisplayUrl(url: string, originalAttr: string | null | undefined): string {
  const original = webUrl(originalAttr);
  if (original) return original;
  if (url.startsWith(ASSET_URL_PREFIX)) {
    const rest = url.slice(ASSET_URL_PREFIX.length);
    const slash = rest.indexOf('/');
    return safeDecodeURIComponent(slash >= 0 ? rest.slice(slash + 1) : rest);
  }
  if (url.startsWith(NOVEL_IMAGE_SCHEME)) {
    return safeDecodeURIComponent(url.slice(NOVEL_IMAGE_SCHEME.length));
  }
  return url;
}

export function resolveCopyableImageUrl(url: string, originalAttr: string | null | undefined): string | null {
  const original = webUrl(originalAttr);
  if (original) return original;
  if (isRewrittenLocalImageUrl(url)) return null;
  return webUrl(url);
}

/** Unwrap <picture> / srcset once when a responsive source fails so retry hits a plain src cleanly. */
export function unwrapResponsive(img: HTMLImageElement, unwrapped: WeakSet<HTMLImageElement>): boolean {
  const picture = img.parentElement?.tagName === 'PICTURE' ? img.parentElement : null;
  if (unwrapped.has(img) || (!img.hasAttribute('srcset') && !picture)) return false;
  const attrSrc = img.getAttribute('src')?.trim() ?? '';
  const currentSrc = img.currentSrc || '';
  const isHttpCandidate = /^http:\/\//i.test(currentSrc) && (!attrSrc || attrSrc === currentSrc);
  const url = isHttpCandidate ? currentSrc : (attrSrc || currentSrc);
  if (!url) return false;
  unwrapped.add(img);
  img.removeAttribute('srcset');
  img.removeAttribute('sizes');
  if (picture && picture.parentNode) picture.parentNode.replaceChild(img, picture);
  img.src = url;
  return true;
}

export function createImageErrors(
  root: HTMLElement,
  host: ReaderHost,
  layout: ReaderLayout | null,
): ImageErrorsController {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  const records = new WeakMap<HTMLImageElement, ErrorBoxState>();
  const unwrapped = new WeakSet<HTMLImageElement>();
  const activeStates = new Set<ErrorBoxState>();

  const ownedCaptureDispose = captures.has(host) ? null : installImageErrorCapture(host, doc);
  const capture = captures.get(host) ?? null;

  const removeState = (state: ErrorBoxState, shouldReflow = true): void => {
    state.controller.abort();
    state.box.remove();
    state.img.removeAttribute(IMAGE_FAILED_ATTR);
    records.delete(state.img);
    activeStates.delete(state);
    if (shouldReflow) layout?.reflow();
  };

  const fetchReason = (state: ErrorBoxState, url: string, failedLabel: string): void => {
    state.controller.abort();
    const controller = new AbortController();
    state.controller = controller;
    if (typeof host.request !== 'function') return;
    void Promise.resolve(host.request('image.errorReason', { url }, controller.signal))
      .then((reason) => {
        if (controller.signal.aborted || !state.box.isConnected || state.retrying) return;
        const text = typeof reason === 'string' ? reason.trim() : '';
        if (text) state.msg.textContent = `${failedLabel} · ${text}`;
      })
      .catch(() => {
        // Host may omit image.errorReason or cancel on retry/disposal.
      });
  };

  const retry = (state: ErrorBoxState): void => {
    const img = state.img;
    if (!img.parentNode) {
      removeState(state);
      return;
    }
    state.controller.abort();
    state.retrying = true;
    state.box.hidden = true;

    const fresh = img.cloneNode(true) as HTMLImageElement;
    fresh.removeAttribute(IMAGE_FAILED_ATTR);
    fresh.classList.remove('is-loaded');

    const failedUrl = img.currentSrc || img.src || '';
    const original = webUrl(img.getAttribute('data-td-original'));
    if (original && isRewrittenLocalImageUrl(failedUrl)) {
      fresh.removeAttribute('srcset');
      fresh.removeAttribute('sizes');
      fresh.src = original;
      unwrapped.add(fresh);
    } else if (unwrapped.has(img)) {
      unwrapped.add(fresh);
    }

    records.delete(img);
    state.img = fresh;
    records.set(fresh, state);
    img.parentNode.replaceChild(fresh, img);
    layout?.reflow();
  };

  const handleError = (img: HTMLImageElement): void => {
    if (!isTrackableImage(root, img)) return;
    const existing = records.get(img);
    if (existing && !existing.retrying) return;
    if (unwrapResponsive(img, unwrapped)) return;

    const url = img.currentSrc || img.src || '';
    if (!url || url.startsWith('data:')) {
      if (existing) removeState(existing);
      return;
    }

    const failedLabel = host.strings?.imageFailed || DEFAULT_FAILED_LABEL;
    const retryLabel = host.strings?.imageRetry || DEFAULT_RETRY_LABEL;
    const copyLabel = host.strings?.imageCopyLink || DEFAULT_COPY_LABEL;
    const originalAttr = img.getAttribute('data-td-original');
    const displayUrl = formatImageErrorDisplayUrl(url, originalAttr);
    const copyUrl = resolveCopyableImageUrl(url, originalAttr);

    img.setAttribute(IMAGE_FAILED_ATTR, '1');

    if (existing) {
      existing.retrying = false;
      existing.copyUrl = copyUrl;
      existing.msg.textContent = failedLabel;
      existing.urlEl.textContent = displayUrl;
      existing.retryButton.textContent = retryLabel;
      existing.copyButton.textContent = copyLabel;
      existing.copyButton.hidden = copyUrl === null;
      existing.box.hidden = false;
      fetchReason(existing, url, failedLabel);
      layout?.reflow();
      return;
    }

    const state = buildErrorBox(doc, img, host, {
      failedLabel,
      retryLabel,
      copyLabel,
      displayUrl,
      copyUrl,
      onRetry: () => retry(state),
    });
    records.set(img, state);
    activeStates.add(state);
    img.parentNode?.insertBefore(state.box, img.nextSibling);
    fetchReason(state, url, failedLabel);
    layout?.reflow();
  };

  const handleLoad = (img: HTMLImageElement): void => {
    const state = records.get(img);
    if (!state) return;
    removeState(state);
  };

  const scan = (scope: ParentNode = root): void => {
    const images = scope.querySelectorAll<HTMLImageElement>('img');
    for (const img of images) {
      if (img.complete && img.naturalWidth === 0 && hasAttemptedSource(img)) {
        handleError(img);
      }
    }
  };

  const pruneDisconnected = (): void => {
    for (const state of Array.from(activeStates)) {
      if (!state.img.isConnected) {
        state.controller.abort();
        if (state.box.isConnected) state.box.remove();
        records.delete(state.img);
        activeStates.delete(state);
      } else if (!state.box.isConnected) {
        state.controller.abort();
        state.img.removeAttribute(IMAGE_FAILED_ATTR);
        records.delete(state.img);
        activeStates.delete(state);
      }
    }
  };

  const pending = capture?.attach(handleError, handleLoad) ?? [];
  for (const img of pending) {
    if (!(img.complete && img.naturalWidth > 0)) handleError(img);
  }
  scan(root);

  const onDomContentLoaded = (): void => scan(root);
  const onWindowLoad = (): void => scan(root);
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', onDomContentLoaded, { once: true });
  if (view && doc.readyState !== 'complete') view.addEventListener('load', onWindowLoad, { once: true });

  return {
    scan,
    refresh() {
      pruneDisconnected();
      scan(root);
    },
    dispose() {
      doc.removeEventListener('DOMContentLoaded', onDomContentLoaded);
      view?.removeEventListener('load', onWindowLoad);
      capture?.detach();
      ownedCaptureDispose?.();
      for (const state of Array.from(activeStates)) {
        removeState(state, false);
      }
      activeStates.clear();
    },
  };
}

function buildErrorBox(
  doc: Document,
  img: HTMLImageElement,
  host: ReaderHost,
  options: {
    failedLabel: string;
    retryLabel: string;
    copyLabel: string;
    displayUrl: string;
    copyUrl: string | null;
    onRetry: () => void;
  },
): ErrorBoxState {
  const box = doc.createElement(IMAGE_ERROR_TAG);
  box.setAttribute('contenteditable', 'false');
  sizeLike(img, box);

  const shadow = box.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = IMAGE_ERROR_CSS;

  const container = doc.createElement('div');
  container.className = 'box';

  const msg = doc.createElement('div');
  msg.className = 'msg';
  msg.textContent = options.failedLabel;

  const urlEl = doc.createElement('div');
  urlEl.className = 'url';
  urlEl.textContent = options.displayUrl;

  const actions = doc.createElement('div');
  actions.className = 'actions';

  const retryButton = makeActionButton(doc, options.retryLabel, () => options.onRetry());
  const state: ErrorBoxState = {
    img,
    box,
    msg,
    urlEl,
    retryButton,
    copyButton: makeActionButton(doc, options.copyLabel, () => {
      if (state.copyUrl) host.emit('clipboard.copy', { text: state.copyUrl, kind: 'image' });
    }),
    copyUrl: options.copyUrl,
    controller: new AbortController(),
    retrying: false,
  };
  state.copyButton.hidden = options.copyUrl === null;

  actions.append(retryButton, state.copyButton);
  container.append(msg, urlEl, actions);
  shadow.append(style, container);
  return state;
}

function makeActionButton(doc: Document, label: string, onClick: () => void): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return button;
}

export function sizeLike(img: HTMLImageElement, box: HTMLElement): void {
  const width = parsePixelAttr(img.getAttribute('width'));
  const height = parsePixelAttr(img.getAttribute('height'));
  if (width >= MIN_BOX_WIDTH_PX) box.style.width = `${width}px`;
  if (width >= MIN_BOX_WIDTH_PX && height >= MIN_BOX_HEIGHT_PX) {
    box.style.aspectRatio = `${width} / ${height}`;
  } else if (height >= MIN_BOX_HEIGHT_PX) {
    box.style.minHeight = `${height}px`;
  }
}

function parsePixelAttr(value: string | null): number {
  const trimmed = value?.trim() ?? '';
  if (!NUMERIC_PIXEL_ATTR.test(trimmed)) return 0;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function isTrackableImage(root: HTMLElement, img: HTMLImageElement): boolean {
  return img.isConnected && img.parentNode !== null && root.contains(img) && !img.closest(EXCLUDED_IMAGE_CONTAINERS);
}

function hasAttemptedSource(img: HTMLImageElement): boolean {
  return Boolean(img.currentSrc || img.getAttribute('src')?.trim());
}

function asImageElement(target: EventTarget | null): HTMLImageElement | null {
  return target && (target as Element).tagName === 'IMG' ? (target as HTMLImageElement) : null;
}

function webUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim();
  return trimmed && /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
