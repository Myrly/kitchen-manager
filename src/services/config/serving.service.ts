import { db } from "../database/db.service";

export interface Serving {
  id: number;
  name: string;
  color: string | null;
  archived_at: string | null;
}

export interface ServingPrice {
  id: number;
  serving_id: number;
  price: number;
  valid_from: string;
  valid_to: string | null;
}

class ServingService {
  async list(): Promise<Serving[]> {
    return db.select<Serving>(
      `SELECT * FROM serving WHERE archived_at IS NULL ORDER BY name`,
    );
  }

  async create(name: string, color?: string): Promise<number> {
    return db.withLock(async () => {
      await db.execute(`INSERT INTO serving (name, color) VALUES ($1, $2)`, [name, color ?? null]);
      const row = await db.selectOne<{ id: number }>(`SELECT last_insert_rowid() AS id`);
      return row!.id;
    });
  }

  async archive(id: number): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE serving SET archived_at = datetime('now') WHERE id = $1`, [id]),
    );
  }

  // ---- Price history (append-only, never UPDATE) ----------------------

  /** The price that applies on a given date. */
  async priceOn(servingId: number, date: string): Promise<number | null> {
    const row = await db.selectOne<ServingPrice>(
      `SELECT * FROM serving_price
       WHERE serving_id = $1 AND valid_from <= $2
         AND (valid_to IS NULL OR valid_to >= $2)
       ORDER BY valid_from DESC LIMIT 1`,
      [servingId, date],
    );
    return row?.price ?? null;
  }

  /** Current active price (valid_to IS NULL). */
  async currentPrice(servingId: number): Promise<number | null> {
    const row = await db.selectOne<ServingPrice>(
      `SELECT * FROM serving_price WHERE serving_id = $1 AND valid_to IS NULL`,
      [servingId],
    );
    return row?.price ?? null;
  }

  /**
   * Change price: close the old range, open a new one.
   * This is the ONLY way prices change — never an UPDATE.
   */
  async changePrice(servingId: number, newPrice: number, validFrom: string): Promise<void> {
    await db.withLock(async () => {
      // Close the currently-active range
      await db.execute(
        `UPDATE serving_price SET valid_to = $1 WHERE serving_id = $2 AND valid_to IS NULL`,
        [validFrom, servingId],
      );
      // Open the new one
      await db.execute(
        `INSERT INTO serving_price (serving_id, price, valid_from) VALUES ($1, $2, $3)`,
        [servingId, newPrice, validFrom],
      );
    });
  }

  async priceHistory(servingId: number): Promise<ServingPrice[]> {
    return db.select<ServingPrice>(
      `SELECT * FROM serving_price WHERE serving_id = $1 ORDER BY valid_from DESC`,
      [servingId],
    );
  }
}

export const servingService = new ServingService();
