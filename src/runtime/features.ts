import type { ReaderConfig } from '../protocol/reader-config.ts';

export const readerContentTypes = ['novel', 'image', 'mixed', 'video'] as const;
export type ReaderContentType = typeof readerContentTypes[number];

const featureNames = ['widgets', 'player', 'scrollTracking', 'markShortChapter', 'sourceScript'] as const;
export type ReaderFeature = typeof featureNames[number];
export type ReaderFeatures = Readonly<Record<ReaderFeature, boolean>>;
export type ReaderFeatureOverrides = Partial<ReaderFeatures>;

export function isFeatureConfig(value: unknown): value is ReaderFeatureOverrides {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.entries(value).every(([key, flag]) =>
      featureNames.some((name) => name === key) && typeof flag === 'boolean');
}

type FeatureInput = Pick<ReaderConfig,
  'mode' | 'contentType' | 'features' | 'runtime' | 'layout' | 'player' |
  'scrollTracking' | 'markShortChapterAsRead' | 'pluginJavaScript'>;

export function isVideoDocument(config: Pick<ReaderConfig, 'contentType' | 'player'>): boolean {
  return config.contentType === 'video' || !!config.player;
}

/**
 * One immutable selection per document. Flags can disable a feature; true never
 * supplies missing resources or bypasses a host restriction. Existing hosts
 * omit contentType and identify video by passing the player configuration.
 */
export function resolveReaderFeatures(config: FeatureInput): ReaderFeatures {
  const flags = config.features;
  const interactive = config.mode !== 'download';
  const video = isVideoDocument(config);
  return Object.freeze({
    widgets: interactive && flags?.widgets !== false,
    player: !!config.player && flags?.player !== false,
    scrollTracking: interactive && !video && !!config.scrollTracking && flags?.scrollTracking !== false,
    markShortChapter: config.mode === 'reader' && !video && !config.layout?.enabled &&
      !config.runtime.infinite && config.markShortChapterAsRead === true && flags?.markShortChapter !== false,
    sourceScript: !!config.pluginJavaScript && flags?.sourceScript !== false,
  });
}
