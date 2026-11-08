import Database from "@tauri-apps/plugin-sql";
import { pathService } from "./path.service";
import { runMigrations } from "./migrations";
import { getDeviceId } from "../device.service";
import { invoke } from "@tauri-apps/api/core";
import { settingsService } from "../settings.service";

export interface SqlTransactionStatement {
  query: string;
  values: unknown[];
}

function getCreatorId(deviceId: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < deviceId.length; index++) {
    hash = Math.imul(hash ^ deviceId.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 1) || 1;
}


class DBService {
  private db: Database | null = null;
  private _initialized = false;
  private writeQueue: Promise<void> = Promise.resolve();
  private creatorId: number | null = null;

  async init(): Promise<void> {
    if (this._initialized) return;

    const dbPath = await pathService.resolveDbPath();
    this.db = await Database.load(`sqlite:${dbPath}`);

    await this.db.execute('PRAGMA journal_mode=WAL');
    await this.db.execute('PRAGMA busy_timeout=5000');
    await this.db.execute('PRAGMA synchronous=FULL');
    await this.db.execute('PRAGMA foreign_keys = ON;')

    await runMigrations();
    const legacySettings = await this.db.select<{ key: string; value: string }[]>(
      "SELECT key, value FROM app_setting",
    );
    await settingsService.migrateLegacySettings(legacySettings);
    this.creatorId = getCreatorId(await getDeviceId());
    const sequence = await invoke<number>("sync_ensure_ids");
    await settingsService.ensureIdSequence(this.creatorId, sequence);
    await this.db.execute("DELETE FROM app_setting");
    this._initialized = true;
  }

  async nextId(): Promise<number> {
    if (this.creatorId == null) throw new Error("Database identity is not initialized.");
    return settingsService.nextId(this.creatorId);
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

  /** Raw write. Callers that make related writes should use withLock(). */
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    await this.dbOrThrow.execute(sql, params);
    return;
  }

  async executeReturning<T>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.dbOrThrow.select<T[]>(sql, params);
    return rows[0] ?? null;
  }

  async executeTransaction(statements: SqlTransactionStatement[]): Promise<void> {
    if (!statements.length) return;
    await invoke("database_execute_transaction", { statements });
  }

  /** Serializes compound writes in this process; it does not lock the database across devices. */
  async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const operation = this.writeQueue.then(fn);
    this.writeQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

}

export const db = new DBService();
