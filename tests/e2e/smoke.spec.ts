import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));

const MODES = ['hue', 'brightness', 'hue_brightness', 'hue_spectrum'] as const;
const SHAPES = ['bars', 'squares', 'lines', 'rectangle', 'mondrian'] as const;
const SPECTRUM_SHAPES = [
  'histogram',
  'nested_spectrum',
  'nested_count',
  'circular',
  'swirl',
  'left_to_right_spectrum',
  'left_to_right_count',
] as const;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const BMP_SIGNATURE = [0x42, 0x4d];

const SAVE_FORMATS = [
  { format: 'png', extension: 'png', signature: PNG_SIGNATURE },
  { format: 'jpeg', extension: 'jpg', signature: JPEG_SIGNATURE },
  { format: 'bmp', extension: 'bmp', signature: BMP_SIGNATURE },
] as const;

/** Wait until the worker has delivered a result for the latest request. */
async function expectResultReady(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Save Preview...' })).toBeEnabled();
  await expect(page.locator('progress')).toBeHidden();
}

test('loads, re-renders every mode and applicable shape, saves PNG/JPEG/BMP, and accepts BMP/JPEG', async ({
  page,
}) => {
  await page.goto('/');

  const fileInput = page.locator('input[type=file]');
  const modeSelect = page.getByLabel('Grouping:');
  const shapeSelect = page.getByLabel('Shape:');
  const formatSelect = page.getByLabel('Format:');
  const saveButton = page.getByRole('button', { name: 'Save Preview...' });
  const status = page.getByRole('status');
  const fileName = page.locator('.dropzone-text');

  // 1. Load the PNG fixture and wait for the first result.
  await fileInput.setInputFiles(join(FIXTURES, 'gradient.png'));
  await expect(fileName).toHaveText('gradient.png');
  await expectResultReady(page);

  // 2. Exercise every mode/shape combination.
  for (const mode of MODES) {
    await modeSelect.selectOption(mode);
    await expectResultReady(page);
    if (mode === 'hue_spectrum') {
      await expect(shapeSelect).toBeEnabled();
      for (const shape of SPECTRUM_SHAPES) {
        await shapeSelect.selectOption(shape);
        await expectResultReady(page);
      }
      continue;
    }
    for (const shape of SHAPES) {
      await shapeSelect.selectOption(shape);
      await expectResultReady(page);
    }
  }

  // 3. Save the current preview in every format and inspect the downloaded bytes.
  for (const { format, extension, signature } of SAVE_FORMATS) {
    await formatSelect.selectOption(format);
    const downloadPath = join(tmpdir(), `albers-e2e-${randomUUID()}.${extension}`);
    try {
      const downloadPromise = page.waitForEvent('download');
      await saveButton.click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe(`albers.${extension}`);
      await download.saveAs(downloadPath);

      const bytes = await readFile(downloadPath);
      expect(bytes.length).toBeGreaterThan(signature.length);
      expect([...bytes.subarray(0, signature.length)]).toEqual([...signature]);
    } finally {
      await rm(downloadPath, { force: true });
    }
    await expect(page.locator('progress')).toBeHidden();
  }

  // 4. BMP and JPEG loads both produce a result without an inline error.
  for (const fixture of ['bitmap.bmp', 'photo.jpg'] as const) {
    await fileInput.setInputFiles(join(FIXTURES, fixture));
    await expect(fileName).toHaveText(fixture);
    await expectResultReady(page);
    await expect(status).toBeEmpty();
  }
});
