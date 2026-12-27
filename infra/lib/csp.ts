/**
 * Security headers shared by the CDK stack, the deployed-site smoke test and
 * the Playwright CSP test.
 *
 * This module must stay dependency-free (no imports at all): the Playwright
 * test at the repo root imports it directly.
 */

export type CspEnforcement = 'report-only' | 'enforce';

/**
 * Rollout switch for the Content Security Policy.
 *
 * The first deployment ships `Content-Security-Policy-Report-Only`. Switch to
 * `'enforce'` only after the browser CSP gate passes.
 */
export const CSP_ENFORCEMENT: CspEnforcement = 'report-only';

export const CSP_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** The CSP header name for a rollout stage. */
export function cspHeaderName(enforcement: CspEnforcement): string {
  return enforcement === 'enforce'
    ? 'Content-Security-Policy'
    : 'Content-Security-Policy-Report-Only';
}

export const CSP_HEADER_NAME = cspHeaderName(CSP_ENFORCEMENT);

export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=()';

/** Every security header the site sends, keyed by header name. */
export const SECURITY_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': PERMISSIONS_POLICY,
  [CSP_HEADER_NAME]: CSP_POLICY,
};
