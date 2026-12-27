import type { Shape, SpectrumShape } from "../core/types";
import { createDropZone, type DropZone } from "./dropzone";
import { Preview } from "./preview";
import { createStatBar, type StatBar } from "./statbar";

const HUE_MAX = 36;
const BRIGHTNESS_MAX = 16;
const DEFAULT_BINS = 8;

export const BUCKET_SHAPE_OPTIONS: readonly (readonly [Shape, string])[] = [
  ["bars", "Bars"],
  ["squares", "Squares"],
  ["lines", "Lines"],
  ["rectangle", "Rectangles"],
  ["nested", "Albers"],
  ["mondrian", "Mondrian"],
];

export const SPECTRUM_SHAPE_OPTIONS: readonly (readonly [
  SpectrumShape,
  string,
])[] = [
  ["histogram", "Histogram"],
  ["nested_spectrum", "Nested Spectrum"],
  ["nested_count", "Nested Count"],
  ["circular", "Circular"],
  ["swirl", "Swirl"],
  ["left_to_right_spectrum", "Left-to-Right Spectrum"],
  ["left_to_right_count", "Left-to-Right Count"],
];

export interface Layout {
  readonly root: HTMLElement;
  readonly dropZone: DropZone;
  readonly openButton: HTMLButtonElement;
  readonly modeSelect: HTMLSelectElement;
  readonly hueSlider: HTMLInputElement;
  readonly hueLabel: HTMLSpanElement;
  readonly hueControl: HTMLLabelElement;
  readonly brightnessSlider: HTMLInputElement;
  readonly brightnessLabel: HTMLSpanElement;
  readonly brightnessControl: HTMLLabelElement;
  readonly shapeSelect: HTMLSelectElement;
  readonly sourcePreview: Preview;
  readonly resultPreview: Preview;
  readonly statBar: StatBar;
  readonly progress: HTMLProgressElement;
  readonly saveButton: HTMLButtonElement;
  readonly formatSelect: HTMLSelectElement;
  readonly formatControl: HTMLLabelElement;
  readonly status: HTMLParagraphElement;
}

interface SliderControl {
  readonly label: HTMLLabelElement;
  readonly text: HTMLSpanElement;
  readonly slider: HTMLInputElement;
}

function option(value: string, label: string): HTMLOptionElement {
  const element = document.createElement("option");
  element.value = value;
  element.textContent = label;
  return element;
}

function select(
  options: readonly (readonly [string, string])[],
): HTMLSelectElement {
  const element = document.createElement("select");
  for (const [value, label] of options) element.append(option(value, label));
  return element;
}

function labelled(text: string, input: HTMLElement): HTMLLabelElement {
  const label = document.createElement("label");
  label.className = "control";
  const caption = document.createElement("span");
  caption.textContent = text;
  label.append(caption, input);
  return label;
}

function slider(max: number): SliderControl {
  const sliderElement = document.createElement("input");
  sliderElement.type = "range";
  sliderElement.min = "1";
  sliderElement.max = String(max);
  sliderElement.value = String(DEFAULT_BINS);

  const text = document.createElement("span");
  const label = document.createElement("label");
  label.className = "control";
  label.append(text, sliderElement);

  return { label, text, slider: sliderElement };
}

/** Build the static DOM for the sorter. Event wiring happens in main.ts. */
export function createLayout(
  root: HTMLElement,
  onFile: (file: File) => void,
): Layout {
  root.textContent = "";

  const app = document.createElement("div");
  app.className = "app";

  const header = document.createElement("header");
  header.className = "app-header";
  const heading = document.createElement("h1");
  heading.textContent = "Albers - Image Sorter";
  header.append(heading);

  const greeter = document.createElement("p");
  greeter.className = "greeter";
  greeter.textContent =
    "Your images never leave this device. Everything is calculated locally in your browser - no uploads, no servers, no tracking.";

  const loadRow = document.createElement("div");
  loadRow.className = "load-row";
  const dropZone = createDropZone(onFile);
  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.textContent = "Open Image...";
  loadRow.append(dropZone.element, openButton);

  const controls = document.createElement("div");
  controls.className = "controls";
  const modeSelect = select([
    ["hue", "Hue"],
    ["brightness", "Brightness"],
    ["hue_brightness", "Hue + Brightness"],
    ["hue_spectrum", "Hue Spectrum"],
  ]);
  const shapeSelect = select(BUCKET_SHAPE_OPTIONS);
  shapeSelect.value = "nested";
  const hue = slider(HUE_MAX);
  const brightness = slider(BRIGHTNESS_MAX);
  controls.append(
    labelled("Grouping:", modeSelect),
    hue.label,
    brightness.label,
    labelled("Shape:", shapeSelect),
  );

  const previews = document.createElement("div");
  previews.className = "previews";
  const sourcePreview = new Preview("Source", "No image loaded");
  const resultPreview = new Preview("Result", "No preview yet");
  previews.append(sourcePreview.element, resultPreview.element);

  const actions = document.createElement("footer");
  actions.className = "actions";
  const saveButton = document.createElement("button");
  saveButton.type = "button";
  saveButton.textContent = "Save Preview...";
  saveButton.disabled = true;
  const formatSelect = select([
    ["png", "PNG"],
    ["jpeg", "JPEG"],
    ["bmp", "BMP"],
  ]);
  const formatControl = labelled("Format:", formatSelect);
  const progress = document.createElement("progress");
  progress.max = 100;
  progress.value = 0;
  progress.hidden = true;
  const status = document.createElement("p");
  status.className = "status";
  status.setAttribute("role", "status");
  actions.append(saveButton, formatControl, progress, status);

  const statBar = createStatBar();
  app.append(
    header,
    greeter,
    loadRow,
    controls,
    previews,
    actions,
    statBar.element,
  );
  root.append(app);

  return {
    root: app,
    dropZone,
    openButton,
    modeSelect,
    hueSlider: hue.slider,
    hueLabel: hue.text,
    hueControl: hue.label,
    brightnessSlider: brightness.slider,
    brightnessLabel: brightness.text,
    brightnessControl: brightness.label,
    shapeSelect,
    sourcePreview,
    resultPreview,
    statBar,
    progress,
    saveButton,
    formatSelect,
    formatControl,
    status,
  };
}
