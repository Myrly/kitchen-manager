import { db } from "../database/db.service";
import { moveOrderedRecord } from "../database/order.service";

export interface CulinaryGroup {
  id: number;
  name: string;
  position: number;
  archived_at: string | null;
}

class CulinaryGroupService {
  async list(): Promise<CulinaryGroup[]> {
    return db.select<CulinaryGroup>(
      `SELECT * FROM culinary_group
        WHERE archived_at IS NULL
        ORDER BY position, id`,
    );
  }

  async create(name: string): Promise<number> {
    const normalizedName = name.trim();
    if (!normalizedName) throw new Error("Le nom de la catégorie ne peut pas être vide.");
    return db.withLock(async () => {
      const id = await db.nextId();
      await db.execute(
        `INSERT INTO culinary_group (id, name, position)
         VALUES ($1, $2, COALESCE((SELECT MAX(position) + 1 FROM culinary_group), 0))`,
        [id, normalizedName],
      );
      return id;
    });
  }

  async update(id: number, name: string): Promise<void> {
    await db.withLock(() => db.execute(
      `UPDATE culinary_group SET name = $1 WHERE id = $2`,
      [name, id],
    ));
  }

  async move(id: number, direction: -1 | 1): Promise<void> {
    await moveOrderedRecord("culinary_group", id, direction);
  }

  async archive(id: number): Promise<void> {
    await db.withLock(() => db.execute(
      `UPDATE culinary_group SET archived_at = datetime('now') WHERE id = $1`,
      [id],
    ));
  }
}

export const culinaryGroupService = new CulinaryGroupService();
