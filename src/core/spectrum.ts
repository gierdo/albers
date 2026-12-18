import { ACHROMATIC_SATURATION } from './buckets';
import { luminance, rgbToHsv } from './color';
import { roundHalfEven } from './num';
import { createRaster } from './raster';
import { stripeWidths } from './renderer';
import type { ProgressFn, Raster, RgbImage, SpectrumShape } from './types';

const CHUNK_ROWS = 64;
const ACHROMATIC_STRIP_SHARE = 0.1;
const SPIRAL_TURNS = 3;
export const SPECTRUM_SHAPES: readonly SpectrumShape[] = [
  'histogram',
  'nested_spectrum',
  'nested_count',
  'circular',
  'swirl',
  'left_to_right_spectrum',
  'left_to_right_count',
];

interface Column {
  pixels: Uint32Array;
  length: number;
}

interface SpectrumLayout {
  hueWidth: number;
  grayWidth: number;
}

function createColumn(): Column {
  return { pixels: new Uint32Array(4), length: 0 };
}

function pushPixel(columns: Map<number, Column>, x: number, packed: number): void {
  let column = columns.get(x);
  if (column === undefined) {
    column = createColumn();
    columns.set(x, column);
  }
  if (column.length === column.pixels.length) {
    const expanded = new Uint32Array(column.pixels.length * 2);
    expanded.set(column.pixels);
    column.pixels = expanded;
  }
  column.pixels[column.length] = packed;
  column.length++;
}

function clip01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

function packPixel(data: Uint8Array, offset: number): number {
  return (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2];
}

function writePixel(raster: Raster, x: number, y: number, packed: number): void {
  const offset = (y * raster.width + x) * 4;
  raster.data[offset] = (packed >> 16) & 0xff;
  raster.data[offset + 1] = (packed >> 8) & 0xff;
  raster.data[offset + 2] = packed & 0xff;
  raster.data[offset + 3] = 255;
}

function validateImage(image: RgbImage): void {
  const { width, height, data } = image;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 0 ||
    height < 0 ||
    data.length !== width * height * 3
  ) {
    throw new Error(
      `expected an HxWx3 RGB image, got ${String(data.length)} bytes for ${String(width)}x${String(height)}`,
    );
  }
}

function spectrumLayout(
  width: number,
  hasChromatic: boolean,
  hasAchromatic: boolean,
): SpectrumLayout {
  if (!hasAchromatic) return { hueWidth: width, grayWidth: 0 };
  if (!hasChromatic) return { hueWidth: 0, grayWidth: width };
  // A one-pixel-wide output cannot show both regions separately.
  if (width === 1) return { hueWidth: 0, grayWidth: 1 };
  const grayWidth = Math.max(
    1,
    Math.min(width - 1, Math.round(width * ACHROMATIC_STRIP_SHARE)),
  );
  return { hueWidth: width - grayWidth, grayWidth };
}

function drawColumnFrame(
  raster: Raster,
  column: Column,
  side: number,
  innerSide: number,
): void {
  if (side <= innerSide) return;

  const left = Math.floor((raster.width - side) / 2);
  const top = Math.floor((raster.height - side) / 2);
  const innerLeft = Math.floor((raster.width - innerSide) / 2);
  const innerTop = Math.floor((raster.height - innerSide) / 2);
  const frameArea = side * side - innerSide * innerSide;
  let frameIndex = 0;

  for (let y = top; y < top + side; y++) {
    for (let x = left; x < left + side; x++) {
      const insideInner =
        x >= innerLeft && x < innerLeft + innerSide &&
        y >= innerTop && y < innerTop + innerSide;
      if (insideInner) continue;
      const index = Math.min(
        column.length - 1,
        Math.floor((frameIndex * column.length) / frameArea),
      );
      writePixel(raster, x, y, column.pixels[index]);
      frameIndex++;
    }
  }
}

/** Round cumulative count targets without reserving sides for outer frames. */
function proportionalNestedSides(
  counts: readonly number[],
  width: number,
  height: number,
): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= 0) return counts.map(() => 0);

  const maxSide = Math.min(width, height);
  const scaleSquared = (maxSide * maxSide) / total;
  const sides: number[] = new Array(counts.length);
  let cumulative = 0;
  for (let i = counts.length - 1; i >= 0; i--) {
    cumulative += counts[i];
    const idealSide = Math.sqrt(cumulative * scaleSquared);
    sides[i] = Math.max(1, Math.min(maxSide, roundHalfEven(idealSide)));
  }
  return sides;
}

