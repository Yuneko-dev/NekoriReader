import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import test from 'node:test';
import { browserTest, chromium, chromiumPath } from './browser-test-setup.mjs';

const packageDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const rules = [
  { pattern: String.raw`[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+`, replacement: ' ' },
  { pattern: String.raw`^[ "'“”‘’]+|[ "'“”‘’]+$`, replacement: '' },
  { pattern: String.raw`\.{2,}`, replacement: '…' },
  { pattern: String.raw`(?![%$+/@＠&=°§·…×÷<>≤≥≈≠±‰€£¥₹₩¢。、！？；：「」『』（）【】，．･＋／＝％＆＜＞￥＄〜～√⁄⋅‱′″∞.,!?;:'"“”‘’‐‑‒–—―−⁓⸺⸻﹘﹣－-])[\p{S}\p{P}\p{Cc}\p{Cs}]`, replacement: ' ' },
  { pattern: ' +', replacement: ' ' },
  { pattern: String.raw`^[ "'“”‘’]+|[ "'“”‘’]+$`, replacement: '' },
  { pattern: String.raw`^(?:[‐‑‒–—―−⁓⸺⸻﹘﹣－-] *){3,}$`, replacement: '' },
  { pattern: String.raw`^[\p{M}\p{Cf} ]+$`, replacement: '' },
];

async function bundleTtsCommands() {
  const result = await build({
    absWorkingDir: packageDir,
    stdin: {
      contents: `
        import { createBionicReading } from './src/tts/bionic.ts';
        import { registerTtsDomCommands } from './src/tts/highlight.ts';
        import { readableBlockAtPoint } from './src/tts/paragraphs.ts';
        window.createBionicReading = createBionicReading;
        window.findTtsBlockAtPoint = readableBlockAtPoint;
        window.makeTtsHarness = (root, config) => {
          const commands = new Map();
          const host = {
            root,
            config,
            strings: config.strings ?? {},
            onCommand(name, handler) { commands.set(name, handler); return () => {}; },
          };
          registerTtsDomCommands(host, null);
          return commands;
        };
      `,
      resolveDir: packageDir,
      sourcefile: 'tts-test-entry.ts',
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome138',
    write: false,
  });
  return result.outputFiles[0].text;
}

browserTest(test, 'TTS text, visible position, highlight, hover target, and consumed marker share normalized leaf blocks', async () => {
  const browser = await chromium.launch({ executablePath: chromiumPath });
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 700 } });
    await page.setContent(`<main id="reader"><nekori-chapter data-nekori-chapter-id="1">
      <div id="nekori-title-novel">Internal reader title.</div>
      <div id="div-leaf">Direct block <strong>with inline text</strong>.</div>
      <blockquote><p id="quote">Quoted passage.</p><ul><li id="list-item">List <em>item</em>.</li></ul></blockquote>
      <p id="symbol-only">★★★</p><p id="emoji-only">👩‍🚀</p>
      <div id="inline-block"><span><b>Nested inline</b></span> <a>link</a></div>
      <nekori-chapter-summary></nekori-chapter-summary>
    </nekori-chapter></main>`);
    await page.locator('nekori-chapter-summary').evaluate((host) => {
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = '<p>Summary must stay outside TTS.</p>';
    });
    await page.addScriptTag({ content: await bundleTtsCommands() });
    const result = await page.evaluate((normalizationRules) => {
      const root = document.querySelector('#reader');
      const commands = window.makeTtsHarness(root, { ttsNormalizationRules: normalizationRules });
      const run = (name, payload = {}) => commands.get(name)(payload, new AbortController().signal);
      const text = run('tts.extractText', { chapterId: '1' });
      const paragraphs = text.split('\n');
      run('tts.highlight', { chapterId: '1', paragraphIndex: 2, backgroundColor: '#ffff00', textColor: '#000000' });
      const highlighted = document.querySelector('#list-item').classList.contains('nekori-tts-highlight');
      document.querySelector('#div-leaf').style.cssText = 'position:absolute;top:-100px';
      const visible = run('tts.firstVisibleParagraph', { chapterId: '1' });
      const inlineTarget = document.querySelector('#list-item em');
      inlineTarget.setAttribute('data-nekori-tts-target', '1');
      const tagged = run('tts.taggedParagraph', { chapterId: '1' });
      const taggedAgain = run('tts.taggedParagraph', { chapterId: '1' });
      const markerConsumed = !inlineTarget.hasAttribute('data-nekori-tts-target');
      const listRect = document.querySelector('#list-item em').getBoundingClientRect();
      const hoverBlock = window.findTtsBlockAtPoint(root, listRect.x + 2, listRect.y + 2, normalizationRules);
      return { text, paragraphs, highlighted, visible, tagged, taggedAgain, markerConsumed, hoverBlock: hoverBlock?.id };
    }, rules);

    assert.deepEqual(result, {
      text: 'Direct block with inline text.\nQuoted passage.\nList item.\nNested inline link',
      paragraphs: ['Direct block with inline text.', 'Quoted passage.', 'List item.', 'Nested inline link'],
      highlighted: true,
      visible: 1,
      tagged: 2,
      taggedAgain: -1,
      markerConsumed: true,
      hoverBlock: 'list-item',
    });
    await page.close();
  } finally {
    await browser.close();
  }
});

