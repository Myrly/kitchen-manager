import { db } from "./database/db.service";

export interface MealRow {
  id: number;
  name: string;
  meal_type_id: number;
  culinary_group_id: number | null;
  type_name: string | null;
  type_color: string | null;
  culinary_group_name: string | null;
  delivery_height: number;
  family: string | null;
  // latest feedback (from most recent menu_meal)
  taste_rating: string | null;
  comeback_level: string | null;
  prep_difficulty: string | null;
  // set only by listArchived()
  archived_at?: string | null;
  // future menus this meal is planned on — used to warn before archiving
  upcoming?: number;
}

class MealService {
  async list(): Promise<MealRow[]> {
    return db.select<MealRow>(
      `SELECT m.id, m.name, m.meal_type_id, m.culinary_group_id, m.delivery_height, m.family,
              mt.name  AS type_name,
              mt.color AS type_color,
              cg.name AS culinary_group_name,
              (SELECT taste_rating    FROM menu_meal mm WHERE mm.meal_id = m.id
                 ORDER BY mm.id DESC LIMIT 1) AS taste_rating,
              (SELECT comeback_level  FROM menu_meal mm WHERE mm.meal_id = m.id
                 ORDER BY mm.id DESC LIMIT 1) AS comeback_level,
              (SELECT prep_difficulty FROM menu_meal mm WHERE mm.meal_id = m.id
                 ORDER BY mm.id DESC LIMIT 1) AS prep_difficulty,
              (SELECT COUNT(DISTINCT mn.id) FROM menu_meal mm
                 JOIN menu mn ON mn.id = mm.menu_id
                WHERE mm.meal_id = m.id AND mn.date >= date('now')) AS upcoming
       FROM meal m
       LEFT JOIN meal_type mt ON mt.id = m.meal_type_id
       LEFT JOIN culinary_group cg ON cg.id = m.culinary_group_id
       WHERE m.archived_at IS NULL
       ORDER BY cg.position, cg.id, m.name`,
    );
  }

  async listArchived(): Promise<MealRow[]> {
    return db.select<MealRow>(
      `SELECT m.id, m.name, m.meal_type_id, m.culinary_group_id, m.delivery_height, m.archived_at,
              mt.name  AS type_name,
              mt.color AS type_color,
              cg.name AS culinary_group_name
       FROM meal m
       LEFT JOIN meal_type mt ON mt.id = m.meal_type_id
       LEFT JOIN culinary_group cg ON cg.id = m.culinary_group_id
       WHERE m.archived_at IS NOT NULL
       ORDER BY m.archived_at DESC`,
    );
  }

  async listFamilies(): Promise<{ name: string; meals: number }[]> {
     return db.select<{ name: string; meals: number }>(
       `SELECT family AS name, COUNT(*) AS meals
          FROM meal
         WHERE archived_at IS NULL AND family IS NOT NULL AND family <> ''
         GROUP BY family
         ORDER BY family`,
     );
   }

  async findByName(name: string): Promise<MealRow | null> {
    const rows = await db.select<MealRow>(
      `SELECT m.id, m.name, m.meal_type_id, m.delivery_height, m.archived_at,
              mt.name AS type_name
        FROM meal m
        LEFT JOIN meal_type mt ON mt.id = m.meal_type_id
        WHERE lower(m.name) = lower($1)
        ORDER BY m.archived_at IS NULL DESC, m.id DESC
        LIMIT 1`,
      [name.trim()],
    );
    return rows[0] ?? null;
  }

  async create(input: {
    name: string; mealTypeId: number; deliveryHeight: number;
    culinaryGroupId?: number | null; family?: string | null;
  }): Promise<number> {
    return db.withLock(async () => {
      const id = await db.nextId();
      const row = await db.executeReturning<{ id: number }>(
        `INSERT INTO meal (id, name, meal_type_id, culinary_group_id, delivery_height, family)
          VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [id, input.name, input.mealTypeId, input.culinaryGroupId ?? null,
          input.deliveryHeight, input.family?.trim() || null],
      );
      if (!row) throw new Error('meal: insert failed');
      return row.id;
    });
  }

  /**
   * Soft delete. menu_meal rows keep referencing the meal, so past menus,
   * feedback and production sheets stay intact — the meal just leaves the
   * catalogue (list(), the quick-add picker, rotation candidates).
   */
  async archive(id: number): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE meal SET archived_at = $1 WHERE id = $2`,
        [new Date().toISOString(), id]),   // ISO 8601, per the schema conventions
    );
  }

  async unarchive(id: number): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE meal SET archived_at = NULL WHERE id = $1`, [id]));
  }

  /**
    * Name prefixes shared by ≥2 active meals ("Pizza" for Pizza 4 fromages /
    * Pizza norvégienne). A convention detector, not a source of truth: the user
    * confirms it, then assignFamily materialises it into meal.family.
    */
  async nameStems(): Promise<{ stem: string; label: string; count: number }[]> {
    return db.select<{ stem: string; label: string; count: number }>(
      `SELECT lower(TRIM(substr(name, 1, instr(name || ' ', ' ') - 1))) AS stem,
              MIN(substr(name, 1, instr(name || ' ', ' ') - 1))        AS label,
              COUNT(*)                                                 AS count
          FROM meal
        WHERE archived_at IS NULL
        GROUP BY stem
        HAVING count >= 2
        ORDER BY count DESC, stem`,
    );
  }

  /** Active meals belonging to a family, or matching it as a name prefix. */
  async familyMembers(family: string): Promise<MealRow[]> {
    const f = family.trim();
    if (!f) return [];
    return db.select<MealRow>(
      `SELECT m.id, m.name, m.meal_type_id, m.delivery_height, m.family,
              mt.name AS type_name, mt.color AS type_color
          FROM meal m
          LEFT JOIN meal_type mt ON mt.id = m.meal_type_id
        WHERE m.archived_at IS NULL
          AND ( m.family = $1
              OR lower(m.name) = lower($1)
              OR lower(m.name) LIKE lower($1) || ' %' )
        ORDER BY m.name`,
      [f],
    );
  }

  /**
    * Tag the prefix matches that have no family yet. Returns the ids it stamped,
    * so the UI can say "3 plats ont rejoint la famille".
    * Already-tagged meals are never reassigned — explicit wins over convention.
    */
  async assignFamily(family: string): Promise<number[]> {
    const f = family.trim();
    if (!f) return [];
    const rows = await db.select<{ id: number }>(
      `SELECT id FROM meal
        WHERE archived_at IS NULL AND family IS NULL
          AND ( lower(name) = lower($1) OR lower(name) LIKE lower($1) || ' %' )`,
      [f],
    );
    const ids = rows.map(r => r.id);
    if (ids.length === 0) return ids;
    await db.withLock(() =>
      db.execute(
        `UPDATE meal SET family = $1
          WHERE archived_at IS NULL AND family IS NULL
            AND ( lower(name) = lower($1) OR lower(name) LIKE lower($1) || ' %' )`,
        [f],
      ),
    );
    return ids;
  }

  /** Manual override from the meals table. Empty string clears it. */
  async setFamily(id: number, family: string | null): Promise<void> {
    const value = family?.trim() || null;
    await db.withLock(() =>
      db.execute(`UPDATE meal SET family = $1 WHERE id = $2`, [value, id]));
  }

  async setCulinaryGroup(id: number, groupId: number | null): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE meal SET culinary_group_id = $1 WHERE id = $2`, [groupId, id]));
  }

}

export const mealService = new MealService();