function renderNestedColumns(
  columns: ReadonlyMap<number, Column>,
  shape: 'nested_spectrum' | 'nested_count',
  width: number,
  height: number,
): Raster {
  const raster = createRaster(width, height);
  const ordered = [...columns.entries()]
    .filter(([, column]) => column.length > 0)
    .sort((a, b) => {
      if (shape === 'nested_count' && a[1].length !== b[1].length) {
        return b[1].length - a[1].length;
      }
      return b[0] - a[0];
    });
  // Cumulative rounding avoids letting a small outer column reserve a side
  // step at the expense of a larger inner column. Tiny frames may collapse.
  const sides = proportionalNestedSides(
    ordered.map(([, column]) => column.length),
    width,
    height,
  );

  // Draw outer to inner, filling only each visible frame. Spectrum order runs
  // from low hue/luminance at the center to high values outside. Count order
  // puts the largest column outside and breaks ties by spectrum position.
  for (let i = 0; i < ordered.length; i++) {
    drawColumnFrame(
      raster,
      ordered[i][1],
      sides[i],
      i + 1 < ordered.length ? sides[i + 1] : 0,
    );
  }
  return raster;
}

interface CircleLayout {
  diameters: Uint32Array;
  areas: number[];
}

function orderedSpectrumColumns(
  columns: ReadonlyMap<number, Column>,
  outerFirst: boolean,
): Array<[number, Column]> {
  return [...columns.entries()]
    .filter(([, column]) => column.length > 0)
    .sort((a, b) => outerFirst ? b[0] - a[0] : a[0] - b[0]);
}

/** Rasterize circle membership once and cumulative area for every diameter. */
function circleLayout(width: number, height: number): CircleLayout {
  const maxDiameter = Math.min(width, height);
  const maxRadius = maxDiameter / 2;
  const maxRadiusSquared = maxRadius * maxRadius;
  const centerX = width / 2;
  const centerY = height / 2;
  const diameters = new Uint32Array(width * height);
  const increments = new Uint32Array(maxDiameter + 1);

  for (let y = 0; y < height; y++) {
    const dy = y + 0.5 - centerY;
    for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - centerX;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared > maxRadiusSquared) continue;
      const diameter = Math.min(
        maxDiameter,
        Math.max(1, Math.ceil(2 * Math.sqrt(distanceSquared))),
      );
      const index = y * width + x;
      diameters[index] = diameter;
      increments[diameter]++;
    }
  }

  const areas: number[] = new Array(maxDiameter + 1).fill(0);
  for (let diameter = 1; diameter <= maxDiameter; diameter++) {
    areas[diameter] = areas[diameter - 1] + increments[diameter];
  }
  return { diameters, areas };
}

/** Choose circle diameters whose rasterized cumulative areas match the counts. */
function proportionalCircleDiameters(
  counts: readonly number[],
  areas: readonly number[],
): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  const maxDiameter = areas.length - 1;
  const maxArea = areas[maxDiameter];
  if (total <= 0 || maxArea === 0) return counts.map(() => 0);

  const diameters: number[] = new Array(counts.length);
  let cumulative = 0;
  for (let i = counts.length - 1; i >= 0; i--) {
    cumulative += counts[i];
    const target = (cumulative * maxArea) / total;
    let lower = 0;
    let upper = maxDiameter;
    while (lower < upper) {
      const middle = Math.ceil((lower + upper) / 2);
      if (areas[middle] <= target) lower = middle;
      else upper = middle - 1;
    }

    let diameter = lower;
    if (
      lower < maxDiameter &&
      Math.abs(areas[lower + 1] - target) < Math.abs(areas[lower] - target)
    ) {
      diameter = lower + 1;
    }
    diameters[i] = Math.max(1, diameter);
  }
  return diameters;
}

