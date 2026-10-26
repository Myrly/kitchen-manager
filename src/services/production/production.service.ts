/**
 * Production: one sheet = one meal, one PART of a meal (Teriyaki → sauce / poulet),
 * or the allergen alternative of a meal. Sites hang off the lines, never off the sheet.
 *
 * Two rules shape this file:
 *  · One db.withLock per user action. Internals are lock-free, so a mutation and the
 *    line regeneration it triggers share a single lock instead of releasing it early.
 *  · Lines are recomputed live for the UI (buildViews) and persisted as a snapshot
 *    (persistLines) for printing. Same inputs, same pure function, so they agree.
 */
import { db } from '../../services/database/db.service';
import { menuService } from '../../services/menu.service';
import { productionPrefillService } from './production-prefill.service';
import { buildProduction, fractionTotal, remainingFraction } from './production-calc.service';
import type {
  AllergenDayCount, CalcLine, CalcResult, CalcSite, DaySite, MealGroup,
  ProductionSheetRow, ProductionStatus, ProductionSummary, ProductionDay, SheetView,
  UnitType,
} from '../../types/production/production.model';

const STATUS_ORDER: Record<ProductionStatus, number> = { todo: 0, doing: 1, done: 2 };

/** meal_meal row plus the meal metadata the calculation needs. */
interface MenuMealRow {
  id: number;
  meal_id: number;
  meal_name: string;
  delivery_height: number;
  quantity_per_person: number;
  unit_type: UnitType;
  status: ProductionStatus;
}

interface SheetRow extends ProductionSheetRow {
  meal_id: number;
  meal_name: string;
  meal_status: ProductionStatus;
  allergen_name: string | null;
  allergen_color: string | null;
}

class ProductionService {
  /** ─── Day preparation (idempotent, called once when the page opens a day) ── */

  /**
   * Creates what is missing for a day: prefilled sites and headcounts, allergen
   * headcounts, one standard sheet per meal plus one per offered alternative,
   * then the line snapshot. Safe to call repeatedly.
   */
  async prepareDay(date: string, servingId: number): Promise<{ menuId: number; prefillSource: string | null }> {
    const menuId = await menuService.ensureMenu(date, servingId);
    let prefillSource: string | null = null;

    await db.withLock(async () => {
      prefillSource = await this.applySitePrefill(menuId, date, servingId);
      await this.applyAllergenPrefill(menuId, date, servingId);
      await this.ensureSheets(menuId);
      await this.persistLines(menuId);
    });

    return { menuId, prefillSource };
  }

  /** Copies last week's sites/headcounts, but only when this day has none yet. */
  private async applySitePrefill(menuId: number, date: string, servingId: number): Promise<string | null> {
    const existing = await db.selectOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM site_count WHERE menu_id = \$1`, [menuId]);
    if ((existing?.n ?? 0) > 0) return null;

    const prefill = await productionPrefillService.sites(date, servingId);
    if (!prefill) return null;
    for (const r of prefill.rows) {
      await db.execute(
        `INSERT OR IGNORE INTO site_count (menu_id, site_id, amount_of_people) VALUES (\$1, \$2, \$3)`,
        [menuId, r.siteId, r.people],
      );
    }
    return prefill.sourceDate;
  }

  private async applyAllergenPrefill(menuId: number, date: string, servingId: number): Promise<void> {
    const existing = await db.selectOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM allergen_count WHERE menu_id = \$1`, [menuId]);
    if ((existing?.n ?? 0) > 0) return;

