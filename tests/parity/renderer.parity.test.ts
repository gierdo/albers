import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { render, SHAPES } from '../../src/core/renderer';
import type { Item, Shape } from '../../src/core/types';

interface ManifestFile {
  path: string;
  bytes: number;
  sha256: string;
}

interface Manifest {
  preview_bins: number;
  input_size: { width: number; height: number };
  files: ManifestFile[];
}

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));
const MANIFEST = JSON.parse(readFileSync(`${FIXTURES}manifest.json`, 'utf8')) as Manifest;
const PREVIEW = /^(.+)\.(hue|brightness|hue_brightness)\.(\d+)\.(bars|squares|lines|rectangle)\.png$/;

interface Preview {
  path: string;
  bucketsPath: string;
  shape: Shape;
}

const previews: Preview[] = MANIFEST.files
  .filter((file) => PREVIEW.test(file.path))
  .map((file) => {
    const match = PREVIEW.exec(file.path);
    if (match === null) throw new Error(`bad preview name ${file.path}`);
    const [, input, mode, bins, shape] = match;
    return {
      path: file.path,
      bucketsPath: `${input}.${mode}.${bins}.buckets.json`,
      shape: shape as Shape,
    };
  });

function loadItems(path: string): Item[] {
  const raw = JSON.parse(readFileSync(`${FIXTURES}${path}`, 'utf8')) as number[][];
  return raw.map((entry): Item => [[entry[0], entry[1], entry[2]], entry[3]]);
}

describe('renderer parity', () => {
  it('covers every preview PNG in the manifest', () => {
    expect(previews).toHaveLength(96);
    for (const preview of previews) {
      expect(preview.path).toMatch(PREVIEW);
      expect(preview.bucketsPath).not.toBe('');
    }
  });

  it('matches the decoded PNG for every preview, pixel for pixel', () => {
    expect(MANIFEST.preview_bins).toBe(8);
    let matched = 0;
    const failures: string[] = [];

    for (const preview of previews) {
      const items = loadItems(preview.bucketsPath);
      const raster = render(
        items,
        preview.shape,
        MANIFEST.input_size.width,
        MANIFEST.input_size.height,
      );
      const expected = PNG.sync.read(readFileSync(`${FIXTURES}${preview.path}`));

      if (
        raster.width !== expected.width ||
        raster.height !== expected.height
      ) {
        failures.push(
          `${preview.path}: size ${raster.width}x${raster.height} != ${expected.width}x${expected.height}`,
        );
        continue;
      }

      let mismatches = 0;
      for (let offset = 0; offset < expected.data.length; offset += 4) {
        if (
          raster.data[offset] !== expected.data[offset] ||
          raster.data[offset + 1] !== expected.data[offset + 1] ||
          raster.data[offset + 2] !== expected.data[offset + 2]
        ) {
          mismatches++;
        }
      }
      if (mismatches === 0) matched++;
      else failures.push(`${preview.path}: ${mismatches} pixel mismatches`);
    }

    expect(failures).toEqual([]);
    expect(matched).toBe(previews.length);
  });

  it('exposes the six documented shapes', () => {
    expect(SHAPES).toEqual(['bars', 'squares', 'lines', 'rectangle', 'nested', 'mondrian']);
  });
});
