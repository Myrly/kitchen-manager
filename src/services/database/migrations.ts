import { db } from './db.service';

// SQLite has no native date/decimal/bool. Conventions used throughout:
//   date/timestamp → TEXT, ISO 8601 ('2026-11-04', '2026-11-04T09:12:00Z')
//   decimal        → REAL  (fine for weights/quantities; see money note below)
//   bool           → INTEGER 0/1
const SCHEMA = [
  // ─── CATALOGUE ───────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS meal_type (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     name        TEXT NOT NULL,
     color       TEXT,
     position    INTEGER,
     archived_at TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS culinary_group (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     name        TEXT NOT NULL,
     position    INTEGER NOT NULL DEFAULT 0,
     archived_at TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS meal (
     id             INTEGER PRIMARY KEY AUTOINCREMENT,
     name           TEXT NOT NULL,
     meal_type_id   INTEGER NOT NULL REFERENCES meal_type(id),
     culinary_group_id INTEGER REFERENCES culinary_group(id),
     delivery_height INTEGER NOT NULL,
     family         TEXT,
     archived_at    TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS allergen (
     id                   INTEGER PRIMARY KEY AUTOINCREMENT,
     name                 TEXT NOT NULL,
     is_alternative_offered INTEGER NOT NULL DEFAULT 0,
     color                TEXT,
     symbol               TEXT,
     archived_at          TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS serving (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     name        TEXT NOT NULL,
     valid_days  TEXT NOT NULL DEFAULT '1,2,3,4,5',
     position    INTEGER NOT NULL DEFAULT 0,
     archived_at TEXT
   );`,

  // Append-only price history. valid_to NULL = currently active.
  `CREATE TABLE IF NOT EXISTS serving_price (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     serving_id INTEGER NOT NULL REFERENCES serving(id),
     price      REAL NOT NULL,
     valid_from TEXT NOT NULL,
     valid_to   TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS weight_group (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     name       TEXT NOT NULL,
     multiplier REAL,
     archived_at TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS site_chain (
     id                  INTEGER PRIMARY KEY AUTOINCREMENT,
     name                TEXT NOT NULL,
     color               TEXT,
     corresponding_fridge TEXT,
     position            INTEGER NOT NULL DEFAULT 0,
     archived_at         TEXT
   );`,

   `CREATE TABLE IF NOT EXISTS site (
     id              INTEGER PRIMARY KEY AUTOINCREMENT,
     "group"         TEXT,
     delivery        TEXT,
     place           TEXT,
     chain_id        INTEGER NOT NULL REFERENCES site_chain(id),
     weight_group_id INTEGER NOT NULL REFERENCES weight_group(id),
     max_size        TEXT NOT NULL DEFAULT '1/1' CHECK (max_size IN ('1/1','1/2','1/3')),
     position        INTEGER NOT NULL DEFAULT 0,
     archived_at     TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS container (
     id        INTEGER PRIMARY KEY AUTOINCREMENT,
     name      TEXT NOT NULL,
     size      TEXT NOT NULL,
     height    INTEGER NOT NULL,
     formula   REAL,
     picture   TEXT,
     archived_at TEXT
   );`,

  // ─── DAILY ───────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS menu (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    date         TEXT NOT NULL,
    serving_id   INTEGER NOT NULL REFERENCES serving(id),
    closure_type TEXT CHECK (closure_type IN ('holiday','vacation','closure')),
    UNIQUE (date, serving_id)
  );`,

  `CREATE TABLE IF NOT EXISTS menu_serving (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     menu_id    INTEGER NOT NULL REFERENCES menu(id),
     serving_id INTEGER NOT NULL REFERENCES serving(id),
     price      REAL NOT NULL
   );`,

   `CREATE TABLE IF NOT EXISTS menu_meal (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    menu_id           INTEGER NOT NULL REFERENCES menu(id),
    meal_id           INTEGER NOT NULL REFERENCES meal(id),
    notes             TEXT,
    quantity_per_person REAL NOT NULL,
    unit_type         TEXT NOT NULL DEFAULT 'weight' CHECK (unit_type IN ('weight','count')),
    status            TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done')),
    taste_rating      TEXT CHECK (taste_rating IN ('bad','ok','good','excellent')),
    comeback_level    TEXT CHECK (comeback_level IN ('none','little','some','lot')),
    prep_difficulty   TEXT CHECK (prep_difficulty IN ('easy','normal','hard')),
    feedback_note     TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS menu_meal_allergen (
     menu_meal_id INTEGER NOT NULL REFERENCES menu_meal(id),
     allergen_id  INTEGER NOT NULL REFERENCES allergen(id),
     PRIMARY KEY (menu_meal_id, allergen_id)
   );`,

  // ─── PRODUCTION ──────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS meal_production_setting (
     meal_id INTEGER PRIMARY KEY REFERENCES meal(id),
     split_enabled INTEGER NOT NULL DEFAULT 0,
     max_per_gn1_1 REAL,
     no_container INTEGER NOT NULL DEFAULT 0,
     allow_overfill INTEGER NOT NULL DEFAULT 0,
     inherited_from_meal_id INTEGER REFERENCES meal(id)
   );`,

  `CREATE TABLE IF NOT EXISTS meal_production_part (
     id INTEGER PRIMARY KEY,
     meal_id INTEGER NOT NULL REFERENCES meal(id),
     name TEXT NOT NULL,
     proportion_kind TEXT NOT NULL CHECK (proportion_kind IN ('percent','weight','none')),
     proportion_value REAL,
     topping_quantity REAL,
     unit_type TEXT NOT NULL DEFAULT 'weight' CHECK (unit_type IN ('weight','count')),
     max_per_gn1_1 REAL,
     no_container INTEGER NOT NULL DEFAULT 0,
     position INTEGER NOT NULL DEFAULT 0,
     UNIQUE(meal_id, position)
   );`,

  `CREATE TABLE IF NOT EXISTS production_batch (
     id INTEGER PRIMARY KEY,
     menu_id INTEGER NOT NULL UNIQUE REFERENCES menu(id),
     date TEXT NOT NULL,
     serving_id INTEGER NOT NULL REFERENCES serving(id),
     status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','ongoing','done','canceled')),
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
     printed_at TEXT,
     completed_at TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS production_site (
     id INTEGER PRIMARY KEY,
     batch_id INTEGER NOT NULL REFERENCES production_batch(id),
     site_id INTEGER NOT NULL REFERENCES site(id),
     included INTEGER NOT NULL DEFAULT 1,
     people_count INTEGER NOT NULL DEFAULT 0 CHECK (people_count >= 0),
     weight_multiplier REAL NOT NULL DEFAULT 1,
     max_size TEXT NOT NULL DEFAULT '1/1' CHECK (max_size IN ('1/1','1/2','1/3')),
     UNIQUE(batch_id, site_id)
   );`,

  `CREATE TABLE IF NOT EXISTS production_item (
     id INTEGER PRIMARY KEY,
     batch_id INTEGER NOT NULL REFERENCES production_batch(id),
     menu_meal_id INTEGER REFERENCES menu_meal(id),
     meal_id INTEGER NOT NULL REFERENCES meal(id),
     meal_name TEXT NOT NULL,
     delivery_height INTEGER NOT NULL,
     quantity_per_person REAL NOT NULL,
     unit_type TEXT NOT NULL CHECK (unit_type IN ('weight','count')),
     status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('ongoing','todo','done','canceled')),
     split_enabled INTEGER NOT NULL DEFAULT 0,
     max_per_gn1_1 REAL,
     no_container INTEGER NOT NULL DEFAULT 0,
     allow_overfill INTEGER NOT NULL DEFAULT 0,
     inherited_from_item_id INTEGER REFERENCES production_item(id),
     canceled_at TEXT,
     UNIQUE(batch_id, menu_meal_id)
   );`,

  `CREATE TABLE IF NOT EXISTS production_item_part (
     id INTEGER PRIMARY KEY,
     production_item_id INTEGER NOT NULL REFERENCES production_item(id),
     name TEXT NOT NULL,
     proportion_kind TEXT NOT NULL CHECK (proportion_kind IN ('percent','weight','none')),
     proportion_value REAL,
     topping_quantity REAL,
     unit_type TEXT NOT NULL DEFAULT 'weight' CHECK (unit_type IN ('weight','count')),
     max_per_gn1_1 REAL,
     no_container INTEGER NOT NULL DEFAULT 0,
     position INTEGER NOT NULL DEFAULT 0,
     UNIQUE(production_item_id, position)
   );`,

  // ─── ROTATION ──────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS rotation (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     name        TEXT NOT NULL,
     anchor_date TEXT NOT NULL,
     serving_id  INTEGER NOT NULL REFERENCES serving(id),
     family      TEXT,
     frequency   INTEGER NOT NULL,
     active      INTEGER NOT NULL DEFAULT 1,
     archived_at TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS rotation_meal (
     rotation_id INTEGER NOT NULL REFERENCES rotation(id),
     meal_id     INTEGER NOT NULL REFERENCES meal(id),
     PRIMARY KEY (rotation_id, meal_id)
   );`,

  // --- INFRASTRUCTURE ----------------------------------------

  `CREATE TABLE IF NOT EXISTS app_setting (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );`,

  // ─── INDEXES ───────────────────────────────────────────────
  // "active only" is the dominant filter on every catalogue query.
  `CREATE INDEX IF NOT EXISTS idx_meal_active     ON meal(archived_at);`,
  `CREATE INDEX IF NOT EXISTS idx_site_active     ON site(archived_at);`,
  `CREATE INDEX IF NOT EXISTS idx_rotation_active ON rotation(active);`,
  `CREATE INDEX IF NOT EXISTS idx_rotation_meal   ON rotation_meal(meal_id);`,
  `CREATE INDEX IF NOT EXISTS idx_meal_family ON meal(family);`,
  `CREATE INDEX IF NOT EXISTS idx_menu_date       ON menu(date);`,
  `CREATE INDEX IF NOT EXISTS idx_price_serving   ON serving_price(serving_id, valid_from);`,
];

const SYNC_TABLES = [
  "meal_type", "culinary_group", "meal", "allergen", "serving", "serving_price",
  "weight_group", "site_chain", "site", "container",
  "menu", "menu_serving", "menu_meal", "menu_meal_allergen",
  "meal_production_setting", "meal_production_part", "production_batch",
  "production_site", "production_item", "production_item_part",
  "rotation", "rotation_meal",
];

export async function runMigrations() {
  await db.execute("DROP TABLE IF EXISTS production_sheet_line");
  await db.execute("DROP TABLE IF EXISTS production_sheet");
  await db.execute("DROP TABLE IF EXISTS site_count");
  await db.execute("DROP TABLE IF EXISTS meal_container");
  await db.execute("DROP TABLE IF EXISTS site_max_container");

  for (const sql of SCHEMA) {
    try {
      await db.execute(sql);
    } catch (e) {
      console.error('Migration failed on: ', sql, '\nWith error: ', e);
      throw e;
    }
  }

  for (const [table, orderColumn] of [
    ["serving", "name"],
    ["site_chain", "name"],
    ["site", '"place"'],
  ] as const) {
    const tableInfo = await db.select<{ name: string }>(`PRAGMA table_info(${table})`);
    if (!tableInfo.some(column => column.name === "position")) {
      await db.execute(`ALTER TABLE ${table} ADD COLUMN position INTEGER NOT NULL DEFAULT 0`);
      await db.execute(
        `UPDATE ${table} AS current
            SET position = (
              SELECT COUNT(*) - 1 FROM ${table} preceding
               WHERE preceding.${orderColumn} < current.${orderColumn}
                  OR (preceding.${orderColumn} = current.${orderColumn}
                      AND preceding.id < current.id)
            )`,
      );
    }
  }

  const mealColumns = await db.select<{ name: string }>("PRAGMA table_info(meal)");
  if (!mealColumns.some(column => column.name === "culinary_group_id")) {
    await db.execute(
      "ALTER TABLE meal ADD COLUMN culinary_group_id INTEGER REFERENCES culinary_group(id)",
    );
  }
  for (const [table, column] of [
    ["meal_production_setting", "no_container"],
    ["meal_production_part", "no_container"],
    ["production_item", "no_container"],
    ["production_item_part", "no_container"],
  ] as const) {
    const tableColumns = await db.select<{ name: string }>(`PRAGMA table_info(${table})`);
    if (!tableColumns.some(existing => existing.name === column)) {
      await db.execute(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
    }
  }
  const containerColumns = await db.select<{ name: string }>("PRAGMA table_info(container)");
  if (containerColumns.some(column => column.name === "capacity")) {
    await db.execute("ALTER TABLE container DROP COLUMN capacity");
  }

  const rotationColumns = await db.select<{ name: string }>("PRAGMA table_info(rotation)");
  if (!rotationColumns.some(column => column.name === "serving_id")) {
    await db.execute("ALTER TABLE rotation ADD COLUMN serving_id INTEGER REFERENCES serving(id)");
    await db.execute(
      `UPDATE rotation
          SET serving_id = (
            SELECT id FROM serving
             WHERE archived_at IS NULL
             ORDER BY position, id
             LIMIT 1
          )
        WHERE serving_id IS NULL`,
    );
  }

  await db.execute(
    `CREATE TABLE IF NOT EXISTS _sync_conflict (
       table_name TEXT NOT NULL,
       local_id INTEGER NOT NULL,
       remote_id INTEGER NOT NULL,
       local_name TEXT NOT NULL,
       remote_name TEXT NOT NULL,
       resolved INTEGER NOT NULL DEFAULT 0,
       PRIMARY KEY (table_name, local_id, remote_id)
     )`,
  );
  await db.execute(
    `CREATE TABLE IF NOT EXISTS _sync_tombstone (
       table_name TEXT NOT NULL,
       primary_key TEXT NOT NULL,
       deleted_at TEXT NOT NULL,
       PRIMARY KEY (table_name, primary_key)
     )`,
  );
  await db.execute(
    `CREATE TABLE IF NOT EXISTS _sync_runtime (
       key TEXT PRIMARY KEY,
       value TEXT NOT NULL
     )`,
  );

  for (const table of SYNC_TABLES) {
    const tableInfo = await db.select<{ name: string; pk: number }>(`PRAGMA table_info(${table})`);
    const columns = tableInfo.map(column => column.name);
    if (!columns.includes("_sync_updated_at")) {
      await db.execute(
        `ALTER TABLE ${table}
           ADD COLUMN _sync_updated_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z'`,
      );
    }
    const primaryKeyColumns = tableInfo
      .filter(column => column.pk > 0)
      .sort((left, right) => left.pk - right.pk)
      .map(column => `"${column.name.replace(/"/g, '""')}"`);
    if (primaryKeyColumns.length === 0) {
      throw new Error(`Sync requires a primary key on ${table}.`);
    }
    await db.execute(
      `CREATE TRIGGER IF NOT EXISTS ${table}_sync_insert
       AFTER INSERT ON ${table}
       WHEN NOT EXISTS (
         SELECT 1 FROM _sync_runtime WHERE key = 'merging' AND value = '1'
       )
       BEGIN
         UPDATE ${table}
            SET _sync_updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE rowid = NEW.rowid;
       END`,
    );
    await db.execute(
      `CREATE TRIGGER IF NOT EXISTS ${table}_sync_update
       AFTER UPDATE ON ${table}
       WHEN NEW._sync_updated_at = OLD._sync_updated_at
         AND NOT EXISTS (
           SELECT 1 FROM _sync_runtime WHERE key = 'merging' AND value = '1'
         )
       BEGIN
         UPDATE ${table}
            SET _sync_updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE rowid = NEW.rowid;
       END`,
    );
    await db.execute(
      `CREATE TRIGGER IF NOT EXISTS ${table}_sync_delete
       AFTER DELETE ON ${table}
       WHEN NOT EXISTS (
         SELECT 1 FROM _sync_runtime WHERE key = 'merging' AND value = '1'
       )
       BEGIN
         INSERT INTO _sync_tombstone (table_name, primary_key, deleted_at)
         VALUES ('${table}', json_array(${primaryKeyColumns.map(column => `OLD.${column}`).join(', ')}),
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT(table_name, primary_key)
         DO UPDATE SET deleted_at = excluded.deleted_at;
       END`,
    );
    const changedPrimaryKey = primaryKeyColumns
      .map(column => `OLD.${column} IS NOT NEW.${column}`)
      .join(' OR ');
    await db.execute(
      `CREATE TRIGGER IF NOT EXISTS ${table}_sync_key_update
       AFTER UPDATE ON ${table}
       WHEN (${changedPrimaryKey}) AND NOT EXISTS (
         SELECT 1 FROM _sync_runtime WHERE key = 'merging' AND value = '1'
       )
       BEGIN
         INSERT INTO _sync_tombstone (table_name, primary_key, deleted_at)
         VALUES ('${table}', json_array(${primaryKeyColumns.map(column => `OLD.${column}`).join(', ')}),
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT(table_name, primary_key)
         DO UPDATE SET deleted_at = excluded.deleted_at;
       END`,
    );
    await db.execute(
      `CREATE TRIGGER IF NOT EXISTS ${table}_sync_reinsert
       AFTER INSERT ON ${table}
       WHEN NOT EXISTS (
         SELECT 1 FROM _sync_runtime WHERE key = 'merging' AND value = '1'
       )
       BEGIN
         DELETE FROM _sync_tombstone
          WHERE table_name = '${table}'
            AND primary_key = json_array(${primaryKeyColumns.map(column => `NEW.${column}`).join(', ')});
       END`,
    );
  }
}
