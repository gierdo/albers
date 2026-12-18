/** Color bucketization. */

import { luminance } from './color';
import { roundHalfEven } from './num';
import {
  packColor,
  unpackColor,
  type Buckets,
  type Color,
  type Item,
  type BucketMode,
  type ProgressFn,
  type RgbImage,
} from './types';

/** Bucket modes only; hue_spectrum is handled by the pipeline. */
const MODES: readonly BucketMode[] = ['hue', 'brightness', 'hue_brightness'];

/** Pixels with HSV saturation below this go to the achromatic buckets. */
export const ACHROMATIC_SATURATION = 0.1;
const ACHROMATIC_DARK: Color = [0, 0, 0];
const ACHROMATIC_LIGHT: Color = [255, 255, 255];

/** Rows processed per chunk. */
const CHUNK_ROWS = 64;

function validateBins(bins: number, name: string): void {
  if (!Number.isInteger(bins) || bins < 1) {
    throw new Error(`${name} must be an integer >= 1, got ${String(bins)}`);
  }
}

interface Layout {
  bins: number;
  achromaticDark: number | null;
  achromaticLight: number | null;
}

function layout(mode: BucketMode, hueBins: number, brightnessBins: number): Layout {
  if (mode === 'hue') {
    return { bins: hueBins + 2, achromaticDark: hueBins, achromaticLight: hueBins + 1 };
  }
  if (mode === 'brightness') {
    return { bins: brightnessBins, achromaticDark: null, achromaticLight: null };
  }
  const achromaticDark = hueBins * brightnessBins;
  return {
    bins: achromaticDark + 2,
    achromaticDark,
    achromaticLight: achromaticDark + 1,
  };
}

/**
 * Truncate and clamp to a bin index. Values are non-negative, so truncation
 * equals `Math.floor`.
 */
function binIndex(value: number, bins: number): number {
  const index = Math.floor(value);
  return Math.min(Math.max(index, 0), bins - 1);
}

function clip01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

/**
 * HSV hue as a fraction in [0, 1). `color.ts` returns degrees; keeping this
 * computation local avoids last-bit differences at bin boundaries.
 */
function hueFraction(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  const safe = delta === 0 ? 1 : delta;
  const rc = (max - r) / safe;
  const gc = (max - g) / safe;
  const bc = (max - b) / safe;

  let sector: number;
  if (max === r) sector = bc - gc;
  else if (max === g) sector = 2 + rc - bc;
  else sector = 4 + gc - rc;

  if (delta === 0) return 0;
  // Wrap negatives into [0, 1); JS `%` keeps their sign.
  const fraction = (sector / 6) % 1;
  return fraction < 0 ? fraction + 1 : fraction;
}

/** HSV saturation. */
function saturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  return max > 0 ? (max - Math.min(r, g, b)) / max : 0;
}

/**
 * Group an RGB image into color buckets.
 *
 * Modes:
 * - `hue`: hue-only bins plus two achromatic bins (dark and light)
 * - `brightness`: luminance-only bins
 * - `hue_brightness`: `hueBins * brightnessBins` grid plus two achromatic bins
 *
 * Achromatic pixels (saturation below 0.1) are split into two buckets by
 * comparing each pixel's luminance to the average luminance of all achromatic
 * pixels: below average is represented by black, at or above average by white.
 * The image is processed in row chunks of 64; if `progress` is given it is
 * called after each chunk with `(rowsDone, rowsTotal)`.
 *
 * Returns a map of representative RGB color -> pixel count. Counts sum to
 * `width * height`.
 */
