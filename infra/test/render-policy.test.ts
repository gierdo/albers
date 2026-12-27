import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HOSTED_ZONE_PLACEHOLDER, renderPolicy } from '../scripts/render-execution-policy.js';

const TEMPLATE = `{"Statement":[{"Resource":"arn:aws:route53:::hostedzone/${HOSTED_ZONE_PLACEHOLDER}"}]}`;

describe('renderPolicy', () => {
  it('substitutes the hosted zone id and keeps valid JSON', () => {
    const rendered = renderPolicy(TEMPLATE, 'Z0123456789ABCDEFGHIJ');
    expect(JSON.parse(rendered).Statement[0].Resource).toBe(
      'arn:aws:route53:::hostedzone/Z0123456789ABCDEFGHIJ',
    );
  });

  it('rejects a template without the placeholder', () => {
    expect(() => renderPolicy('{"Statement":[]}', 'Z0123456789ABCDEFGHIJ')).toThrow(/missing/);
  });

  it('keeps the committed template on the placeholder, not a real zone id', () => {
    const text = readFileSync(
      new URL('../iam/cloudformation-execution-policy.json', import.meta.url),
      'utf8',
    );
    expect(text).toContain(HOSTED_ZONE_PLACEHOLDER);
    expect(text).not.toMatch(/hostedzone\/Z[A-Z0-9]{10,}/);
  });
});
