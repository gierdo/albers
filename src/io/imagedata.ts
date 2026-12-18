import type { Raster } from '../core/types';

/** RGBA bytes in the form expected by `new ImageData(data, width, height)`. */
export function toImageData(raster: Raster): ImageData {
  const data = new Uint8ClampedArray(raster.data.length);
  data.set(raster.data);
  return new ImageData(data, raster.width, raster.height);
}
