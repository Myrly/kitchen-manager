/**
 * The whole production maths, pure and side-effect free.
 * No SQL, no Lit, no service imports — so it can be unit-tested and reused
 * by the table, the dashboard and (later) the printer.
 *
 * One entry point: buildProduction().
 */
import {
  ceilInt,
  ceilTo,
  formatSpread,
  isInt,
  EPS,
  GRAMS_PER_KG,
} from "../../core/units";
import type {
  CalcInput,
  CalcLine,
  CalcResult,
  CalcSite,
  FridgeGroup,
  // UnitType,
} from "../../types/production/production.model";

/** Only used when a container row has no formula set. 1/3 is deliberately < 0.3333. */
export const GN_RATIO_FALLBACK: Record<"1/1" | "1/2" | "1/3", number> = {
  "1/1": 1,
  "1/2": 0.5,
  "1/3": 0.3,
};

/** How many GNs are needed — never fewer than what is required. */
export function containersFor(amount: number, capacity: number): number {
  if (amount <= EPS) return 0;
  if (!(capacity > 0)) return 1; // misconfigured container: produce in one, never silently 0
  return Math.max(1, ceilInt(amount / capacity));
}

/**
 * Weight split: every container gets the same amount, rounded UP to the gram.
 * The sum is therefore ≥ the needed amount (by at most one gram per container).
 */
export function splitWeight(totalGrams: number, containers: number): number[] {
  if (containers <= 0) return [];
  const per = ceilTo(totalGrams / containers, GRAMS_PER_KG / 1000); // 1 g resolution
  return Array.from({ length: containers }, () => per);
}

/**
 * Count split: whole pieces only, distributed as evenly as possible.
 * 25 pieces / 2 GN → [13, 12]. 12.5 / 2 with halves → [6.5, 6].
 * The sum is EXACTLY the rounded-up total: 5 × 21 + 4 × 20 always equals 173.
 */
export function splitCount(
  total: number,
  containers: number,
  quantum: 1 | 0.5,
): number[] {
  if (containers <= 0) return [];
  const scale = 1 / quantum; // 1 or 2
  const units = ceilInt(total * scale); // never underfeed
  const base = Math.floor(units / containers);
  const extra = units - base * containers; // this many containers carry one quantum more
  return Array.from(
    { length: containers },
    (_, i) => (base + (i < extra ? 1 : 0)) * quantum,
  );
  // sum === units × quantum exactly: extra × (base+1) + (n − extra) × base === units
}

/** What each site needs, before any container maths. */
function needsFor(sites: CalcSite[], quantityPerPerson: number) {
  return sites
    .slice()
    .sort(
      (a, b) =>
        a.chainOrder - b.chainOrder || a.label.localeCompare(b.label, "fr"),
    )
    .map((site) => ({
      site,
      amount: quantityPerPerson * site.multiplier * site.people,
      capacity: site.ratio * 0, // placeholder, overwritten below
    }));
}

/**
 * THE entry point. Sites in, grouped production out.
 *
 * amount      = quantityPerPerson × site.multiplier × site.people
 * capacity    = maxPerFullContainer × ratio(site's biggest allowed GN)
 * containers  = ceil(amount / capacity)                       ← never round down
 * per GN      = amount / containers                           ← weight: up to the gram
 * spread      = exact split, sums to what is produced
 */
export function buildProduction(input: CalcInput): CalcResult {
  const { unitType, quantityPerPerson, maxPerFullContainer, sites } = input;

  // Pass 1 — order by fridge, then compute what each site needs.
  const ordered = sites
    .slice()
    .sort(
      (a, b) =>
        a.chainOrder - b.chainOrder || a.label.localeCompare(b.label, "fr"),
    )
    .map((site) => ({
      site,
      amount: quantityPerPerson * site.multiplier * site.people,
      capacity: maxPerFullContainer * (site.ratio || GN_RATIO_FALLBACK["1/1"]),
    }));

  // Pass 2 — granularity for counted dishes: halves only when a total actually needs them.
  const quantum: 1 | 0.5 =
    input.quantum ??
    (unitType === "count" && ordered.some((n) => !isInt(n.amount)) ? 0.5 : 1);

  const lines: CalcLine[] = ordered.map(({ site, amount, capacity }) => {
    const containers = containersFor(amount, capacity);
    const parts =
      unitType === "weight"
        ? splitWeight(amount, containers)
        : splitCount(amount, containers, quantum);
    const produced = parts.reduce((sum, p) => sum + p, 0);
    return {
      site,
      amount,
      capacity,
      containers,
      perContainer: parts[0] ?? 0,
      parts,
      produced,
      spread: formatSpread(parts, unitType),
    };
  });

  // Pass 3 — group by delivery chain, keeping the fridge order.
  const groups: FridgeGroup[] = [];
  for (const line of lines) {
    const last = groups[groups.length - 1];
    if (last && last.chainId === line.site.chainId) {
      last.lines.push(line);
      last.containers += line.containers;
      last.amount += line.produced;
    } else {
      groups.push({
        chainId: line.site.chainId,
        chainName: line.site.chainName,
        color: line.site.chainColor,
        fridge: line.site.fridge,
        lines: [line],
        containers: line.containers,
        amount: line.produced,
      });
    }
  }

  return {
    lines,
    groups,
    containers: lines.reduce((s, l) => s + l.containers, 0),
    amount: lines.reduce((s, l) => s + l.amount, 0),
    produced: lines.reduce((s, l) => s + l.produced, 0),
  };
}

/** ─── Fractions (a meal split into several sheets) ────────────── */

/** Sum of the shares already taken by the sibling sheets. */
export function fractionTotal(fractions: number[]): number {
  return Math.round(fractions.reduce((s, f) => s + f, 0) * 1000) / 1000;
}

/**
 * What the remaining sheet should hold so the meal adds up to exactly 1.
 * Used when a part is split off: the base sheet automatically takes the complement.
 */
export function remainingFraction(others: number[]): number {
  const left = Math.round((1 - fractionTotal(others)) * 1000) / 1000;
  return left < 0 ? 0 : left;
}

/** A meal is only "balanced" when its sheets add up to 1 (topping sheets are excluded upstream). */
export function isFractionBalanced(fractions: number[]): boolean {
  return Math.abs(fractionTotal(fractions) - 1) < 1e-3;
}