browserTest(test, 'TTS hasImages, readImages announcements, and bionic exclusions cover images and error/feedback elements', async () => {
  const browser = await chromium.launch({ executablePath: chromiumPath });
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 700 } });
    await page.setContent(`<main id="reader">
      <div id="nekori-image-modal"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Modal"></div>
      <nekori-chapter data-nekori-chapter-id="mixed">
        <p id="p0">Opening paragraph.</p>
        <img src="https://example.test/1.png" alt="  Castle at dawn!  ">
        <p id="p1">Middle paragraph.</p>
        <img src="https://example.test/2.png" alt="   ">
        <nekori-image-error><p>Error box light text</p><img src="https://example.test/ignored.png" alt="Ignored"></nekori-image-error>
        <nekori-reader-feedback><p>Feedback light text</p><img src="https://example.test/ignored2.png" alt="Ignored2"></nekori-reader-feedback>
        <nekori-chapter-summary><p>Summary light text</p><img src="https://example.test/ignored3.png" alt="Ignored3"></nekori-chapter-summary>
      </nekori-chapter>
      <nekori-chapter data-nekori-chapter-id="only-images">
        <img src="https://example.test/a.png" alt="First plate">
        <img src="https://example.test/b.png" alt="Second plate?">
      </nekori-chapter>
      <nekori-chapter data-nekori-chapter-id="no-images">
        <p>Plain prose only.</p>
        <nekori-image-error><img src="https://example.test/in-error.png"></nekori-image-error>
        <nekori-chapter-summary><img src="https://example.test/in-summary.png"></nekori-chapter-summary>
        <nekori-reader-feedback><img src="https://example.test/in-feedback.png"></nekori-reader-feedback>
        <img src="https://example.test/hidden-self.png" hidden alt="Hidden self">
        <img src="https://example.test/aria-hidden-self.png" aria-hidden="true" alt="Aria hidden self">
        <img src="https://example.test/presentation.png" role="presentation" alt="Decorative">
        <img src="https://example.test/role-none.png" role="none" alt="None">
        <div hidden><img src="https://example.test/hidden-ancestor.png" alt="Hidden ancestor"></div>
        <div aria-hidden="true"><img src="https://example.test/aria-hidden-ancestor.png" alt="Aria hidden ancestor"></div>
      </nekori-chapter>
    </main>`);
    await page.addScriptTag({ content: await bundleTtsCommands() });
    const result = await page.evaluate((normalizationRules) => {
      const root = document.querySelector('#reader');
      const commands = window.makeTtsHarness(root, { ttsNormalizationRules: normalizationRules, strings: {} });
      const run = (name, payload = {}) => commands.get(name)(payload, new AbortController().signal);

      const localizedCommands = window.makeTtsHarness(root, {
        ttsNormalizationRules: normalizationRules,
        strings: { ttsImageLabel: 'Hình ảnh' },
      });
      const runLocalized = (name, payload = {}) => localizedCommands.get(name)(payload, new AbortController().signal);

      const bionic = window.createBionicReading(root, true, () => false);
      const bionicCounts = {
        chapterBold: document.querySelectorAll('nekori-chapter[data-nekori-chapter-id="mixed"] > p b[data-nekori-bionic]').length,
        errorBoxBold: document.querySelectorAll('nekori-image-error b[data-nekori-bionic]').length,
        feedbackBold: document.querySelectorAll('nekori-reader-feedback b[data-nekori-bionic]').length,
        summaryBold: document.querySelectorAll('nekori-chapter-summary b[data-nekori-bionic]').length,
      };
      bionic.dispose();

      return {
        hasMixed: run('tts.hasImages', { chapterId: 'mixed' }),
        hasOnlyImages: run('tts.hasImages', { chapterId: 'only-images' }),
        hasNoImages: run('tts.hasImages', { chapterId: 'no-images' }),
        off: run('tts.extractText', { chapterId: 'mixed', readImages: 'off' }),
        imageMode: run('tts.extractText', { chapterId: 'mixed', readImages: 'image' }),
        altMode: run('tts.extractText', { chapterId: 'mixed', readImages: 'alt' }),
        localizedAlt: runLocalized('tts.extractText', { chapterId: 'mixed', readImages: 'alt' }),
        noImagesAlt: run('tts.extractText', { chapterId: 'no-images', readImages: 'alt' }),
        onlyImagesAlt: run('tts.extractText', { chapterId: 'only-images', readImages: 'alt' }),
        onlyImagesOff: run('tts.extractText', { chapterId: 'only-images', readImages: 'off' }),
        bionicCounts,
      };
    }, rules);

    assert.deepEqual(result, {
      hasMixed: true,
      hasOnlyImages: true,
      hasNoImages: false,
      off: 'Opening paragraph.\nMiddle paragraph.',
      imageMode: 'Opening paragraph.\nImage. Middle paragraph. Image.',
      altMode: 'Opening paragraph.\nImage. Castle at dawn! Middle paragraph. Image.',
      localizedAlt: 'Opening paragraph.\nHình ảnh. Castle at dawn! Middle paragraph. Hình ảnh.',
      noImagesAlt: 'Plain prose only.',
      onlyImagesAlt: 'Image. First plate.\nImage. Second plate?',
      onlyImagesOff: '',
      bionicCounts: {
        chapterBold: 4,
        errorBoxBold: 0,
        feedbackBold: 0,
        summaryBold: 0,
      },
    });
    await page.close();
  } finally {
    await browser.close();
  }
});
