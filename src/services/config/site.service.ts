import { db } from "../database/db.service";
import { moveOrderedRecord } from "../database/order.service";

export interface SiteChain {
  id: number;
  name: string;
  color: string | null;
  corresponding_fridge: string | null;
  archived_at: string | null;
  position: number;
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
  max_size: '1/1' | '1/2' | '1/3';
  archived_at: string | null;
  position: number;
  chain_name?: string | null;
  chain_color?: string | null;
  weight_group_name?: string | null;
}

export interface SiteMaxContainer {
  site_id: number;
  container_id: number;
  max_weight: number;
}

class SiteService {
  async list(): Promise<Site[]> {
    return db.select<Site>(
      `SELECT s.*,
              sc.name AS chain_name,
              sc.color AS chain_color,
              wg.name AS weight_group_name
       FROM site s
       LEFT JOIN site_chain sc  ON sc.id = s.chain_id
       LEFT JOIN weight_group wg ON wg.id = s.weight_group_id
       WHERE s.archived_at IS NULL
       ORDER BY sc.position, sc.id, s.position, s.id`,
    );
  }


  async get(id: number): Promise<Site | null> {
    return db.selectOne<Site>(`SELECT * FROM site WHERE id = $1`, [id]);
  }

  async create(input: {
    chainId: number;
    weightGroupId: number;
    maxSize?: '1/1' | '1/2' | '1/3';
    group?: string;
    delivery?: string;
    place?: string;
  }): Promise<number> {
    return db.withLock(async () => {
      const id = await db.nextId();
      await db.execute(
        `INSERT INTO site (id, "group", delivery, place, chain_id, weight_group_id, max_size, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7,
                 COALESCE((SELECT MAX(position) + 1 FROM site WHERE chain_id = $5), 0))`,
        [id, input.group ?? null, input.delivery ?? null, input.place ?? null,
         input.chainId, input.weightGroupId, input.maxSize ?? '1/1'],
      );
      return id;
    });
  }

  async move(id: number, direction: -1 | 1): Promise<void> {
    await moveOrderedRecord("site", id, direction);
  }

  async update(
    id: number,
    patch: Partial<Pick<Site, 'group' | 'delivery' | 'place' | 'chain_id' | 'weight_group_id'>> & {
      max_size?: '1/1' | '1/2' | '1/3';
    },
  ): Promise<void> {
    await db.withLock(() =>
      db.execute(
        `UPDATE site
         SET "group" = COALESCE($1, "group"),
             delivery = COALESCE($2, delivery),
             place = COALESCE($3, place),
             chain_id = COALESCE($4, chain_id),
             position = CASE
               WHEN $4 IS NOT NULL AND $4 <> chain_id
                 THEN COALESCE((SELECT MAX(position) + 1 FROM site other WHERE other.chain_id = $4), 0)
               ELSE position
             END,
             weight_group_id = COALESCE($5, weight_group_id),
             max_size = COALESCE($6, max_size)
         WHERE id = $7`,
        [patch.group ?? null, patch.delivery ?? null, patch.place ?? null,
         patch.chain_id ?? null, patch.weight_group_id ?? null, patch.max_size ?? null, id],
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
    return db.select<SiteChain>(
      `SELECT * FROM site_chain WHERE archived_at IS NULL ORDER BY position, id`,
    );
  }

  async createChain(name: string, color?: string, fridge?: string): Promise<number> {
    return db.withLock(async () => {
      const id = await db.nextId();
      await db.execute(
        `INSERT INTO site_chain (id, name, color, corresponding_fridge, position)
         VALUES ($1, $2, $3, $4, COALESCE((SELECT MAX(position) + 1 FROM site_chain), 0))`,
        [id, name, color ?? null, fridge ?? null],
      );
      return id;
    });
  }

  async moveChain(id: number, direction: -1 | 1): Promise<void> {
    await moveOrderedRecord("site_chain", id, direction);
  }

  async updateChain(
    id: number,
    patch: Partial<Pick<SiteChain, 'name' | 'color' | 'corresponding_fridge'>>,
  ): Promise<void> {
    await db.withLock(() =>
      db.execute(
        `UPDATE site_chain
         SET name = COALESCE($1, name),
             color = COALESCE($2, color),
             corresponding_fridge = COALESCE($3, corresponding_fridge)
         WHERE id = $4`,
        [patch.name ?? null, patch.color ?? null, patch.corresponding_fridge ?? null, id],
      ),
    );
  }

  async archiveChain(id: number): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE site_chain SET archived_at = datetime('now') WHERE id = $1`, [id]),
    );
  }

  // ---- weight_group (nested reference list) ---------------------------

  async listWeightGroups(): Promise<WeightGroup[]> {
    return db.select<WeightGroup>(`SELECT * FROM weight_group WHERE archived_at IS NULL ORDER BY name`);
  }

  async createWeightGroup(name: string, multiplier: number): Promise<number> {
    return db.withLock(async () => {
      const id = await db.nextId();
      await db.execute(
        `INSERT INTO weight_group (id, name, multiplier) VALUES ($1, $2, $3)`,
        [id, name, multiplier],
      );
      return id;
    });
  }

  async updateWeightGroup(
    id: number,
    patch: Partial<Pick<WeightGroup, 'name' | 'multiplier'>>,
  ): Promise<void> {
    await db.withLock(() =>
      db.execute(
        `UPDATE weight_group
         SET name = COALESCE($1, name),
             multiplier = COALESCE($2, multiplier)
         WHERE id = $3`,
        [patch.name ?? null, patch.multiplier ?? null, id],
      ),
    );
  }

  async archiveWeightGroup(id: number): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE weight_group SET archived_at = datetime('now') WHERE id = $1`, [id]),
    );
  }
}

export const siteService = new SiteService();
