import { toImageData } from '../io/imagedata';
import type { Raster, RgbImage } from '../core/types';

/**
 * A canvas that scales to fit its panel while keeping the image aspect ratio.
 *
 * The canvas keeps the raster's intrinsic pixel size; only its CSS size is
 * adjusted, so drawing stays pixel exact.
 */
export class Preview {
  readonly element: HTMLElement;

  private readonly stage: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly placeholder: HTMLParagraphElement;
  private readonly context: CanvasRenderingContext2D;
  private imageWidth = 0;
  private imageHeight = 0;

  constructor(title: string, emptyText: string) {
    this.element = document.createElement('section');
    this.element.className = 'preview';

    const heading = document.createElement('h2');
    heading.textContent = title;

    this.stage = document.createElement('div');
    this.stage.className = 'preview-stage';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'preview-canvas';
    this.canvas.hidden = true;
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('2D canvas context unavailable');
    this.context = context;

    this.placeholder = document.createElement('p');
    this.placeholder.className = 'preview-placeholder';
    this.placeholder.textContent = emptyText;

    this.stage.append(this.canvas, this.placeholder);
    this.element.append(heading, this.stage);
    window.addEventListener('resize', () => this.fit());
  }

  /** Size of the panel the preview is scaled into. */
  containerSize(): { width: number; height: number } {
    return { width: this.stage.clientWidth, height: this.stage.clientHeight };
  }

  setRaster(raster: Raster): void {
    this.show(toImageData(raster), raster.width, raster.height);
  }

  setImage(image: RgbImage): void {
    const data = new Uint8ClampedArray(image.width * image.height * 4);
    for (let src = 0, dst = 0; dst < data.length; src += 3, dst += 4) {
      data[dst] = image.data[src];
      data[dst + 1] = image.data[src + 1];
      data[dst + 2] = image.data[src + 2];
      data[dst + 3] = 255;
    }
    this.show(new ImageData(data, image.width, image.height), image.width, image.height);
  }

  clear(): void {
    this.imageWidth = 0;
    this.imageHeight = 0;
    this.canvas.hidden = true;
    this.placeholder.hidden = false;
  }

  private show(image: ImageData, width: number, height: number): void {
    this.canvas.width = width;
    this.canvas.height = height;
    this.context.putImageData(image, 0, 0);
    this.imageWidth = width;
    this.imageHeight = height;
    this.canvas.hidden = false;
    this.placeholder.hidden = true;
    this.fit();
  }

  private fit(): void {
    if (this.imageWidth === 0 || this.imageHeight === 0) return;
    const availableWidth = this.stage.clientWidth;
    const availableHeight = this.stage.clientHeight;
    if (availableWidth <= 0 || availableHeight <= 0) return;
    const scale = Math.min(
      availableWidth / this.imageWidth,
      availableHeight / this.imageHeight,
    );
    this.canvas.style.width = `${Math.max(1, Math.floor(this.imageWidth * scale))}px`;
    this.canvas.style.height = `${Math.max(1, Math.floor(this.imageHeight * scale))}px`;
  }
}
