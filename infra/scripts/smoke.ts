/**
 * Deployed-site smoke test.
 *
 * Usage: pnpm smoke -- https://app.example.com [--http http://app.example.com]
 *
 * Asserts the CloudFront/Route 53 deployment serves the built app with the
 * expected redirects, caching and security headers. Exits non-zero on any
 * failure.
 */
import { CSP_HEADER_NAME, CSP_POLICY } from '../lib/csp.js';

const REDIRECT_STATUSES = [301, 308];
const IMMUTABLE = ['immutable', 'max-age=31536000'];
const REQUIRED_HEADERS = [
  'Strict-Transport-Security',
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Permissions-Policy',
  CSP_HEADER_NAME,
];

interface OriginPair {
  readonly httpsOrigin: string;
  readonly httpOrigin: string;
}

const failures: string[] = [];

function fail(message: string): void {
  failures.push(message);
}

function check(condition: boolean, message: string): void {
  if (!condition) fail(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function usage(message: string): never {
  console.error(`smoke: ${message}`);
  console.error('usage: pnpm smoke -- <https-origin> [--http <http-origin>]');
  process.exit(2);
}

function parseOrigin(value: string, protocol: 'http' | 'https'): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return usage(`invalid URL "${value}"`);
  }
  if (url.protocol !== `${protocol}:`) usage(`expected an ${protocol} origin, got "${value}"`);
  return url;
}

function parseArgs(argv: readonly string[]): OriginPair {
  let httpsOrigin: string | undefined;
  let httpOrigin: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') {
      continue;
    }
    if (arg === '--http') {
      index += 1;
      const value = argv[index];
      if (!value) usage('--http needs a value');
      httpOrigin = value;
    } else if (arg !== undefined && arg.startsWith('--')) {
      usage(`unknown option ${arg}`);
    } else if (httpsOrigin === undefined && arg !== undefined) {
      httpsOrigin = arg;
    } else {
      usage(`unexpected argument ${arg}`);
    }
  }
  if (!httpsOrigin) usage('missing https origin');
  const https = parseOrigin(httpsOrigin, 'https');
  const http = httpOrigin ? parseOrigin(httpOrigin, 'http') : new URL(`http://${https.host}`);
  return { httpsOrigin: https.origin, httpOrigin: http.origin };
}

async function request(url: string, init?: RequestInit): Promise<Response | undefined> {
  try {
    return await fetch(url, init);
  } catch (error) {
    fail(`cannot reach ${url}: ${errorMessage(error)}`);
    return undefined;
  }
}

function matchAll(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)]
    .map((match) => match[1])
    .filter((value): value is string => value !== undefined);
}

function stylesheetUrls(html: string): string[] {
  const urls: string[] = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/rel="stylesheet"/i.test(tag)) continue;
    const href = /href="([^"]+)"/i.exec(tag);
    if (href?.[1]) urls.push(href[1]);
  }
  return urls;
}

async function checkImmutableAsset(origin: string, asset: string): Promise<void> {
  const url = new URL(asset, `${origin}/`).toString();
  const response = await request(url);
  if (!response) return;
  check(response.status === 200, `${asset}: expected 200, got ${response.status}`);
  const cacheControl = response.headers.get('cache-control') ?? '';
  check(
    IMMUTABLE.every((directive) => cacheControl.includes(directive)),
    `${asset}: expected immutable max-age=31536000, got "${cacheControl}"`,
  );
}