function renderCircularColumns(
  columns: ReadonlyMap<number, Column>,
  width: number,
  height: number,
): Raster {
  const raster = createRaster(width, height);
  const ordered = orderedSpectrumColumns(columns, true);
  if (ordered.length === 0) return raster;

  const layout = circleLayout(width, height);
  const diameters = proportionalCircleDiameters(
    ordered.map(([, column]) => column.length),
    layout.areas,
  );
  const frameAreas = diameters.map((diameter, index) =>
    layout.areas[diameter] -
    (index + 1 < diameters.length ? layout.areas[diameters[index + 1]] : 0),
  );
  const frameIndices = new Uint32Array(ordered.length);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const diameter = layout.diameters[y * width + x];
      if (diameter === 0) continue;

      // Diameters run outer to inner. The last matching circle owns the pixel,
      // which also gives collapsed frames zero visible area.
      let lower = 0;
      let upper = ordered.length - 1;
      while (lower < upper) {
        const middle = Math.ceil((lower + upper) / 2);
        if (diameter <= diameters[middle]) lower = middle;
        else upper = middle - 1;
      }

      const frameArea = frameAreas[lower];
      if (frameArea <= 0) continue;
      const column = ordered[lower][1];
      const frameIndex = frameIndices[lower];
      const sampleIndex = Math.min(
        column.length - 1,
        Math.floor((frameIndex * column.length) / frameArea),
      );
      writePixel(raster, x, y, column.pixels[sampleIndex]);
      frameIndices[lower]++;
    }
  }
  return raster;
}

function renderSwirlColumns(
  columns: ReadonlyMap<number, Column>,
  width: number,
  height: number,
): Raster {
  const raster = createRaster(width, height);
  const ordered = orderedSpectrumColumns(columns, false);
  if (ordered.length === 0) return raster;

  const total = ordered.reduce((sum, [, column]) => sum + column.length, 0);
  let cumulative = 0;
  const thresholds = ordered.map(([, column]) => {
    cumulative += column.length;
    return cumulative / total;
  });

  const layout = circleLayout(width, height);
  const maxRadius = Math.min(width, height) / 2;
  const centerX = width / 2;
  const centerY = height / 2;
  const outside = 0xffffffff;
  const groups = new Uint32Array(width * height);
  groups.fill(outside);
  const areas = new Uint32Array(ordered.length);

  for (let y = 0; y < height; y++) {
    const dy = y + 0.5 - centerY;
    for (let x = 0; x < width; x++) {
      const pixelIndex = y * width + x;
      if (layout.diameters[pixelIndex] === 0) continue;
      const dx = x + 0.5 - centerX;
      const distanceSquared = dx * dx + dy * dy;
      const radius = Math.sqrt(distanceSquared) / maxRadius;
      const angle = distanceSquared === 0
        ? 0
        : (Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI);
      const position = (radius + angle / SPIRAL_TURNS) / (1 + 1 / SPIRAL_TURNS);

      let lower = 0;
      let upper = ordered.length - 1;
      while (lower < upper) {
        const middle = Math.floor((lower + upper) / 2);
        if (position <= thresholds[middle]) upper = middle;
        else lower = middle + 1;
      }
      groups[pixelIndex] = lower;
      areas[lower]++;
    }
  }

  const groupIndices = new Uint32Array(ordered.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const group = groups[y * width + x];
      if (group === outside) continue;
      const column = ordered[group][1];
      const groupIndex = groupIndices[group];
      const sampleIndex = Math.min(
        column.length - 1,
        Math.floor((groupIndex * column.length) / areas[group]),
      );
      writePixel(raster, x, y, column.pixels[sampleIndex]);
      groupIndices[group]++;
    }
  }
  return raster;
}

function renderLeftToRightColumns(
  columns: ReadonlyMap<number, Column>,
  shape: 'left_to_right_spectrum' | 'left_to_right_count',
  width: number,
  height: number,
): Raster {
  const raster = createRaster(width, height);
  const ordered = [...columns.entries()]
    .filter(([, column]) => column.length > 0)
    .sort((a, b) => {
      if (shape === 'left_to_right_count' && a[1].length !== b[1].length) {
        return b[1].length - a[1].length;
      }
      return a[0] - b[0];
    });
  const widths = stripeWidths(
    ordered.map(([, column]) => column.length),
    width,
  );

  // Spectrum order runs left to right by hue and then luminance. Count order
  // puts the largest column first and breaks ties by spectrum position.
  let left = 0;
  for (let i = 0; i < ordered.length; i++) {
    const column = ordered[i][1];
    const stripeWidth = widths[i];
    const area = stripeWidth * height;
    let stripeIndex = 0;
    for (let y = 0; y < height; y++) {
      for (let x = left; x < left + stripeWidth; x++) {
        const index = Math.min(
          column.length - 1,
          Math.floor((stripeIndex * column.length) / area),
        );
        writePixel(raster, x, y, column.pixels[index]);
        stripeIndex++;
      }
    }
    left += stripeWidth;
  }
  return raster;
}

