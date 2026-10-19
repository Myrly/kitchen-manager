import Database from "@tauri-apps/plugin-sql";
import { pathService } from "./path.service";
import type { User } from "../types/test/user";

type LockHolder = 'chef-a' | 'chef-b';

class DBService {
  private db: Database | null = null;
  private readonly holder: LockHolder;
  private _initialized = false;

  constructor(holder: LockHolder) {
    this.holder = holder;
  }

  async init(): Promise<void> {
    if (this._initialized) return;

    const dbPath = await pathService.resolveDbPath();
    this.db = await Database.load(`sqlite:${dbPath}`);

    await this.db.execute('PRAGMA journal_mode=WAL');
    await this.db.execute('PRAGMA busy_timeout=5000');
    await this.db.execute('PRAGMA synchronous=FULL');

    await this.migrate();
    this._initialized = true;
  }

  async relocate(): Promise<void> {
    if (this.db) {
      await this.db.close();
      this.db = null;
      this._initialized = false;
    }

    const dbPath = await pathService.changeDbLocation();
    this.db = await Database.load(`sqlite:${dbPath}`);

    await this.db.execute('PRAGMA journal_mode=WAL');
    await this.db.execute('PRAGMA busy_timeout=5000');
    await this.db.execute('PRAGMA synchronous=FULL');

    await this.migrate();
    this._initialized = true;
  }

  private get dbOrThrow(): Database {
    if (!this.db) throw new Error('DB not initialized. Call init() first.')
    return this.db;
  }

  private async migrate() {
    const db = this.dbOrThrow;
    await db.execute(`
      CREATE TABLE IF NOT EXISTS _lock (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        holder TEXT NOT NULL,
        acquired_at TEXT NOT NULL
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT
      )
    `);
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

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    if (!(await this.acquireLock())) {
      throw new Error('Another user is currently editing. Try again later.');
    }
    try {
      return await fn();
    } finally {
      await this.releaseLock();
    }
  }

  async getUsers(): Promise<User[]> {
    return this.dbOrThrow.select<User[]>('SELECT * FROM users');
  }

  async createUser(user: User): Promise<void> {
    await this.withLock(async () => {
      await this.dbOrThrow.execute(
        'INSERT INTO users (name, email) VALUES ($1, $2)',
        [user.name, user.email],
      );
    });
  }
}

export const db = new DBService('chef-a');
