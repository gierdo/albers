import type { Raster, RgbImage } from '../core/types';
import { toImageData } from './imagedata';
import { encodeBmp24 } from './bmp';
import { rgbaToRgb } from './loader';

export type ExportFormat = 'png' | 'jpeg' | 'bmp';

/** Drop the alpha channel of a raster, no compositing. */
export function rasterToRgb(raster: Raster): RgbImage {
  return rgbaToRgb(raster.data, raster.width, raster.height);
}

/**
 * Encode a raster as PNG or JPEG through OffscreenCanvas, or as a 24-bit BMP.
 * JPEG is written at quality 0.75.
 */
export async function exportRaster(raster: Raster, format: ExportFormat): Promise<Blob> {
  if (format === 'bmp') {
    return new Blob([new Uint8Array(encodeBmp24(rasterToRgb(raster)))], { type: 'image/bmp' });
  }

  const canvas = new OffscreenCanvas(raster.width, raster.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas context unavailable');
  context.putImageData(toImageData(raster), 0, 0);

  if (format === 'png') return canvas.convertToBlob({ type: 'image/png' });
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 });
}