/**
 * Render continuous hue columns without bucketizing or averaging pixels.
 *
 * Chromatic pixels are assigned to columns by HSV hue. Achromatic pixels use
 * luminance in a separate grayscale strip when both kinds are present. The
 * histogram bottom-aligns columns relative to the fullest column. Nested and
 * left-to-right shapes size visible areas by column count and order them by
 * spectrum or count. Circular and swirl shapes follow spectrum order from the
 * center outward.
 * Original RGB values are retained and sampled evenly whenever a column has
 * more pixels than its output area.
 */
export function renderHueSpectrum(
  image: RgbImage,
  shape: SpectrumShape,
  width: number,
  height: number,
  progress?: ProgressFn,
): Raster {
  validateImage(image);
  if (!SPECTRUM_SHAPES.includes(shape)) {
    throw new Error(`shape must be one of ${SPECTRUM_SHAPES.join(', ')}, got ${String(shape)}`);
  }
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error(`width and height must be positive integers, got ${width}x${height}`);
  }

  const { data } = image;
  let hasChromatic = false;
  let hasAchromatic = false;
  for (let offset = 0; offset < data.length; offset += 3) {
    const hsv = rgbToHsv(data[offset] / 255, data[offset + 1] / 255, data[offset + 2] / 255);
    if (hsv.s < ACHROMATIC_SATURATION) hasAchromatic = true;
    else hasChromatic = true;
    if (hasChromatic && hasAchromatic) break;
  }

  const layout = spectrumLayout(width, hasChromatic, hasAchromatic);
  const columns = new Map<number, Column>();

  for (let start = 0; start < image.height; start += CHUNK_ROWS) {
    const end = Math.min(start + CHUNK_ROWS, image.height);
    for (let y = start; y < end; y++) {
      let offset = y * image.width * 3;
      for (let x = 0; x < image.width; x++, offset += 3) {
        const r = data[offset] / 255;
        const g = data[offset + 1] / 255;
        const b = data[offset + 2] / 255;
        const hsv = rgbToHsv(r, g, b);
        const achromatic = hsv.s < ACHROMATIC_SATURATION;
        // The fallback only matters for a one-pixel-wide mixed image.
        const useGray = achromatic ? layout.grayWidth > 0 : layout.hueWidth === 0;
        const regionWidth = useGray ? layout.grayWidth : layout.hueWidth;
        const position = useGray ? clip01(luminance(r, g, b)) : hsv.h / 360;
        const index = Math.min(
          regionWidth - 1,
          Math.floor(clip01(position) * regionWidth),
        );
        const columnX = (useGray ? layout.hueWidth : 0) + index;
        pushPixel(columns, columnX, packPixel(data, offset));
      }
    }
    if (progress !== undefined) {
      progress(Math.min(start + CHUNK_ROWS, image.height), image.height);
    }
  }

  if (shape === 'circular') {
    return renderCircularColumns(columns, width, height);
  }
  if (shape === 'swirl') {
    return renderSwirlColumns(columns, width, height);
  }
  if (shape === 'nested_spectrum' || shape === 'nested_count') {
    return renderNestedColumns(columns, shape, width, height);
  }
  if (shape === 'left_to_right_spectrum' || shape === 'left_to_right_count') {
    return renderLeftToRightColumns(columns, shape, width, height);
  }

  const raster = createRaster(width, height);
  let maxCount = 0;
  for (const column of columns.values()) {
    if (column.length > maxCount) maxCount = column.length;
  }
  if (maxCount === 0) return raster;

  for (const [x, column] of columns) {
    const columnHeight = Math.max(
      1,
      Math.min(height, Math.round((column.length / maxCount) * height)),
    );
    for (let row = 0; row < columnHeight; row++) {
      const index = Math.min(
        column.length - 1,
        Math.floor((row * column.length) / columnHeight),
      );
      writePixel(raster, x, height - 1 - row, column.pixels[index]);
    }
  }
  return raster;
}
