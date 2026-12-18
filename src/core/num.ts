/** Modulo where the result has the sign of the divisor (non-negative for m > 0). */
export function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}

/** Round half to even (banker's rounding). */
export function roundHalfEven(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}
