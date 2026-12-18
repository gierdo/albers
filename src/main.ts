import './styles.css';
import type {
  Mode,
  Raster,
  RenderOptions,
  RgbImage,
  Shape,
  SpectrumShape,
} from './core/types';
import { exportRaster, type ExportFormat } from './io/exporter';
import { loadImage } from './io/loader';
import {
  BUCKET_SHAPE_OPTIONS,
  createLayout,
  SPECTRUM_SHAPE_OPTIONS,
} from './ui/layout';
import { requestTransferables } from './worker/protocol';
import type { RenderRequest, RequestKind, WorkerResponse } from './worker/protocol';

const FALLBACK_PREVIEW_WIDTH = 800;
const FALLBACK_PREVIEW_HEIGHT = 600;
const MIN_PREVIEW_SIZE = 64;

const root = document.getElementById('app');
if (!root) throw new Error('missing #app element');

const ui = createLayout(root, (file) => {
  void loadFile(file);
});

const worker = new Worker(new URL('./worker/sorter.worker.ts', import.meta.url), {
  type: 'module',
});

let image: RgbImage | null = null;
let nextRequestId = 1;
let latestPreviewId = 0;
let previewInFlightId = 0;
let pendingPreview: RenderOptions | null = null;
let latestSaveId = 0;
const pendingSaves = new Map<number, ExportFormat>();
let loadGeneration = 0;
let bucketShape: Shape = 'nested';
let spectrumShape: SpectrumShape = 'histogram';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function showError(message: string): void {
  ui.status.textContent = message;
}

function copyImage(source: RgbImage): RgbImage {
  return { width: source.width, height: source.height, data: source.data.slice() };
}

function currentOptions(): RenderOptions {
  const mode = ui.modeSelect.value as Mode;
  const hueBins = Number(ui.hueSlider.value);
  const brightnessBins = Number(ui.brightnessSlider.value);
  if (mode === 'hue_spectrum') {
    return {
      mode,
      hueBins,
      brightnessBins,
      shape: ui.shapeSelect.value as SpectrumShape,
    };
  }
  return {
    mode,
    hueBins,
    brightnessBins,
    shape: ui.shapeSelect.value as Shape,
  };
}

function previewSize(): { width: number; height: number } {
  const { width, height } = ui.resultPreview.containerSize();
  if (width < MIN_PREVIEW_SIZE || height < MIN_PREVIEW_SIZE) {
    return { width: FALLBACK_PREVIEW_WIDTH, height: FALLBACK_PREVIEW_HEIGHT };
  }
  return { width, height };
}

function sendRequest(kind: RequestKind, options: RenderOptions): number {
  if (!image) return 0;

  const id = nextRequestId++;
  const request: RenderRequest = {
    id,
    kind,
    image: copyImage(image),
    options,
  };
  if (kind === 'preview') {
    const size = previewSize();
    request.width = size.width;
    request.height = size.height;
  }

  ui.status.textContent = '';
  ui.progress.hidden = false;
  ui.progress.value = 0;
  worker.postMessage(request, requestTransferables(request));
  return id;
}

function startPreview(options: RenderOptions): void {
  const id = sendRequest('preview', options);
  if (id === 0) {
    pendingPreview = null;
    return;
  }
  previewInFlightId = id;
  latestPreviewId = id;
}

/**
 * Send a preview, or keep only the newest options while one is in flight.
 * Input events therefore never build a queue of renders.
 */
function recompute(): void {
  const options = currentOptions();
  if (previewInFlightId !== 0) {
    pendingPreview = options;
    return;
  }
  startPreview(options);
}

function downloadName(format: ExportFormat): string {
  return `albers.${format === 'jpeg' ? 'jpg' : format}`;
}

async function writeDownload(raster: Raster, format: ExportFormat): Promise<void> {
  try {
    const blob = await exportRaster(raster, format);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = downloadName(format);
    anchor.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    showError(errorMessage(error));
  }
}

