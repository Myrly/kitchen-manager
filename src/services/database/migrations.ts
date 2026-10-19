import { db } from './db.service';

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS recipes (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     prep_minutes INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );`,
  `CREATE TABLE IF NOT EXISTS ingredients (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     qty REAL NOT NULL DEFAULT 0,
     unit TEXT NOT NULL DEFAULT ''
   );`,
  `CREATE TABLE IF NOT EXISTS _lock (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     holder TEXT NOT NULL,
     acquired_at TEXT NOT NULL
   );`,
];

export async function runMigrations() {
  for (const sql of MIGRATIONS) {
    await db.execute(sql);
  }
}
