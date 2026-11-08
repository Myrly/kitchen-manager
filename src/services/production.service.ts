import { db, type SqlTransactionStatement } from './database/db.service';
import { calculateContainers } from './production-calculation';

export interface ProductionPart {
  id: number;
  production_item_id: number;
  name: string;
  proportion_kind: 'percent' | 'weight' | 'none';
  proportion_value: number | null;
  topping_quantity: number | null;
  unit_type: 'weight' | 'count';
  max_per_gn1_1: number | null;
  no_container: number;
  position: number;
}

export interface ProductionItem {
  id: number;
  batch_id: number;
  menu_meal_id: number | null;
  meal_id: number;
  meal_name: string;
  delivery_height: number;
  quantity_per_person: number;
  unit_type: 'weight' | 'count';
  status: 'ongoing' | 'todo' | 'done' | 'canceled';
  split_enabled: number;
  max_per_gn1_1: number | null;
  no_container: number;
  allow_overfill: number;
  inherited_from_item_id: number | null;
  canceled_at: string | null;
  parts: ProductionPart[];
}

export interface ProductionSite {
  id: number;
  site_id: number;
  site_name: string;
  chain_name: string;
  chain_color: string | null;
  weight_multiplier: number;
  max_size: '1/1' | '1/2' | '1/3';
  included: number;
  people_count: number;
}

export interface ProductionBatch {
  id: number;
  menu_id: number;
  date: string;
  serving_id: number;
  serving_name: string;
  status: 'todo' | 'ongoing' | 'done' | 'canceled';
  printed_at: string | null;
  sites: ProductionSite[];
  items: ProductionItem[];
}

export interface ProductionContainerPlan {
  site: ProductionSite;
  part: ProductionPart | null;
  total: number;
  capacity: number | null;
  amounts: number[];
  unitType: 'weight' | 'count';
  noContainer: boolean;
}

export interface ProductionMealPlan {
  item: ProductionItem;
  sites: ProductionContainerPlan[];
}

interface MenuMealSource {
  id: number;
  meal_id: number;
  meal_name: string;
  delivery_height: number;
  quantity_per_person: number;
  unit_type: 'weight' | 'count';
}

interface ProductionRecipe {
  splitEnabled: number;
  maxPerGn1_1: number | null;
  noContainer: number;
  allowOverfill: number;
  inheritedFromMealId: number | null;
  parts: Omit<ProductionPart, 'id' | 'production_item_id'>[];
}

class ProductionService {
  async isMenuLocked(menuId: number): Promise<number | null> {
    const batch = await db.selectOne<{ id: number }>(
      `SELECT id FROM production_batch WHERE menu_id = $1`,
      [menuId],
    );
    return batch?.id ?? null;
  }

  async start(menuId: number): Promise<number> {
    return db.withLock(async () => {
      const existing = await db.selectOne<{ id: number }>(
        `SELECT id FROM production_batch WHERE menu_id = $1`,
        [menuId],
      );
      if (existing) return existing.id;

      const menu = await db.selectOne<{ id: number; date: string; serving_id: number; closure_type: string | null }>(
        `SELECT id, date, serving_id, closure_type FROM menu WHERE id = $1`,
        [menuId],
      );
      if (!menu || menu.closure_type) throw new Error('Ce menu ne peut pas être mis en production.');

      const sourceMeals = await this.menuMeals(menuId);
      if (!sourceMeals.length) throw new Error('Ajoutez au moins un plat au menu avant de lancer la production.');

      const batchId = await db.nextId();
      const statements: SqlTransactionStatement[] = [{
        query: `INSERT INTO production_batch (id, menu_id, date, serving_id) VALUES ($1, $2, $3, $4)`,
        values: [batchId, menu.id, menu.date, menu.serving_id],
      }];

      const previousBatchId = await this.previousWeekBatch(menu.date, menu.serving_id);
      await this.appendSiteRows(statements, batchId, previousBatchId);

      const itemIds = new Map<number, number>();
      const recipes: Array<{ source: MenuMealSource; itemId: number; recipe: ProductionRecipe }> = [];
      for (const source of sourceMeals) {
        const recipe = await this.recipeForMeal(source.meal_id, menu.date, batchId);
        const itemId = await this.appendItem(statements, batchId, source, recipe);
        itemIds.set(source.meal_id, itemId);
        recipes.push({ source, itemId, recipe });
      }
      for (const { itemId, recipe } of recipes) {
        const inheritedId = recipe.inheritedFromMealId
          ? itemIds.get(recipe.inheritedFromMealId) ?? null
          : null;
        if (inheritedId) {
          statements.push({
            query: `UPDATE production_item SET inherited_from_item_id = $1 WHERE id = $2`,
            values: [inheritedId, itemId],
          });
        }
      }
      await db.executeTransaction(statements);
      return batchId;
    });
  }

