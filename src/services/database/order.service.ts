import { db } from "./db.service";

type OrderedTable = "site" | "site_chain" | "serving" | "culinary_group";

export async function moveOrderedRecord(
  table: OrderedTable,
  id: number,
  direction: -1 | 1,
): Promise<void> {
  await db.withLock(async () => {
    const currentSite = table === "site"
      ? await db.selectOne<{ chain_id: number }>("SELECT chain_id FROM site WHERE id = $1", [id])
      : null;
    const rows = await db.select<{ id: number; position: number }>(
      `SELECT id, position FROM ${table}
        WHERE archived_at IS NULL${currentSite ? " AND chain_id = $1" : ""}
        ORDER BY position, id`,
      currentSite ? [currentSite.chain_id] : [],
    );
    const index = rows.findIndex(row => row.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= rows.length) return;
    const [current] = rows.splice(index, 1);
    rows.splice(target, 0, current);
    for (const [position, row] of rows.entries()) {
      await db.execute(`UPDATE ${table} SET position = $1 WHERE id = $2`, [position, row.id]);
    }
  });
}
