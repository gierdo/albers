import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';

import { bucketize } from '../../src/core/buckets';
import { PNG } from 'pngjs';
import sharp from 'sharp';

import { decodeBmp } from '../../src/io/bmp';
import { packColor, type BucketMode, type RgbImage } from '../../src/core/types';

const FIXTURES = new URL('../fixtures/', import.meta.url);

/**
 * JPEG decoding is lossy, so JPEG-backed fixtures are compared with a
 * tolerance instead of exact equality: the total counts must equal W*H, and
 * the sum of absolute per-bucket count differences divided by W*H must be at
 * most 2%. The decoder used here is libjpeg-based, so the measured
 * difference is expected to be small.
 */
const JPEG_BUCKET_TOLERANCE = 0.02;

type BucketRow = [number, number, number, number];

interface Case {
  name: string;
  mode: BucketMode;
  hueBins: number;
  brightnessBins: number;
  inputFile: string;
  expected: Map<number, number>;
  /** BMP/PNG inputs must match exactly; JPEG inputs use a tolerance. */
  exact: boolean;
}

function readFixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(name, FIXTURES)));
}

function loadJson(name: string): BucketRow[] {
  return JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8')) as BucketRow[];
}

/**
 * Decode a fixture input to RGB8. BMP uses the project decoder, PNG uses
 * pngjs and JPEG uses sharp (libjpeg), with alpha dropped.
 */
async function decodeInput(file: string): Promise<RgbImage> {
  const bytes = readFixture(file);
  if (file.endsWith('.bmp')) return decodeBmp(bytes);
  if (file.endsWith('.jpg') || file.endsWith('.jpeg')) {
    const { data, info } = await sharp(bytes)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) throw new Error(`unexpected JPEG channels: ${info.channels}`);
    return { width: info.width, height: info.height, data: new Uint8Array(data) };
  }
  const png = PNG.sync.read(Buffer.from(bytes));
  const data = new Uint8Array(png.width * png.height * 3);
  for (let i = 0, j = 0; i < png.data.length; i += 4, j += 3) {
    data[j] = png.data[i];
    data[j + 1] = png.data[i + 1];
    data[j + 2] = png.data[i + 2];
  }
  return { width: png.width, height: png.height, data };
}

function buildCases(): Case[] {
  const files = readdirSync(FIXTURES) as string[];
  const cases: Case[] = [];

  for (const file of files.sort()) {
    const match = /^(.+)\.(hue_brightness|hue|brightness)\.(\d+)\.buckets\.json$/.exec(file);
    if (match === null) continue;
    const [, base, modeName, binsText] = match;
    const inputFile = [`${base}.bmp`, `${base}.png`, `${base}.jpg`, `${base}.jpeg`].find(
      (candidate) => files.includes(candidate),
    );
    if (inputFile === undefined) continue;

    const mode = modeName as BucketMode;
    const bins = Number(binsText);
    const hueBins = mode === 'brightness' ? 8 : bins;
    const brightnessBins = mode === 'hue' ? 8 : bins;
    const rows = loadJson(file);

    cases.push({
      name: file,
      mode,
      hueBins,
      brightnessBins,
      inputFile,
      expected: new Map(rows.map(([r, g, b, count]) => [packColor([r, g, b]), count])),
      exact: !inputFile.endsWith('.jpg') && !inputFile.endsWith('.jpeg'),
    });
  }

  return cases;
}

const cases = buildCases();

describe('bucket parity fixtures', () => {
  for (const testCase of cases) {
    it(testCase.name, async () => {
      const image = await decodeInput(testCase.inputFile);
      const actual = bucketize(
        image,
        testCase.mode,
        testCase.hueBins,
        testCase.brightnessBins,
      );

      if (testCase.exact) {
        expect(actual).toEqual(testCase.expected);
        return;
      }

      const total = image.width * image.height;
      const sum = (counts: Iterable<number>): number => {
        let result = 0;
        for (const count of counts) result += count;
        return result;
      };
      expect(sum(actual.values())).toBe(total);
      expect(sum(testCase.expected.values())).toBe(total);

      const keys = new Set([...actual.keys(), ...testCase.expected.keys()]);
      let difference = 0;
      for (const key of keys) {
        difference += Math.abs((actual.get(key) ?? 0) - (testCase.expected.get(key) ?? 0));
      }
      expect(difference / total).toBeLessThanOrEqual(JPEG_BUCKET_TOLERANCE);
    });
  }

  it('covers every bucket fixture backed by a BMP, PNG or JPEG input', () => {
    expect(cases.filter((testCase) => testCase.exact)).toHaveLength(63);
    expect(cases.filter((testCase) => !testCase.exact)).toHaveLength(9);
    expect(cases).toHaveLength(72);
  });
});
