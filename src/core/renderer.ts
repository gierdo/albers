import { roundHalfEven } from './num';
import { createRaster, fillRectInclusive } from './raster';
import type { Color, Item, Raster, Shape } from './types';

export const SHAPES: readonly Shape[] = ['bars', 'squares', 'lines', 'rectangle', 'nested', 'mondrian'];

/**
 * Split `size` pixels across `counts` proportionally, summing exactly.
 *
 * Largest-remainder method: floor every exact share, then hand the leftover
 * pixels to the largest fractional parts (ties broken by index).
 */
export function proportionalAllocation(
  counts: readonly number[],
  size: number,
): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= 0) return counts.map(() => 0);

  const exact = counts.map((count) => (count * size) / total);
  const allocations = exact.map((value) => Math.trunc(value));
  const used = allocations.reduce((sum, value) => sum + value, 0);
  const remainder = size - used;
  const byFraction = exact
    .map((_, index) => index)
    .sort((a, b) => {
      const fractionA = exact[a] - allocations[a];
      const fractionB = exact[b] - allocations[b];
      if (fractionA !== fractionB) return fractionB - fractionA;
      return a - b;
    });
  for (let i = 0; i < remainder; i++) allocations[byFraction[i]] += 1;
  return allocations;
}

export function stripeWidths(counts: readonly number[], width: number): number[] {
  return proportionalAllocation(counts, width);
}

/** Compare two number arrays lexicographically. */
function compareScores(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/** Pick the column count that gives the largest square-ish cells. */
function gridColumns(n: number, width: number, height: number): number {
  let bestCols = 1;
  let bestScore: readonly number[] = [-1, 0, 0];
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cellW = width / cols;
    const cellH = height / rows;
    // Maximize the smaller cell dimension, then prefer balanced grids and,
    // on a tie, the wider (left-to-right) layout.
    const score = [Math.min(cellW, cellH), -Math.abs(cols - rows), cols];
    if (compareScores(score, bestScore) > 0) {
      bestScore = score;
      bestCols = cols;
    }
  }
  return bestCols;
}

/** Draw one shape inside an inclusive box (x0, y0, x1, y1). */
function drawShape(
  raster: Raster,
  shape: Shape,
  box: readonly [number, number, number, number],
  color: Color,
  ratio: number,
): void {
  const [x0, y0, x1, y1] = box;
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  if (width < 1 || height < 1) return;

  if (shape === 'squares') {
    let side = Math.max(1, roundHalfEven(Math.min(width, height) * Math.sqrt(ratio)));
    side = Math.min(side, width, height);
    const left = x0 + Math.floor((width - side) / 2);
    const top = y0 + Math.floor((height - side) / 2);
    fillRectInclusive(raster, left, top, left + side - 1, top + side - 1, color);
  } else if (shape === 'bars') {
    const barHeight = Math.max(1, Math.floor((height * 3) / 5));
    let length = Math.max(1, roundHalfEven(width * ratio));
    length = Math.min(length, width);
    const left = x0 + Math.floor((width - length) / 2);
    const top = y0 + Math.floor((height - barHeight) / 2);
    fillRectInclusive(raster, left, top, left + length - 1, top + barHeight - 1, color);
  } else {
    const thickness = Math.max(1, Math.min(3, Math.floor(height / 4)));
    let length = Math.max(1, roundHalfEven(width * ratio));
    length = Math.min(length, width);
    const left = x0 + Math.floor((width - length) / 2);
    const top = y0 + Math.floor((height - thickness) / 2);
    fillRectInclusive(raster, left, top, left + length - 1, top + thickness - 1, color);
  }
}

/**
 * Return centered concentric square sides for groups ordered outer to inner.
 * Visible frame areas approximate scaled counts. Integer sides cannot represent
 * every area exactly; when space permits, every target of at least one pixel
 * keeps a visible frame.
 */
