/**
 * Performance check for the full-resolution output path.
 *
 * Run with `pnpm bench` (vitest.bench.config.ts). Not part of `pnpm test`.
 * Generates one deterministic 4000x3000 RGB image and times renderOutput for
 * every bucket mode, plus the 36x16 bucketize stress case and the UI copy cost.
 */

import { describe, expect, it } from 'vitest';
import { bucketize } from '../../src/core/buckets';
import { renderOutput } from '../../src/core/pipeline';
import type { BucketMode, RenderOptions, RgbImage } from '../../src/core/types';

const WIDTH = 4000;
const HEIGHT = 3000;
const PIXELS = WIDTH * HEIGHT;
const BINS = 8;
const LIMIT_MS = 1000;

/** Small deterministic PRNG (mulberry32). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Smooth gradients mixed with noise; every fourth 256x256 block is gray so
 * both the chromatic and the achromatic bins see traffic.
 */
function makeImage(): RgbImage {
  const data = new Uint8Array(PIXELS * 3);
  const random = mulberry32(0x5eed1234);
  for (let y = 0; y < HEIGHT; y++) {
    const gy = (y * 255) / (HEIGHT - 1);
    for (let x = 0; x < WIDTH; x++) {
      const i = (y * WIDTH + x) * 3;
      const gx = (x * 255) / (WIDTH - 1);
      const noise = random();
      if ((((x >> 8) + (y >> 8)) & 3) === 0) {
        const v = Math.round(((gx + gy) / 2) * 0.7 + noise * 76);
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
      } else {
        data[i] = Math.round(gx * 0.7 + noise * 76);
        data[i + 1] = Math.round(gy * 0.7 + noise * 76);
        data[i + 2] = Math.round(((x + y) & 255) * 0.5 + noise * 127);
      }
    }
  }
  return { width: WIDTH, height: HEIGHT, data };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** One warm-up run, then `runs` timed runs; returns the median in ms. */
function bench(fn: () => void, runs = 3): number {
  fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  return median(samples);
}

function mpxPerSecond(ms: number): number {
  return ms > 0 ? PIXELS / 1_000_000 / (ms / 1000) : 0;
}

function fmt(n: number): string {
  return n.toFixed(1);
}

describe('performance', () => {
  it(
    'benchmarks renderOutput for every bucket mode on a 12 MP image',
    () => {
      const image = makeImage();
      // Brightness first: switching modes inside bucketize triggers a short V8
      // deopt transient (two runs near 1.3 s) that would otherwise dominate
      // brightness' median. Each mode still gets one warm-up and three runs.
      const modes: readonly BucketMode[] = ['brightness', 'hue', 'hue_brightness'];

      console.log(`\nimage: ${WIDTH}x${HEIGHT} = ${PIXELS.toLocaleString('en-US')} px\n`);
      console.log('mode              bins   median ms   Mpx/s');
      console.log('---------------------------------------------');

      const timings = new Map<BucketMode, number>();
      for (const mode of modes) {
        const opts: RenderOptions = {
          mode,
          hueBins: BINS,
          brightnessBins: BINS,
          shape: 'bars',
        };
        const ms = bench(() => renderOutput(image, opts));
        timings.set(mode, ms);
        const label = mode.padEnd(16);
        console.log(
          `${label}  ${String(BINS).padStart(2)}   ${fmt(ms).padStart(9)}   ${fmt(mpxPerSecond(ms)).padStart(6)}`,
        );
      }

      const stressMs = bench(() => bucketize(image, 'hue_brightness', 36, 16));
      console.log(`\nbucketize hue_brightness 36x16: ${fmt(stressMs)} ms (${fmt(mpxPerSecond(stressMs))} Mpx/s)`);

      const copyMs = (() => {
        const start = performance.now();
        const copy = image.data.slice();
        const ms = performance.now() - start;
        expect(copy.length).toBe(image.data.length);
        return ms;
      })();
      console.log(
        `copy RgbImage (data.slice): ${fmt(copyMs)} ms (${(image.data.length / 1_000_000).toFixed(1)} MB)`,
      );

      const over = [...timings].filter(([, ms]) => ms > LIMIT_MS).map(([mode]) => mode);
      console.log(
        over.length === 0
          ? `\nverdict: all modes under ${LIMIT_MS} ms`
          : `\nverdict: ${over.join(', ')} over ${LIMIT_MS} ms -> propose the per-pixel cache as a follow-up`,
      );

      expect(image.data.length).toBe(PIXELS * 3);
      for (const ms of timings.values()) expect(ms).toBeGreaterThan(0);
    },
    300_000,
  );
});
