export type BucketMode = 'hue' | 'brightness' | 'hue_brightness';
export type Mode = BucketMode | 'hue_spectrum';
export type Shape = 'bars' | 'squares' | 'lines' | 'rectangle' | 'nested' | 'mondrian';
export type SpectrumShape =
  | 'histogram'
  | 'nested_spectrum'
  | 'nested_count'
  | 'circular'
  | 'swirl'
  | 'left_to_right_spectrum'
  | 'left_to_right_count';
export type Color = readonly [number, number, number]; // 0..255 integers
export type Item = readonly [Color, number]; // [color, count]
export type ProgressFn = (done: number, total: number) => void;

/** Packed RGB key: (r << 16) | (g << 8) | b. */
export type PackedColor = number;
export type Buckets = Map<PackedColor, number>;

/** RGB8 pixels, row-major, length = width * height * 3. */
export interface RgbImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** RGBA raster used by the renderer, length = width * height * 4. */
export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface RenderResult {
  raster: Raster;
  /** Bucket items, empty for the continuous hue-spectrum mode. */
  items: Item[];
}

export type RenderOptions = {
  hueBins: number;
  brightnessBins: number;
} & (
  | { mode: BucketMode; shape: Shape }
  | { mode: 'hue_spectrum'; shape: SpectrumShape }
);

export function packColor(c: Color): PackedColor {
  return (c[0] << 16) | (c[1] << 8) | c[2];
}

export function unpackColor(k: PackedColor): Color {
  return [(k >> 16) & 0xff, (k >> 8) & 0xff, k & 0xff];
}
