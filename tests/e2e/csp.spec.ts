import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP_POLICY, SECURITY_HEADERS, cspHeaderName } from '../../infra/lib/csp';

const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));
const PORT = 4173;
const ORIGIN = `http://127.0.0.1:${PORT}`;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

let server: Server | undefined;

/** Serve dist/ with the enforced CSP and the other headers from the shared module. */
function securityHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!name.startsWith('Content-Security-Policy')) headers[name] = value;
  }
  headers[cspHeaderName('enforce')] = CSP_POLICY;
  return headers;
}

test.beforeAll(async () => {
  const headers = securityHeaders();
  server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? '/', ORIGIN).pathname;
    if (pathname === '/favicon.ico') {
      response.writeHead(204);
      response.end();
      return;
    }
    const filePath = normalize(
      join(DIST, decodeURIComponent(pathname === '/' ? '/index.html' : pathname)),
    );
    if (!filePath.startsWith(DIST)) {
      response.writeHead(403);
      response.end();
      return;
    }
    try {
      const body = await readFile(filePath);
      for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
      response.setHeader(
        'Content-Type',
        CONTENT_TYPES[extname(filePath)] ?? 'application/octet-stream',
      );
      response.writeHead(200);
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end('not found');
    }
  });
  await new Promise<void>((resolve) => server?.listen(PORT, '127.0.0.1', resolve));
});

test.afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    if (!server) {
      resolve();
      return;
    }
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

test('the enforced CSP allows loading, re-rendering and saving a preview', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));

  await page.addInitScript(() => {
    const violations: Array<{ directive: string; blockedUri: string }> = [];
    (window as unknown as { __cspViolations: typeof violations }).__cspViolations = violations;
    document.addEventListener('securitypolicyviolation', (event) => {
      violations.push({ directive: event.violatedDirective, blockedUri: event.blockedURI });
    });
  });

  await page.goto(`${ORIGIN}/`);

  const fileInput = page.locator('input[type=file]');
  const shapeSelect = page.getByLabel('Shape:');
  const formatSelect = page.getByLabel('Format:');
  const saveButton = page.getByRole('button', { name: 'Save Preview...' });

  await fileInput.setInputFiles(join(FIXTURES, 'gradient.png'));
  await expect(saveButton).toBeEnabled();
  await expect(page.locator('progress')).toBeHidden();

  await shapeSelect.selectOption('squares');
  await expect(saveButton).toBeEnabled();
  await expect(page.locator('progress')).toBeHidden();

  const resultCanvas = page
    .locator('section.preview', { has: page.getByRole('heading', { name: 'Result' }) })
    .locator('canvas');
  const resultCanvasSize = async () =>
    resultCanvas.evaluate((canvas: HTMLCanvasElement) => ({
      cssWidth: canvas.style.width,
      cssHeight: canvas.style.height,
      width: canvas.width,
      height: canvas.height,
    }));

  const beforeResize = await resultCanvasSize();
  await page.setViewportSize({ width: 720, height: 560 });
  await expect
    .poll(async () => (await resultCanvasSize()).cssWidth)
    .not.toBe(beforeResize.cssWidth);
  const afterResize = await resultCanvasSize();
  expect(afterResize.cssWidth).not.toBe(beforeResize.cssWidth);
  expect(afterResize.cssHeight).not.toBe(beforeResize.cssHeight);
  await page.setViewportSize({ width: 1280, height: 720 });

  await formatSelect.selectOption('png');
  const downloadPromise = page.waitForEvent('download');
  await saveButton.click();
  const download = await downloadPromise;
  const bytes = await readFile(await download.path());
  expect(bytes.length).toBeGreaterThan(PNG_SIGNATURE.length);
  expect([...bytes.subarray(0, PNG_SIGNATURE.length)]).toEqual(PNG_SIGNATURE);

  const violations = await page.evaluate(
    () =>
      (window as unknown as { __cspViolations: Array<{ directive: string; blockedUri: string }> })
        .__cspViolations,
  );
  expect(violations).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
