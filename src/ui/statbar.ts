import { ACHROMATIC_SATURATION } from '../core/buckets';
import { luminance, rgbToHsv } from '../core/color';
import { packColor, type Color, type Item, type Mode, type RenderOptions } from '../core/types';

const MARKER_SIZE = 16;

export interface StatBar {
  readonly element: HTMLElement;
  setItems(items: readonly Item[], options: RenderOptions): void;
  clear(): void;
}

interface MarkerPosition {
  x: number;
  y: number;
  achromatic: boolean;
}

function rgb(color: Color): string {
  return `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
}

function colorLuminance(color: Color): number {
  return luminance(color[0] / 255, color[1] / 255, color[2] / 255);
}

function compareRgb(a: Color, b: Color): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function markerPosition(color: Color, mode: Mode): MarkerPosition {
  if (mode === 'brightness') {
    return { x: colorLuminance(color), y: 0.5, achromatic: false };
  }

  const hsv = rgbToHsv(color[0] / 255, color[1] / 255, color[2] / 255);
  const achromatic = hsv.s < ACHROMATIC_SATURATION;
  return {
    x: achromatic ? colorLuminance(color) : hsv.h / 360,
    y: mode === 'hue_brightness' && !achromatic ? 1 - colorLuminance(color) : 0.5,
    achromatic,
  };
}

function compareBuckets(mode: Mode, a: Item, b: Item): number {
  const aPosition = markerPosition(a[0], mode);
  const bPosition = markerPosition(b[0], mode);
  if (aPosition.achromatic !== bPosition.achromatic) return aPosition.achromatic ? 1 : -1;
  return (
    aPosition.x - bPosition.x ||
    aPosition.y - bPosition.y ||
    compareRgb(a[0], b[0])
  );
}

function cssPosition(value: number): string {
  const offset = (0.5 - value) * MARKER_SIZE;
  const operator = offset < 0 ? '-' : '+';
  return `calc(${(value * 100).toFixed(4)}% ${operator} ${Math.abs(offset).toFixed(2)}px)`;
}

function addBoundary(
  container: HTMLElement,
  orientation: 'vertical' | 'horizontal',
  value: number,
): void {
  const line = document.createElement('span');
  line.className = `stat-boundary stat-boundary-${orientation}`;
  line.setAttribute('aria-hidden', 'true');
  const position = `${(value * 100).toFixed(4)}%`;
  if (orientation === 'vertical') line.style.left = position;
  else line.style.top = position;
  container.append(line);
}

function addBoundaryLines(container: HTMLElement, options: RenderOptions): void {
  if (options.mode === 'hue_spectrum') return;
  const verticalBins =
    options.mode === 'brightness' ? options.brightnessBins : options.hueBins;
  for (let index = 1; index < verticalBins; index++) {
    addBoundary(container, 'vertical', index / verticalBins);
  }
  if (options.mode === 'hue_brightness') {
    for (let index = 1; index < options.brightnessBins; index++) {
      addBoundary(container, 'horizontal', 1 - index / options.brightnessBins);
    }
  }
}

/** Bottom spectrum visualization and mode-appropriate readout. */
export function createStatBar(): StatBar {
  const element = document.createElement('section');
  element.className = 'stat-bar';
  element.setAttribute('aria-label', 'Spectrum statistics');

  const frame = document.createElement('div');
  frame.className = 'stat-spectrum-frame';

  const spectrum = document.createElement('div');
  spectrum.className = 'stat-spectrum';
  spectrum.setAttribute('role', 'group');

  const achromatic = document.createElement('div');
  achromatic.className = 'stat-achromatic';
  achromatic.setAttribute('role', 'group');
  achromatic.setAttribute('aria-label', 'Achromatic color spectrum');
  frame.append(spectrum, achromatic);

  const selection = document.createElement('div');
  selection.className = 'stat-selection';
  const swatch = document.createElement('span');
  swatch.className = 'stat-swatch';
  swatch.setAttribute('aria-hidden', 'true');
  const value = document.createElement('span');
  value.className = 'stat-value';
  value.setAttribute('aria-live', 'polite');
  selection.append(swatch, value);
  element.append(frame, selection);

  let currentItems: Item[] = [];
  let buttons = new Map<number, HTMLButtonElement>();
  let selectedKey: number | null = null;

  function updateMode(mode: Mode): void {
    const brightness = mode === 'brightness';
    const continuous = mode === 'hue_spectrum';
    spectrum.dataset.mode = mode;
    let label = 'Full hue spectrum with bucket markers';
    if (brightness) label = 'Full luminance spectrum with bucket markers';
    else if (continuous) label = 'Continuous hue spectrum';
    spectrum.setAttribute('aria-label', label);
    achromatic.hidden = brightness;
  }

  function resetSelection(mode: Mode): void {
    selectedKey = null;
    for (const button of buttons.values()) button.setAttribute('aria-pressed', 'false');
    swatch.style.backgroundColor = 'transparent';
    if (mode === 'hue_spectrum') {
      value.textContent = 'Continuous hue spectrum';
      return;
    }
    value.textContent = currentItems.length === 0 ? 'No buckets to display' : 'Select a bucket';
  }

  function select(key: number): void {
    const item = currentItems.find(([color]) => packColor(color) === key);
    if (!item) return;
    selectedKey = key;
    for (const [candidate, button] of buttons) {
      button.setAttribute('aria-pressed', String(candidate === key));
    }
    const [color, count] = item;
    swatch.style.backgroundColor = rgb(color);
    value.textContent = `${rgb(color)} - ${count} pixels`;
  }

  function setItems(items: readonly Item[], options: RenderOptions): void {
    const { mode } = options;
    updateMode(mode);
    currentItems = mode === 'hue_spectrum'
      ? []
      : [...items].sort((a, b) => compareBuckets(mode, a, b));
    buttons = new Map();
    spectrum.replaceChildren();
    achromatic.replaceChildren();
    if (mode === 'hue_spectrum') {
      resetSelection(mode);
      return;
    }
    addBoundaryLines(spectrum, options);

    for (const [color, count] of currentItems) {
      const key = packColor(color);
      const position = markerPosition(color, mode);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'stat-marker';
      button.style.backgroundColor = rgb(color);
      button.style.left = cssPosition(position.x);
      button.style.top = cssPosition(position.y);
      const label = `${rgb(color)} - ${count} pixels`;
      button.title = label;
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => select(key));
      buttons.set(key, button);
      (position.achromatic ? achromatic : spectrum).append(button);
    }

    if (selectedKey !== null && buttons.has(selectedKey)) select(selectedKey);
    else resetSelection(mode);
  }

  function clear(): void {
    currentItems = [];
    buttons = new Map();
    spectrum.replaceChildren();
    achromatic.replaceChildren();
    updateMode('hue');
    resetSelection('hue');
  }

  updateMode('hue');
  resetSelection('hue');
  return { element, setItems, clear };
}