  async get(batchId: number): Promise<ProductionBatch | null> {
    await this.reconcileMenuItems(batchId);
    const batch = await db.selectOne<Omit<ProductionBatch, 'sites' | 'items'> & { id: number }>(
      `SELECT b.id, b.menu_id, b.date, b.serving_id, b.status, b.printed_at,
              s.name AS serving_name
         FROM production_batch b
         JOIN serving s ON s.id = b.serving_id
        WHERE b.id = $1`,
      [batchId],
    );
    if (!batch) return null;

    const sites = await db.select<ProductionSite>(
      `SELECT ps.id, ps.site_id, ps.included, ps.people_count,
              COALESCE(
                NULLIF(TRIM(COALESCE(s."group", '') ||
                  CASE WHEN NULLIF(TRIM(COALESCE(s.delivery, '')), '') IS NULL
                       THEN '' ELSE ' · ' || TRIM(s.delivery) END), ''),
                'Site'
              ) AS site_name,
              COALESCE(sc.name, '') AS chain_name, sc.color AS chain_color,
              ps.weight_multiplier, ps.max_size
         FROM production_site ps
         JOIN site s ON s.id = ps.site_id
         LEFT JOIN site_chain sc ON sc.id = s.chain_id
        WHERE ps.batch_id = $1
        ORDER BY sc.position, sc.id, s.position, s.id`,
      [batchId],
    );
    const items = await db.select<Omit<ProductionItem, 'parts'>>(
      `SELECT * FROM production_item
        WHERE batch_id = $1
        ORDER BY id`,
      [batchId],
    );
    const itemParts = await db.select<ProductionPart>(
      `SELECT p.* FROM production_item_part p
         JOIN production_item i ON i.id = p.production_item_id
        WHERE i.batch_id = $1
        ORDER BY p.position, p.id`,
      [batchId],
    );
    return {
      ...batch,
      sites,
      items: items.map(item => ({
        ...item,
        parts: itemParts.filter(part => part.production_item_id === item.id),
      })),
    };
  }

  async listActive(): Promise<{ id: number; date: string; serving_name: string; status: string; meal_count: number }[]> {
    return db.select(
      `SELECT b.id, b.date, s.name AS serving_name, b.status,
              (SELECT COUNT(*) FROM production_item i
                WHERE i.batch_id = b.id AND i.status != 'canceled') AS meal_count
         FROM production_batch b
         JOIN serving s ON s.id = b.serving_id
        WHERE b.status IN ('todo','ongoing')
        ORDER BY b.date, s.position, s.id`,
    );
  }

  async listAll(): Promise<{ id: number; date: string; serving_name: string; status: string; meal_count: number }[]> {
    return db.select(
      `SELECT b.id, b.date, s.name AS serving_name, b.status,
              (SELECT COUNT(*) FROM production_item i
                WHERE i.batch_id = b.id AND i.status != 'canceled') AS meal_count
         FROM production_batch b
         JOIN serving s ON s.id = b.serving_id
        ORDER BY b.date DESC, s.position, s.id`,
    );
  }

  async setSite(siteRowId: number, patch: { included?: boolean; peopleCount?: number }): Promise<void> {
    if (patch.peopleCount !== undefined
      && (!Number.isInteger(patch.peopleCount) || patch.peopleCount < 0)) {
      throw new Error('Le nombre de personnes doit être un entier positif ou nul.');
    }
    const columns: string[] = [];
    const values: unknown[] = [];
    if (patch.included !== undefined) {
      columns.push(`included = $${values.length + 1}`);
      values.push(patch.included ? 1 : 0);
    }
    if (patch.peopleCount !== undefined) {
      columns.push(`people_count = $${values.length + 1}`);
      values.push(patch.peopleCount);
    }
    if (!columns.length) return;
    values.push(siteRowId);
    await db.withLock(async () => {
      const row = await db.selectOne<{ status: string }>(
        `SELECT b.status FROM production_site ps
           JOIN production_batch b ON b.id = ps.batch_id WHERE ps.id = $1`,
        [siteRowId],
      );
      this.assertBatchEditable(row?.status);
      await db.execute(
        `UPDATE production_site SET ${columns.join(', ')} WHERE id = $${values.length}`,
        values,
      );
    });
  }

