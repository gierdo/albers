/** Color space conversions. */

import { mod } from './num';

/** HSV with hue in degrees [0, 360), saturation and value in [0, 1]. */
export interface Hsv {
  h: number;
  s: number;
  v: number;
}

/** Rec.709 / sRGB luminance coefficients. */
export const REC709_COEFFICIENTS = [0.2126, 0.7152, 0.0722] as const;

/**
 * Convert an RGB triple to HSV.
 *
 * Channels are expected in [0, 1], the same normalized space as
 * `luminance`. Hue is in degrees, `[0, 360)`; saturation and value are
 * in `[0, 1]`.
 */
export function rgbToHsv(r: number, g: number, b: number): Hsv {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  const v = max;
  const s = max > 0 ? delta / max : 0;

  let h = 0;
  if (delta > 0) {
    let sector: number;
    if (max === r) {
      // mod ensures a non-negative result.
      sector = mod((g - b) / delta, 6);
    } else if (max === g) {
      sector = (b - r) / delta + 2;
    } else {
      sector = (r - g) / delta + 4;
    }
    h = sector * 60;
  }

  return { h, s, v };
}

/**
 * Rec.709 relative luminance of an RGB triple.
 *
 * Channels are expected in [0, 1]; the result is in [0, 1].
 */
export function luminance(r: number, g: number, b: number): number {
  return (
    REC709_COEFFICIENTS[0] * r +
    REC709_COEFFICIENTS[1] * g +
    REC709_COEFFICIENTS[2] * b
  );
}