function nestedSides(
  counts: readonly number[],
  width: number,
  height: number,
): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= 0) return counts.map(() => 0);

  const maxSide = Math.min(width, height);
  const scaleSquared = (maxSide * maxSide) / total;
  const targets = counts.map((count) => count * scaleSquared);
  const hasPixelTarget = targets.map((target) => target >= 1);
  let remainingPixelTargets = hasPixelTarget.slice(0, -1).filter(Boolean).length;
  const canKeepFramesVisible = remainingPixelTargets + 1 <= maxSide;
  const sides: number[] = new Array(counts.length);

  // Pick the integer growth that gives the closest visible frame area.
  // Reserve one side step per outer pixel-targeted group so rounding
  // cannot collapse those frames when the canvas has enough room.
  for (let i = counts.length - 1; i >= 0; i--) {
    const innerSide = i === counts.length - 1 ? 0 : sides[i + 1];
    const target = targets[i];
    const idealGrowth = Math.sqrt(innerSide * innerSide + target) - innerSide;
    const lowerGrowth = Math.max(0, Math.floor(idealGrowth));
    const upperGrowth = lowerGrowth + 1;
    const lowerError = Math.abs(
      2 * innerSide * lowerGrowth + lowerGrowth * lowerGrowth - target,
    );
    const upperError = Math.abs(
      2 * innerSide * upperGrowth + upperGrowth * upperGrowth - target,
    );
    const growth = upperError < lowerError ? upperGrowth : lowerGrowth;
    const desiredSide = innerSide + growth;

    if (canKeepFramesVisible) {
      const minSide = Math.max(1, innerSide + (hasPixelTarget[i] ? 1 : 0));
      const maxAllowedSide = maxSide - remainingPixelTargets;
      sides[i] = Math.min(maxAllowedSide, Math.max(minSide, desiredSide));
    } else {
      sides[i] = Math.max(innerSide, 1, Math.min(maxSide, desiredSide));
    }
    if (i > 0 && hasPixelTarget[i - 1]) remainingPixelTargets--;
  }
  return sides;
}

function renderNested(
  raster: Raster,
  ordered: readonly [Color, number][],
  width: number,
  height: number,
): void {
  const sides = nestedSides(ordered.map(([, count]) => count), width, height);
  for (let i = 0; i < ordered.length; i++) {
    const [color] = ordered[i];
    const side = sides[i];
    const left = Math.floor((width - side) / 2);
    const top = Math.floor((height - side) / 2);
    fillRectInclusive(raster, left, top, left + side - 1, top + side - 1, color);
  }
}