    const prefill = await productionPrefillService.allergenCounts(date, servingId);
    if (!prefill) return;
    for (const r of prefill.rows) {
      await db.execute(
        `INSERT OR IGNORE INTO allergen_count (menu_id, site_id, allergen_id, amount_of_people)
         VALUES (\$1, \$2, \$3, \$4)`,
        [menuId, r.siteId, r.allergenId, r.people],
      );
    }
  }

  /** One standard sheet per meal, one alternative sheet per offered allergen. */
  private async ensureSheets(menuId: number): Promise<void> {
    const meals = await this.loadMenuMeals(menuId);
    const existing = await db.select<{ menu_meal_id: number; allergen_id: number | null }>(
      `SELECT menu_meal_id, allergen_id FROM production_sheet WHERE menu_id = \$1`, [menuId]);
    const has = (menuMealId: number, allergenId: number | null) =>
      existing.some(s => s.menu_meal_id === menuMealId
        && (s.allergen_id ?? null) === allergenId);

    for (const meal of meals) {
      if (!has(meal.id, null)) await this.insertSheet(menuId, meal, null, meal.meal_name, 1, 0);

      for (const a of await this.offeredAllergens(meal.id)) {
        if (!has(meal.id, a.id)) {
          await this.insertSheet(menuId, meal, a.id, `$${meal.meal_name} — sans $${a.name}`, 1, 0);
        }
      }
    }
  }

  private async insertSheet(
    menuId: number, meal: MenuMealRow, allergenId: number | null,
    name: string, fraction: number, ignoreWeight: number,
  ): Promise<number> {
    const container = await productionPrefillService.referenceContainer(meal.meal_id);
    const maxWeight = container
      ? await productionPrefillService.maxWeightPerContainer(meal.meal_id, container.id)
      : 0;
    const row = await db.executeReturning<{ id: number }>(
      `INSERT INTO production_sheet
         (menu_id, menu_meal_id, allergen_id, name, fraction, ignore_weight,
          container_id, max_weight_per_container)
       VALUES (\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8) RETURNING id`,
      [menuId, meal.id, allergenId, name, fraction, ignoreWeight,
       container?.id ?? 0, maxWeight],
    );
    return row!.id;
  }

  /** Allergens actually attached to this meal AND for which we cook an alternative. */
  private async offeredAllergens(menuMealId: number): Promise<{ id: number; name: string }[]> {
    return db.select<{ id: number; name: string }>(
      `SELECT a.id, a.name
         FROM menu_meal_allergen mma
         JOIN allergen a ON a.id = mma.allergen_id
        WHERE mma.menu_meal_id = \$1 AND a.is_alternative_offered = 1 AND a.archived_at IS NULL
        ORDER BY a.name`,
      [menuMealId],
    );
  }

  /** ─── Reads ─────────────────────────────────────────────────── */

  async getDay(date: string, servingId: number): Promise<ProductionDay | null> {
    const menu = await db.selectOne<{ id: number; closure_type: string | null }>(
      `SELECT id, closure_type FROM menu WHERE date = \$1 AND serving_id = \$2`,
      [date, servingId],
    );
    if (!menu) return null;

    const [sites, meals, sheets, allergenCounts] = await Promise.all([
      this.loadSites(menu.id),
      this.loadMenuMeals(menu.id),
      this.loadSheets(menu.id),
      this.loadAllergenCounts(menu.id),
    ]);

    return {
      menuId: menu.id, date, servingId,
      closureType: menu.closure_type,
      sites,
      allergenCounts,
      meals: await this.buildViews(sites, meals, sheets, allergenCounts),  // ← await
    };
  }

  private async loadMenuMeals(menuId: number): Promise<MenuMealRow[]> {
    return db.select<MenuMealRow>(
      `SELECT mm.id, mm.meal_id, m.name AS meal_name, m.delivery_height,
              mm.quantity_per_person, mm.unit_type, mm.status
          FROM menu_meal mm
          JOIN meal m            ON m.id = mm.meal_id
          LEFT JOIN meal_type mt ON mt.id = m.meal_type_id
        WHERE mm.menu_id = $1
        ORDER BY mt.position IS NULL, mt.position, m.name`,
      [menuId],
    );
  }

  private async loadMenuMeal(menuMealId: number): Promise<MenuMealRow | null> {
    return db.selectOne<MenuMealRow>(
      `SELECT mm.id, mm.meal_id, m.name AS meal_name, m.delivery_height,
              mm.quantity_per_person, mm.unit_type, mm.status
          FROM menu_meal mm
          JOIN meal m ON m.id = mm.meal_id
        WHERE mm.id = $1`,
      [menuMealId],
    );
  }

  /**
    * The sites of a day = the rows present in site_count.
    * Ordered by fridge, then chain, then site: the sheet is read top to bottom in
    * the order things must leave the kitchen.
    */
  private async loadSites(menuId: number): Promise<DaySite[]> {
    const rows = await db.select<{
      site_id: number; label: string; place: string | null; max_size: DaySite['maxSize'];
      chain_id: number; chain_name: string; chain_color: string | null; fridge: string | null;
      weight_group_id: number; weight_group_name: string | null; multiplier: number; people: number;
    }>(
      `SELECT s.id AS site_id,
              TRIM(COALESCE(s."group", '') || ' ' || COALESCE(s.delivery, '')) AS label,
              s.place, s.max_size,
              ch.id AS chain_id, ch.name AS chain_name, ch.color AS chain_color,
              ch.corresponding_fridge AS fridge,
              s.weight_group_id, wg.name AS weight_group_name,
              COALESCE(wg.multiplier, 1) AS multiplier,
              cnt.amount_of_people AS people
          FROM site_count cnt
          JOIN site s         ON s.id = cnt.site_id AND s.archived_at IS NULL
          JOIN site_chain ch  ON ch.id = s.chain_id
          LEFT JOIN weight_group wg ON wg.id = s.weight_group_id
        WHERE cnt.menu_id = $1
        ORDER BY COALESCE(ch.corresponding_fridge, ch.name), ch.name, label`,
      [menuId],
    );
    return rows.map(r => ({ ...r, siteId: r.site_id, label: r.label || r.place || `#${r.site_id}` }))
      .map(({ site_id: _drop, ...rest }) => rest);
  }

  private async loadSheets(menuId: number): Promise<SheetRow[]> {
    return db.select<SheetRow>(
      `SELECT ps.*, mm.meal_id, m.name AS meal_name, mm.status AS meal_status,
              a.name AS allergen_name, a.color AS allergen_color
          FROM production_sheet ps
          JOIN menu_meal mm ON mm.id = ps.menu_meal_id
          JOIN meal m       ON m.id = mm.meal_id
          LEFT JOIN allergen a ON a.id = ps.allergen_id
        WHERE ps.menu_id = $1
        ORDER BY mm.id, ps.allergen_id IS NOT NULL, ps.id`,
      [menuId],
    );
  }

  private async loadAllergenCounts(menuId: number): Promise<AllergenDayCount[]> {
    const allergens = await db.select<{ id: number; name: string; color: string | null }>(
      `SELECT DISTINCT a.id, a.name, a.color
          FROM menu_meal_allergen mma
          JOIN menu_meal mm ON mm.id = mma.menu_meal_id
          JOIN allergen a   ON a.id = mma.allergen_id
        WHERE mm.menu_id = $1 AND a.is_alternative_offered = 1 AND a.archived_at IS NULL
        ORDER BY a.name`,
      [menuId],
    );
    const counts = await db.select<{ site_id: number; allergen_id: number; people: number }>(
      `SELECT site_id, allergen_id, amount_of_people AS people
          FROM allergen_count WHERE menu_id = $1`,
      [menuId],
    );
    return allergens.map(a => ({
      allergenId: a.id,
      allergenName: a.name,
      color: a.color,
      perSite: Object.fromEntries(
        counts.filter(c => c.allergen_id === a.id).map(c => [c.site_id, c.people])),
    }));
  }

  /** ─── Calculation assembly ──────────────────────────────────── */

  /** Everything buildViews needs, loaded once. Read-only. */
  private async computeViews(menuId: number): Promise<MealGroup[]> {
    const [sites, meals, sheets, allergenCounts] = await Promise.all([
      this.loadSites(menuId),
      this.loadMenuMeals(menuId),
      this.loadSheets(menuId),
      this.loadAllergenCounts(menuId),
    ]);
    return this.buildViews(sites, meals, sheets, allergenCounts);
  }

  /**
    * Turns rows into sheets with live numbers. This is the ONLY place that knows
    * how to feed buildProduction — components never do maths.
    */
  private async buildViews(
    sites: DaySite[],
    meals: MenuMealRow[],
    sheets: SheetRow[],
    allergenCounts: AllergenDayCount[],
  ): Promise<MealGroup[]> {
    // A dish can override a weight group ("les petits mangeurs" get half a fish).
    const overrides = await db.select<{ meal_id: number; weight_group_id: number; multiplier: number }>(
      `SELECT meal_id, weight_group_id, multiplier FROM meal_weight_group_override`,
    );
    const overrideFor = (mealId: number, weightGroupId: number): number | null =>
      overrides.find(o => o.meal_id === mealId && o.weight_group_id === weightGroupId)?.multiplier ?? null;

    // container.formula depends on the meal's OWN height, so cache per height.
    const ratioCache = new Map<number, Record<string, number>>();
    const ratiosFor = async (height: number) => {
      if (!ratioCache.has(height)) ratioCache.set(height, await productionPrefillService.ratios(height));
      return ratioCache.get(height)!;
    };

    const groups: MealGroup[] = [];
    for (const meal of meals) {
      const own = sheets.filter(s => s.menu_meal_id === meal.id);
      if (own.length === 0) continue;
      const ratios = await ratiosFor(meal.delivery_height);
      const weighted = own.filter(s => s.ignore_weight === 0);
      const shares = weighted.map(s => s.fraction);

      const views: SheetView[] = own.map(sheet => {
        const isAlternative = sheet.allergen_id != null;
        const perSite = allergenCounts.find(a => a.allergenId === sheet.allergen_id)?.perSite ?? {};

        const calcSites: CalcSite[] = sites.map(site => ({
          siteId: site.siteId,
          label: site.label,
          place: site.place,
          chainId: site.chainId,
          chainName: site.chainName,
          chainColor: site.chainColor,
          fridge: site.fridge,
          chainOrder: 0,                       // sites arrive already in fridge order
          ratio: ratios[site.maxSize] ?? 1,
          multiplier: overrideFor(meal.meal_id, site.weightGroupId) ?? site.multiplier,
          // The standard sheet feeds EVERYONE; the alternative only the declared people.
          people: isAlternative ? (perSite[site.siteId] ?? 0) : site.people,
        }));

        const calc: CalcResult = buildProduction({
          unitType: meal.unit_type,
          quantityPerPerson: sheet.ignore_weight === 0
            ? meal.quantity_per_person * sheet.fraction
            : 0,
          maxPerFullContainer: sheet.max_weight_per_container,
          sites: calcSites,
        });

        return {
          sheet,
          mealId: meal.meal_id,
          mealName: meal.meal_name,
          allergenName: sheet.allergen_name,
          allergenColor: sheet.allergen_color,
          mealStatus: meal.status,
          effectiveStatus: sheet.status ?? meal.status,
          calc,
          fractionTotal: fractionTotal(shares),
        };
      });

      groups.push({
        menuMealId: meal.id,
        mealId: meal.meal_id,
        mealName: meal.meal_name,
        unitType: meal.unit_type,
        quantityPerPerson: meal.quantity_per_person,
        status: this.rollup(views.map(v => v.effectiveStatus)),
        sheets: views,
      });
    }
    return groups;
  }

  /** done only when every part is done, todo only when every part is still to do. */
  private rollup(statuses: ProductionStatus[]): ProductionStatus {
    if (statuses.length === 0) return 'todo';
    if (statuses.every(s => s === 'done')) return 'done';
    if (statuses.every(s => s === 'todo')) return 'todo';
    return 'doing';
  }

  /** ─── Snapshot persistence (lock-free: runs inside the caller's lock) ── */

  private async persistLines(menuId: number): Promise<void> {
    await db.execute(
      `DELETE FROM production_sheet_line
        WHERE production_sheet_id IN (SELECT id FROM production_sheet WHERE menu_id = $1)`,
      [menuId],
    );

    const [views, meals, sheets] = await Promise.all([
      this.computeViews(menuId),
      this.loadMenuMeals(menuId),
      this.loadSheets(menuId),
    ]);

    for (const group of views) {
      const meal = meals.find(m => m.id === group.menuMealId)!;
      for (const view of group.sheets) {
        const sheet = sheets.find(s => s.id === view.sheet.id)!;
        const qpp = sheet.ignore_weight === 0 ? meal.quantity_per_person * sheet.fraction : 0;
        for (const line of view.calc.lines) {
          await db.execute(
            `INSERT INTO production_sheet_line
                (production_sheet_id, site_id, chain_id, quantity_per_person, weight_multiplier,
                unit_type, amount_of_people, total_amount, max_weight_per_container,
                container_count, amount_per_container, amount_spread)
              VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [sheet.id, line.site.siteId, line.site.chainId, qpp, line.site.multiplier,
              meal.unit_type, line.site.people, line.amount, line.capacity,
              line.containers, line.perContainer, line.spread],
          );
        }
      }
    }
  }

  /** ─── Mutations (one lock each) ─────────────────────────────── */

  async setPeople(menuId: number, siteId: number, people: number): Promise<void> {
    await db.withLock(async () => {
      await db.execute(
        `INSERT INTO site_count (menu_id, site_id, amount_of_people) VALUES ($1,$2,$3)
          ON CONFLICT(menu_id, site_id) DO UPDATE SET amount_of_people = excluded.amount_of_people`,
        [menuId, siteId, Math.max(0, Math.round(people))],
      );
      await this.persistLines(menuId);
    });
  }

  async addSite(menuId: number, siteId: number, people = 0): Promise<void> {
    await db.withLock(async () => {
      await db.execute(
        `INSERT OR IGNORE INTO site_count (menu_id, site_id, amount_of_people) VALUES ($1,$2,$3)`,
        [menuId, siteId, people],
      );
      await this.persistLines(menuId);
    });
  }

  /** Deselecting a site removes it from every sheet of the day. */
  async removeSite(menuId: number, siteId: number): Promise<void> {
    await db.withLock(async () => {
      await db.execute(`DELETE FROM site_count WHERE menu_id = $1 AND site_id = $2`, [menuId, siteId]);
      await db.execute(`DELETE FROM allergen_count WHERE menu_id = $1 AND site_id = $2`, [menuId, siteId]);
      await db.execute(
        `DELETE FROM production_sheet_line
          WHERE site_id = $2
            AND production_sheet_id IN (SELECT id FROM production_sheet WHERE menu_id = $1)`,
        [menuId, siteId],
      );
    });
  }

  async setAllergenCount(menuId: number, siteId: number, allergenId: number, people: number): Promise<void> {
    await db.withLock(async () => {
      await db.execute(
        `INSERT INTO allergen_count (menu_id, site_id, allergen_id, amount_of_people)
          VALUES ($1,$2,$3,$4)
          ON CONFLICT(menu_id, site_id, allergen_id)
          DO UPDATE SET amount_of_people = excluded.amount_of_people`,
        [menuId, siteId, allergenId, Math.max(0, Math.round(people))],
      );
      await this.persistLines(menuId);
    });
  }

  /**
    * Split a meal into parts (Teriyaki → "Sauce" + "Poulet").
    * The base sheet automatically takes the complement, so the meal still adds to 1.
    */
  async createPart(input: {
    menuMealId: number; name: string; fraction: number; ignoreWeight: boolean;
  }): Promise<number> {
    const base = await db.selectOne<{ menu_id: number }>(
      `SELECT menu_id FROM production_sheet WHERE menu_meal_id = $1 AND allergen_id IS NULL
        ORDER BY id LIMIT 1`,
      [input.menuMealId],
    );
    if (!base) throw new Error('Aucune fiche standard pour ce plat — ouvrez d’abord le jour.');
    const meal = await this.loadMenuMeal(input.menuMealId);
    if (!meal) throw new Error('menu_meal introuvable.');

    return db.withLock(async () => {
      const id = await this.insertSheet(
        base.menu_id, meal, null, input.name,
        input.ignoreWeight ? 0 : input.fraction,
        input.ignoreWeight ? 1 : 0,
      );
      if (!input.ignoreWeight) await this.balanceFractions(input.menuMealId, null);
      await this.persistLines(base.menu_id);
      return id;
    });
  }

  /** Alternative sheets can be split too (e.g. a separate sauce for the alternatives). */
  async createAlternativePart(input: {
    menuMealId: number; allergenId: number; name: string; fraction: number;
  }): Promise<number> {
    const base = await db.selectOne<{ menu_id: number }>(
      `SELECT menu_id FROM production_sheet
        WHERE menu_meal_id = $1 AND allergen_id = $2 ORDER BY id LIMIT 1`,
      [input.menuMealId, input.allergenId],
    );
    if (!base) throw new Error('Aucune fiche alternative pour ce plat.');
    const meal = await this.loadMenuMeal(input.menuMealId);
    if (!meal) throw new Error('menu_meal introuvable.');

    return db.withLock(async () => {
      const id = await this.insertSheet(base.menu_id, meal, input.allergenId, input.name, input.fraction, 0);
      await this.balanceFractions(input.menuMealId, input.allergenId);
      await this.persistLines(base.menu_id);
      return id;
    });
  }

  /**
    * Rebalance is done on SPLIT and on DELETE only.
    * When the user types a fraction by hand we never touch the siblings — that is the
    * explicit "I know it doesn't add to 1" case, and the UI shows the warning badge.
    */
  private async balanceFractions(menuMealId: number, allergenId: number | null): Promise<void> {
    const rows = await db.select<{ id: number; fraction: number }>(
      `SELECT id, fraction FROM production_sheet
        WHERE menu_meal_id = $1 AND IFNULL(allergen_id, 0) = IFNULL($2, 0) AND ignore_weight = 0
        ORDER BY id`,
      [menuMealId, allergenId],
    );
    if (rows.length < 2) return;
    const [base, ...others] = rows;
    const wanted = remainingFraction(others.map(o => o.fraction));
    if (Math.abs(base.fraction - wanted) > 1e-4) {
      await db.execute(`UPDATE production_sheet SET fraction = $1 WHERE id = $2`, [wanted, base.id]);
    }
  }

  async renameSheet(sheetId: number, name: string): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE production_sheet SET name = $1 WHERE id = $2`, [name, sheetId]));
  }

  async setFraction(sheetId: number, fraction: number): Promise<void> {
    const menuId = await this.menuIdOf(sheetId);
    await db.withLock(async () => {
      await db.execute(
        `UPDATE production_sheet SET fraction = $1, ignore_weight = 0 WHERE id = $2`,
        [Math.min(1, Math.max(0, fraction)), sheetId],
      );
      await this.persistLines(menuId);
    });
  }

  /** A topping: keeps its own line in the sheet but contributes no quantity. */
  async setIgnoreWeight(sheetId: number, ignore: boolean): Promise<void> {
    const menuId = await this.menuIdOf(sheetId);
    await db.withLock(async () => {
      await db.execute(`UPDATE production_sheet SET ignore_weight = $1 WHERE id = $2`,
        [ignore ? 1 : 0, sheetId]);
      await this.persistLines(menuId);
    });
  }

  /** Grams (or units) for the GN 1/1. Every other format is derived from it. */
  async setMaxWeight(sheetId: number, maxWeight: number): Promise<void> {
    const menuId = await this.menuIdOf(sheetId);
    await db.withLock(async () => {
      await db.execute(
        `UPDATE production_sheet SET max_weight_per_container = $1 WHERE id = $2`,
        [Math.max(0, maxWeight), sheetId],
      );
      await this.persistLines(menuId);
    });
  }

  /**
    * A meal cooked as ONE sheet shares its status with the menu (single source of truth).
    * Once split, each part keeps its own and the menu shows the rollup.
    */
  async setStatus(sheetId: number, status: ProductionStatus): Promise<void> {
    await db.withLock(async () => {
      const sheet = await db.selectOne<{ menu_meal_id: number; allergen_id: number | null }>(
        `SELECT menu_meal_id, allergen_id FROM production_sheet WHERE id = $1`, [sheetId]);
      if (!sheet) return;

      const standard = await db.selectOne<{ n: number }>(
        `SELECT COUNT(*) AS n FROM production_sheet
          WHERE menu_meal_id = $1 AND allergen_id IS NULL`,
        [sheet.menu_meal_id],
      );
      const unsplit = sheet.allergen_id == null && (standard?.n ?? 0) <= 1;

      if (unsplit) {
        await db.execute(`UPDATE menu_meal SET status = $1 WHERE id = $2`, [status, sheet.menu_meal_id]);
        await db.execute(`UPDATE production_sheet SET status = NULL WHERE id = $1`, [sheetId]);
      } else {
        await db.execute(`UPDATE production_sheet SET status = $1 WHERE id = $2`, [status, sheetId]);
      }
    });
  }

  async deleteSheet(sheetId: number): Promise<void> {
    const sheet = await db.selectOne<{ menu_id: number; menu_meal_id: number; allergen_id: number | null }>(
      `SELECT menu_id, menu_meal_id, allergen_id FROM production_sheet WHERE id = $1`, [sheetId]);
    if (!sheet) return;
    await db.withLock(async () => {
      // ON DELETE CASCADE removes the lines (foreign_keys is ON).
      await db.execute(`DELETE FROM production_sheet WHERE id = $1`, [sheetId]);
      await this.balanceFractions(sheet.menu_meal_id, sheet.allergen_id);
      await this.persistLines(sheet.menu_id);
    });
  }

  private async menuIdOf(sheetId: number): Promise<number> {
    const row = await db.selectOne<{ menu_id: number }>(
      `SELECT menu_id FROM production_sheet WHERE id = $1`, [sheetId]);
    if (!row) throw new Error('Fiche de production introuvable.');
    return row.menu_id;
  }

  /** ─── Dashboard (reads the snapshot, no recalculation) ──────── */

  async listRange(fromDate: string, toDate: string): Promise<ProductionSummary[]> {
    const rows = await db.select<Record<string, unknown>>(
      `SELECT ps.id AS sheet_id, mn.date, sv.name AS serving_name,
              me.name AS meal_name, ps.name AS sheet_name,
              a.name AS allergen_name, a.color AS allergen_color,
              COALESCE(ps.status, mm.status) AS status,
              COUNT(DISTINCT psl.site_id) AS sites,
              COALESCE(SUM(psl.container_count), 0) AS containers,
              COALESCE(SUM(psl.total_amount), 0) AS amount,
              MAX(psl.unit_type) AS unit_type
          FROM production_sheet ps
          JOIN menu mn      ON mn.id = ps.menu_id
          JOIN serving sv   ON sv.id = mn.serving_id
          JOIN menu_meal mm ON mm.id = ps.menu_meal_id
          JOIN meal me      ON me.id = mm.meal_id
          LEFT JOIN allergen a ON a.id = ps.allergen_id
          LEFT JOIN production_sheet_line psl ON psl.production_sheet_id = ps.id
        WHERE mn.date BETWEEN $1 AND $2 AND mn.closure_type IS NULL
        GROUP BY ps.id
        ORDER BY mn.date, sv.name, me.name, ps.allergen_id IS NOT NULL, ps.id`,
      [fromDate, toDate],
    );
    return rows.map(r => ({
      sheetId: Number(r.sheet_id),
      date: String(r.date),
      servingName: String(r.serving_name),
      mealName: String(r.meal_name),
      sheetName: String(r.sheet_name),
      allergenName: (r.allergen_name as string | null) ?? null,
      allergenColor: (r.allergen_color as string | null) ?? null,
      status: (r.status as ProductionStatus) ?? 'todo',
      sites: Number(r.sites),
      containers: Number(r.containers),
      amount: Number(r.amount),
      unitType: (r.unit_type as UnitType) ?? 'weight',
    }));
  }

  /** ─── Per-meal weight-group overrides (edited from the meal page) ── */

  async listWeightOverrides(mealId: number): Promise<{ weightGroupId: number; multiplier: number }[]> {
    const rows = await db.select<{ weight_group_id: number; multiplier: number }>(
      `SELECT weight_group_id, multiplier FROM meal_weight_group_override WHERE meal_id = $1`,
      [mealId],
    );
    return rows.map(r => ({ weightGroupId: r.weight_group_id, multiplier: r.multiplier }));
  }

  async setWeightOverride(mealId: number, weightGroupId: number, multiplier: number | null): Promise<void> {
    await db.withLock(async () => {
      await db.execute(
        `DELETE FROM meal_weight_group_override WHERE meal_id = $1 AND weight_group_id = $2`,
        [mealId, weightGroupId],
      );
      if (multiplier != null && !Number.isNaN(multiplier)) {
        await db.execute(
          `INSERT INTO meal_weight_group_override (meal_id, weight_group_id, multiplier) VALUES ($1,$2,$3)`,
          [mealId, weightGroupId, multiplier],
        );
      }
    });
  }
}

export const productionService = new ProductionService();
