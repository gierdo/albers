import { aggregate, bucketize } from './buckets';
import { render } from './renderer';
import { renderHueSpectrum } from './spectrum';
import type { ProgressFn, Raster, RenderOptions, RenderResult, RgbImage } from './types';

/** Build a preview raster and bucket items, or a continuous hue-spectrum raster. */
export function renderPreviewResult(
  image: RgbImage,
  opts: RenderOptions,
  width: number,
  height: number,
  progress?: ProgressFn,
): RenderResult {
  if (opts.mode === 'hue_spectrum') {
    return {
      raster: renderHueSpectrum(image, opts.shape, width, height, progress),
      items: [],
    };
  }
  const buckets = bucketize(
    image,
    opts.mode,
    opts.hueBins,
    opts.brightnessBins,
    progress,
  );
  const items = aggregate(buckets);
  return { raster: render(items, opts.shape, width, height), items };
}

/**
 * Build a preview raster from a loaded RGB image.
 *
 * Bucket modes group at full resolution, aggregate and render at `width` x
 * `height`. Hue Spectrum collects continuous hue columns and uses its chosen
 * shape. `progress` reports `(rowsDone, rowsTotal)` from the active collector.
 */
export function renderPreview(
  image: RgbImage,
  opts: RenderOptions,
  width: number,
  height: number,
  progress?: ProgressFn,
): Raster {
  return renderPreviewResult(image, opts, width, height, progress).raster;
}

/** Render full-size output and mode-appropriate display items. */
export function renderOutputResult(
  image: RgbImage,
  opts: RenderOptions,
  progress?: ProgressFn,
): RenderResult {
  return renderPreviewResult(image, opts, image.width, image.height, progress);
}

/**
 * Render the output for saving at the input image's exact size.
 *
 * Bucket modes work with every shape; Hue Spectrum uses its continuous
 * renderer. Only the preview is scaled.
 */
export function renderOutput(
  image: RgbImage,
  opts: RenderOptions,
  progress?: ProgressFn,
): Raster {
  return renderOutputResult(image, opts, progress).raster;
}
