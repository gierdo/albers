import type { RgbImage } from '../core/types';
import { decodeBmp } from './bmp';

export type ImageFormat = 'jpeg' | 'png' | 'bmp';

export class ImageLoadError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ImageLoadError';
  }
}

/** Sniff the image format from its magic bytes; null when unsupported. */
export function sniffFormat(bytes: Uint8Array): ImageFormat | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png';
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'bmp';
  }
  return null;
}

/** Raw RGBA pixels as returned by the browser decoder. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Browser decoding step, injectable so the loader logic is testable in Node. */
export type BitmapDecoder = (blob: Blob) => Promise<RgbaImage>;

/** Drop the alpha channel, no compositing: keep the RGB bytes as-is. */
export function rgbaToRgb(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): RgbImage {
  if (data.length !== width * height * 4) {
    throw new ImageLoadError(`RGBA data length ${data.length} does not match ${width}x${height}`);
  }
  const rgb = new Uint8Array(width * height * 3);
  for (let src = 0, dst = 0; dst < rgb.length; src += 4, dst += 3) {
    rgb[dst] = data[src];
    rgb[dst + 1] = data[src + 1];
    rgb[dst + 2] = data[src + 2];
  }
  return { width, height, data: rgb };
}

/** Decode through createImageBitmap + OffscreenCanvas; requires a browser. */
export async function decodeBitmapInBrowser(blob: Blob): Promise<RgbaImage> {
  const bitmap = await createImageBitmap(blob, {
    imageOrientation: 'none',
    colorSpaceConversion: 'none',
  });
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (!context) throw new ImageLoadError('2D canvas context unavailable');
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: image.width, height: image.height, data: image.data };
  } finally {
    bitmap.close();
  }
}

/**
 * Load a JPEG, PNG or BMP blob into RGB8. BMP falls back to the pure decoder
 * when the browser rejects it, since createImageBitmap support varies.
 */
export async function loadImage(
  file: Blob,
  decodeBitmap: BitmapDecoder = decodeBitmapInBrowser,
): Promise<RgbImage> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = sniffFormat(bytes);
  if (!format) throw new ImageLoadError('unsupported image format');

  if (format === 'bmp') {
    try {
      const rgba = await decodeBitmap(file);
      return rgbaToRgb(rgba.data, rgba.width, rgba.height);
    } catch {
      return decodeBmp(bytes);
    }
  }

  try {
    const rgba = await decodeBitmap(file);
    return rgbaToRgb(rgba.data, rgba.width, rgba.height);
  } catch (error) {
    throw new ImageLoadError(`failed to decode ${format} image`, { cause: error });
  }
}
