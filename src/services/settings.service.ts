import { db } from './database/db.service';

class SettingsService {
  async getSyncPassphrase(): Promise<string> {
    const row = await db.selectOne<{ value: string }>(
      `SELECT value FROM app_setting WHERE key = $1`, ['sync_passphrase']);
    return row?.value ?? '';
  }

  async setSyncPassphrase(passphrase: string): Promise<void> {
    await db.withLock(() =>
      db.execute(
        `INSERT INTO app_setting (key, value) VALUES ($1, $2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        ['sync_passphrase', passphrase.trim()],
      ));
  }

  /** Which ISO/civil week counts as school week 1, for a given civil year. */
  async getSchoolWeek1(civilYear: number): Promise<number> {
    const row = await db.selectOne<{ value: string }>(
      `SELECT value FROM app_setting WHERE key = $1`, [`school_week_1_${civilYear}`]);
    return row ? Number(row.value) : 36; // default ~ early September
  }
  async setSchoolWeek1(civilYear: number, week: number): Promise<void> {
    await db.withLock(() =>
      db.execute(
        `INSERT INTO app_setting (key, value) VALUES ($1, $2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [`school_week_1_${civilYear}`, String(week)]));
  }
}
export const settingsService = new SettingsService();
