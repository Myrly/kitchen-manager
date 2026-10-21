import Database from "@tauri-apps/plugin-sql";
import { pathService } from "./path.service";
import { runMigrations } from "./migrations";
import { getDeviceId } from "../device.service";


class DBService {
  private db: Database | null = null;
  private holder: string | null = null;
  private _initialized = false;

  async init(): Promise<void> {
    if (this._initialized) return;

    this.holder = await getDeviceId();

    const dbPath = await pathService.resolveDbPath();
    this.db = await Database.load(`sqlite:${dbPath}`);

    await this.db.execute('PRAGMA journal_mode=WAL');
    await this.db.execute('PRAGMA busy_timeout=5000');
    await this.db.execute('PRAGMA synchronous=FULL');
    await this.db.execute('PRAGMA foreign_keys = ON;')

    await runMigrations();
    this._initialized = true;
  }

  async relocate(): Promise<void> {
    if (this.db) {
      await this.db.close();
      this.db = null;
      this._initialized = false;
    }
    await this.init();
  }

  private get dbOrThrow(): Database {
    if (!this.db) throw new Error('DB not initialized. Call init() first.')
    return this.db;
  }

  /** Read query. Always safe — WAL allows concurrent readers. */
  select<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.dbOrThrow.select<T[]>(sql, params);
  }

  /** Single row or null. */
  async selectOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.dbOrThrow.select<T[]>(sql, params);
    return rows[0] ?? null;
  }

  /** Raw write, no lock. Use for migrations / setup only. */
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    await this.dbOrThrow.execute(sql, params);
    return;
  }

  async executeReturning<T>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.dbOrThrow.select<T[]>(sql, params);
    return rows[0] ?? null;
  }

  async withLock<T>(fn: () => Promise<T>): Promise<T> {
    if (!(await this.acquireLock())) {
      throw new Error('Another user is currently editing. Try again later.');
    }
    try {
      return await fn();
    } finally {
      await this.releaseLock();
    }
  }

  private async acquireLock(): Promise<boolean> {
    const db = this.dbOrThrow;
    const now = new Date().toISOString();
    const staleBefore = new Date(Date.now() - 30_000).toISOString();

    await db.execute(
      `INSERT INTO _lock (id, holder, acquired_at) VALUES (1, $1, $2)
      ON CONFLICT(id) DO UPDATE
        SET holder = excluded.holder, acquired_at = excluded.acquired_at
      WHERE _lock.acquired_at < $3`,
      [this.holder, now, staleBefore],
    );

    const rows = await db.select<{ holder: string }[]>(
      'SELECT holder FROM _lock WHERE id = 1'
    );

    return rows[0]?.holder === this.holder;
  }

  private async releaseLock() {
    await this.dbOrThrow.execute('DELETE FROM _lock WHERE id = 1 AND holder = $1', [this.holder]);
  }

  async prepareForCopy() {
    const db = this.dbOrThrow;
    await db.execute('PRAGMA wal_checkpoint(TRUNCATE)');
    await db.close();
  }

}

export const db = new DBService();
