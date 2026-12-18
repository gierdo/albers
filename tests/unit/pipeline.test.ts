import { describe, expect, it } from 'vitest';

import { aggregate, bucketize } from '../../src/core/buckets';
import { renderOutput, renderPreview, renderPreviewResult } from '../../src/core/pipeline';
import { render } from '../../src/core/renderer';
import { renderHueSpectrum } from '../../src/core/spectrum';
import type { Color, RenderOptions, RgbImage } from '../../src/core/types';

const OPTIONS = {
  mode: 'hue_brightness',
  hueBins: 4,
  brightnessBins: 2,
  shape: 'squares',
} satisfies RenderOptions;

/** Deterministic RGB image with a few gray pixels so the achromatic bin is hit. */
function makeImage(width: number, height: number): RgbImage {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const gray = (x + y) % 5 === 0;
      const color: Color = gray
        ? [(x * 17) % 256, (x * 17) % 256, (x * 17) % 256]
        : [(x * 40 + y * 7) % 256, (y * 31 + x * 3) % 256, (x * 11 + y * 23) % 256];
      data.set(color, i);
    }
  }
  return { width, height, data };
}

describe('renderPreview', () => {
  it('equals render(aggregate(bucketize(...))) for a synthetic image', () => {
    const image = makeImage(6, 5);
    const actual = renderPreview(image, OPTIONS, 10, 7);

    const expected = render(
      aggregate(
        bucketize(
          image,
          OPTIONS.mode,
          OPTIONS.hueBins,
          OPTIONS.brightnessBins,
        ),
      ),
      OPTIONS.shape,
      10,
      7,
    );

    expect(actual).toEqual(expected);
  });

  it('returns the aggregated bucket items with the raster', () => {
    const image = makeImage(6, 5);
    const result = renderPreviewResult(image, OPTIONS, 10, 7);

    expect(result.raster).toEqual(renderPreview(image, OPTIONS, 10, 7));
    expect(result.items).toEqual(aggregate(bucketize(
      image,
      OPTIONS.mode,
      OPTIONS.hueBins,
      OPTIONS.brightnessBins,
    )));
    expect(result.items.reduce((sum, [, count]) => sum + count, 0)).toBe(30);
  });

  it('uses continuous hue collection without buckets or bins', () => {
    const image = makeImage(6, 5);
    const options: RenderOptions = {
      ...OPTIONS,
      mode: 'hue_spectrum',
      hueBins: 1,
      brightnessBins: 1,
      shape: 'histogram',
    };
    const result = renderPreviewResult(image, options, 10, 7);

    expect(result.items).toEqual([]);
    expect(result.raster).toEqual(renderHueSpectrum(image, 'histogram', 10, 7));
    const other = renderPreviewResult(image, {
      ...options,
      hueBins: 36,
      brightnessBins: 16,
    }, 10, 7);
    expect(other.raster).toEqual(result.raster);
    const nested = renderPreviewResult(image, {
      ...options,
      shape: 'nested_count',
    }, 10, 7);
    expect(nested.raster).toEqual(renderHueSpectrum(image, 'nested_count', 10, 7));
    const output = renderOutput(image, options);
    expect(output.width).toBe(image.width);
    expect(output.height).toBe(image.height);
  });

  it('reports monotonically increasing progress with total = input height', () => {
    const image = makeImage(5, 130);
    const calls: Array<[number, number]> = [];

    renderPreview(image, OPTIONS, 8, 8, (done, total) => {
      calls.push([done, total]);
    });

    expect(calls.length).toBeGreaterThan(1);
    for (const [, total] of calls) expect(total).toBe(image.height);
    for (let i = 1; i < calls.length; i++) {
      expect(calls[i][0]).toBeGreaterThan(calls[i - 1][0]);
    }
    expect(calls.at(-1)?.[0]).toBe(image.height);
  });
});

describe('renderOutput', () => {
  it('renders at the input dimensions', () => {
    const image = makeImage(9, 4);
    const raster = renderOutput(image, OPTIONS);

    expect(raster.width).toBe(image.width);
    expect(raster.height).toBe(image.height);
    expect(raster.data.length).toBe(image.width * image.height * 4);
  });
});