  async updateItem(
    item: ProductionItem,
    patch: Partial<Pick<ProductionItem,
      'quantity_per_person' | 'unit_type' | 'status' | 'split_enabled' | 'max_per_gn1_1' | 'no_container'
      | 'allow_overfill' | 'inherited_from_item_id'>>,
  ): Promise<void> {
    if (patch.quantity_per_person !== undefined
      && (!Number.isFinite(patch.quantity_per_person) || patch.quantity_per_person < 0)) {
      throw new Error('La quantité par personne doit être positive ou nulle.');
    }
    if (patch.max_per_gn1_1 !== undefined
      && patch.max_per_gn1_1 !== null
      && (!Number.isFinite(patch.max_per_gn1_1) || patch.max_per_gn1_1 < 0)) {
      throw new Error('La capacité GN 1/1 doit être positive ou nulle.');
    }
    const columns: string[] = [];
    const values: unknown[] = [];
    const fieldMap: Array<[keyof typeof patch, string]> = [
      ['quantity_per_person', 'quantity_per_person'],
      ['unit_type', 'unit_type'],
      ['status', 'status'],
      ['split_enabled', 'split_enabled'],
      ['max_per_gn1_1', 'max_per_gn1_1'],
      ['no_container', 'no_container'],
      ['allow_overfill', 'allow_overfill'],
      ['inherited_from_item_id', 'inherited_from_item_id'],
    ];
    for (const [field, column] of fieldMap) {
      if (!(field in patch)) continue;
      columns.push(`${column} = $${values.length + 1}`);
      const value = patch[field];
      values.push(field === 'allow_overfill' || field === 'split_enabled' || field === 'no_container'
        ? (value ? 1 : 0)
        : value);
    }
    if (!columns.length) return;
    values.push(item.id);
    const templateChanged = [
      'split_enabled',
      'max_per_gn1_1',
      'no_container',
      'allow_overfill',
      'inherited_from_item_id',
    ].some(field => field in patch);
    await db.withLock(async () => {
      const batch = await db.selectOne<{ status: string }>(
        `SELECT status FROM production_batch WHERE id = $1`,
        [item.batch_id],
      );
      this.assertBatchEditable(batch?.status);
      if ('inherited_from_item_id' in patch) {
        await this.validateInheritedItem(item, patch.inherited_from_item_id ?? null);
      }
      await db.execute(
        `UPDATE production_item SET ${columns.join(', ')} WHERE id = $${values.length}`,
        values,
      );
      if (patch.status !== undefined) await this.refreshBatchStatus(item.batch_id);
      if (templateChanged) await this.saveRecipeTemplate(item.id);
    });
  }

  async addPart(item: ProductionItem): Promise<void> {
    await db.withLock(async () => {
      await this.assertItemEditable(item.id);
      const id = await db.nextId();
      const position = await db.selectOne<{ position: number }>(
        `SELECT COALESCE(MAX(position) + 1, 0) AS position
           FROM production_item_part WHERE production_item_id = $1`,
        [item.id],
      );
      await db.execute(
        `INSERT INTO production_item_part
          (id, production_item_id, name, proportion_kind, proportion_value,
           topping_quantity, unit_type, max_per_gn1_1, position)
         VALUES ($1, $2, $3, 'percent', 0, NULL, $4, NULL, $5)`,
        [id, item.id, `Partie ${(position?.position ?? 0) + 1}`, item.unit_type, position?.position ?? 0],
      );
      await this.saveRecipeTemplate(item.id);
    });
  }

  async setSplit(item: ProductionItem, enabled: boolean): Promise<void> {
    if (!enabled || item.parts.length >= 2) {
      await this.updateItem(item, { split_enabled: enabled ? 1 : 0 });
      return;
    }

    await db.withLock(async () => {
      await this.assertItemEditable(item.id);
      const currentParts = await db.select<{ id: number; position: number }>(
        `SELECT id, position FROM production_item_part
          WHERE production_item_id = $1 ORDER BY position, id`,
        [item.id],
      );
      if (currentParts.length >= 2) {
        await db.execute(`UPDATE production_item SET split_enabled = 1 WHERE id = $1`, [item.id]);
        await this.saveRecipeTemplate(item.id);
        return;
      }

      const statements: SqlTransactionStatement[] = [{
        query: `UPDATE production_item SET split_enabled = 1 WHERE id = $1`,
        values: [item.id],
      }];
      if (currentParts.length === 1) {
        statements.push({
          query: `UPDATE production_item_part
                     SET proportion_kind = 'percent', proportion_value = 50
                   WHERE id = $1`,
          values: [currentParts[0].id],
        });
      }
      let nextPosition = (currentParts[currentParts.length - 1]?.position ?? -1) + 1;
      for (let index = currentParts.length; index < 2; index++) {
        const id = await db.nextId();
        statements.push({
          query: `INSERT INTO production_item_part
            (id, production_item_id, name, proportion_kind, proportion_value,
             unit_type, position)
           VALUES ($1, $2, $3, 'percent', 50, $4, $5)`,
          values: [id, item.id, `Partie ${index + 1}`, item.unit_type, nextPosition],
        });
        nextPosition++;
      }
      await db.executeTransaction(statements);
      await this.saveRecipeTemplate(item.id);
    });
  }

