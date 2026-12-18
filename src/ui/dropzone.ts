const DEFAULT_TEXT = 'Drop an image here, or use Open Image...';
const ACCEPT = '.png,.jpg,.jpeg,.bmp';

export interface DropZone {
  readonly element: HTMLDivElement;
  readonly input: HTMLInputElement;
  setFileName(name: string | null): void;
  open(): void;
}

/** File picker plus drag-and-drop target for image files. */
export function createDropZone(onFile: (file: File) => void): DropZone {
  const element = document.createElement('div');
  element.className = 'dropzone';
  element.tabIndex = 0;
  element.setAttribute('role', 'button');
  element.setAttribute('aria-label', 'Drop an image here or press Enter to choose a file');

  const text = document.createElement('span');
  text.className = 'dropzone-text';
  text.textContent = DEFAULT_TEXT;

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = ACCEPT;
  input.hidden = true;

  const open = (): void => input.click();

  element.append(text, input);

  element.addEventListener('dragover', (event) => {
    event.preventDefault();
    element.classList.add('dragover');
  });
  element.addEventListener('dragleave', () => element.classList.remove('dragover'));
  element.addEventListener('drop', (event) => {
    event.preventDefault();
    element.classList.remove('dragover');
    const file = event.dataTransfer?.files[0];
    if (file) onFile(file);
  });
  element.addEventListener('click', (event) => {
    // A programmatic input.click() bubbles back here; ignore that echo.
    if (event.target === input) return;
    open();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) onFile(file);
  });

  return {
    element,
    input,
    setFileName(name: string | null): void {
      text.textContent = name ?? DEFAULT_TEXT;
    },
    open,
  };
}
