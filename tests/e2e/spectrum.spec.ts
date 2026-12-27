import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));

test('renders every hue spectrum shape and restores the bucket shape controls', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles(join(FIXTURES, 'solid.png'));

  const saveButton = page.getByRole('button', { name: 'Save Preview...' });
  await expect(saveButton).toBeEnabled();
  await page.getByLabel('Grouping:').selectOption('hue_spectrum');
  await expect(page.locator('progress')).toBeHidden();

  const shapeSelect = page.getByLabel('Shape:');
  await expect(shapeSelect).toBeEnabled();
  await expect(shapeSelect).toHaveValue('histogram');
  await expect(shapeSelect.locator('option')).toHaveText([
    'Histogram',
    'Nested Spectrum',
    'Nested Count',
    'Circular',
    'Swirl',
    'Left-to-Right Spectrum',
    'Left-to-Right Count',
  ]);
  await expect(page.getByLabel(/Hue bins:/)).toBeHidden();
  await expect(page.getByLabel(/Brightness bins:/)).toBeHidden();
  await expect(page.locator('.stat-value')).toHaveText('Continuous hue spectrum');
  await expect(page.locator('.stat-marker')).toHaveCount(0);
  await expect(page.locator('.stat-boundary')).toHaveCount(0);

  const resultCanvas = page
    .locator('section.preview', { has: page.getByRole('heading', { name: 'Result' }) })
    .locator('canvas');
  await expect(resultCanvas).toBeVisible();

  for (const shape of [
    'histogram',
    'nested_spectrum',
    'nested_count',
    'circular',
    'swirl',
    'left_to_right_spectrum',
    'left_to_right_count',
  ] as const) {
    await shapeSelect.selectOption(shape);
    await expect(page.locator('progress')).toBeHidden();
    await expect(shapeSelect).toHaveValue(shape);
    const hasSourceColor = await resultCanvas.evaluate((canvas: HTMLCanvasElement) => {
      const context = canvas.getContext('2d');
      if (!context) return false;
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let offset = 0; offset < data.length; offset += 4) {
        if (data[offset] === 200 && data[offset + 1] === 60 && data[offset + 2] === 40) {
          return true;
        }
      }
      return false;
    });
    expect(hasSourceColor).toBe(true);
  }

  await page.getByLabel('Grouping:').selectOption('hue');
  await expect(page.locator('progress')).toBeHidden();
  await expect(shapeSelect).toBeEnabled();
  await expect(shapeSelect).toHaveValue('nested');
  await expect(shapeSelect.locator('option')).toHaveCount(6);
  await expect(page.locator('.stat-marker')).toHaveCount(1);
});