  async updatePart(partId: number, patch: Partial<ProductionPart>): Promise<void> {
    if (patch.name !== undefined && !patch.name.trim()) {
      throw new Error('Le nom de la partie ne peut pas être vide.');
    }
    for (const value of [patch.proportion_value, patch.topping_quantity, patch.max_per_gn1_1]) {
      if (value !== undefined && value !== null && (!Number.isFinite(value) || value < 0)) {
        throw new Error('Les quantités doivent être positives ou nulles.');
      }
    }
    const allowed: Array<[keyof ProductionPart, string]> = [
      ['name', 'name'],
      ['proportion_kind', 'proportion_kind'],
      ['proportion_value', 'proportion_value'],
      ['topping_quantity', 'topping_quantity'],
      ['unit_type', 'unit_type'],
      ['max_per_gn1_1', 'max_per_gn1_1'],
      ['no_container', 'no_container'],
    ];
    const columns: string[] = [];
    const values: unknown[] = [];
    for (const [field, column] of allowed) {
      if (!(field in patch)) continue;
      columns.push(`${column} = $${values.length + 1}`);
      values.push(patch[field]);
    }
    if (!columns.length) return;
    values.push(partId);
    await db.withLock(async () => {
      await this.assertItemEditable(Number((await db.selectOne<{ production_item_id: number }>(
        `SELECT production_item_id FROM production_item_part WHERE id = $1`,
        [partId],
      ))?.production_item_id));
      await db.execute(
        `UPDATE production_item_part SET ${columns.join(', ')} WHERE id = $${values.length}`,
        values,
      );
      const item = await db.selectOne<{ id: number }>(
        `SELECT production_item_id AS id FROM production_item_part WHERE id = $1`,
        [partId],
      );
      if (item) await this.saveRecipeTemplate(item.id);
    });
  }

  async deletePart(part: ProductionPart): Promise<void> {
    await db.withLock(async () => {
      await this.assertItemEditable(part.production_item_id);
      const item = await db.selectOne<{ split_enabled: number; part_count: number }>(
        `SELECT split_enabled,
                (SELECT COUNT(*) FROM production_item_part WHERE production_item_id = $1) AS part_count
           FROM production_item WHERE id = $1`,
        [part.production_item_id],
      );
      if (item?.split_enabled && item.part_count <= 2) {
        throw new Error('Un plat divisé doit conserver au moins deux parties.');
      }
      await db.execute(`DELETE FROM production_item_part WHERE id = $1`, [part.id]);
      await this.saveRecipeTemplate(part.production_item_id);
    });
  }

  async markPrinted(batchId: number): Promise<void> {
    await db.withLock(async () => {
      const batch = await db.selectOne<{ status: string }>(
        `SELECT status FROM production_batch WHERE id = $1`,
        [batchId],
      );
      this.assertBatchEditable(batch?.status);
      await db.executeTransaction([
        {
          query: `UPDATE production_batch
                     SET printed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
                         status = CASE WHEN status = 'todo' THEN 'ongoing' ELSE status END
                   WHERE id = $1`,
          values: [batchId],
        },
        {
          query: `UPDATE production_item SET status = 'ongoing'
                   WHERE batch_id = $1 AND status = 'todo'`,
          values: [batchId],
        },
      ]);
    });
  }