async function main(): Promise<void> {
  const { httpsOrigin, httpOrigin } = parseArgs(process.argv.slice(2));
  const expectedHost = new URL(httpsOrigin).host;

  // 1. Plain HTTP redirects to HTTPS.
  const httpResponse = await request(`${httpOrigin}/`, { redirect: 'manual' });
  if (httpResponse) {
    check(
      REDIRECT_STATUSES.includes(httpResponse.status),
      `http://${expectedHost}/: expected 301 or 308, got ${httpResponse.status}`,
    );
    const location = httpResponse.headers.get('location');
    let target: URL | undefined;
    try {
      target = location ? new URL(location, `${httpOrigin}/`) : undefined;
    } catch {
      target = undefined;
    }
    check(
      target?.protocol === 'https:' && target.host === expectedHost,
      `http://${expectedHost}/: expected redirect to https://${expectedHost}/, got "${location ?? '<none>'}"`,
    );
  }

  // 2. Entry page is served with no-cache, at both paths.
  const rootResponse = await request(`${httpsOrigin}/`);
  const indexResponse = await request(`${httpsOrigin}/index.html`);
  for (const [label, response] of [
    ['/', rootResponse],
    ['/index.html', indexResponse],
  ] as const) {
    if (!response) continue;
    check(response.status === 200, `${label}: expected 200, got ${response.status}`);
    const cacheControl = response.headers.get('cache-control') ?? '';
    check(
      cacheControl.includes('no-cache'),
      `${label}: expected Cache-Control to contain no-cache, got "${cacheControl}"`,
    );
  }

  // 3. Referenced script and stylesheet assets are cached as immutable.
  const html = indexResponse ? await indexResponse.text() : '';
  const scriptUrls = matchAll(html, /<script\b[^>]*\bsrc="([^"]+)"/gi);
  const styleUrls = stylesheetUrls(html);
  check(scriptUrls.length > 0, 'index.html: no module script found');
  check(styleUrls.length > 0, 'index.html: no stylesheet found');
  for (const asset of [...scriptUrls, ...styleUrls]) {
    await checkImmutableAsset(httpsOrigin, asset);
  }

  // 4. The worker referenced by the JS bundle is cached as immutable.
  const mainScript = scriptUrls[0];
  if (mainScript) {
    const bundleResponse = await request(new URL(mainScript, `${httpsOrigin}/`).toString());
    const bundle = bundleResponse?.status === 200 ? await bundleResponse.text() : '';
    const workerMatch = /[A-Za-z0-9._/-]*worker[A-Za-z0-9._-]*\.js/.exec(bundle);
    check(workerMatch !== null, `${mainScript}: no worker asset referenced`);
    if (workerMatch) {
      const workerUrl = new URL(workerMatch[0], new URL(mainScript, `${httpsOrigin}/`));
      check(
        workerUrl.origin === new URL(httpsOrigin).origin,
        `worker: resolved outside the site origin (${workerUrl.toString()})`,
      );
      await checkImmutableAsset(httpsOrigin, `${workerUrl.pathname}${workerUrl.search}`);
    }
  }

  // 5. Security headers on the entry page.
  if (rootResponse) {
    for (const header of REQUIRED_HEADERS) {
      check(rootResponse.headers.has(header), `/: missing ${header} header`);
    }
    check(
      rootResponse.headers.get(CSP_HEADER_NAME) === CSP_POLICY,
      `/: ${CSP_HEADER_NAME} does not match the policy in infra/lib/csp.ts`,
    );
  }

  // 6. Missing assets stay errors and are not rewritten to an HTML page.
  const missing = await request(`${httpsOrigin}/assets/does-not-exist.js`);
  if (missing) {
    check(
      missing.status === 403 || missing.status === 404,
      `/assets/does-not-exist.js: expected 403 or 404, got ${missing.status}`,
    );
    const contentType = missing.headers.get('content-type') ?? '';
    const body = await missing.text();
    check(
      !contentType.includes('text/html'),
      `/assets/does-not-exist.js: returned HTML content type "${contentType}"`,
    );
    check(!/^\s*<(!doctype|html)/i.test(body), '/assets/does-not-exist.js: returned an HTML body');
  }

  if (failures.length > 0) {
    console.error(`smoke: ${failures.length} failure(s) for ${httpsOrigin}`);
    for (const failure of failures) console.error(`FAIL: ${failure}`);
    process.exitCode = 1;
    return;
  }
  console.log(`smoke: all checks passed for ${httpsOrigin}`);
}

await main();
