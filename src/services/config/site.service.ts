import { db } from "../database/db.service";

export interface SiteChain {
  id: number;
  name: string;
  color: string | null;
  corresponding_fridge: string | null;
  archived_at: string | null;
}

export interface WeightGroup {
  id: number;
  name: string;
  multiplier: number | null;
  archived_at: string | null;
}

export interface Site {
  id: number;
  group: string | null;
  delivery: string | null;
  place: string | null;
  chain_id: number;
  weight_group_id: number;
  archived_at: string | null;
}

export interface SiteMaxContainer {
  site_id: number;
  container_id: number;
  max_weight: number;
}

class SiteService {
  async list(): Promise<Site[]> {
    return db.select<Site>(`SELECT * FROM site WHERE archived_at IS NULL ORDER BY place`);
  }

  async get(id: number): Promise<Site | null> {
    return db.selectOne<Site>(`SELECT * FROM site WHERE id = $1`, [id]);
  }

  async create(input: {
    chainId: number;
    weightGroupId: number;
    group?: string;
    delivery?: string;
    place?: string;
  }): Promise<number> {
    return db.withLock(async () => {
      await db.execute(
        `INSERT INTO site ("group", delivery, place, chain_id, weight_group_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [input.group ?? null, input.delivery ?? null, input.place ?? null,
         input.chainId, input.weightGroupId],
      );
      const row = await db.selectOne<{ id: number }>(`SELECT last_insert_rowid() AS id`);
      return row!.id;
    });
  }

  async update(
    id: number,
    patch: Partial<Pick<Site, 'group' | 'delivery' | 'place' | 'chain_id' | 'weight_group_id'>>,
  ): Promise<void> {
    await db.withLock(() =>
      db.execute(
        `UPDATE site
         SET "group" = COALESCE($1, "group"),
             delivery = COALESCE($2, delivery),
             place = COALESCE($3, place),
             chain_id = COALESCE($4, chain_id),
             weight_group_id = COALESCE($5, weight_group_id)
         WHERE id = $6`,
        [patch.group ?? null, patch.delivery ?? null, patch.place ?? null,
         patch.chain_id ?? null, patch.weight_group_id ?? null, id],
      ),
    );
  }

  async archive(id: number): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE site SET archived_at = datetime('now') WHERE id = $1`, [id]),
    );
  }

  // ---- site_max_container (allowed formats per site) ------------------

  async allowedContainers(siteId: number): Promise<SiteMaxContainer[]> {
    return db.select<SiteMaxContainer>(
      `SELECT * FROM site_max_container WHERE site_id = $1`,
      [siteId],
    );
  }

  /** Replace the whole allowed-set for a site (simplest for a checkbox UI). */
  async setAllowedContainers(siteId: number, rows: { containerId: number; maxWeight: number }[]): Promise<void> {
    await db.withLock(async () => {
      await db.execute(`DELETE FROM site_max_container WHERE site_id = $1`, [siteId]);
      for (const r of rows) {
        await db.execute(
          `INSERT INTO site_max_container (site_id, container_id, max_weight) VALUES ($1, $2, $3)`,
          [siteId, r.containerId, r.maxWeight],
        );
      }
    });
  }

  // ---- site_chain (nested reference list) -----------------------------

  async listChains(): Promise<SiteChain[]> {
    return db.select<SiteChain>(`SELECT * FROM site_chain WHERE archived_at IS NULL ORDER BY name`);
  }

  async createChain(name: string, color?: string, fridge?: string): Promise<number> {
    return db.withLock(async () => {
      await db.execute(
        `INSERT INTO site_chain (name, color, corresponding_fridge) VALUES ($1, $2, $3)`,
        [name, color ?? null, fridge ?? null],
      );
      const row = await db.selectOne<{ id: number }>(`SELECT last_insert_rowid() AS id`);
      return row!.id;
    });
  }

  // ---- weight_group (nested reference list) ---------------------------

  async listWeightGroups(): Promise<WeightGroup[]> {
    return db.select<WeightGroup>(`SELECT * FROM weight_group WHERE archived_at IS NULL ORDER BY name`);
  }

  async createWeightGroup(name: string, multiplier: number): Promise<number> {
    return db.withLock(async () => {
      await db.execute(`INSERT INTO weight_group (name, multiplier) VALUES ($1, $2)`, [name, multiplier]);
      const row = await db.selectOne<{ id: number }>(`SELECT last_insert_rowid() AS id`);
      return row!.id;
    });
  }
}

export const siteService = new SiteService();