  async plans(batch: ProductionBatch): Promise<ProductionMealPlan[]> {
    const plansByItem = new Map<number, ProductionMealPlan>();
    const orderedItems: ProductionItem[] = [];
    const visited = new Set<number>();
    const visiting = new Set<number>();
    const orderItem = (item: ProductionItem): void => {
      if (visited.has(item.id)) return;
      if (visiting.has(item.id)) {
        throw new Error('La chaîne de bacs hérités contient une boucle.');
      }
      visiting.add(item.id);
      const parent = batch.items.find(candidate => candidate.id === item.inherited_from_item_id);
      if (parent) orderItem(parent);
      visiting.delete(item.id);
      visited.add(item.id);
      orderedItems.push(item);
    };
    batch.items.forEach(orderItem);

    for (const item of orderedItems) {
      const plans: ProductionContainerPlan[] = [];
      if (item.status === 'canceled') {
        plansByItem.set(item.id, { item, sites: plans });
        continue;
      }
      for (const site of batch.sites.filter(row => row.included && row.people_count > 0)) {
        const weightedPeople = site.people_count * site.weight_multiplier;
        const parts = item.split_enabled
          ? item.parts
          : [{
              id: -item.id,
              production_item_id: item.id,
              name: item.meal_name,
              proportion_kind: 'percent' as const,
              proportion_value: 100,
              topping_quantity: null,
              unit_type: item.unit_type,
              max_per_gn1_1: item.max_per_gn1_1,
              no_container: 0,
              position: 0,
            }];
        const calculatedParts = parts.map(part => {
          const quantityPerPerson = part.proportion_kind === 'percent'
            ? item.quantity_per_person * (part.proportion_value ?? 0) / 100
            : part.proportion_kind === 'weight'
              ? (part.proportion_value ?? 0)
              : 0;
          const total = weightedPeople * quantityPerPerson;
          const noContainer = item.no_container === 1 || part.no_container === 1;
          const result = calculateContainers({
            total: part.proportion_kind === 'none' ? 0 : total,
            unitType: part.proportion_kind === 'none' ? part.unit_type : item.unit_type,
            maxPerGn1_1: part.max_per_gn1_1 ?? item.max_per_gn1_1,
            maxSize: site.max_size,
            allowOverfill: item.allow_overfill === 1,
            noContainer,
          });
          return { part, result, noContainer };
        });

        const parentPlans = item.inherited_from_item_id
          ? plansByItem.get(item.inherited_from_item_id)?.sites.find(plan => plan.site.site_id === site.site_id)
          : undefined;
        const inheritedCount = parentPlans?.amounts.length ?? 0;
        const anchorCount = calculatedParts.reduce(
          (maximum, entry) => Math.max(maximum, entry.result.amounts.length),
          0,
        );
        for (const { part, result, noContainer } of calculatedParts) {
          if (part.proportion_kind === 'none') {
            const count = inheritedCount || anchorCount;
            const amount = part.unit_type === 'count'
              ? Math.round(part.topping_quantity ?? 0)
              : part.topping_quantity ?? 0;
            const total = noContainer
              ? weightedPeople * amount
              : count * amount;
            plans.push({
              site,
              part,
              total: part.unit_type === 'count' ? Math.round(total) : total,
              capacity: result.capacity,
              amounts: noContainer ? [] : Array.from({ length: count }, () => amount),
              unitType: part.unit_type,
              noContainer,
            });
          } else {
            const amounts = inheritedCount && inheritedCount !== result.amounts.length
              ? distribute(result.total, inheritedCount, item.unit_type)
              : result.amounts;
            plans.push({
              site,
              part,
              total: result.total,
              capacity: result.capacity,
              amounts,
              unitType: item.unit_type,
              noContainer,
            });
          }
        }
      }
      plansByItem.set(item.id, { item, sites: plans });
    }
    return batch.items.map(item => {
      const plan = plansByItem.get(item.id);
      if (!plan) throw new Error(`Impossible de calculer la production de « ${item.meal_name} ».`);
      return plan;
    });
  }

  private async menuMeals(menuId: number): Promise<MenuMealSource[]> {
    return db.select<MenuMealSource>(
      `SELECT mm.id, mm.meal_id, m.name AS meal_name, m.delivery_height,
              mm.quantity_per_person, mm.unit_type
         FROM menu_meal mm
         JOIN meal m ON m.id = mm.meal_id
        WHERE mm.menu_id = $1
        ORDER BY mm.id`,
      [menuId],
    );
  }

