import { describe, expect, it } from 'vitest';
import {
  CSP_ENFORCEMENT,
  CSP_HEADER_NAME,
  CSP_POLICY,
  SECURITY_HEADERS,
  cspHeaderName,
} from '../lib/csp.js';

describe('csp', () => {
  it('defaults to the report-only rollout stage', () => {
    expect(CSP_ENFORCEMENT).toBe('report-only');
    expect(CSP_HEADER_NAME).toBe('Content-Security-Policy-Report-Only');
  });

  it('maps both enforcement values to their header names', () => {
    expect(cspHeaderName('report-only')).toBe('Content-Security-Policy-Report-Only');
    expect(cspHeaderName('enforce')).toBe('Content-Security-Policy');
  });

  it('pins the policy directives in order', () => {
    expect(CSP_POLICY).toBe(
      "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
  });

  it('exposes every security header', () => {
    expect(SECURITY_HEADERS).toMatchObject({
      'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy-Report-Only': CSP_POLICY,
    });
  });
});
