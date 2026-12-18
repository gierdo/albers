import { describe, expect, it } from 'vitest';

import { mod, roundHalfEven } from '../../src/core/num';

describe('mod', () => {
  it('handles positive operands', () => {
    expect(mod(5, 3)).toBe(2);
    expect(mod(0, 3)).toBe(0);
    expect(mod(6, 3)).toBe(0);
  });

  it('wraps negative operands to positive results', () => {
    // JS: -1 % 6 === -1; mod: -1 % 6 === 5.
    expect(mod(-1, 6)).toBe(5);
    expect(mod(-7, 3)).toBe(2);
    expect(mod(-0.5, 1)).toBe(0.5);
  });

  it('is always in [0, m) for m > 0', () => {
    for (const x of [-10, -2.5, -0.1, 0, 0.1, 2.5, 10]) {
      const result = mod(x, 3);
      expect(result).toBeGreaterThanOrEqual(0);
      expect(result).toBeLessThan(3);
    }
  });
});

describe('roundHalfEven', () => {
  it('rounds ties to even', () => {
    expect(roundHalfEven(0.5)).toBe(0);
    expect(roundHalfEven(1.5)).toBe(2);
    expect(roundHalfEven(2.5)).toBe(2);
    expect(roundHalfEven(3.5)).toBe(4);
  });

  it('rounds negative ties to even', () => {
    expect(roundHalfEven(-1.5)).toBe(-2);
    expect(roundHalfEven(-2.5)).toBe(-2);
  });

  it('rounds non-ties normally', () => {
    expect(roundHalfEven(2.4)).toBe(2);
    expect(roundHalfEven(2.6)).toBe(3);
    expect(roundHalfEven(-2.6)).toBe(-3);
    expect(roundHalfEven(-2.4)).toBe(-2);
  });
});
