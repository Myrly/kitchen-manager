import { db } from './database/db.service';

export interface MenuCard {
  id: number;
  date: string;
  serving_id: number;
  closure_type: string | null;
  production_batch_id: number | null;
  production_status: string | null;
  status: 'todo' | 'doing' | 'done';   // derived
  meals: MenuMealRow[];
}

export interface MenuMealRow {
  id: number;
  meal_id: number;
  meal_name: string;
  type_color: string | null;
  quantity_per_person: number;
  unit_type: string;
  status: string;
  taste_rating: string | null;
  comeback_level: string | null;
  prep_difficulty: string | null;
  feedback_note: string | null;
  allergens: string | null;
}

class MenuService {
  async listYears(): Promise<number[]> {
    const rows = await db.select<{ year: number }>(
      `SELECT DISTINCT CAST(strftime('%Y', date) AS INTEGER) AS year
         FROM menu
        WHERE strftime('%Y', date) IS NOT NULL
        ORDER BY year DESC`,
    );
    return rows.map(row => row.year);
  }

  /** The menu for one (date, serving), or null. */
  async getMenu(date: string, servingId: number): Promise<MenuCard | null> {
    const menu = await db.selectOne<{
      id: number;
      closure_type: string | null;
      production_batch_id: number | null;
      production_status: string | null;
    }>(
      `SELECT m.id, m.closure_type, b.id AS production_batch_id, b.status AS production_status
         FROM menu m
         LEFT JOIN production_batch b ON b.menu_id = m.id
        WHERE m.date = $1 AND m.serving_id = $2`,
      [date, servingId],
    );
    if (!menu) return null;

    const meals = await db.select<MenuMealRow>(
      `SELECT mm.id, mm.meal_id, mm.quantity_per_person, mm.unit_type, mm.status,
              mm.taste_rating, mm.comeback_level, mm.prep_difficulty, mm.feedback_note,
              m.name AS meal_name, mt.color AS type_color,
              (SELECT json_group_array(json_object('id', a.id, 'name', a.name, 'color', a.color))
                 FROM menu_meal_allergen mma
                 JOIN allergen a ON a.id = mma.allergen_id
                WHERE mma.menu_meal_id = mm.id) AS allergens
       FROM menu_meal mm
       JOIN meal m            ON m.id = mm.meal_id
       LEFT JOIN meal_type mt ON mt.id = m.meal_type_id
       WHERE mm.menu_id = $1
       ORDER BY mt.position IS NULL, mt.position, m.name`,
      [menu.id],
    ) ?? [];

    return {
      id: menu.id, date, serving_id: servingId,
      closure_type: menu.closure_type,
      production_batch_id: menu.production_batch_id,
      production_status: menu.production_status,
      meals,
      status: this.rollup(meals),
    };
  }

  private rollup(meals: MenuMealRow[]): 'todo' | 'doing' | 'done' {
    if (meals.length === 0) return 'todo';
    if (meals.every(m => m.status === 'done')) return 'done';
    if (meals.some(m => m.status !== 'todo')) return 'doing';
    return 'todo';
  }

  /** Create the menu row for (date, serving) if absent. Returns menu id. */
  async ensureMenu(date: string, servingId: number): Promise<number> {
    if (!servingId) throw new Error('Aucun service sélectionné.');
    const existing = await db.selectOne<{ id: number }>(
      `SELECT id FROM menu WHERE date = $1 AND serving_id = $2`, [date, servingId]);
    if (existing) return existing.id;
    return db.withLock(async () => {
      const id = await db.nextId();
      const row = await db.executeReturning<{ id: number }>(
        `INSERT INTO menu (id, date, serving_id) VALUES ($1, $2, $3) RETURNING id`,
        [id, date, servingId],
      );
      return row!.id;
    });
  }