export function bucketize(
  image: RgbImage,
  mode: BucketMode = 'hue',
  hueBins = 8,
  brightnessBins = 8,
  progress?: ProgressFn,
): Buckets {
  if (!MODES.includes(mode)) {
    throw new Error(`mode must be one of ${MODES.join(', ')}, got ${String(mode)}`);
  }
  validateBins(hueBins, 'hueBins');
  validateBins(brightnessBins, 'brightnessBins');

  const { width, height, data } = image;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 0 ||
    height < 0 ||
    data.length !== width * height * 3
  ) {
    throw new Error(
      `expected an HxWx3 RGB image, got ${String(data.length)} bytes for ${String(width)}x${String(height)}`,
    );
  }

  const { bins, achromaticDark, achromaticLight } = layout(mode, hueBins, brightnessBins);

  // First pass: compute the average luminance of achromatic pixels so they
  // can be split into dark and light buckets. Brightness mode has no
  // achromatic bucket, so skip the pass entirely.
  let achromaticThreshold = 0;
  if (achromaticDark !== null) {
    let lumSum = 0;
    let lumCount = 0;
    for (let offset = 0; offset < data.length; offset += 3) {
      const r = data[offset] / 255;
      const g = data[offset + 1] / 255;
      const b = data[offset + 2] / 255;
      if (saturation(r, g, b) < ACHROMATIC_SATURATION) {
        lumSum += luminance(r, g, b);
        lumCount += 1;
      }
    }
    if (lumCount > 0) achromaticThreshold = lumSum / lumCount;
  }

  const counts = new Int32Array(bins);
  const sums = new Float64Array(bins * 3);

  for (let start = 0; start < height; start += CHUNK_ROWS) {
    const end = Math.min(start + CHUNK_ROWS, height);
    for (let y = start; y < end; y++) {
      let offset = y * width * 3;
      for (let x = 0; x < width; x++, offset += 3) {
        const r = data[offset] / 255;
        const g = data[offset + 1] / 255;
        const b = data[offset + 2] / 255;
        const pixelLuminance = luminance(r, g, b);
        const brightIndex = binIndex(clip01(pixelLuminance) * brightnessBins, brightnessBins);

        let bin: number;
        if (mode === 'brightness') {
          bin = brightIndex;
        } else {
          if (saturation(r, g, b) < ACHROMATIC_SATURATION) {
            bin = pixelLuminance < achromaticThreshold
              ? (achromaticDark ?? 0)
              : (achromaticLight ?? 0);
          } else {
            const hueIndex = binIndex(hueFraction(r, g, b) * hueBins, hueBins);
            bin =
              mode === 'hue' ? hueIndex : hueIndex * brightnessBins + brightIndex;
          }
        }

        counts[bin] += 1;
        sums[bin * 3] += data[offset];
        sums[bin * 3 + 1] += data[offset + 1];
        sums[bin * 3 + 2] += data[offset + 2];
      }
    }
    if (progress !== undefined) {
      progress(Math.min(start + CHUNK_ROWS, height), height);
    }
  }

  const entries: Array<{ color: Color; count: number }> = [];
  for (let bin = 0; bin < bins; bin++) {
    const count = counts[bin];
    if (count === 0) continue;
    const color: Color =
      bin === achromaticDark
        ? ACHROMATIC_DARK
        : bin === achromaticLight
          ? ACHROMATIC_LIGHT
          : [
              roundHalfEven(sums[bin * 3] / count),
              roundHalfEven(sums[bin * 3 + 1] / count),
              roundHalfEven(sums[bin * 3 + 2] / count),
            ];
    entries.push({ color, count });
  }

  // Sort by color so the merge order (and map insertion order) is
  // deterministic.
  entries.sort(
    (a, b) =>
      a.color[0] - b.color[0] ||
      a.color[1] - b.color[1] ||
      a.color[2] - b.color[2],
  );

  const buckets: Buckets = new Map();
  for (const { color, count } of entries) {
    const key = packColor(color);
    buckets.set(key, (buckets.get(key) ?? 0) + count);
  }
  return buckets;
}

/** Return buckets as (color, count) items sorted by (-count, r, g, b). */
export function aggregate(buckets: Buckets): Item[] {
  const items: Item[] = [];
  for (const [key, count] of buckets) {
    items.push([unpackColor(key), count]);
  }
  items.sort(
    (a, b) =>
      b[1] - a[1] ||
      a[0][0] - b[0][0] ||
      a[0][1] - b[0][1] ||
      a[0][2] - b[0][2],
  );
  return items;
}
