import { db } from "../database/db.service";

export interface MealType {
  id: number;
  name: string;
  color: string | null;
  archived_at: string | null;
}

class MealTypeService {
  async list(): Promise<MealType[]> {
    return db.select<MealType>(
      `SELECT id, name, color, position
          FROM meal_type
        WHERE archived_at IS NULL
        ORDER BY position IS NULL, position, name`,
    );
  }

  async listAll(): Promise<MealType[]> {
    return db.select<MealType>(`SELECT * FROM meal_type ORDER BY archived_at IS NOT NULL, name`);
  }

  async create(name: string, color?: string): Promise<number> {
    return db.withLock(async () => {
      await db.execute(
        `INSERT INTO meal_type (name, color) VALUES ($1, $2)`,
        [name, color ?? null],
      );
      const row = await db.selectOne<{ id: number }>(`SELECT last_insert_rowid() AS id`);
      return row!.id;
    });
  }

  async update(id: number, patch: Partial<Pick<MealType, 'name' | 'color'>>): Promise<void> {
    await db.withLock(() =>
      db.execute(
        `UPDATE meal_type SET name = COALESCE($1, name), color = COALESCE($2, color) WHERE id = $3`,
        [patch.name ?? null, patch.color ?? null, id],
      ),
    );
  }

  async move(id: number, dir: -1 | 1): Promise<void> {
    await db.withLock(async () => {
      // First reorder on a fresh table: rank the current order, then swap.
      const rows = await db.select<{ id: number }>(
        `SELECT id FROM meal_type WHERE archived_at IS NULL
          ORDER BY position IS NULL, position, name`,
      );
      if (rows.length < 2) return;

      await db.execute(`UPDATE meal_type SET position = NULL WHERE 1 = 0`); // no-op, keeps types honest
      for (let i = 0; i < rows.length; i++) {
        await db.execute(`UPDATE meal_type SET position = $1 WHERE id = $2`, [i, rows[i].id]);
      }

      const idx = rows.findIndex(r => r.id === id);
      const swap = idx + dir;
      if (idx < 0 || swap < 0 || swap >= rows.length) return;

      await db.execute(`UPDATE meal_type SET position = $1 WHERE id = $2`, [swap, id]);
      await db.execute(`UPDATE meal_type SET position = $1 WHERE id = $2`, [idx, rows[swap].id]);
    });
  }

  async archive(id: number): Promise<void> {
    await db.withLock(() =>
      db.execute(
        `UPDATE meal_type SET archived_at = datetime('now') WHERE id = $1`,
        [id],
      ),
    );
  }
}

export const mealTypeService = new MealTypeService();