  async addMeal(menuId: number, mealId: number, quantity: number, unitType: 'weight' | 'count'): Promise<void> {
      await db.withLock(async () => {
        await this.assertMenuUnlocked(menuId);
        // ONE insert. The previous version also ran a plain INSERT before this one,
        // which is why the meal appeared twice.
        const id = await db.nextId();
        const row = await db.executeReturning<{ id: number }>(
          `INSERT INTO menu_meal (id, menu_id, meal_id, quantity_per_person, unit_type)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [id, menuId, mealId, quantity, unitType],
        );
        const newId = row?.id;
        if (!newId) throw new Error('menu_meal: insert failed');

        // Inherit allergens from this meal's most recent occurrence (by menu date).
        // Split in two steps: positional params inside INSERT…SELECT are the fragile
        // part, and this is debuggable. mm.id <> $2 skips the row we just created.
        const source = await db.selectOne<{ menu_meal_id: number }>(
          `SELECT mm.id AS menu_meal_id
             FROM menu_meal mm
             JOIN menu mn ON mn.id = mm.menu_id
            WHERE mm.meal_id = $1 AND mm.id <> $2
            ORDER BY mn.date DESC, mm.id DESC
            LIMIT 1`,
          [mealId, newId],
        );
        if (!source) return;

        const allergens = await db.select<{ allergen_id: number }>(
          `SELECT allergen_id FROM menu_meal_allergen WHERE menu_meal_id = $1`,
          [source.menu_meal_id],
        );
        for (const a of allergens) {
          await db.execute(
            `INSERT OR IGNORE INTO menu_meal_allergen (menu_meal_id, allergen_id) VALUES ($1, $2)`,
            [newId, a.allergen_id],
          );
        }
      });
    }

  async removeMeal(menuMealId: number): Promise<void> {
    await db.withLock(async () => {
      await this.assertMenuMealUnlocked(menuMealId);
      await db.execute(`DELETE FROM menu_meal_allergen WHERE menu_meal_id = $1`, [menuMealId]);
      await db.execute(`DELETE FROM menu_meal WHERE id = $1`, [menuMealId]);
    });
  }

  async updateQuantity(menuMealId: number, quantity: number, unit?: 'weight' | 'count'): Promise<void> {
    await db.withLock(async () => {
      await this.assertMenuMealUnlocked(menuMealId);
      await db.execute(
        `UPDATE menu_meal SET quantity_per_person = $1, unit_type = COALESCE($2, unit_type) WHERE id = $3`,
        [quantity, unit ?? null, menuMealId]);
    });
  }

  async setMealStatus(menuMealId: number, status: string): Promise<void> {
    await db.withLock(async () => {
      await this.assertMenuMealUnlocked(menuMealId);
      await db.execute(`UPDATE menu_meal SET status = $1 WHERE id = $2`, [status, menuMealId]);
    });
  }

  /** Only allowed when the meal is done — guard in UI too. */
  async setFeedback(menuMealId: number, f: {
    taste_rating?: string; comeback_level?: string; prep_difficulty?: string; feedback_note?: string;
  }): Promise<void> {
    await db.withLock(async () => {
      await this.assertMenuMealUnlocked(menuMealId);
      await db.execute(
        `UPDATE menu_meal SET
           taste_rating = COALESCE($1, taste_rating),
           comeback_level = COALESCE($2, comeback_level),
           prep_difficulty = COALESCE($3, prep_difficulty),
           feedback_note = COALESCE($4, feedback_note)
         WHERE id = $5`,
        [f.taste_rating ?? null, f.comeback_level ?? null,
         f.prep_difficulty ?? null, f.feedback_note ?? null, menuMealId],
      );
    });
  }

  async setClosure(date: string, servingId: number, closureType: string | null): Promise<void> {
    if (!servingId) throw new Error('Aucun service sélectionné.');
    await db.withLock(async () => {
      const menu = await db.selectOne<{ id: number }>(
        `SELECT id FROM menu WHERE date = $1 AND serving_id = $2`,
        [date, servingId],
      );
      if (menu) await this.assertMenuUnlocked(menu.id);
      const id = await db.nextId();
      await db.execute(
        `INSERT INTO menu (id, date, serving_id, closure_type)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT(date, serving_id)
         DO UPDATE SET closure_type = excluded.closure_type`,
        [id, date, servingId, closureType],
      );
    });
  }

  async allergensFor(menuMealId: number): Promise<number[]> {
    const rows = await db.select<{ allergen_id: number }>(
      `SELECT allergen_id FROM menu_meal_allergen WHERE menu_meal_id = $1`, [menuMealId]);
    return rows.map(r => r.allergen_id);
  }

  /** Replace the allergen set for one menu_meal (history lives on this row). */
  async setAllergens(menuMealId: number, allergenIds: number[]): Promise<void> {
    await db.withLock(async () => {
      await this.assertMenuMealUnlocked(menuMealId);
      await db.execute(`DELETE FROM menu_meal_allergen WHERE menu_meal_id = $1`, [menuMealId]);
      for (const a of allergenIds) {
        await db.execute(
          `INSERT OR IGNORE INTO menu_meal_allergen (menu_meal_id, allergen_id) VALUES ($1, $2)`,
          [menuMealId, a],
        );
      }
    });
  }

  private async assertMenuMealUnlocked(menuMealId: number): Promise<void> {
    const row = await db.selectOne<{ menu_id: number }>(
      `SELECT menu_id FROM menu_meal WHERE id = $1`,
      [menuMealId],
    );
    if (row) await this.assertMenuUnlocked(row.menu_id);
  }

  private async assertMenuUnlocked(menuId: number): Promise<void> {
    const batch = await db.selectOne<{ id: number }>(
      `SELECT id FROM production_batch WHERE menu_id = $1`,
      [menuId],
    );
    if (batch) throw new Error('Ce menu est verrouillé car sa production a été lancée.');
  }
}
export const menuService = new MenuService();
