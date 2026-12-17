import { CHAPTER_ID_ATTR, CHAPTER_TAG_NAME } from '../chapters/metadata.ts';
import type { ReaderConfig } from '../protocol/reader-config.ts';

export type TtsNormalizationRule = NonNullable<ReaderConfig['ttsNormalizationRules']>[number];
export type TtsTextNormalizer = (text: string) => string;
export type TtsReadImagesMode = 'off' | 'image' | 'alt';

export interface ExtractParagraphTextOptions {
  readImages?: TtsReadImagesMode;
  imageLabel?: string | undefined;
}

const INLINE_NODE_NAMES = new Set(['#text', 'B', 'I', 'SPAN', 'EM', 'BR', 'STRONG', 'A']);
const SKIPPED_NODE_NAMES = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'IFRAME']);
const INTERNAL_ELEMENT_IDS = new Set(['nekori-title-novel']);
const EXCLUDED_CONTAINERS = [
  '#nekori-image-modal',
  '#nekori-tts-controller',
  '#nekori-next-chapter',
  'nekori-chapter-summary',
  'nekori-reader-feedback',
  'nekori-image-error',
].join(',');
const EXCLUDED_IMAGE_ANCESTORS = `${EXCLUDED_CONTAINERS},[hidden],[aria-hidden="true" i]`;
const DECORATIVE_IMAGE_ROLES = new Set(['presentation', 'none']);
const DOCUMENT_POSITION_FOLLOWING = 4;
const DEFAULT_IMAGE_LABEL = 'Image';
const SENTENCE_END = /[.!?…。！？]$/;
const normalizers = new WeakMap<ReadonlyArray<TtsNormalizationRule>, TtsTextNormalizer>();
const trimText: TtsTextNormalizer = (text) => text.trim();

export function createTtsTextNormalizer(rules?: ReadonlyArray<TtsNormalizationRule>): TtsTextNormalizer {
  if (!rules) return trimText;
  const cached = normalizers.get(rules);
  if (cached) return cached;
  const replacements = rules.map(({ pattern, replacement }) => [new RegExp(pattern, 'gu'), replacement] as const);
  const normalize: TtsTextNormalizer = (text) => replacements.reduce(
    (value, [pattern, replacement]) => value.replace(pattern, replacement), text,
  );
  normalizers.set(rules, normalize);
  return normalize;
}

export function readableParagraphs(
  root: ParentNode,
  chapterId: string | null,
  rules?: ReadonlyArray<TtsNormalizationRule>,
): HTMLElement[] {
  const chapter = findChapter(root, chapterId);
  return chapter ? readableBlocks(chapter, createTtsTextNormalizer(rules)) : [];
}

export function formatImageAnnouncement(
  mode: TtsReadImagesMode,
  alt: string | null | undefined,
  imageLabel = DEFAULT_IMAGE_LABEL,
): string | null {
  if (mode === 'off') return null;
  const label = punctuate(normalizeInlineWhitespace(imageLabel) || DEFAULT_IMAGE_LABEL);
  if (mode === 'alt') {
    const cleanedAlt = normalizeInlineWhitespace(alt ?? '');
    if (cleanedAlt) return `${label} ${punctuate(cleanedAlt)}`;
  }
  return label;
}

export function hasChapterImages(root: ParentNode, chapterId: string | null): boolean {
  const chapter = findChapter(root, chapterId);
  return chapter ? chapterImages(chapter).length > 0 : false;
}

export function extractParagraphText(
  root: ParentNode,
  chapterId: string | null,
  rules?: ReadonlyArray<TtsNormalizationRule>,
  options?: ExtractParagraphTextOptions,
): string {
  const chapter = findChapter(root, chapterId);
  if (!chapter) return '';
  const normalize = createTtsTextNormalizer(rules);
  const blocks = readableBlocks(chapter, normalize);
  const readImages = options?.readImages ?? 'off';
  const imageLabel = options?.imageLabel;
  if (readImages === 'off') {
    return blocks.map((element) => normalize(element.innerText)).join('\n');
  }
  const images = chapterImages(chapter);
  if (blocks.length === 0) {
    const onlyImages = images
      .map((image) => formatImageAnnouncement(readImages, image.getAttribute('alt'), imageLabel))
      .filter((text): text is string => text !== null);
    return onlyImages.join('\n');
  }
  const texts = blocks.map((element) => normalize(element.innerText));
  if (images.length === 0) return texts.join('\n');
  // Merge image announcements into the next readable block (or the last block when trailing)
  // so paragraph line count and highlight/seek indices stay aligned with readableBlocks.
  const pending: string[] = [];
  const out: string[] = [];
  let blockIndex = 0;
  let imageIndex = 0;
  while (blockIndex < blocks.length || imageIndex < images.length) {
    const block = blocks[blockIndex];
    const image = images[imageIndex];
    if (!image || (block && (block.compareDocumentPosition(image) & DOCUMENT_POSITION_FOLLOWING) !== 0)) {
      let text = texts[blockIndex] ?? '';
      if (pending.length > 0) {
        text = `${pending.join(' ')} ${text}`;
        pending.length = 0;
      }
      out.push(text);
      blockIndex++;
    } else {
      const announcement = formatImageAnnouncement(readImages, image.getAttribute('alt'), imageLabel);
      if (announcement) pending.push(announcement);
      imageIndex++;
    }
  }
  if (pending.length > 0) {
    if (out.length > 0) out[out.length - 1] += ` ${pending.join(' ')}`;
    else out.push(...pending);
  }
  return out.join('\n');
}

