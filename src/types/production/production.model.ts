import type { UnitType } from '../../core/units';

export type ProductionStatus = 'todo' | 'doing' | 'done';
export type GnSize = '1/1' | '1/2' | '1/3';

/** ─── DB rows ─────────────────────────────────────────────────── */

export interface ProductionSheetRow {
  id: number;
  menu_id: number;
  menu_meal_id: number;
  /** NOT NULL → this sheet produces the allergen-free alternative of the meal. */
  allergen_id: number | null;
  name: string;
  /** Share of the menu portion this sheet takes, 0..1 (0.35, not 35%). */
  fraction: number;
  /** Topping / garnish: contributes nothing to the quantity. */
  ignore_weight: number;
  /** GN 1/1 container of the meal's height — the capacity reference. */
  container_id: number;
  /** Max content of that GN 1/1, grams or units. Input once per sheet. */
  max_weight_per_container: number;
  /** NULL → inherit menu_meal.status (meal not split into parts). */
  status: ProductionStatus | null;
  created_at: string;
}

export interface ProductionLineRow {
  id: number;
  production_sheet_id: number;
  site_id: number;
  chain_id: number;
  /** menu_meal.quantity_per_person × fraction — before the site multiplier. */
  quantity_per_person: number;
  /** Effective weight-group multiplier for this site on this meal. */
  weight_multiplier: number;
  unit_type: UnitType;
  amount_of_people: number;
  /** quantity_per_person × weight_multiplier × amount_of_people. */
  total_amount: number;
  /** max_weight_per_container × ratio(site.max_size) — capacity of the site's biggest GN. */
  max_weight_per_container: number;
  container_count: number;
  amount_per_container: number;
  /** Rendered split, e.g. "5 × 21 + 4 × 20". Sums exactly to what is produced. */
  amount_spread: string;
}

/** ─── Calculation inputs (resolved by the service, consumed pure) ── */

export interface CalcSite {
  siteId: number;
  /** "Groupe Livraison" — the site's display name. */
  label: string;
  place: string | null;
  chainId: number;
  chainName: string;
  chainColor: string | null;
  fridge: string | null;
  /** Index of the chain in the production order → everything for fridge 1 first. */
  chainOrder: number;
  /** container.formula of the site's max_size at the meal's height (1 / 0.5 / 0.3). */
  ratio: number;
  /** Meal override wins over weight_group.multiplier, else 1. */
  multiplier: number;
  people: number;
}

export interface CalcInput {
  unitType: UnitType;
  /** Grams or units, fraction already applied, 0 when the sheet is a topping. */
  quantityPerPerson: number;
  /** GN 1/1 capacity, grams or units. */
  maxPerFullContainer: number;
  sites: CalcSite[];
  /** Force the count granularity; inferred from the totals when omitted. */
  quantum?: 1 | 0.5;
}

/** ─── Calculation outputs ─────────────────────────────────────── */

export interface CalcLine {
  site: CalcSite;
  /** What this site needs. */
  amount: number;
  /** Capacity of the largest GN this site's oven accepts. */
  capacity: number;
  containers: number;
  /** Equal share (weight: rounded up to the gram). */
  perContainer: number;
  /** One entry per container — the exact split. Sum === produced. */
  parts: number[];
  /** containers × perContainer, i.e. what is actually produced (≥ amount). */
  produced: number;
  spread: string;
}

export interface FridgeGroup {
  chainId: number;
  chainName: string;
  color: string | null;
  fridge: string | null;
  lines: CalcLine[];
  containers: number;
  amount: number;
}

export interface CalcResult {
  lines: CalcLine[];
  groups: FridgeGroup[];
  containers: number;
  amount: number;
  produced: number;
}

/** ─── View models ─────────────────────────────────────────────── */

export interface SheetWithLines {
  sheet: ProductionSheetRow;
  lines: CalcLine[];
  /** Sum of the fractions of every standard sheet of the same menu_meal. */
  fractionTotal: number;
  /** Allergen badges to show on the sheet header (alternatives only). */
  allergenName?: string | null;
  allergenColor?: string | null;
}

export interface ProductionDayContext {
  menuId: number;
  date: string;
  servingId: number;
  closureType: string | null;
  sheets: SheetWithLines[];
}

export type ProductionFilterStatus = ProductionStatus | 'all';

export interface ProductionFilters {
  status: ProductionFilterStatus;
  chainId: number | 0;
}
