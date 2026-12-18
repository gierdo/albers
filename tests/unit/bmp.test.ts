import { describe, expect, it } from 'vitest';
import { BmpError, decodeBmp, encodeBmp24 } from '../../src/io/bmp';
import type { RgbImage } from '../../src/core/types';

function makeImage(width: number, height: number): RgbImage {
  const data = new Uint8Array(width * height * 3);
  for (let i = 0; i < data.length; i++) {
    data[i] = (i * 7 + (i >> 3) * 13) & 0xff;
  }
  return { width, height, data };
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

interface BuiltBmp {
  bytes: Uint8Array;
  view: DataView;
  stride: number;
  pixelOffset: number;
}

function buildBmp(
  width: number,
  height: number,
  bpp: number,
  opts: { topDown?: boolean; compression?: number } = {},
): BuiltBmp {
  const stride = Math.ceil((width * (bpp / 8)) / 4) * 4;
  const pixelOffset = 54;
  const bytes = new Uint8Array(pixelOffset + stride * height);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x42;
  bytes[1] = 0x4d;
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, pixelOffset, true);
  view.setUint32(14, 40, true);
  view.setUint32(18, width, true);
  view.setInt32(22, opts.topDown ? -height : height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, bpp, true);
  view.setUint32(30, opts.compression ?? 0, true);
  return { bytes, view, stride, pixelOffset };
}

/** Write one RGB(A) pixel as BGR(A); row is the row index in file order. */
function putPixel(
  built: BuiltBmp,
  x: number,
  row: number,
  bpp: number,
  value: readonly number[],
): void {
  const offset = built.pixelOffset + row * built.stride + x * (bpp / 8);
  built.bytes[offset] = value[2];
  built.bytes[offset + 1] = value[1];
  built.bytes[offset + 2] = value[0];
  if (bpp === 32) built.bytes[offset + 3] = value[3];
}

describe('encodeBmp24', () => {
  it('writes the file and info headers byte-by-byte', () => {
    const bmp = encodeBmp24(makeImage(2, 2));
    expect(hex(bmp.slice(0, 54))).toBe(
      '424d460000000000000036000000280000000200000002000000010018000000000010000000c40e0000c40e00000000000000000000',
    );
  });

  it('writes bottom-up BGR rows with zero padding to 4 bytes', () => {
    const image: RgbImage = {
      width: 3,
      height: 2,
      data: new Uint8Array([
        1, 2, 3, 4, 5, 6, 7, 8, 9,
        10, 11, 12, 13, 14, 15, 16, 17, 18,
      ]),
    };
    const bmp = encodeBmp24(image);
    expect(bmp.length).toBe(54 + 2 * 12);
    expect(Array.from(bmp.slice(54))).toEqual([
      // bottom row first: BGR, then 3 padding bytes
      12, 11, 10, 15, 14, 13, 18, 17, 16, 0, 0, 0,
      // top row
      3, 2, 1, 6, 5, 4, 9, 8, 7, 0, 0, 0,
    ]);
  });

  it('rejects pixel data that does not match the dimensions', () => {
    expect(() => encodeBmp24({ width: 2, height: 2, data: new Uint8Array(3) })).toThrow(BmpError);
  });

  it('rejects excessive dimensions before allocating', () => {
    expect(() => encodeBmp24({
      width: 0x7fffffff,
      height: 0x7fffffff,
      data: new Uint8Array(0),
    })).toThrow(/pixel limit/);
  });
});

describe('decodeBmp', () => {
  it.each([
    [1, 1],
    [2, 3],
    [3, 2],
    [5, 3],
    [7, 4],
    [8, 1],
  ])('round trips %ix%i through encode and decode', (width, height) => {
    const image = makeImage(width, height);
    const decoded = decodeBmp(encodeBmp24(image));
    expect(decoded.width).toBe(width);
    expect(decoded.height).toBe(height);
    expect(Array.from(decoded.data)).toEqual(Array.from(image.data));
  });

  it('decodes bottom-up 32-bit BGRA, ignoring alpha', () => {
    const built = buildBmp(2, 2, 32);
    // File row 0 is the bottom image row (y = 1).
    putPixel(built, 0, 0, 32, [10, 20, 30, 255]);
    putPixel(built, 1, 0, 32, [40, 50, 60, 128]);
    putPixel(built, 0, 1, 32, [70, 80, 90, 0]);
    putPixel(built, 1, 1, 32, [100, 110, 120, 255]);

    const decoded = decodeBmp(built.bytes);
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(Array.from(decoded.data)).toEqual([
      70, 80, 90, 100, 110, 120,
      10, 20, 30, 40, 50, 60,
    ]);
  });

  it('decodes top-down 24-bit rows (negative height)', () => {
    const built = buildBmp(2, 2, 24, { topDown: true });
    // File row 0 is the top image row (y = 0) for top-down files.
    putPixel(built, 0, 0, 24, [1, 2, 3]);
    putPixel(built, 1, 0, 24, [4, 5, 6]);
    putPixel(built, 0, 1, 24, [7, 8, 9]);
    putPixel(built, 1, 1, 24, [10, 11, 12]);

    const decoded = decodeBmp(built.bytes);
    expect(Array.from(decoded.data)).toEqual([
      1, 2, 3, 4, 5, 6,
      7, 8, 9, 10, 11, 12,
    ]);
  });

  it('rejects compressed BMPs', () => {
    const built = buildBmp(2, 2, 24, { compression: 1 });
    expect(() => decodeBmp(built.bytes)).toThrow(BmpError);
  });

  it('rejects bad magic', () => {
    const bmp = encodeBmp24(makeImage(2, 2));
    bmp[0] = 0x43;
    expect(() => decodeBmp(bmp)).toThrow(BmpError);
  });

  it('rejects unsupported bit depths', () => {
    const built = buildBmp(2, 2, 8);
    expect(() => decodeBmp(built.bytes)).toThrow(BmpError);
  });

  it('rejects truncated pixel data', () => {
    const bmp = encodeBmp24(makeImage(4, 4));
    expect(() => decodeBmp(bmp.slice(0, bmp.length - 3))).toThrow(BmpError);
  });

  it.each([
    [715827883, 24],
    [536870912, 32],
  ])('rejects overflow-range width %i at %i bpp before allocating', (width, bpp) => {
    const bytes = new Uint8Array(54);
    const view = new DataView(bytes.buffer);
    bytes[0] = 0x42;
    bytes[1] = 0x4d;
    view.setUint32(10, 54, true);
    view.setUint32(14, 40, true);
    view.setInt32(18, width, true);
    view.setInt32(22, 1, true);
    view.setUint16(26, 1, true);
    view.setUint16(28, bpp, true);

    expect(() => decodeBmp(bytes)).toThrow(/pixel limit/);
  });
});
