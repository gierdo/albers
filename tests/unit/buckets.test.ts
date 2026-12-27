import { describe, expect, it } from 'vitest';

import { aggregate, bucketize } from '../../src/core/buckets';
import { packColor, type BucketMode, type Color, type RgbImage } from '../../src/core/types';

/** Build a 1-row image from pixels. */
function rgb(...colors: Color[]): RgbImage {
  const data = new Uint8Array(colors.length * 3);
  colors.forEach((color, i) => data.set(color, i * 3));
  return { width: colors.length, height: 1, data };
}

function repeat(color: Color, times: number): Color[] {
  return Array.from({ length: times }, () => color);
}

function fromRows(rows: Color[][]): RgbImage {
  const width = rows[0]?.length ?? 0;
  const data = new Uint8Array(width * rows.length * 3);
  rows.forEach((row, y) => row.forEach((color, x) => data.set(color, (y * width + x) * 3)));
  return { width, height: rows.length, data };
}

/** Deterministic pseudo-random pixels, independent of Math.random. */
function noiseImage(width: number, height: number): RgbImage {
  const data = new Uint8Array(width * height * 3);
  let state = 42;
  for (let i = 0; i < data.length; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    data[i] = state & 0xff;
  }
  return { width, height, data };
}

describe('bucketize', () => {
  it('counts sum to the pixel total for every mode', () => {
    const image = noiseImage(7, 9);
    for (const mode of ['hue', 'brightness', 'hue_brightness'] as const) {
      const buckets = bucketize(image, mode, 5, 4);
      let total = 0;
      for (const count of buckets.values()) total += count;
      expect(total).toBe(9 * 7);
      for (const [key, count] of buckets) {
        expect(key).toBeGreaterThanOrEqual(0);
        expect(Number.isInteger(count)).toBe(true);
        expect(count).toBeGreaterThan(0);
      }
    }
  });

  it('separates primary colors in hue mode', () => {
    const image = rgb(
      ...repeat([255, 0, 0], 4),
      ...repeat([0, 255, 0], 4),
      ...repeat([0, 0, 255], 4),
    );
    const buckets = bucketize(image, 'hue', 3, 8);
    expect(buckets).toEqual(
      new Map([
        [packColor([255, 0, 0]), 4],
        [packColor([0, 255, 0]), 4],
        [packColor([0, 0, 255]), 4],
      ]),
    );
  });

  it('ignores brightness in hue mode and averages member pixels', () => {
    const buckets = bucketize(rgb([120, 0, 0], [255, 0, 0]), 'hue', 6, 8);
    expect([...buckets]).toEqual([[packColor([188, 0, 0]), 2]]);
  });

  it('rounds bucket means half to even', () => {
    // Mean of 120 and 121 is 120.5; half-to-even gives 120, Math.round gives 121.
    const buckets = bucketize(rgb([120, 0, 0], [121, 0, 0]), 'hue', 8, 8);
    expect([...buckets]).toEqual([[packColor([120, 0, 0]), 2]]);
  });

  it('merges buckets whose rounded colors collide', () => {
    // The chromatic mean rounds to black. The single achromatic pixel sits at
    // the average luminance, so it goes to the light bucket.
    const buckets = bucketize(rgb([128, 128, 128], [1, 0, 0], [0, 1, 0]), 'hue', 1, 8);
    expect([...buckets]).toEqual([
      [packColor([0, 0, 0]), 2],
      [packColor([255, 255, 255]), 1],
    ]);
  });

  it('keeps four distinct brightness bins on a gray ramp', () => {
    const rows: Color[][] = [];
    for (let y = 0; y < 16; y++) {
      const row: Color[] = [];
      for (let x = 0; x < 16; x++) {
        const value = y * 16 + x;
        row.push([value, value, value]);
      }
      rows.push(row);
    }
    const buckets = bucketize(fromRows(rows), 'brightness', 8, 4);
    expect([...buckets.values()].reduce((a, b) => a + b, 0)).toBe(256);
    expect(buckets.size).toBe(4);
    const grays = [...buckets.keys()].map((key) => key >> 16).sort((a, b) => a - b);
    expect(grays[0]).toBeLessThan(grays[grays.length - 1]);
    for (const key of buckets.keys()) {
      expect(key >> 16).toBe((key >> 8) & 0xff);
      expect(key & 0xff).toBe((key >> 8) & 0xff);
    }
  });

  it('ignores hue in brightness mode', () => {
    const buckets = bucketize(rgb([255, 0, 0], [0, 255, 0], [0, 0, 255]), 'brightness', 8, 1);
    expect([...buckets]).toEqual([[packColor([85, 85, 85]), 3]]);
  });

  it('uses the hue x brightness grid', () => {
    const image = rgb([255, 0, 0], [60, 0, 0], [0, 0, 255]);
    expect(bucketize(image, 'hue', 6, 8).size).toBe(2);
    expect(bucketize(image, 'hue_brightness', 6, 10).size).toBe(3);
  });

  it('handles single-bin modes', () => {
    const image = rgb([255, 0, 0], [0, 255, 0], [0, 0, 255], [10, 20, 30]);
    expect(bucketize(image, 'hue', 1, 8).size).toBe(1);
    expect(bucketize(image, 'brightness', 8, 1).size).toBe(1);
    expect(bucketize(image, 'hue_brightness', 1, 1).size).toBe(1);
  });

  it('returns an empty map for an empty image', () => {
    expect(bucketize({ width: 4, height: 0, data: new Uint8Array() }, 'hue', 4, 8)).toEqual(
      new Map(),
    );
  });

  it('splits achromatic pixels by average luminance', () => {
    const image = rgb([50, 50, 50], [50, 50, 50], [200, 200, 200], [200, 200, 200], [255, 0, 0]);
    const buckets = bucketize(image, 'hue', 8, 8);
    // Average achromatic luminance is 125; 50 < 125 goes dark, 200 >= 125 goes light.
    expect(buckets.get(packColor([0, 0, 0]))).toBe(2);
    expect(buckets.get(packColor([255, 255, 255]))).toBe(2);
    expect(buckets.get(packColor([255, 0, 0]))).toBe(1);
  });

  it('treats black and white as achromatic', () => {
    const image = fromRows([
      [
        [255, 255, 255],
        [0, 0, 0],
      ],
      [
        [0, 0, 0],
        [0, 0, 0],
      ],
    ]);
    expect([...bucketize(image, 'hue', 4, 8)]).toEqual([
      [packColor([0, 0, 0]), 3],
      [packColor([255, 255, 255]), 1],
    ]);
  });

  it('splits achromatic across brightness in hue_brightness mode', () => {
    const image = rgb([30, 30, 30], [220, 220, 220], [255, 0, 0]);
    const buckets = bucketize(image, 'hue_brightness', 4, 4);
    expect(buckets.get(packColor([0, 0, 0]))).toBe(1);
    expect(buckets.get(packColor([255, 255, 255]))).toBe(1);
    expect([...buckets.values()].reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('has no achromatic bucket in brightness mode', () => {
    const image = rgb([50, 50, 50], [255, 255, 255]);
    expect([...bucketize(image, 'brightness', 8, 2)]).toEqual([
      [packColor([50, 50, 50]), 1],
      [packColor([255, 255, 255]), 1],
    ]);
  });

  it('reports progress after each row chunk', () => {
    const image = noiseImage(37, 200);
    const calls: Array<[number, number]> = [];
    const withProgress = bucketize(image, 'hue_brightness', 6, 4, (done, total) =>
      calls.push([done, total]),
    );
    const without = bucketize(image, 'hue_brightness', 6, 4);
    expect(withProgress).toEqual(without);
    expect(calls).toEqual([
      [64, 200],
      [128, 200],
      [192, 200],
      [200, 200],
    ]);
  });

  it('reports one chunk for an exact multiple and none for no rows', () => {
    const calls: Array<[number, number]> = [];
    bucketize(noiseImage(2, 64), 'hue', 8, 8, (done, total) => calls.push([done, total]));
    expect(calls).toEqual([[64, 64]]);
    calls.length = 0;
    bucketize({ width: 2, height: 0, data: new Uint8Array() }, 'hue', 8, 8, (done, total) =>
      calls.push([done, total]),
    );
    expect(calls).toEqual([]);
  });

  it('rejects invalid bin counts', () => {
    const image = rgb([0, 0, 0]);
    expect(() => bucketize(image, 'hue', 0, 8)).toThrow();
    expect(() => bucketize(image, 'hue', -1, 8)).toThrow();
    expect(() => bucketize(image, 'hue', 1.5, 8)).toThrow();
    expect(() => bucketize(image, 'hue', Number.NaN, 8)).toThrow();
    expect(() => bucketize(image, 'brightness', 8, 0)).toThrow();
    expect(() => bucketize(image, 'hue_brightness', 0, 2)).toThrow();
    expect(() => bucketize(image, 'hue_brightness', 2, 0)).toThrow();
  });

  it('rejects an invalid mode', () => {
    expect(() => bucketize(rgb([0, 0, 0]), 'saturation' as BucketMode, 8, 8)).toThrow();
  });

  it('rejects a bad image shape', () => {
    expect(() =>
      bucketize({ width: 2, height: 2, data: new Uint8Array(4) }, 'hue', 8, 8),
    ).toThrow();
    expect(() =>
      bucketize({ width: -1, height: 1, data: new Uint8Array(3) }, 'hue', 8, 8),
    ).toThrow();
  });
});

describe('aggregate', () => {
  it('sorts by count descending, then color ascending', () => {
    const buckets = new Map([
      [packColor([0, 0, 0]), 3],
      [packColor([255, 0, 0]), 10],
      [packColor([0, 255, 0]), 3],
      [packColor([0, 0, 255]), 7],
    ]);
    expect(aggregate(buckets)).toEqual([
      [[255, 0, 0], 10],
      [[0, 0, 255], 7],
      [[0, 0, 0], 3],
      [[0, 255, 0], 3],
    ]);
  });

  it('returns an empty list for no buckets', () => {
    expect(aggregate(new Map())).toEqual([]);
  });
});