function mondrianRandom(
  ordered: readonly [Color, number][],
  width: number,
  height: number,
): () => number {
  let seed = (
    Math.imul(width, 73856093) ^
    Math.imul(height, 19349663) ^
    0x9e3779b9
  ) >>> 0;
  for (const [color, count] of ordered) {
    for (const channel of color) seed = Math.imul(seed ^ channel, 16777619);
    seed = Math.imul(seed ^ count, 16777619);
  }

  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Check whether full-width strip rectangles can exactly fill one strip. */
function stripFits(
  thickness: number,
  length: number,
  remaining: readonly number[],
  start: number,
): boolean {
  let index = start;
  let offset = 0;
  while (offset < length) {
    while (index < remaining.length && remaining[index] === 0) index++;
    if (index === remaining.length) return false;

    const available = (length - offset) * thickness;
    const count = remaining[index];
    if (count >= available) return true;
    if (count % thickness !== 0) return false;
    offset += count / thickness;
    index++;
  }
  return true;
}

/** Tile the canvas with deterministic pseudo-random rectangles of exact areas. */
function renderMondrian(
  raster: Raster,
  ordered: readonly [Color, number][],
  width: number,
  height: number,
): void {
  const colors = ordered.map(([color]) => color);
  const remaining = proportionalAllocation(
    ordered.map(([, count]) => count),
    width * height,
  );
  const random = mondrianRandom(ordered, width, height);

  for (let i = colors.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [colors[i], colors[j]] = [colors[j], colors[i]];
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }

  const transpose = random() < 0.5;
  const span = transpose ? height : width;
  const length = transpose ? width : height;
  let stripStart = 0;
  let itemIndex = 0;

  while (stripStart < span) {
    while (itemIndex < remaining.length && remaining[itemIndex] === 0) itemIndex++;
    if (itemIndex === remaining.length) return;

    const maxThickness = span - stripStart;
    let thickness = 1;
    for (let attempt = 0; attempt < 12; attempt++) {
      const candidate = 1 + Math.floor(random() * maxThickness);
      if (stripFits(candidate, length, remaining, itemIndex)) {
        thickness = candidate;
        break;
      }
    }

    let offset = 0;
    while (offset < length) {
      while (itemIndex < remaining.length && remaining[itemIndex] === 0) itemIndex++;
      if (itemIndex === remaining.length) {
        throw new Error('mondrian layout exhausted buckets before filling the canvas');
      }

      const available = (length - offset) * thickness;
      const count = remaining[itemIndex];
      const fillsStrip = count >= available;
      const rectLength = fillsStrip ? length - offset : count / thickness;
      const color = colors[itemIndex];
      if (transpose) {
        fillRectInclusive(
          raster,
          offset,
          stripStart,
          offset + rectLength - 1,
          stripStart + thickness - 1,
          color,
        );
      } else {
        fillRectInclusive(
          raster,
          stripStart,
          offset,
          stripStart + thickness - 1,
          offset + rectLength - 1,
          color,
        );
      }

      if (fillsStrip) {
        remaining[itemIndex] -= available;
        offset = length;
      } else {
        remaining[itemIndex] = 0;
        offset += rectLength;
        itemIndex++;
      }
    }
    stripStart += thickness;
  }
}

/**
 * Render aggregated buckets as a white RGBA raster.
 *
 * `rectangle` draws full-height vertical stripes whose widths are proportional
 * to the bucket counts and sum to `width`. `nested` draws concentric centered
 * squares where each bucket's visible area approximates its scaled count.
 * `mondrian` tiles the canvas with deterministic pseudo-random rectangles whose
 * areas exactly match largest-remainder allocations. Every other shape occupies
 * one grid cell, sized by the bucket's count relative to the largest bucket.
 */
export function render(
  items: readonly Item[],
  shape: Shape,
  width: number,
  height: number,
): Raster {
  if (!SHAPES.includes(shape)) {
    throw new Error(`shape must be one of ${SHAPES.join(', ')}, got ${String(shape)}`);
  }
  if (width <= 0 || height <= 0) {
    throw new Error(`width and height must be positive, got ${width}x${height}`);
  }

  const raster = createRaster(width, height);
  const ordered = items
    .map(([color, count]): [Color, number] => [
      [Math.trunc(color[0]), Math.trunc(color[1]), Math.trunc(color[2])],
      count,
    ])
    .sort((a, b) => {
      if (a[1] !== b[1]) return b[1] - a[1];
      for (let i = 0; i < 3; i++) {
        if (a[0][i] !== b[0][i]) return a[0][i] - b[0][i];
      }
      return 0;
    });
  if (ordered.length === 0) return raster;

  if (shape === 'mondrian') {
    renderMondrian(raster, ordered, width, height);
    return raster;
  }

  if (shape === 'rectangle') {
    const widths = stripeWidths(
      ordered.map(([, count]) => count),
      width,
    );
    let x = 0;
    for (let i = 0; i < ordered.length; i++) {
      const stripeWidth = widths[i];
      if (stripeWidth > 0) {
        fillRectInclusive(raster, x, 0, x + stripeWidth - 1, height - 1, ordered[i][0]);
      }
      x += stripeWidth;
    }
    return raster;
  }

  if (shape === 'nested') {
    renderNested(raster, ordered, width, height);
    return raster;
  }

  let maxCount = 0;
  for (const [, count] of ordered) {
    if (count > maxCount) maxCount = count;
  }
  const cols = gridColumns(ordered.length, width, height);
  const rows = Math.ceil(ordered.length / cols);

  for (let index = 0; index < ordered.length; index++) {
    const [color, count] = ordered[index];
    const col = index % cols;
    const row = Math.floor(index / cols);

    const x0 = Math.floor((col * width) / cols);
    const x1 = Math.floor(((col + 1) * width) / cols) - 1;
    const y0 = Math.floor((row * height) / rows);
    const y1 = Math.floor(((row + 1) * height) / rows) - 1;

    const pad = x1 - x0 > 1 && y1 - y0 > 1 ? 1 : 0;
    const box: [number, number, number, number] = [x0 + pad, y0 + pad, x1 - pad, y1 - pad];
    const ratio = maxCount > 0 ? count / maxCount : 0;
    drawShape(raster, shape, box, color, ratio);
  }

  return raster;
}
