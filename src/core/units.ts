/**
 * Single source of truth for units and rounding.
 *
 * The DB stores GRAMS everywhere (including per-person portions).
 * The UI shows grams for portions and KILOGRAMS (max 3 decimals) for anything bulk.
 * Rounding rule of the kitchen: we must never serve less than what was ordered,
 * so every "how many containers" and "how much per container" rounds UP.
 */

export const GRAMS_PER_KG = 1000;
export const KG_DECIMALS = 3;

/** Below this, floats are noise (0.000001 g). Used to avoid 4.0000001 → 5. */
export const EPS = 1e-6;

export type UnitType = 'weight' | 'count';

/** Smallest physically separable amount for a 'count' dish (0.5 = halves are served). */
export type Quantum = 1 | 0.5;

export function toKg(grams: number): number { return grams / GRAMS_PER_KG; }
export function fromKg(kg: number): number { return kg * GRAMS_PER_KG; }

export function isInt(n: number): boolean { return Math.abs(n - Math.round(n)) < EPS; }

/** Round `value` UP to the next multiple of `step`. */
export function ceilTo(value: number, step: number): number {
  if (!(step > 0)) return value;
  return Math.ceil(value / step - EPS) * step;
}

/** Round UP to a whole number, tolerant to float noise (3.0000000001 → 3). */
export function ceilInt(value: number): number { return Math.ceil(value - EPS); }

export function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * f) / f;
}

/** Trim trailing zeros: 1.250 → "1.25", 2.000 → "2". */
function trim(n: number, decimals: number): string {
  return String(roundTo(n, decimals));
}

/** Grams → kg, up to 3 decimals. */
export function fmtKg(grams: number): string { return trim(toKg(grams), KG_DECIMALS); }

/** Grams → kg, always 3 decimals (totals, printing). */
export function fmtKgFixed(grams: number): string { return toKg(grams).toFixed(KG_DECIMALS); }

export function fmtG(grams: number): string { return trim(grams, 1); }

/** Portion or amount in its natural unit: "160 g" or "0.5 ×". */
export function fmtPortion(value: number, unit: UnitType): string {
  return unit === 'weight' ? `${fmtG(value)} g` : `${trim(value, 2)} ×`;
}

/** Bulk amount in its natural unit: "3.6 kg" or "25". */
export function fmtAmount(value: number, unit: UnitType): string {
  return unit === 'weight' ? `${fmtKg(value)} kg` : trim(value, 2);
}

/**
 * "5 × 21 + 4 × 20" from [21,21,21,21,21,20,20,20,20].
 * Built FROM the distribution array, so the string can never disagree with the sum.
 */
export function formatSpread(parts: number[], unit: UnitType): string {
  if (parts.length === 0) return '—';
  const tally = new Map<number, number>();
  for (const p of parts) {
    const key = roundTo(p, KG_DECIMALS + 1);
    tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  return [...tally.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([amount, n]) => `${n} × ${fmtAmount(amount, unit)}`)
    .join(' + ');
}
