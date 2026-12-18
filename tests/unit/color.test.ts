import { describe, expect, it } from 'vitest';

import { luminance, rgbToHsv } from '../../src/core/color';

describe('rgbToHsv', () => {
  it('converts pure red', () => {
    expect(rgbToHsv(1, 0, 0)).toEqual({ h: 0, s: 1, v: 1 });
  });

  it('converts pure green', () => {
    expect(rgbToHsv(0, 1, 0)).toEqual({ h: 120, s: 1, v: 1 });
  });

  it('converts pure blue', () => {
    expect(rgbToHsv(0, 0, 1)).toEqual({ h: 240, s: 1, v: 1 });
  });

  it('converts gray to zero saturation', () => {
    expect(rgbToHsv(0.5, 0.5, 0.5)).toEqual({ h: 0, s: 0, v: 0.5 });
  });

  it('converts white', () => {
    expect(rgbToHsv(1, 1, 1)).toEqual({ h: 0, s: 0, v: 1 });
  });

  it('converts black', () => {
    expect(rgbToHsv(0, 0, 0)).toEqual({ h: 0, s: 0, v: 0 });
  });

  it('wraps a negative hue sector with mod', () => {
    // r is max and g < b, so (g - b) / delta is negative. mod 6
    // wraps it to 5, giving 300 degrees (magenta), not -60.
    expect(rgbToHsv(1, 0, 1).h).toBe(300);
    expect(rgbToHsv(0.5, 0, 0.5).h).toBe(300);
    expect(rgbToHsv(1, 0.25, 0.75).h).toBeGreaterThanOrEqual(0);
    expect(rgbToHsv(1, 0.25, 0.75).h).toBeLessThan(360);
  });

  it('keeps hue in [0, 360) for every max channel', () => {
    for (const rgb of [
      [1, 0.2, 0.4],
      [0.2, 1, 0.4],
      [0.2, 0.4, 1],
      [1, 0.4, 0.2],
    ] as const) {
      const { h } = rgbToHsv(rgb[0], rgb[1], rgb[2]);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(360);
    }
  });
});

describe('luminance', () => {
  it('is 1 for white', () => {
    expect(luminance(1, 1, 1)).toBe(1);
  });

  it('is 0 for black', () => {
    expect(luminance(0, 0, 0)).toBe(0);
  });

  it('uses Rec.709 coefficients', () => {
    expect(luminance(1, 0, 0)).toBe(0.2126);
    expect(luminance(0, 1, 0)).toBe(0.7152);
    expect(luminance(0, 0, 1)).toBe(0.0722);
  });

  it('weights green most heavily', () => {
    expect(luminance(0, 1, 0)).toBeGreaterThan(luminance(1, 0, 0));
    expect(luminance(1, 0, 0)).toBeGreaterThan(luminance(0, 0, 1));
  });
});
