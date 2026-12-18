import { describe, expect, it } from 'vitest';
import { createRaster, fillRectInclusive } from '../../src/core/raster';
import { render } from '../../src/core/renderer';
import type { Item, Shape } from '../../src/core/types';

function pixel(raster: { width: number; data: Uint8ClampedArray }, x: number, y: number): number[] {
  const offset = (y * raster.width + x) * 4;
  return Array.from(raster.data.slice(offset, offset + 4));
}

describe('raster', () => {
  it('creates an opaque white RGBA raster', () => {
    const raster = createRaster(2, 3);
    expect(raster.width).toBe(2);
    expect(raster.height).toBe(3);
    expect(raster.data).toHaveLength(2 * 3 * 4);
    for (let i = 0; i < raster.data.length; i += 4) {
      expect(Array.from(raster.data.slice(i, i + 4))).toEqual([255, 255, 255, 255]);
    }
  });

  it('fills an inclusive rectangle and clips it to the raster', () => {
    const raster = createRaster(4, 4);
    fillRectInclusive(raster, 1, 1, 2, 2, [10, 20, 30]);
    expect(pixel(raster, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(pixel(raster, 1, 1)).toEqual([10, 20, 30, 255]);
    expect(pixel(raster, 2, 2)).toEqual([10, 20, 30, 255]);
    expect(pixel(raster, 3, 3)).toEqual([255, 255, 255, 255]);

    fillRectInclusive(raster, -5, -5, 0, 0, [1, 2, 3]);
    expect(pixel(raster, 0, 0)).toEqual([1, 2, 3, 255]);

    fillRectInclusive(raster, 3, 3, 99, 99, [4, 5, 6]);
    expect(pixel(raster, 3, 3)).toEqual([4, 5, 6, 255]);
  });

  it('ignores rectangles entirely outside the raster', () => {
    const raster = createRaster(2, 2);
    fillRectInclusive(raster, 5, 5, 9, 9, [1, 2, 3]);
    fillRectInclusive(raster, -9, -9, -5, -5, [1, 2, 3]);
    for (let i = 0; i < raster.data.length; i += 4) {
      expect(Array.from(raster.data.slice(i, i + 4))).toEqual([255, 255, 255, 255]);
    }
  });
});

describe('render', () => {
  it('returns a white raster for no items', () => {
    const raster = render([], 'squares', 3, 2);
    for (let i = 0; i < raster.data.length; i += 4) {
      expect(Array.from(raster.data.slice(i, i + 4))).toEqual([255, 255, 255, 255]);
    }
  });

  it('rejects unknown shapes and non-positive dimensions', () => {
    expect(() => render([], 'circles' as Shape, 4, 4)).toThrow(/shape/);
    expect(() => render([], 'bars', 0, 4)).toThrow(/positive/);
    expect(() => render([], 'bars', 4, -1)).toThrow(/positive/);
  });

  it('draws rectangle stripes with largest-remainder widths', () => {
    const items: Item[] = [
      [[255, 0, 0], 1],
      [[0, 255, 0], 1],
      [[0, 0, 255], 1],
    ];
    // Sorted by color: blue, green, red. Width 4 splits as 2, 1, 1 (ties go
    // to the lowest index).
    const raster = render(items, 'rectangle', 4, 2);
    expect(pixel(raster, 0, 0)).toEqual([0, 0, 255, 255]);
    expect(pixel(raster, 1, 0)).toEqual([0, 0, 255, 255]);
    expect(pixel(raster, 2, 0)).toEqual([0, 255, 0, 255]);
    expect(pixel(raster, 3, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(raster, 3, 1)).toEqual([255, 0, 0, 255]);
  });

  it('sorts items by descending count and then color', () => {
    const items: Item[] = [
      [[255, 0, 0], 1],
      [[0, 0, 255], 3],
      [[0, 255, 0], 1],
    ];
    const raster = render(items, 'rectangle', 5, 1);
    expect(pixel(raster, 0, 0)).toEqual([0, 0, 255, 255]);
    expect(pixel(raster, 2, 0)).toEqual([0, 0, 255, 255]);
    expect(pixel(raster, 3, 0)).toEqual([0, 255, 0, 255]);
    expect(pixel(raster, 4, 0)).toEqual([255, 0, 0, 255]);
  });

  it('draws a full square inside the padded grid cell', () => {
    const raster = render([[[10, 20, 30], 5]], 'squares', 4, 4);
    // The single cell is padded by one pixel, leaving a 2x2 shape at (1,1).
    expect(pixel(raster, 0, 0)).toEqual([255, 255, 255, 255]);
    for (let y = 1; y <= 2; y++) {
      for (let x = 1; x <= 2; x++) {
        expect(pixel(raster, x, y)).toEqual([10, 20, 30, 255]);
      }
    }
    expect(pixel(raster, 3, 3)).toEqual([255, 255, 255, 255]);
  });

  it('centers bars and lines with the documented heights', () => {
    const bars = render([[[1, 2, 3], 1]], 'bars', 4, 10);
    // Padded cell height 8: barHeight = floor(8 * 3 / 5) = 4, top = 1 + (8 - 4) // 2 = 3.
    expect(pixel(bars, 1, 2)).toEqual([255, 255, 255, 255]);
    expect(pixel(bars, 1, 3)).toEqual([1, 2, 3, 255]);
    expect(pixel(bars, 1, 6)).toEqual([1, 2, 3, 255]);
    expect(pixel(bars, 1, 7)).toEqual([255, 255, 255, 255]);

    const lines = render([[[1, 2, 3], 1]], 'lines', 4, 10);
    // thickness = min(3, 8 // 4) = 2, top = 1 + (8 - 2) // 2 = 4.
    expect(pixel(lines, 1, 3)).toEqual([255, 255, 255, 255]);
    expect(pixel(lines, 1, 4)).toEqual([1, 2, 3, 255]);
    expect(pixel(lines, 1, 5)).toEqual([1, 2, 3, 255]);
    expect(pixel(lines, 1, 6)).toEqual([255, 255, 255, 255]);
  });

  it('scales shape lengths by count ratio', () => {
    const items: Item[] = [
      [[0, 0, 0], 4],
      [[9, 9, 9], 1],
    ];
    // Two cells side by side in a 10x10 grid; the smaller bucket gets a
    // quarter-length bar.
    const raster = render(items, 'bars', 10, 10);
    const rightCellStart = 5;
    let filled = 0;
    for (let x = rightCellStart; x < 10; x++) {
      if (pixel(raster, x, 5)[0] === 9) filled++;
    }
    expect(filled).toBeGreaterThan(0);
    expect(filled).toBeLessThanOrEqual(3);
  });

  it('nested: single bucket fills the canvas', () => {
    const raster = render([[[10, 20, 30], 100]], 'nested', 10, 10);
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        expect(pixel(raster, x, y)).toEqual([10, 20, 30, 255]);
      }
    }
  });

  it('nested: smaller squares overlap larger ones, visible area matches count', () => {
    // Counts 75 and 25 on a 10x10 canvas. Total=100, scale=1.
    // Large square: side=round(sqrt(100))=10, small square: side=round(sqrt(25))=5.
    const items: Item[] = [
      [[200, 0, 0], 75],
      [[0, 0, 200], 25],
    ];
    const raster = render(items, 'nested', 10, 10);

    // The small blue square (5x5) is centered: left=floor((10-5)/2)=2, top=2.
    // It covers (2,2) through (6,6).
    let redCount = 0;
    let blueCount = 0;
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        const p = pixel(raster, x, y);
        if (p[0] === 200) redCount++;
        if (p[2] === 200) blueCount++;
      }
    }
    // Blue (smallest) is a full 5x5 square = 25 pixels.
    expect(blueCount).toBe(25);
    // Red (larger) visible area = 100 - 25 = 75 pixels.
    expect(redCount).toBe(75);

    // Verify the blue square is centered and on top.
    expect(pixel(raster, 0, 0)).toEqual([200, 0, 0, 255]);
    expect(pixel(raster, 4, 4)).toEqual([0, 0, 200, 255]);
    expect(pixel(raster, 2, 2)).toEqual([0, 0, 200, 255]);
    expect(pixel(raster, 6, 6)).toEqual([0, 0, 200, 255]);
    expect(pixel(raster, 7, 7)).toEqual([200, 0, 0, 255]);
  });

  it('nested: three buckets layer correctly from largest to smallest', () => {
    // Counts 50, 30, 20 on a 10x10 canvas. Total=100, scale=1.
    // Sides: sqrt(100)=10, sqrt(50)=~7, sqrt(20)=~4
    const items: Item[] = [
      [[255, 0, 0], 50],
      [[0, 255, 0], 30],
      [[0, 0, 255], 20],
    ];
    const raster = render(items, 'nested', 10, 10);

    let red = 0;
    let green = 0;
    let blue = 0;
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        const p = pixel(raster, x, y);
        if (p[0] === 255) red++;
        else if (p[1] === 255) green++;
        else if (p[2] === 255) blue++;
      }
    }
    // Blue (smallest, count=20): side=round(sqrt(20)*1)=4, area=16.
    // Green (count=30): side=round(sqrt(50)*1)=7, visible=49-16=33.
    // Red (count=50): side=10, visible=100-49=51.
    // Rounding causes small deviations from exact counts; verify ordering.
    expect(blue).toBeGreaterThan(0);
    expect(green).toBeGreaterThan(blue);
    expect(red).toBeGreaterThan(green);
    // Center pixel is the smallest bucket's color.
    expect(pixel(raster, 5, 5)).toEqual([0, 0, 255, 255]);
  });

  it('nested: keeps pixel-targeted frames visible after side rounding', () => {
    const items: Item[] = [
      [[255, 0, 0], 1],
      [[0, 255, 0], 1],
      [[0, 0, 255], 1],
    ];
    const raster = render(items, 'nested', 3, 3);

    let red = 0;
    let green = 0;
    let blue = 0;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        const p = pixel(raster, x, y);
        if (p[0] === 255) red++;
        else if (p[1] === 255) green++;
        else if (p[2] === 255) blue++;
      }
    }

    // Equal counts sort by color: blue, green, then red. The old sides
    // produced areas 5/0/4; reserving a side step produces 5/3/1.
    expect([blue, green, red]).toEqual([5, 3, 1]);
  });

  it('nested: keeps every maximum-bin bucket visible on a preview', () => {
    const items: Item[] = Array.from({ length: 577 }, (_, index): Item => [
      [(index >> 16) & 0xff, (index >> 8) & 0xff, index & 0xff],
      1,
    ]);
    const raster = render(items, 'nested', 800, 600);
    const expected = new Set(items.map(([color]) =>
      (color[0] << 16) | (color[1] << 8) | color[2],
    ));
    const visible = new Set<number>();

    for (let offset = 0; offset < raster.data.length; offset += 4) {
      const key = (raster.data[offset] << 16)
        | (raster.data[offset + 1] << 8)
        | raster.data[offset + 2];
      if (expected.has(key)) visible.add(key);
    }

    expect(visible.size).toBe(expected.size);
  });

  it('mondrian: fills the canvas with exact proportional areas reproducibly', () => {
    const items: Item[] = [
      [[200, 0, 0], 50],
      [[0, 200, 0], 30],
      [[0, 0, 200], 20],
    ];
    const raster = render(items, 'mondrian', 10, 10);
    let red = 0;
    let green = 0;
    let blue = 0;
    let white = 0;
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        const p = pixel(raster, x, y);
        if (p[0] === 200 && p[1] === 0) red++;
        else if (p[1] === 200 && p[0] === 0) green++;
        else if (p[2] === 200 && p[0] === 0) blue++;
        else if (p[0] === 255 && p[1] === 255 && p[2] === 255) white++;
      }
    }

    expect({ red, green, blue, white }).toEqual({
      red: 50,
      green: 30,
      blue: 20,
      white: 0,
    });
    expect(render(items, 'mondrian', 10, 10).data).toEqual(raster.data);
  });

  it('mondrian: allocates largest-remainder pixels to the tied buckets', () => {
    const raster = render([
      [[255, 0, 0], 1],
      [[0, 255, 0], 1],
      [[0, 0, 255], 1],
    ], 'mondrian', 4, 1);
    const counts = new Map<number, number>();
    for (let x = 0; x < 4; x++) {
      const p = pixel(raster, x, 0);
      const key = (p[0] << 16) | (p[1] << 8) | p[2];
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    expect(counts.get(0x0000ff)).toBe(2);
    expect(counts.get(0x00ff00)).toBe(1);
    expect(counts.get(0xff0000)).toBe(1);
  });

  it('mondrian: tiles narrow and irregular canvases without gaps or area drift', () => {
    const palette = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 255, 0],
      [255, 0, 255],
      [0, 255, 255],
      [128, 64, 32],
    ] as const;
    for (const [width, height] of [
      [1, 1], [1, 7], [7, 1], [2, 3], [3, 2], [5, 4], [17, 9],
    ] as const) {
      const area = width * height;
      const itemCount = Math.min(palette.length, area);
      const items: Item[] = palette.slice(0, itemCount).map((color, index) => [
        color,
        Math.floor(area / itemCount) + (index < area % itemCount ? 1 : 0),
      ]);
      const raster = render(items, 'mondrian', width, height);
      const counts = new Map<number, number>();
      for (let offset = 0; offset < raster.data.length; offset += 4) {
        const key = (raster.data[offset] << 16)
          | (raster.data[offset + 1] << 8)
          | raster.data[offset + 2];
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }

      expect(counts.get(0xffffff) ?? 0).toBe(0);
      for (const [color, count] of items) {
        const key = (color[0] << 16) | (color[1] << 8) | color[2];
        expect(counts.get(key)).toBe(count);
      }
    }
  });

  it('nested: returns white raster for no items', () => {
    const raster = render([], 'nested', 5, 5);
    for (let i = 0; i < raster.data.length; i += 4) {
      expect(Array.from(raster.data.slice(i, i + 4))).toEqual([255, 255, 255, 255]);
    }
  });
});
