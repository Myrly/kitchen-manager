/**
 * Everything that comes from the PAST, so the production page opens already filled:
 *   · which sites are delivered today, and how many people each one has
 *   · how many people carry each allergen
 *   · the GN 1/1 container of a meal and the max weight last used for it
 *
 * Rule: we walk back WEEK BY WEEK on the same weekday (headcounts differ from Monday
 * to Friday — many parents are home on Friday), skipping closed days, up to 3 weeks.
 * No data at all after 3 weeks → start fresh (banquets, brand-new sites).
 *
 * All methods are READ-ONLY: they return rows, the caller writes them inside its lock.
 */
import { db } from './database/db.service';
import { localDate } from '../core/dates';
import { GN_RATIO_FALLBACK } from '../core/production.calc';

const MAX_WEEKS_BACK = 3;
const REFERENCE_SIZE = '1/1';

export interface PrefilledSite { siteId: number; people: number; }
export interface PrefilledAllergenCount { siteId: number; allergenId: number; people: number; }

function dateMinusWeeks(iso: string, weeks: number): string {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() - 7 * weeks);
  return localDate(d);
}

class ProductionPrefillService {
  /**
   * First open menu, same weekday, going back up to 3 weeks, that is not closed
   * AND actually holds data. Null when there is nothing to copy.
   */
  private async walkBack(
    date: string,
    servingId: number,
    hasData: (menuId: number) => Promise<boolean>,
  ): Promise<{ menuId: number; date: string } | null> {
    for (let w = 1; w <= MAX_WEEKS_BACK; w++) {
      const prev = dateMinusWeeks(date, w);
      const menu = await db.selectOne<{ id: number; closure_type: string | null }>(
        `SELECT id, closure_type FROM menu WHERE date = $1 AND serving_id = $2`,
        [prev, servingId],
      );
      if (!menu || menu.closure_type) continue;      // absent or holiday/vacation → keep looking
      if (await hasData(menu.id)) return { menuId: menu.id, date: prev };
    }
    return null;
  }

  private countRows(table: string) {
    return async (menuId: number): Promise<boolean> => {
      const row = await db.selectOne<{ n: number }>(
        `SELECT COUNT(*) AS n FROM ${table} WHERE menu_id = $1`, [menuId]);
      return (row?.n ?? 0) > 0;
    };
  }

  /** Sites + headcounts to copy for a day, or null when this day starts from scratch. */
  async sites(date: string, servingId: number):
    Promise<{ sourceDate: string; rows: PrefilledSite[] } | null> {
    const source = await this.walkBack(date, servingId, this.countRows('site_count'));
    if (!source) return null;
    // Archived sites are skipped: they must not resurrect on the next week's sheet.
    const rows = await db.select<PrefilledSite & { site_id: number }>(
      `SELECT sc.site_id, sc.amount_of_people AS people
         FROM site_count sc
         JOIN site s ON s.id = sc.site_id AND s.archived_at IS NULL
        WHERE sc.menu_id = $1`,
      [source.menuId],
    );
    return rows.length ? { sourceDate: source.date, rows } : null;
  }

  /** Allergen headcounts to copy for a day. */
  async allergenCounts(date: string, servingId: number):
    Promise<{ sourceDate: string; rows: PrefilledAllergenCount[] } | null> {
    const source = await this.walkBack(date, servingId, this.countRows('allergen_count'));
    if (!source) return null;
    const rows = await db.select<PrefilledAllergenCount & { site_id: number; allergen_id: number }>(
      `SELECT ac.site_id, ac.allergen_id, ac.amount_of_people AS people
         FROM allergen_count ac
         JOIN site s    ON s.id = ac.site_id    AND s.archived_at IS NULL
         JOIN allergen a ON a.id = ac.allergen_id AND a.archived_at IS NULL
        WHERE ac.menu_id = $1`,
      [source.menuId],
    );
    return rows.length ? { sourceDate: source.date, rows } : null;
  }

  /**
   * The GN 1/1 of the meal's OWN height (a meal is 5 cm or 10 cm; sites never decide that).
   * Falls back to the largest container available at that height.
   */
  async referenceContainer(mealId: number): Promise<{ id: number; formula: number } | null> {
    const exact = await db.selectOne<{ id: number; formula: number | null }>(
      `SELECT c.id, c.formula
         FROM container c
         JOIN meal m ON m.id = $1
        WHERE c.archived_at IS NULL
          AND c.height = m.delivery_height
          AND c.size = '${REFERENCE_SIZE}'
        ORDER BY c.id
        LIMIT 1`,
      [mealId],
    );
    if (exact) return { id: exact.id, formula: exact.formula ?? GN_RATIO_FALLBACK[REFERENCE_SIZE] };

    return db.selectOne<{ id: number; formula: number }>(
      `SELECT c.id, COALESCE(c.formula, 1) AS formula
         FROM container c
         JOIN meal m ON m.id = $1
        WHERE c.archived_at IS NULL AND c.height = m.delivery_height
        ORDER BY COALESCE(c.formula, 0) DESC, c.id
        LIMIT 1`,
      [mealId],
    );
  }

  /** capacity(size) → container.formula, for one height. 1/3 is 0.3, not 0.3333. */
  async ratios(height: number): Promise<Record<string, number>> {
    const rows = await db.select<{ size: string; formula: number | null }>(
      `SELECT size, formula FROM container
        WHERE archived_at IS NULL AND height = $1`,
      [height],
    );
    const out: Record<string, number> = {};
    for (const r of rows) {
      out[r.size] = r.formula ?? GN_RATIO_FALLBACK[r.size as '1/1' | '1/2' | '1/3'] ?? 1;
    }
    return out;
  }

  /**
   * Max content of the GN 1/1: what was typed last time this meal was produced,
   * else the catalogue value, else 0 (the sheet shows it as "à compléter").
   */
  async maxWeightPerContainer(mealId: number, containerId: number): Promise<number> {
    const last = await db.selectOne<{ max_weight_per_container: number }>(
      `SELECT ps.max_weight_per_container
         FROM production_sheet ps
         JOIN menu mn   ON mn.id = ps.menu_id
         JOIN menu_meal mm ON mm.id = ps.menu_meal_id
        WHERE mm.meal_id = $1 AND ps.container_id = $2 AND ps.max_weight_per_container > 0
        ORDER BY mn.date DESC, ps.id DESC
        LIMIT 1`,
      [mealId, containerId],
    );
    if (last) return last.max_weight_per_container;

    const catalogue = await db.selectOne<{ max_weight: number }>(
      `SELECT max_weight FROM meal_container WHERE meal_id = $1 AND container_id = $2`,
      [mealId, containerId],
    );
    return catalogue?.max_weight ?? 0;
  }
}

export const productionPrefillService = new ProductionPrefillService();