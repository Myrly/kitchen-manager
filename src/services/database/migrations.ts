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

  `CREATE TABLE IF NOT EXISTS meal (
     id             INTEGER PRIMARY KEY AUTOINCREMENT,
     name           TEXT NOT NULL,
     meal_type_id   INTEGER NOT NULL REFERENCES meal_type(id),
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
     archived_at     TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS container (
     id        INTEGER PRIMARY KEY AUTOINCREMENT,
     name      TEXT NOT NULL,
     size      TEXT NOT NULL,
     height    INTEGER NOT NULL,
     capacity  REAL,
     formula   REAL,
     picture   TEXT,
     archived_at TEXT
   );`,

  `CREATE TABLE IF NOT EXISTS meal_container (
     meal_id      INTEGER NOT NULL REFERENCES meal(id),
     container_id INTEGER NOT NULL REFERENCES container(id),
     max_weight   REAL NOT NULL,
     PRIMARY KEY (meal_id, container_id)
   );`,

   `CREATE TABLE IF NOT EXISTS meal_weight_group_override (
      meal_id         INTEGER NOT NULL REFERENCES meal(id),
      weight_group_id INTEGER NOT NULL REFERENCES weight_group(id),
      multiplier      REAL NOT NULL,
      PRIMARY KEY (meal_id, weight_group_id)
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

  `CREATE TABLE IF NOT EXISTS site_count (
     id               INTEGER PRIMARY KEY AUTOINCREMENT,
     menu_id          INTEGER NOT NULL REFERENCES menu(id),
     site_id          INTEGER NOT NULL REFERENCES site(id),
     amount_of_people INTEGER NOT NULL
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

   // Headcount of people carrying an allergen, per site, per day.
  // Feeds the alternative sheets; the standard sheet always keeps EVERYONE.
  `CREATE TABLE IF NOT EXISTS allergen_count (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      menu_id          INTEGER NOT NULL REFERENCES menu(id),
      site_id          INTEGER NOT NULL REFERENCES site(id),
      allergen_id      INTEGER NOT NULL REFERENCES allergen(id),
      amount_of_people INTEGER NOT NULL DEFAULT 0,
      UNIQUE (menu_id, site_id, allergen_id)
    );`,

    // ─── PRODUCTION ──────────────────────────────────────────────
    // A sheet = one meal, or ONE PART of a meal (Teriyaki → "Sauce" + "Poulet"),
    // or the allergen alternative of a meal (allergen_id NOT NULL).
    // Sites live on the lines, never on the sheet.
    `CREATE TABLE IF NOT EXISTS production_sheet (
        id                       INTEGER PRIMARY KEY AUTOINCREMENT,
        menu_id                  INTEGER NOT NULL REFERENCES menu(id),
        menu_meal_id             INTEGER NOT NULL REFERENCES menu_meal(id),
        allergen_id              INTEGER REFERENCES allergen(id),
        name                     TEXT NOT NULL,
        fraction                 REAL NOT NULL DEFAULT 1,
        ignore_weight            INTEGER NOT NULL DEFAULT 0,
        container_id             INTEGER NOT NULL REFERENCES container(id),
        max_weight_per_container REAL NOT NULL DEFAULT 0,
        status                   TEXT CHECK (status IN ('todo','doing','done')),
        created_at               TEXT NOT NULL DEFAULT (datetime('now'))
      );`,

    // Stored snapshot, so a printed sheet never changes after the fact.
    `CREATE TABLE IF NOT EXISTS production_sheet_line (
        id                       INTEGER PRIMARY KEY AUTOINCREMENT,
        production_sheet_id      INTEGER NOT NULL REFERENCES production_sheet(id) ON DELETE CASCADE,
        site_id                  INTEGER NOT NULL REFERENCES site(id),
        chain_id                 INTEGER NOT NULL REFERENCES site_chain(id),
        quantity_per_person      REAL NOT NULL,
        weight_multiplier        REAL NOT NULL DEFAULT 1,
        unit_type                TEXT NOT NULL DEFAULT 'weight'
                                CHECK (unit_type IN ('weight','count')),
        amount_of_people         INTEGER NOT NULL,
        total_amount             REAL NOT NULL,
        max_weight_per_container REAL NOT NULL,
        container_count          INTEGER NOT NULL,
        amount_per_container     REAL NOT NULL,
        amount_spread            TEXT NOT NULL,
        UNIQUE (production_sheet_id, site_id)
      );`,

  // ─── ROTATION ──────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS rotation (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     name        TEXT NOT NULL,
     anchor_date TEXT NOT NULL,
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

  `CREATE TABLE IF NOT EXISTS _lock (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    holder TEXT NOT NULL,
    acquired_at TEXT NOT NULL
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
  `CREATE INDEX IF NOT EXISTS idx_sheet_menu      ON production_sheet(menu_id);`,
  `CREATE INDEX IF NOT EXISTS idx_sheet_menu_meal ON production_sheet(menu_meal_id);`,
  `CREATE INDEX IF NOT EXISTS idx_sheet_line      ON production_sheet_line(production_sheet_id);`,
  `CREATE INDEX IF NOT EXISTS idx_allergen_count  ON allergen_count(menu_id);`,
];


const SCHEMA_VERSION_KEY = 'schema_version';

/** Bump when a destructive change must run exactly once. */
const TARGET_VERSION = 2;

const VERSIONED: Record<number, string[]> = {
  // v2: the first production draft was wrong (a sheet was tied to one site).
  // Line table first: foreign_keys is ON.
  2: [
    `DROP TABLE IF EXISTS production_sheet_line`,
    `DROP TABLE IF EXISTS production_sheet`,
  ],
};

async function currentVersion(): Promise<number> {
  const row = await db.selectOne<{ value: string }>(
    `SELECT value FROM app_setting WHERE key = $1`, [SCHEMA_VERSION_KEY]);
  return Number(row?.value ?? 1);
}

export async function runMigrations() {
  for (const sql of SCHEMA) {
    try {
      await db.execute(sql);
    } catch (e) {
      console.error('Migration failed on: ', sql, '\nWith error: ', e);
      throw e;
    }
  }

  const from = await currentVersion();
  for (let v = from + 1; v <= TARGET_VERSION; v++) {
    for (const sql of VERSIONED[v] ?? []) {
      try {
        await db.execute(sql);
      } catch (e) {
        console.error(`Migration v${v} failed on: `, sql, '\nWith error: ', e);
        throw e;
      }
    }
    await db.execute(
      `INSERT INTO app_setting (key, value) VALUES ($1, $2)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [SCHEMA_VERSION_KEY, String(v)],
    );
  }
}
