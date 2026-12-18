import type { Color, Raster } from './types';

/** Create an opaque white raster (RGBA, row-major). */
export function createRaster(width: number, height: number): Raster {
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);
  return { width, height, data };
}

/**
 * Fill an inclusive rectangle, matching PIL's `ImageDraw.rectangle` with
 * `[x0, y0, x1, y1]` coordinates. The rectangle is clipped to the raster.
 */
export function fillRectInclusive(
  raster: Raster,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: Color,
): void {
  const left = Math.max(0, x0);
  const top = Math.max(0, y0);
  const right = Math.min(raster.width - 1, x1);
  const bottom = Math.min(raster.height - 1, y1);
  if (left > right || top > bottom) return;

  const [r, g, b] = color;
  for (let y = top; y <= bottom; y++) {
    let offset = (y * raster.width + left) * 4;
    for (let x = left; x <= right; x++) {
      raster.data[offset] = r;
      raster.data[offset + 1] = g;
      raster.data[offset + 2] = b;
      raster.data[offset + 3] = 255;
      offset += 4;
    }
  }
}