export function firstVisibleParagraph(
  root: HTMLElement,
  chapterId: string | null,
  rules?: ReadonlyArray<TtsNormalizationRule>,
): number {
  const window = root.ownerDocument.defaultView;
  if (!window) return 0;
  const visible = readableParagraphs(root, chapterId, rules).findIndex((element) => {
    const rect = element.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight;
  });
  return visible < 0 ? 0 : visible;
}

export function taggedParagraph(
  root: HTMLElement,
  chapterId: string | null,
  rules?: ReadonlyArray<TtsNormalizationRule>,
): number {
  const markers = Array.from(root.querySelectorAll<HTMLElement>('[data-nekori-tts-target]'));
  const marker = markers[0] ?? null;
  markers.forEach((element) => element.removeAttribute('data-nekori-tts-target'));
  if (!marker) return -1;
  const paragraphs = readableParagraphs(root, chapterId, rules);
  for (let element: HTMLElement | null = marker; element; element = element.parentElement) {
    const index = paragraphs.indexOf(element);
    if (index >= 0) return index;
  }
  return -1;
}

export function readableBlocks(root: ParentNode, normalize: TtsTextNormalizer = trimText): HTMLElement[] {
  const blocks: HTMLElement[] = [];
  const visit = (element: Element): void => {
    if (isReadableBlock(element) && normalize((element as HTMLElement).innerText).length > 0 &&
        !element.closest(EXCLUDED_CONTAINERS)) {
      blocks.push(element as HTMLElement);
    }
    Array.from(element.children).forEach(visit);
  };
  if (root.nodeType === 1) visit(root as Element);
  else Array.from(root.children).forEach(visit);
  return blocks;
}

export function readableBlockAtPoint(
  root: HTMLElement,
  x: number,
  y: number,
  rules?: ReadonlyArray<TtsNormalizationRule>,
): HTMLElement | null {
  const normalize = createTtsTextNormalizer(rules);
  const candidates = new Set(readableBlocks(root, normalize));
  for (const hit of root.ownerDocument.elementsFromPoint(x, y).reverse()) {
    for (let element: HTMLElement | null = hit as HTMLElement; element; element = element.parentElement) {
      if (candidates.has(element)) return element;
      if (element === root) break;
    }
  }
  return null;
}

function findChapter(root: ParentNode, chapterId: string | null): HTMLElement | null {
  if (chapterId === null) return root.querySelector<HTMLElement>(CHAPTER_TAG_NAME);
  return Array.from(root.querySelectorAll<HTMLElement>(CHAPTER_TAG_NAME))
    .find((element) => element.getAttribute(CHAPTER_ID_ATTR) === chapterId) ?? null;
}

function chapterImages(chapter: HTMLElement): HTMLImageElement[] {
  return Array.from(chapter.querySelectorAll<HTMLImageElement>('img'))
    .filter((image) => !isHiddenOrDecorativeImage(image));
}

function isHiddenOrDecorativeImage(image: HTMLImageElement): boolean {
  if (image.hidden || image.closest(EXCLUDED_IMAGE_ANCESTORS)) return true;
  const role = image.getAttribute('role')?.trim().toLowerCase();
  return role !== undefined && DECORATIVE_IMAGE_ROLES.has(role);
}

function normalizeInlineWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function punctuate(text: string): string {
  return SENTENCE_END.test(text) ? text : `${text}.`;
}

function isReadableBlock(element: Element): boolean {
  if (INTERNAL_ELEMENT_IDS.has(element.id) || SKIPPED_NODE_NAMES.has(element.nodeName) ||
      INLINE_NODE_NAMES.has(element.nodeName) || !element.hasChildNodes()) return false;
  return Array.from(element.childNodes).every((child) => INLINE_NODE_NAMES.has(child.nodeName));
}