function handleResponse(message: WorkerResponse): void {
  if (message.kind === 'progress') {
    if (message.id === latestPreviewId || message.id === latestSaveId) {
      ui.progress.value = Math.round((message.done * 100) / Math.max(message.total, 1));
    }
    return;
  }

  if (message.id === previewInFlightId) {
    previewInFlightId = 0;
    if (message.id === latestPreviewId) {
      ui.progress.hidden = true;
      ui.progress.value = 0;
      if (message.kind === 'error') {
        showError(message.message);
      } else {
        ui.resultPreview.setRaster(message.raster);
        ui.statBar.setItems(message.items, message.options);
        ui.saveButton.disabled = false;
      }
    }
    if (pendingPreview !== null) {
      const options = pendingPreview;
      pendingPreview = null;
      startPreview(options);
    }
    return;
  }

  const format = pendingSaves.get(message.id);
  if (format === undefined) return;
  pendingSaves.delete(message.id);
  if (message.id === latestSaveId) {
    ui.progress.hidden = true;
    ui.progress.value = 0;
  }
  if (message.kind === 'error') {
    showError(message.message);
    return;
  }
  void writeDownload(message.raster, format);
}

async function loadFile(file: File): Promise<void> {
  const generation = ++loadGeneration;
  try {
    const loaded = await loadImage(file);
    if (generation !== loadGeneration) return;
    image = loaded;
    ui.sourcePreview.setImage(loaded);
    ui.dropZone.setFileName(file.name);
    ui.resultPreview.clear();
    ui.statBar.clear();
    ui.saveButton.disabled = true;
    updateActionsVisibility();
    pendingPreview = null;
    latestPreviewId = 0;
    recompute();
  } catch (error) {
    if (generation !== loadGeneration) return;
    showError(errorMessage(error));
  }
}

function updateBinLabels(): void {
  ui.hueLabel.textContent = `Hue bins: ${ui.hueSlider.value}`;
  ui.brightnessLabel.textContent = `Brightness bins: ${ui.brightnessSlider.value}`;
}

function updateShapeOptions(mode: Mode): void {
  const spectrum = mode === 'hue_spectrum';
  const options: readonly (readonly [string, string])[] = spectrum
    ? SPECTRUM_SHAPE_OPTIONS
    : BUCKET_SHAPE_OPTIONS;
  ui.shapeSelect.replaceChildren();
  for (const [value, label] of options) {
    const element = document.createElement('option');
    element.value = value;
    element.textContent = label;
    ui.shapeSelect.append(element);
  }
  ui.shapeSelect.value = spectrum ? spectrumShape : bucketShape;
}

function updateSliderState(): void {
  const mode = ui.modeSelect.value as Mode;
  const spectrum = mode === 'hue_spectrum';
  ui.hueControl.hidden = spectrum || mode === 'brightness';
  ui.brightnessControl.hidden = spectrum || mode === 'hue';
  updateShapeOptions(mode);
}

function updateActionsVisibility(): void {
  const hasImage = image !== null;
  ui.saveButton.hidden = !hasImage;
  ui.formatControl.hidden = !hasImage;
}

worker.onmessage = (event: MessageEvent<WorkerResponse>): void => {
  handleResponse(event.data);
};
worker.onerror = (event: ErrorEvent): void => {
  ui.progress.hidden = true;
  showError(event.message);
};

ui.openButton.addEventListener('click', () => ui.dropZone.open());
ui.modeSelect.addEventListener('change', () => {
  updateSliderState();
  recompute();
});
ui.hueSlider.addEventListener('input', () => {
  updateBinLabels();
  recompute();
});
ui.brightnessSlider.addEventListener('input', () => {
  updateBinLabels();
  recompute();
});
ui.shapeSelect.addEventListener('change', () => {
  if (ui.modeSelect.value === 'hue_spectrum') {
    spectrumShape = ui.shapeSelect.value as SpectrumShape;
  } else {
    bucketShape = ui.shapeSelect.value as Shape;
  }
  recompute();
});
ui.saveButton.addEventListener('click', () => {
  if (!image) return;
  const id = sendRequest('output', currentOptions());
  if (id === 0) return;
  pendingSaves.set(id, ui.formatSelect.value as ExportFormat);
  latestSaveId = id;
});

updateBinLabels();
updateSliderState();
updateActionsVisibility();
