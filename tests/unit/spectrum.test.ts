import { describe, expect, it } from 'vitest';

import { renderHueSpectrum, SPECTRUM_SHAPES } from '../../src/core/spectrum';
import type { Color, Raster, RgbImage, SpectrumShape } from '../../src/core/types';

function rgb(...colors: Color[]): RgbImage {
  const data = new Uint8Array(colors.length * 3);
  colors.forEach((color, index) => data.set(color, index * 3));
  return { width: colors.length, height: 1, data };
}

function repeated(color: Color, count: number): Color[] {
  return Array.from({ length: count }, () => color);
}

function pixel(raster: Raster, x: number, y: number): number[] {
  const offset = (y * raster.width + x) * 4;
  return Array.from(raster.data.slice(offset, offset + 4));
}

describe('renderHueSpectrum', () => {
  it('places pixels by continuous hue position', () => {
    const raster = renderHueSpectrum(
      rgb([255, 0, 0], [0, 255, 0], [0, 0, 255]),
      'histogram',
      6,
      2,
    );

    expect(pixel(raster, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(raster, 0, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(raster, 2, 0)).toEqual([0, 255, 0, 255]);
    expect(pixel(raster, 4, 0)).toEqual([0, 0, 255, 255]);
    expect(pixel(raster, 1, 0)).toEqual([255, 255, 255, 255]);
  });

  it('keeps original colors instead of averaging pixels in a column', () => {
    const raster = renderHueSpectrum(rgb([120, 0, 0], [255, 0, 0]), 'histogram', 1, 2);

    expect(pixel(raster, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(raster, 0, 1)).toEqual([120, 0, 0, 255]);
  });

  it('normalizes column heights by the collected pixel counts', () => {
    const raster = renderHueSpectrum(
      rgb([255, 0, 0], [255, 0, 0], [0, 255, 0]),
      'histogram',
      3,
      4,
    );

    for (let y = 0; y < 4; y++) {
      expect(pixel(raster, 0, y)).toEqual([255, 0, 0, 255]);
    }
    expect(pixel(raster, 1, 0)).toEqual([255, 255, 255, 255]);
    expect(pixel(raster, 1, 1)).toEqual([255, 255, 255, 255]);
    expect(pixel(raster, 1, 2)).toEqual([0, 255, 0, 255]);
    expect(pixel(raster, 1, 3)).toEqual([0, 255, 0, 255]);
  });

  it('collects achromatic pixels in a separate luminance strip', () => {
    const raster = renderHueSpectrum(
      rgb([255, 0, 0], [128, 128, 128]),
      'histogram',
      10,
      2,
    );

    expect(pixel(raster, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(raster, 8, 0)).toEqual([255, 255, 255, 255]);
    expect(pixel(raster, 9, 0)).toEqual([128, 128, 128, 255]);
    expect(pixel(raster, 9, 1)).toEqual([128, 128, 128, 255]);
  });

  it('handles a one-pixel-wide mixed image without dropping pixels', () => {
    const raster = renderHueSpectrum(
      rgb([255, 0, 0], [128, 128, 128]),
      'histogram',
      1,
      2,
    );

    expect(pixel(raster, 0, 0)).toEqual([128, 128, 128, 255]);
    expect(pixel(raster, 0, 1)).toEqual([255, 0, 0, 255]);
  });

  it('nests columns from low to high spectrum position inside to outside', () => {
    const image = rgb(
      ...repeated([255, 0, 0], 50),
      ...repeated([0, 255, 0], 30),
      ...repeated([0, 0, 255], 20),
    );
    const raster = renderHueSpectrum(image, 'nested_spectrum', 10, 10);

    expect(pixel(raster, 4, 4)).toEqual([255, 0, 0, 255]);
    expect(pixel(raster, 0, 0)).toEqual([0, 255, 0, 255]);
    expect(pixel(raster, 9, 9)).toEqual([0, 0, 255, 255]);
  });

  it('nests the largest columns outside for count order', () => {
    const image = rgb(
      ...repeated([255, 0, 0], 50),
      ...repeated([0, 255, 0], 30),
      ...repeated([0, 0, 255], 20),
    );
    const raster = renderHueSpectrum(image, 'nested_count', 10, 10);

    expect(pixel(raster, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(raster, 1, 1)).toEqual([0, 255, 0, 255]);
    expect(pixel(raster, 4, 4)).toEqual([0, 0, 255, 255]);
  });

  it('renders circular frames from low spectrum values inside to high outside', () => {
    const image = rgb(
      ...repeated([255, 0, 0], 50),
      ...repeated([0, 255, 0], 30),
      ...repeated([0, 0, 255], 20),
    );
    const raster = renderHueSpectrum(image, 'circular', 10, 10);

    expect(pixel(raster, 4, 4)).toEqual([255, 0, 0, 255]);
    expect(pixel(raster, 0, 5)).toEqual([0, 0, 255, 255]);
    expect(pixel(raster, 0, 0)).toEqual([255, 255, 255, 255]);
  });

  it('renders distinct swirl bands with every spectrum color', () => {
    const image = rgb(
      ...repeated([255, 0, 0], 50),
      ...repeated([0, 255, 0], 30),
      ...repeated([0, 0, 255], 20),
    );
    const swirl = renderHueSpectrum(image, 'swirl', 10, 10);
    const circular = renderHueSpectrum(image, 'circular', 10, 10);
    const colors = new Set<string>();
    for (let offset = 0; offset < swirl.data.length; offset += 4) {
      const color = Array.from(swirl.data.slice(offset, offset + 3)).join(',');
      if (color !== '255,255,255') colors.add(color);
    }

    expect(colors).toEqual(new Set(['255,0,0', '0,255,0', '0,0,255']));
    expect(pixel(swirl, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(swirl.data).not.toEqual(circular.data);
  });

  it('keeps nested spectrum areas proportional without outer-frame distortion', () => {
    const colors: Color[] = [
      [255, 0, 0],
      [255, 255, 0],
      [0, 255, 0],
      [0, 255, 255],
      [0, 0, 255],
      [255, 0, 255],
    ];
    const counts = [30, 10, 20, 15, 25, 5];
    const image = rgb(...colors.flatMap((color, index) => repeated(color, counts[index])));
    const raster = renderHueSpectrum(image, 'nested_spectrum', 20, 20);
    const areas = colors.map((color) => {
      let area = 0;
      for (let y = 0; y < raster.height; y++) {
        for (let x = 0; x < raster.width; x++) {
          if (pixel(raster, x, y).slice(0, 3).every((channel, i) => channel === color[i])) {
            area++;
          }
        }
      }
      return area;
    });
    const total = counts.reduce((sum, count) => sum + count, 0);
    const errors = areas.map((area, index) =>
      Math.abs(area - (counts[index] * 400) / total),
    );

    for (const error of errors) expect(error).toBeLessThanOrEqual(20);
    expect(errors.reduce((sum, error) => sum + error, 0)).toBeLessThanOrEqual(70);
  });

  it('places full-height stripes left to right along the spectrum', () => {
    const image = rgb(
      ...repeated([255, 0, 0], 20),
      ...repeated([0, 255, 0], 30),
      ...repeated([0, 0, 255], 50),
    );
    const raster = renderHueSpectrum(image, 'left_to_right_spectrum', 10, 2);
    const red = [255, 0, 0, 255];
    const green = [0, 255, 0, 255];
    const blue = [0, 0, 255, 255];

    for (let y = 0; y < 2; y++) {
      const row = Array.from({ length: 10 }, (_, x) => pixel(raster, x, y));
      expect(row).toEqual([red, red, green, green, green, blue, blue, blue, blue, blue]);
    }
  });

  it('places full-height stripes left to right from largest to smallest count', () => {
    const image = rgb(
      ...repeated([255, 0, 0], 20),
      ...repeated([0, 255, 0], 30),
      ...repeated([0, 0, 255], 50),
    );
    const raster = renderHueSpectrum(image, 'left_to_right_count', 10, 2);
    const red = [255, 0, 0, 255];
    const green = [0, 255, 0, 255];
    const blue = [0, 0, 255, 255];

    for (let y = 0; y < 2; y++) {
      const row = Array.from({ length: 10 }, (_, x) => pixel(raster, x, y));
      expect(row).toEqual([blue, blue, blue, blue, blue, green, green, green, red, red]);
    }
  });

  it('retains original source colors in nested frames and stripes', () => {
    for (const shape of [
      'nested_count',
      'circular',
      'swirl',
      'left_to_right_spectrum',
      'left_to_right_count',
    ] as const) {
      const raster = renderHueSpectrum(rgb([120, 0, 0], [255, 0, 0]), shape, 2, 2);
      const colors = new Set<string>();
      for (let offset = 0; offset < raster.data.length; offset += 4) {
        colors.add(Array.from(raster.data.slice(offset, offset + 3)).join(','));
      }

      expect(colors).toEqual(new Set(['120,0,0', '255,0,0']));
    }
  });

  it('reports row-chunk progress and returns white for an empty image', () => {
    const image: RgbImage = {
      width: 2,
      height: 130,
      data: new Uint8Array(2 * 130 * 3).fill(255),
    };
    const calls: Array<[number, number]> = [];
    renderHueSpectrum(image, 'histogram', 2, 4, (done, total) => calls.push([done, total]));
    expect(calls).toEqual([[64, 130], [128, 130], [130, 130]]);

    const emptyImage: RgbImage = { width: 4, height: 0, data: new Uint8Array() };
    for (const shape of SPECTRUM_SHAPES) {
      const empty = renderHueSpectrum(emptyImage, shape, 3, 2);
      for (let offset = 0; offset < empty.data.length; offset += 4) {
        expect(Array.from(empty.data.slice(offset, offset + 4))).toEqual([255, 255, 255, 255]);
      }
    }
  });

  it('validates image, shape, and output dimensions', () => {
    expect(() => renderHueSpectrum(
      { width: 2, height: 2, data: new Uint8Array(4) },
      'histogram',
      2,
      2,
    )).toThrow(/HxWx3/);
    expect(() => renderHueSpectrum(rgb([0, 0, 0]), 'histogram', 0, 2)).toThrow(/positive/);
    expect(() => renderHueSpectrum(
      rgb([0, 0, 0]),
      'nested' as SpectrumShape,
      2,
      2,
    )).toThrow(/shape/);
  });
});
