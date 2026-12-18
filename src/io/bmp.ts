import type { RgbImage } from '../core/types';

export class BmpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BmpError';
  }
}

const FILE_HEADER_SIZE = 14;
const INFO_HEADER_SIZE = 40;
const PIXEL_OFFSET = FILE_HEADER_SIZE + INFO_HEADER_SIZE;

/** 96 DPI as pixels per meter: round(96 * 39.3701). */
const PPM = 3780;

// Bound RGB allocations to 300 MB and decoded BMP pixel data to 400 MB.
const MAX_PIXELS = 100_000_000;

function checkedPixelCount(width: number, height: number): number {
  const pixels = width * height;
  if (!Number.isSafeInteger(pixels) || pixels > MAX_PIXELS) {
    throw new BmpError(`image dimensions ${width}x${height} exceed the ${MAX_PIXELS}-pixel limit`);
  }
  return pixels;
}

function bmpStride(width: number, bytesPerPixel: number): number {
  return Math.ceil((width * bytesPerPixel) / 4) * 4;
}

function u32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value, true);
}

/**
 * Encode an RGB image as a 24-bit uncompressed BMP:
 * BITMAPFILEHEADER + BITMAPINFOHEADER, bottom-up rows, BGR order, rows padded
 * to 4 bytes with zeros.
 */
export function encodeBmp24(image: RgbImage): Uint8Array {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new BmpError(`invalid image size ${width}x${height}`);
  }
  const pixelCount = checkedPixelCount(width, height);
  if (data.length !== pixelCount * 3) {
    throw new BmpError(`pixel data length ${data.length} does not match ${width}x${height} RGB`);
  }

  const stride = bmpStride(width, 3);
  const imageSize = stride * height;
  const out = new Uint8Array(PIXEL_OFFSET + imageSize);
  const view = new DataView(out.buffer);

  out[0] = 0x42; // 'B'
  out[1] = 0x4d; // 'M'
  u32(view, 2, out.length); // file size
  u32(view, 6, 0); // reserved
  u32(view, 10, PIXEL_OFFSET);
  u32(view, 14, INFO_HEADER_SIZE);
  u32(view, 18, width);
  u32(view, 22, height);
  view.setUint16(26, 1, true); // planes
  view.setUint16(28, 24, true); // bits per pixel
  u32(view, 30, 0); // compression: none
  u32(view, 34, imageSize);
  u32(view, 38, PPM);
  u32(view, 42, PPM);
  u32(view, 46, 0); // colors used
  u32(view, 50, 0); // colors important

  for (let y = 0; y < height; y++) {
    const src = y * width * 3;
    const dst = PIXEL_OFFSET + (height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const s = src + x * 3;
      const d = dst + x * 3;
      out[d] = data[s + 2];
      out[d + 1] = data[s + 1];
      out[d + 2] = data[s];
    }
  }
  return out;
}

/**
 * Decode an uncompressed 24- or 32-bit BMP. Handles bottom-up (positive
 * height) and top-down (negative height) rows; 32-bit alpha is discarded.
 */
export function decodeBmp(bytes: Uint8Array): RgbImage {
  if (bytes.length < PIXEL_OFFSET) {
    throw new BmpError(`BMP too short: ${bytes.length} bytes`);
  }
  if (bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    throw new BmpError('bad BMP magic');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pixelOffset = view.getUint32(10, true);
  const infoSize = view.getUint32(14, true);
  if (infoSize < INFO_HEADER_SIZE) {
    throw new BmpError(`unsupported BMP header size ${infoSize}`);
  }
  const width = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const planes = view.getUint16(26, true);
  const bpp = view.getUint16(28, true);
  const compression = view.getUint32(30, true);

  if (compression !== 0) {
    throw new BmpError(`unsupported BMP compression ${compression}`);
  }
  if (bpp !== 24 && bpp !== 32) {
    throw new BmpError(`unsupported BMP bit depth ${bpp}`);
  }
  if (planes !== 1) {
    throw new BmpError(`unsupported BMP plane count ${planes}`);
  }
  if (width <= 0 || rawHeight === 0) {
    throw new BmpError(`invalid BMP dimensions ${width}x${rawHeight}`);
  }

  const height = Math.abs(rawHeight);
  const topDown = rawHeight < 0;
  const bytesPerPixel = bpp / 8;
  const pixelCount = checkedPixelCount(width, height);
  const stride = bmpStride(width, bytesPerPixel);
  const imageSize = stride * height;
  if (pixelOffset > bytes.length || imageSize > bytes.length - pixelOffset) {
    throw new BmpError('truncated BMP pixel data');
  }

  const data = new Uint8Array(pixelCount * 3);
  for (let y = 0; y < height; y++) {
    const row = topDown ? y : height - 1 - y;
    const src = pixelOffset + row * stride;
    const dst = y * width * 3;
    for (let x = 0; x < width; x++) {
      const s = src + x * bytesPerPixel;
      const d = dst + x * 3;
      data[d] = bytes[s + 2];
      data[d + 1] = bytes[s + 1];
      data[d + 2] = bytes[s];
    }
  }
  return { width, height, data };
}
