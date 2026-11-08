import { db } from "../database/db.service";
import { moveOrderedRecord } from "../database/order.service";

export interface Serving {
  id: number;
  name: string;
  valid_days: string;
  position: number;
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
  async list(): Promise<(Serving & { current_price: number | null })[]> {
    const rows = await db.select<Serving>(
      `SELECT * FROM serving WHERE archived_at IS NULL ORDER BY position, id`,
    );
    return Promise.all(rows.map(async r => ({
      ...r,
      current_price: await this.currentPrice(r.id),
    })));
  }

  async create(name: string, price?: number, validDays?: string[]): Promise<number> {
    return db.withLock(async () => {
      const id = await db.nextId();
      await db.execute(
        `INSERT INTO serving (id, name, valid_days, position)
         VALUES ($1, $2, $3, COALESCE((SELECT MAX(position) + 1 FROM serving), 0))`,
        [id, name, (validDays && validDays.length ? validDays : ['1','2','3','4','5']).join(',')],
      );

      if (price != null && !Number.isNaN(price)) {
        const priceId = await db.nextId();
        await db.execute(
          `INSERT INTO serving_price (id, serving_id, price, valid_from) VALUES ($1, $2, $3, $4)`,
          [priceId, id, price, new Date().toISOString().slice(0, 10)]);
      }

      return id;
    });
  }

  async move(id: number, direction: -1 | 1): Promise<void> {
    await moveOrderedRecord("serving", id, direction);
  }

  async update(id: number, patch: { name?: string; price?: number; valid_days?: string[] }): Promise<void> {
    await db.withLock(async () => {
      await db.execute(
        `UPDATE serving SET name = COALESCE($1, name),
                            valid_days = COALESCE($3, valid_days)
         WHERE id = $2`,
        [patch.name ?? null, id, patch.valid_days?.length ? patch.valid_days.join(',') : null],
      );
      if (patch.price != null && !Number.isNaN(patch.price)) {
        const current = await this.currentPrice(id);
        if (current !== patch.price) {
          const today = new Date().toISOString().slice(0, 10);
          await db.execute(`UPDATE serving_price SET valid_to = $1 WHERE serving_id = $2 AND valid_to IS NULL`, [today, id]);
          const priceId = await db.nextId();
          await db.execute(
            `INSERT INTO serving_price (id, serving_id, price, valid_from) VALUES ($1, $2, $3, $4)`,
            [priceId, id, patch.price, today],
          );
        }
      }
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
        `INSERT INTO serving_price (id, serving_id, price, valid_from) VALUES ($1, $2, $3, $4)`,
        [await db.nextId(), servingId, newPrice, validFrom],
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
