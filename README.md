# Albers

Albers is an image sorter. It loads one picture, groups its pixels into
color buckets or collects them by continuous hue position, and redraws the
picture as bucket shapes or continuous hue layouts.

This repository holds a fully client-side web app written in TypeScript
(Vite, no backend).

Open the [live Albers app](https://albers.astounding.technology/).

![Albers showing a source photo and a nested hue-sorted result](docs/images/app-overview.png)

## Requirements

- Node.js 22 or newer
- [pnpm](https://pnpm.io/) for dependency management

## Quick start

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts the Vite dev server; open the URL it prints.

Other commands:

```sh
pnpm build         # production build into dist/
pnpm test          # unit and parity tests (Vitest)
pnpm typecheck     # TypeScript type check, no emit
pnpm lint          # ESLint checks
pnpm format:check  # Prettier formatting check
pnpm test:e2e      # Playwright browser smoke test
```

Use `pnpm lint:fix` and `pnpm format` to apply automatic fixes.

`pnpm test:e2e` needs a browser. Install it once with
`pnpm exec playwright install chromium`.

## Using the app

1. **Load an image.** Drag a PNG, JPEG or BMP file onto the drop zone, or click
   **Open Image...**. The source appears on the left, the sorted result on the
   right.

2. **Pick a grouping mode.**
   - _Hue_: buckets by hue, plus two achromatic buckets for gray, black and
     white pixels (split by average luminance).
   - _Brightness_: buckets by luminance only. No hue, no achromatic bucket.
   - _Hue + Brightness_: a grid of hue x brightness cells, plus two achromatic
     buckets (split by average luminance).
   - _Hue Spectrum_: collects individual pixels by continuous hue position in
     the main image, without bucket averaging. Achromatic pixels use a separate
     grayscale strip when space permits.

3. **Adjust the bins.**
   - _Hue bins_ (1-36) split the hue circle into equal slices. The slider is
     disabled in Brightness mode.
   - _Brightness bins_ (1-16) split luminance from 0 to 1. The slider is
     disabled in Hue mode.
   - Both sliders start at 8 and update the preview live.
   - The bin sliders are hidden in Hue Spectrum mode because it is continuous.

4. **Choose a shape.**
   Bucket modes offer:

   - _Bars_, _Squares_, _Lines_: each bucket is one centered shape in a grid.
     Its size scales with the bucket's pixel share.
   - _Rectangles_: full-height vertical stripes side by side, one per bucket,
     left to right by count. Stripe widths are proportional to pixel counts
     and add up to the image width.
   - _Nested_: concentric centered squares, largest first. Each smaller square
     is drawn on top of the larger ones, so every bucket's visible area (the
     un-overlapped frame) approximates its scaled pixel count. When space
     permits, buckets targeting at least one pixel keep a visible frame;
     smaller targets may collapse under integer rounding. The smallest bucket
     appears as a full square at the center.
   - _Mondrian_: a reproducible composition of asymmetric rectangles weighted by
     bucket counts. Every block retains its bucket's RGB color. Heavy black
     dividers overlay the blocks, so visible color areas are approximate. The
     same items and canvas size produce the same layout.

   Hue Spectrum mode offers:

   - _Histogram_: bottom-aligned columns at continuous hue positions, with
     heights normalized to the fullest column.
   - _Nested Spectrum_: concentric frames ordered along the spectrum from the
     center outward. Achromatic columns follow the hue columns by luminance.
   - _Nested Count_: concentric frames sorted by column count, with the largest
     column outside and the smallest at the center. Ties use spectrum order.
   - _Circular_: concentric circular frames in spectrum order, from low hue at
     the center to high hue outside, followed by achromatic luminance. Visible
     frame areas approximate column counts using rasterized circle areas.
   - _Swirl_: three-turn spiral bands in spectrum order from the center outward.
   - _Left-to-Right Spectrum_: full-height vertical stripes in hue order,
     followed by achromatic luminance order.
   - _Left-to-Right Count_: full-height vertical stripes from the largest column
     to the smallest, with spectrum position breaking ties.
     For both nested shapes, visible frame areas approximate column counts. For
     both left-to-right shapes, stripe widths are proportional to column counts
     and add up to the output width. All six shapes retain evenly sampled source
     colors.

5. **Inspect buckets.** The bottom stat bar shows the full hue spectrum,
   including hues with no pixels. Markers show bucket colors at their hue
   positions; Brightness mode uses a full luminance spectrum instead, and
   Hue + Brightness also places markers vertically by luminance. Lines mark
   the bucket bin boundaries, including empty bins. Achromatic colors have a
   separate grayscale strip. Select a marker to see its actual
   RGB color and exact pixel count. The selection persists across re-renders
   while that bucket exists. Hue Spectrum mode shows a continuous-spectrum
   readout instead of bucket markers and boundary lines.

6. **Save.** Pick a format (PNG, JPEG or BMP), then click **Save Preview...**.
   The saved file is rendered at the input image's width and height, whatever
   size the on-screen preview has.

The preview is scaled to fit its panel and keeps its aspect ratio. A progress
bar reports how far the grouping has got.

## Examples

Download [the example source image](docs/images/example-source.jpg), load it with
**Open Image...**, and apply the settings below. All bucket examples use the
default 8 bins. Hue Spectrum hides the bin sliders because it is continuous.

Source artwork: [Théophile Alexandre Steinlen, _Tournée du Chat Noir_ (1896)](https://commons.wikimedia.org/wiki/File:Th%C3%A9ophile_Alexandre_Steinlen_-_Tourn%C3%A9e_du_Chat_Noir_-_Google_Art_Project.jpg),
public domain via Wikimedia Commons.

### Nested hue buckets

**Grouping:** Hue. **Shape:** Nested.

![Nested hue buckets](docs/images/hue-nested.png)

### Mondrian hue and brightness buckets

**Grouping:** Hue + Brightness. **Shape:** Mondrian.

![Mondrian hue and brightness buckets](docs/images/hue-brightness-mondrian.png)

### Brightness rectangles

**Grouping:** Brightness. **Shape:** Rectangles.

![Brightness rectangles](docs/images/brightness-rectangles.png)

### Continuous hue swirl

**Grouping:** Hue Spectrum. **Shape:** Swirl.

![Continuous hue swirl](docs/images/hue-spectrum-swirl.png)

## How the sorting works

Hue Spectrum bypasses the bucket pipeline. It assigns every source pixel to a
column by continuous HSV hue and preserves its original RGB value. Achromatic
pixels are placed by luminance in a separate grayscale strip, or share the
single column on a one-pixel-wide output.

The histogram stacks columns by collected count. Columns are bottom-aligned and
normalized to the fullest column; empty columns remain white. When a column has
more pixels than output rows, colors are sampled evenly.

The nested shapes use the same nonempty columns as groups. Visible frame areas
approximate their scaled counts and contain evenly sampled source colors.
Nested Spectrum runs from low hue at the center to high hue outside, followed
by achromatic luminance. Nested Count puts the largest column outside and the
smallest at the center, with spectrum position breaking ties. Both round
cumulative count targets, preventing a small outer column from taking area from
larger neighbors. Integer rounding can still collapse very small frames.

Circular frames choose diameters by cumulative rasterized circle area rather
than ideal square area. Swirl bands use radius plus angular position to form a
three-turn spiral, then assign bands by cumulative column counts. Both sample
source colors evenly within each visible region.

The left-to-right shapes use full-height stripes whose widths are proportional
to column counts and sum exactly to the output width. Spectrum order runs left
to right by hue and then achromatic luminance. Count order puts the largest
column first, with spectrum position breaking ties. Source colors are sampled
evenly within each stripe.

For the three bucket modes:

1. **Bucketize.** Every pixel is grouped at full resolution; there is no
   downsampling. The work runs in a Web Worker so the page stays responsive.
   - Hue is HSV hue split into equal bins.
   - Brightness is Rec.709 luminance: `0.2126 R + 0.7152 G + 0.0722 B`.
   - Pixels with HSV saturation below `0.1` are achromatic and go into one
     of two extra buckets.
2. **Color each bucket.** A bucket's color is the rounded mean RGB of the
   pixels in it (round half to even), so it is not the bin's nominal hue.
   Achromatic pixels are split by comparing each pixel's luminance to the
   average luminance of all achromatic pixels: below average is black, at or
   above average is white. Buckets whose rounded colors collide are merged.
3. **Aggregate and render.** Buckets are sorted by pixel count, largest first,
   with color as the tie-breaker, then drawn as the chosen shape on a white
   background. Mondrian allocates canvas-area weights by largest remainder, then
   recursively splits the canvas into asymmetric rectangles. It retains the
   bucket colors and overlays black dividers. The seeded layout is reproducible;
   dividers make visible color areas approximate rather than exact.

Tuning constants live in the modules that own them:

- `src/ui/layout.ts`: `HUE_MAX` (36), `BRIGHTNESS_MAX` (16), `DEFAULT_BINS` (8).
- `src/core/buckets.ts`: `ACHROMATIC_SATURATION` (0.1), achromatic dark
  (black) and light (white) bucket colors.
- `src/core/spectrum.ts`: `ACHROMATIC_STRIP_SHARE` (0.1), `CHUNK_ROWS` (64),
  and `SPIRAL_TURNS` (3).

## Supported formats

- Input: PNG, JPEG, BMP.
- Output: PNG, JPEG, BMP. JPEG output drops any alpha channel.

Browsers decode PNG and JPEG natively. BMP is decoded through the browser when
supported, with a pure TypeScript decoder as fallback. BMP output is always
written by the TypeScript encoder, since browsers cannot encode BMP.
