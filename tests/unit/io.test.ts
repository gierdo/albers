import { describe, expect, it } from 'vitest';
import type { Raster, RgbImage } from '../../src/core/types';
import { decodeBmp, encodeBmp24 } from '../../src/io/bmp';
import { exportRaster, rasterToRgb } from '../../src/io/exporter';
import type { BitmapDecoder } from '../../src/io/loader';
import { ImageLoadError, loadImage, rgbaToRgb, sniffFormat } from '../../src/io/loader';

function makeRgb(width: number, height: number): RgbImage {
  const data = new Uint8Array(width * height * 3);
  for (let i = 0; i < data.length; i++) {
    data[i] = (i * 11 + (i >> 2) * 7) & 0xff;
  }
  return { width, height, data };
}

function makeRaster(width: number, height: number): Raster {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = (i * 3) & 0xff;
    data[i * 4 + 1] = (i * 5 + 1) & 0xff;
    data[i * 4 + 2] = (i * 7 + 2) & 0xff;
    data[i * 4 + 3] = (i * 13 + 3) & 0xff;
  }
  return { width, height, data };
}

function bytes(...values: number[]): Uint8Array<ArrayBuffer> {
  return new Uint8Array(values);
}

describe('sniffFormat', () => {
  it('detects jpeg, png and bmp magic bytes', () => {
    expect(sniffFormat(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg');
    expect(sniffFormat(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a))).toBe('png');
    expect(sniffFormat(bytes(0x42, 0x4d, 0x36, 0x00))).toBe('bmp');
  });

  it('returns null for garbage or truncated input', () => {
    expect(sniffFormat(bytes(0x00, 0x01, 0x02, 0x03))).toBeNull();
    expect(sniffFormat(bytes(0xff, 0xd8))).toBeNull();
    expect(sniffFormat(new Uint8Array(0))).toBeNull();
  });
});

describe('rgbaToRgb', () => {
  it('drops alpha without compositing', () => {
    const rgba = new Uint8ClampedArray([10, 20, 30, 0, 40, 50, 60, 255]);
    expect(rgbaToRgb(rgba, 2, 1)).toEqual({
      width: 2,
      height: 1,
      data: new Uint8Array([10, 20, 30, 40, 50, 60]),
    });
  });

  it('rejects a mismatched data length', () => {
    expect(() => rgbaToRgb(new Uint8ClampedArray(3), 1, 1)).toThrow(ImageLoadError);
  });
});

describe('rasterToRgb', () => {
  it('drops alpha and keeps the dimensions', () => {
    const raster: Raster = {
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([1, 2, 3, 0, 4, 5, 6, 255]),
    };
    expect(rasterToRgb(raster)).toEqual({
      width: 2,
      height: 1,
      data: new Uint8Array([1, 2, 3, 4, 5, 6]),
    });
  });
});

describe('BMP export', () => {
  it('encodes the RGB bytes and round-trips through decodeBmp', async () => {
    const raster = makeRaster(5, 3);
    const expected = rasterToRgb(raster);
    const blob = await exportRaster(raster, 'bmp');
    expect(blob.type).toBe('image/bmp');
    const encoded = new Uint8Array(await blob.arrayBuffer());
    expect(encoded).toEqual(encodeBmp24(expected));
    expect(decodeBmp(encoded)).toEqual(expected);
  });
});

describe('loadImage', () => {
  it('rejects an unsupported format with ImageLoadError', async () => {
    const file = new Blob([bytes(0x00, 0x01, 0x02, 0x03)]);
    const decoder: BitmapDecoder = async () => {
      throw new Error('must not be called');
    };
    await expect(loadImage(file, decoder)).rejects.toBeInstanceOf(ImageLoadError);
  });

  it('decodes jpeg/png through the injected browser decoder', async () => {
    const file = new Blob([bytes(0x89, 0x50, 0x4e, 0x47)]);
    const decoder: BitmapDecoder = async () => ({
      width: 1,
      height: 1,
      data: new Uint8ClampedArray([9, 8, 7, 6]),
    });
    await expect(loadImage(file, decoder)).resolves.toEqual({
      width: 1,
      height: 1,
      data: new Uint8Array([9, 8, 7]),
    });
  });

  it('wraps a browser decode failure in ImageLoadError', async () => {
    const file = new Blob([bytes(0xff, 0xd8, 0xff, 0xe0)]);
    const decoder: BitmapDecoder = async () => {
      throw new Error('decode failed');
    };
    await expect(loadImage(file, decoder)).rejects.toBeInstanceOf(ImageLoadError);
  });

  it('uses the browser decoder for BMP when it works', async () => {
    const file = new Blob([bytes(0x42, 0x4d)]);
    const decoder: BitmapDecoder = async () => ({
      width: 1,
      height: 1,
      data: new Uint8ClampedArray([1, 2, 3, 4]),
    });
    await expect(loadImage(file, decoder)).resolves.toEqual({
      width: 1,
      height: 1,
      data: new Uint8Array([1, 2, 3]),
    });
  });

  it('falls back to decodeBmp when the browser rejects BMP', async () => {
    const image = makeRgb(3, 2);
    const file = new Blob([new Uint8Array(encodeBmp24(image))]);
    const decoder: BitmapDecoder = async () => {
      throw new Error('BMP not supported');
    };
    await expect(loadImage(file, decoder)).resolves.toEqual(image);
  });
});
