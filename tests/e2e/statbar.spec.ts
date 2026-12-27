import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));

test('shows the full spectrum with bucket boundaries, markers, and the selected color and count', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles(join(FIXTURES, 'solid.png'));

  const saveButton = page.getByRole('button', { name: 'Save Preview...' });
  await expect(saveButton).toBeEnabled();
  await expect(page.locator('progress')).toBeHidden();

  const spectrum = page.locator('.stat-spectrum');
  const verticalBoundaries = spectrum.locator('.stat-boundary-vertical');
  const horizontalBoundaries = spectrum.locator('.stat-boundary-horizontal');
  const hueSlider = page.getByLabel(/Hue bins:/);
  const brightnessSlider = page.getByLabel(/Brightness bins:/);
  await expect(spectrum).toHaveAttribute('data-mode', 'hue');
  await expect(verticalBoundaries).toHaveCount(7);
  await expect(horizontalBoundaries).toHaveCount(0);
  expect(
    Number.parseFloat(
      await verticalBoundaries.first().evaluate((element) => (element as HTMLElement).style.left),
    ),
  ).toBe(12.5);
  const hueBackground = await spectrum.evaluate(
    (element) => getComputedStyle(element).backgroundImage,
  );
  expect(hueBackground).toContain('linear-gradient');

  // The solid image has one bucket; every other hue is still in the background.
  const markers = page.locator('.stat-marker');
  await expect(markers).toHaveCount(1);
  const marker = markers.first();
  const label = 'rgb(200, 60, 40) - 3072 pixels';
  await expect(marker).toHaveAttribute('aria-label', label);
  expect(await marker.evaluate((element) => (element as HTMLElement).style.left)).toContain(
    '2.0833%',
  );

  await marker.click();
  await expect(marker).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.stat-value')).toHaveText(label);
  const colors = await marker.evaluate((element) => ({
    marker: (element as HTMLElement).style.backgroundColor,
    swatch: (document.querySelector('.stat-swatch') as HTMLElement).style.backgroundColor,
  }));
  expect(colors.swatch).toBe(colors.marker);

  const previousMarker = await marker.elementHandle();
  await page.getByLabel('Shape:').selectOption('bars');
  await expect
    .poll(async () => {
      if (!previousMarker) return false;
      return previousMarker.evaluate((element) => element.isConnected);
    })
    .toBe(false);
  await expect(page.locator('.stat-marker[aria-pressed="true"]')).toHaveAttribute(
    'aria-label',
    label,
  );
  await expect(page.locator('.stat-value')).toHaveText(label);

  await hueSlider.evaluate((element) => {
    const input = element as HTMLInputElement;
    input.value = '4';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(verticalBoundaries).toHaveCount(3);

  await page.getByLabel('Grouping:').selectOption('brightness');
  await expect(spectrum).toHaveAttribute('data-mode', 'brightness');
  await expect(page.locator('.stat-achromatic')).toBeHidden();
  expect(await spectrum.evaluate((element) => getComputedStyle(element).backgroundImage)).toContain(
    'linear-gradient',
  );
  await expect(verticalBoundaries).toHaveCount(7);
  await expect(horizontalBoundaries).toHaveCount(0);
  await brightnessSlider.evaluate((element) => {
    const input = element as HTMLInputElement;
    input.value = '2';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(verticalBoundaries).toHaveCount(1);

  await page.getByLabel('Grouping:').selectOption('hue_brightness');
  await expect(spectrum).toHaveAttribute('data-mode', 'hue_brightness');
  await expect(page.locator('.stat-achromatic')).toBeVisible();
  expect(await spectrum.evaluate((element) => getComputedStyle(element).backgroundImage)).toContain(
    'linear-gradient',
  );
  await expect(verticalBoundaries).toHaveCount(3);
  await expect(horizontalBoundaries).toHaveCount(1);
  expect(
    Number.parseFloat(
      await horizontalBoundaries.first().evaluate((element) => (element as HTMLElement).style.top),
    ),
  ).toBe(50);
});