  private async previousWeekBatch(date: string, servingId: number): Promise<number | null> {
    const [year, month, day] = date.split('-').map(Number);
    const base = new Date(Date.UTC(year, month - 1, day));
    for (let week = 1; week <= 3; week++) {
      const candidate = new Date(base);
      candidate.setUTCDate(candidate.getUTCDate() - week * 7);
      const previousDate = candidate.toISOString().slice(0, 10);
      const previousMenu = await db.selectOne<{ id: number; closure_type: string | null }>(
        `SELECT id, closure_type FROM menu WHERE date = $1 AND serving_id = $2`,
        [previousDate, servingId],
      );
      if (!previousMenu || previousMenu.closure_type) continue;
      const batch = await db.selectOne<{ id: number }>(
        `SELECT id FROM production_batch
          WHERE menu_id = $1 AND status != 'canceled'`,
        [previousMenu.id],
      );
      if (batch) return batch.id;
    }
    return null;
  }

  private async appendSiteRows(
    statements: SqlTransactionStatement[],
    batchId: number,
    previousBatchId: number | null,
  ): Promise<void> {
    const sites = await db.select<{ id: number; max_size: ProductionSite['max_size']; weight_multiplier: number }>(
      `SELECT s.id, s.max_size, COALESCE(wg.multiplier, 1) AS weight_multiplier
         FROM site s
         LEFT JOIN weight_group wg ON wg.id = s.weight_group_id
        WHERE s.archived_at IS NULL
        ORDER BY s.position, s.id`,
    );
    const previousRows = previousBatchId
      ? await db.select<{ site_id: number; included: number; people_count: number }>(
          `SELECT site_id, included, people_count FROM production_site WHERE batch_id = $1`,
          [previousBatchId],
        )
      : [];
    const previousBySite = new Map(previousRows.map(row => [row.site_id, row]));
    for (const site of sites) {
      const id = await db.nextId();
      const previous = previousBySite.get(site.id);
      statements.push({
        query: `INSERT INTO production_site
                  (id, batch_id, site_id, included, people_count, weight_multiplier, max_size)
                VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        values: [
          id, batchId, site.id, previous?.included ?? 1, previous?.people_count ?? 0,
          site.weight_multiplier, site.max_size,
        ],
      });
    }
  }

  private async recipeForMeal(mealId: number, beforeDate: string, beforeBatchId: number): Promise<ProductionRecipe> {
    const lastItem = await db.selectOne<{
      id: number;
      split_enabled: number;
      max_per_gn1_1: number | null;
      no_container: number;
      allow_overfill: number;
      inherited_meal_id: number | null;
    }>(
      `SELECT i.id, i.split_enabled, i.max_per_gn1_1, i.no_container, i.allow_overfill,
              parent.meal_id AS inherited_meal_id
         FROM production_item i
         JOIN production_batch b ON b.id = i.batch_id
         LEFT JOIN production_item parent ON parent.id = i.inherited_from_item_id
        WHERE i.meal_id = $1
          AND (b.date < $2 OR (b.date = $2 AND b.id < $3))
          AND i.status != 'canceled'
        ORDER BY b.date DESC, b.id DESC
        LIMIT 1`,
      [mealId, beforeDate, beforeBatchId],
    );
    if (lastItem) {
      const parts = await db.select<Omit<ProductionPart, 'id' | 'production_item_id'>>(
        `SELECT name, proportion_kind, proportion_value, topping_quantity,
                unit_type, max_per_gn1_1, no_container, position
           FROM production_item_part WHERE production_item_id = $1 ORDER BY position, id`,
        [lastItem.id],
      );
      return {
        splitEnabled: lastItem.split_enabled,
        maxPerGn1_1: lastItem.max_per_gn1_1,
        noContainer: lastItem.no_container,
        allowOverfill: lastItem.allow_overfill,
        inheritedFromMealId: lastItem.inherited_meal_id,
        parts,
      };
    }

    const setting = await db.selectOne<{
      split_enabled: number;
      max_per_gn1_1: number | null;
      no_container: number;
      allow_overfill: number;
      inherited_from_meal_id: number | null;
    }>(
      `SELECT split_enabled, max_per_gn1_1, no_container, allow_overfill, inherited_from_meal_id
         FROM meal_production_setting WHERE meal_id = $1`,
      [mealId],
    );
    if (!setting) {
      return { splitEnabled: 0, maxPerGn1_1: null, noContainer: 0, allowOverfill: 0, inheritedFromMealId: null, parts: [] };
    }
    const parts = await db.select<Omit<ProductionPart, 'id' | 'production_item_id'>>(
      `SELECT name, proportion_kind, proportion_value, topping_quantity,
              unit_type, max_per_gn1_1, no_container, position
         FROM meal_production_part WHERE meal_id = $1 ORDER BY position, id`,
      [mealId],
    );
    return {
      splitEnabled: setting.split_enabled,
      maxPerGn1_1: setting.max_per_gn1_1,
      noContainer: setting.no_container,
      allowOverfill: setting.allow_overfill,
      inheritedFromMealId: setting.inherited_from_meal_id,
      parts,
    };
  }

  private async appendItem(
    statements: SqlTransactionStatement[],
    batchId: number,
    source: MenuMealSource,
    recipe: ProductionRecipe,
  ): Promise<number> {
    const id = await db.nextId();
    statements.push({
      query: `INSERT INTO production_item
        (id, batch_id, menu_meal_id, meal_id, meal_name, delivery_height,
         quantity_per_person, unit_type, split_enabled, max_per_gn1_1, no_container, allow_overfill)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      values: [
        id, batchId, source.id, source.meal_id, source.meal_name, source.delivery_height,
        source.quantity_per_person, source.unit_type, recipe.splitEnabled,
        recipe.maxPerGn1_1, recipe.noContainer, recipe.allowOverfill,
      ],
    });
    for (const part of recipe.parts) {
      const partId = await db.nextId();
      statements.push({
        query: `INSERT INTO production_item_part
          (id, production_item_id, name, proportion_kind, proportion_value,
           topping_quantity, unit_type, max_per_gn1_1, no_container, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        values: [partId, id, part.name, part.proportion_kind, part.proportion_value,
          part.topping_quantity, part.unit_type, part.max_per_gn1_1, part.no_container, part.position],
      });
    }
    return id;
  }

  private async reconcileMenuItems(batchId: number): Promise<void> {
    await db.withLock(async () => {
    const batch = await db.selectOne<{ menu_id: number; date: string }>(
      `SELECT menu_id, date FROM production_batch WHERE id = $1`,
      [batchId],
    );
    if (!batch) return;
    const menuMeals = await this.menuMeals(batch.menu_id);
    const itemRows = await db.select<{ id: number; menu_meal_id: number | null }>(
      `SELECT id, menu_meal_id FROM production_item WHERE batch_id = $1`,
      [batchId],
    );
    const statements: SqlTransactionStatement[] = [];
    const menuMealIds = new Set(menuMeals.map(row => row.id));
    for (const item of itemRows) {
      if (item.menu_meal_id && !menuMealIds.has(item.menu_meal_id)) {
        statements.push({
          query: `UPDATE production_item
                     SET status = 'canceled',
                         canceled_at = COALESCE(canceled_at, datetime('now')),
                         menu_meal_id = NULL
                    WHERE id = $1`,
          values: [item.id],
        });
      }
    }
    const existing = new Set(itemRows.map(item => item.menu_meal_id).filter((id): id is number => id !== null));
    const addedItems: Array<{ mealId: number; itemId: number; inheritedMealId: number | null }> = [];
    for (const source of menuMeals.filter(row => !existing.has(row.id))) {
      const recipe = await this.recipeForMeal(source.meal_id, batch.date, batchId);
      const itemId = await this.appendItem(statements, batchId, source, recipe);
      addedItems.push({ mealId: source.meal_id, itemId, inheritedMealId: recipe.inheritedFromMealId });
    }
    if (addedItems.length) {
      const batchItems = await db.select<{ id: number; meal_id: number; menu_meal_id: number | null }>(
        `SELECT id, meal_id FROM production_item WHERE batch_id = $1`,
        [batchId],
      );
      const itemByMeal = new Map(batchItems.map(row => [row.meal_id, row.id]));
      for (const added of addedItems) itemByMeal.set(added.mealId, added.itemId);
      for (const added of addedItems) {
        const inheritedId = added.inheritedMealId ? itemByMeal.get(added.inheritedMealId) : null;
        if (inheritedId) {
          statements.push({
            query: `UPDATE production_item SET inherited_from_item_id = $1 WHERE id = $2`,
            values: [inheritedId, added.itemId],
          });
        }
      }
    }
    if (statements.length) await db.executeTransaction(statements);
    await this.refreshBatchStatus(batchId);
    });
  }

  private async refreshBatchStatus(batchId: number): Promise<void> {
    const rows = await db.select<{ status: string }>(
      `SELECT status FROM production_item WHERE batch_id = $1`,
      [batchId],
    );
    const active = rows.filter(row => row.status !== 'canceled');
    let status: ProductionBatch['status'] = 'todo';
    if (!active.length) status = 'canceled';
    else if (active.every(row => row.status === 'done')) status = 'done';
    else if (active.some(row => row.status === 'ongoing' || row.status === 'done')) status = 'ongoing';
    await db.execute(
      `UPDATE production_batch
          SET status = $1,
              completed_at = CASE WHEN $1 = 'done' THEN COALESCE(completed_at, datetime('now')) ELSE NULL END
        WHERE id = $2`,
      [status, batchId],
    );
  }

  private assertBatchEditable(status: string | undefined): void {
    if (status === 'done' || status === 'canceled') {
      throw new Error('Cette production est archivée et ne peut plus être modifiée.');
    }
    if (!status) throw new Error('Production introuvable.');
  }

  private async validateInheritedItem(item: ProductionItem, inheritedId: number | null): Promise<void> {
    const visited = new Set<number>();
    let currentId = inheritedId;
    while (currentId !== null) {
      if (!Number.isInteger(currentId) || currentId === item.id || visited.has(currentId)) {
        throw new Error('La chaîne de bacs hérités ne peut pas contenir de boucle.');
      }
      visited.add(currentId);
      const parent = await db.selectOne<{
        batch_id: number;
        inherited_from_item_id: number | null;
        status: string;
        no_container: number;
      }>(
        `SELECT batch_id, inherited_from_item_id, status, no_container
           FROM production_item WHERE id = $1`,
        [currentId],
      );
      if (!parent || parent.batch_id !== item.batch_id || parent.status === 'canceled' || parent.no_container === 1) {
        throw new Error('Le plat sélectionné doit appartenir à cette production, ne pas être annulé et utiliser des bacs.');
      }
      currentId = parent.inherited_from_item_id;
    }
  }

  private async assertItemEditable(itemId: number): Promise<void> {
    const row = await db.selectOne<{ status: string }>(
      `SELECT b.status FROM production_item i
         JOIN production_batch b ON b.id = i.batch_id WHERE i.id = $1`,
      [itemId],
    );
    this.assertBatchEditable(row?.status);
  }

  private async saveRecipeTemplate(itemId: number): Promise<void> {
    const item = await db.selectOne<{
      meal_id: number;
      split_enabled: number;
      max_per_gn1_1: number | null;
      no_container: number;
      allow_overfill: number;
      inherited_meal_id: number | null;
    }>(
      `SELECT item.meal_id, item.split_enabled, item.max_per_gn1_1, item.no_container, item.allow_overfill,
              parent.meal_id AS inherited_meal_id
         FROM production_item item
         LEFT JOIN production_item parent ON parent.id = item.inherited_from_item_id
        WHERE item.id = $1`,
      [itemId],
    );
    if (!item) return;
    await db.execute(
      `INSERT INTO meal_production_setting
        (meal_id, split_enabled, max_per_gn1_1, no_container, allow_overfill, inherited_from_meal_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT(meal_id) DO UPDATE SET
         split_enabled = excluded.split_enabled,
         max_per_gn1_1 = excluded.max_per_gn1_1,
         no_container = excluded.no_container,
         allow_overfill = excluded.allow_overfill,
         inherited_from_meal_id = excluded.inherited_from_meal_id`,
      [item.meal_id, item.split_enabled, item.max_per_gn1_1, item.no_container, item.allow_overfill, item.inherited_meal_id],
    );
    await db.execute(`DELETE FROM meal_production_part WHERE meal_id = $1`, [item.meal_id]);
    const parts = await db.select<Omit<ProductionPart, 'id' | 'production_item_id'>>(
      `SELECT name, proportion_kind, proportion_value, topping_quantity,
              unit_type, max_per_gn1_1, no_container, position
         FROM production_item_part WHERE production_item_id = $1 ORDER BY position, id`,
      [itemId],
    );
    for (const part of parts) {
      const id = await db.nextId();
      await db.execute(
        `INSERT INTO meal_production_part
          (id, meal_id, name, proportion_kind, proportion_value, topping_quantity,
           unit_type, max_per_gn1_1, no_container, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, item.meal_id, part.name, part.proportion_kind, part.proportion_value,
         part.topping_quantity, part.unit_type, part.max_per_gn1_1, part.no_container, part.position],
      );
    }
  }
}

function distribute(total: number, count: number, unitType: 'weight' | 'count'): number[] {
  if (count < 1) return [];
  if (unitType === 'count') {
    const integerTotal = Math.round(total);
    const each = Math.floor(integerTotal / count);
    const remainder = integerTotal % count;
    return Array.from({ length: count }, (_, index) => each + (index < remainder ? 1 : 0));
  }
  return Array.from({ length: count }, () => total / count);
}

export const productionService = new ProductionService();
