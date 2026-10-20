import { db } from "../database/db.service";

export interface Allergen {
  id: number;
  name: string;
  is_alternative_offered: boolean; // 0/1
  color: string | null;
  symbol: string | null;
  archived_at: string | null;
}

class AllergenService {
  async list(): Promise<Allergen[]> {
    return db.select<Allergen>(
      `SELECT * FROM allergen WHERE archived_at IS NULL ORDER BY name`,
    );
  }

  async create(
    name: string,
    opts: { alternative?: boolean; color?: string; symbol?: string } = {},
  ): Promise<number> {
    return db.withLock(async () => {
      await db.execute(
        `INSERT INTO allergen (name, is_alternative_offered, color, symbol)
         VALUES ($1, $2, $3, $4)`,
        [name, opts.alternative ? 1 : 0, opts.color ?? null, opts.symbol ?? null],
      );
      const row = await db.selectOne<{ id: number }>(`SELECT last_insert_rowid() AS id`);
      return row!.id;
    });
  }

  async update(
    id: number,
    patch: Partial<Pick<Allergen, 'name' | 'color' | 'symbol'>> & { alternative?: boolean },
  ): Promise<void> {
    await db.withLock(() =>
      db.execute(
        `UPDATE allergen
         SET name = COALESCE($1, name),
             is_alternative_offered = COALESCE($2, is_alternative_offered),
             color = COALESCE($3, color),
             symbol = COALESCE($4, symbol)
         WHERE id = $5`,
        [patch.name ?? null, patch.alternative == null ? null : patch.alternative ? 1 : 0,
         patch.color ?? null, patch.symbol ?? null, id],
      ),
    );
  }

  async archive(id: number): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE allergen SET archived_at = datetime('now') WHERE id = $1`, [id]),
    );
  }
}

export const allergenService = new AllergenService();
