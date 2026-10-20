import { db } from "../database/db.service";

export interface Container {
  id: number;
  name: string;
  size: string;     // '1/1' | '1/2' | '1/3'
  height: number;   // 5 | 10 | ...
  capacity: number | null;
  formula: number | null;
  picture: string | null;
  archived_at: string | null;
}

class ContainerService {
  /** Optional filter by height — the meal.delivery_height picker uses this. */
  async list(height?: number): Promise<Container[]> {
    if (height != null) {
      return db.select<Container>(
        `SELECT * FROM container WHERE archived_at IS NULL AND height = $1 ORDER BY size, height`,
        [height],
      );
    }
    return db.select<Container>(
      `SELECT * FROM container WHERE archived_at IS NULL ORDER BY size, height`,
    );
  }

  async create(input: {
    name: string; size: string; height: number;
    capacity?: number; formula?: number; picture?: string;
  }): Promise<number> {
    return db.withLock(async () => {
      await db.execute(
        `INSERT INTO container (name, size, height, capacity, formula, picture)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [input.name, input.size, input.height, input.capacity ?? null,
         input.formula ?? null, input.picture ?? null],
      );
      const row = await db.selectOne<{ id: number }>(`SELECT last_insert_rowid() AS id`);
      return row!.id;
    });
  }

  async archive(id: number): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE container SET archived_at = datetime('now') WHERE id = $1`, [id]),
    );
  }
}

export const containerService = new ContainerService();
