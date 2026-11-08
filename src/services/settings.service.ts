import { load, type Store } from "@tauri-apps/plugin-store";

const STORE_NAME = "settings.json";
const DEFAULT_SYNC_INTERVAL_MINUTES = 5;

class SettingsService {
  private store: Promise<Store> | null = null;
  private idQueue: Promise<void> = Promise.resolve();

  private getStore(): Promise<Store> {
    this.store ??= load(STORE_NAME, { autoSave: false });
    return this.store;
  }

  async getSyncPassphrase(): Promise<string> {
    const value = await (await this.getStore()).get<string>("sync_passphrase");
    return value ?? "";
  }

  async setSyncPassphrase(passphrase: string): Promise<void> {
    const store = await this.getStore();
    await store.set("sync_passphrase", passphrase.trim());
    await store.save();
  }

  async getSyncIntervalMinutes(): Promise<number> {
    const store = await this.getStore();
    const value = await store.get<number>("sync_interval_minutes");
    return Number.isInteger(value) && value! >= 1 ? value! : DEFAULT_SYNC_INTERVAL_MINUTES;
  }

  async setSyncIntervalMinutes(minutes: number): Promise<void> {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      throw new Error("La fréquence doit être comprise entre 1 et 1 440 minutes.");
    }
    const store = await this.getStore();
    await store.set("sync_interval_minutes", minutes);
    await store.save();
  }

  async getLastSync(): Promise<string | null> {
    const store = await this.getStore();
    return (await store.get<string>("last_sync")) ?? null;
  }

  async getSelectedServingIds(): Promise<number[] | null> {
    const store = await this.getStore();
    const value = await store.get<number[]>("menu_selected_serving_ids");
    return Array.isArray(value) ? value.filter(Number.isSafeInteger) : null;
  }

  async setSelectedServingIds(servingIds: number[]): Promise<void> {
    const store = await this.getStore();
    await store.set("menu_selected_serving_ids", servingIds);
    await store.save();
  }

  async setLastSync(timestamp: string): Promise<void> {
    const store = await this.getStore();
    await store.set("last_sync", timestamp);
    await store.save();
  }

  async nextId(creatorId: number): Promise<number> {
    const operation = this.idQueue.then(async () => {
      const store = await this.getStore();
      const key = `id_sequence_${creatorId}`;
      const sequence = Number(await store.get<number | string>(key) ?? 0) + 1;
      if (!Number.isSafeInteger(sequence) || sequence >= 1_000_000) {
        throw new Error("Database id sequence limit reached for this device.");
      }
      await store.set(key, sequence);
      await store.save();
      return creatorId * 1_000_000 + sequence;
    });
    this.idQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async migrateLegacySettings(entries: { key: string; value: string }[]): Promise<void> {
    const store = await this.getStore();
    let changed = false;
    if (await store.has("db_path")) {
      await store.delete("db_path");
      changed = true;
    }
    for (const { key, value } of entries) {
      if (key === "sync_passphrase" || key.startsWith("school_week_1_") || key.startsWith("id_sequence_")) {
        const existing = await store.get<string | number>(key);
        if (existing === undefined) {
          await store.set(key, key.startsWith("id_sequence_") ? Number(value) : value);
          changed = true;
        } else if (key.startsWith("id_sequence_") && Number(value) > Number(existing)) {
          await store.set(key, Number(value));
          changed = true;
        }
      }
    }
    if (changed) await store.save();
  }

  async ensureIdSequence(creatorId: number, minimum: number): Promise<void> {
    const store = await this.getStore();
    const key = `id_sequence_${creatorId}`;
    const existing = Number(await store.get<number | string>(key) ?? 0);
    if (minimum > existing) {
      await store.set(key, minimum);
      await store.save();
    }
  }

  async resetKitchenSettings(): Promise<void> {
    const store = await this.getStore();
    await store.delete("sync_passphrase");
    await store.delete("last_sync");
    await store.save();
  }

  async getSchoolWeek1(civilYear: number): Promise<number> {
    const value = await (await this.getStore()).get<string | number>(`school_week_1_${civilYear}`);
    return value == null ? 36 : Number(value);
  }

  async setSchoolWeek1(civilYear: number, week: number): Promise<void> {
    const store = await this.getStore();
    await store.set(`school_week_1_${civilYear}`, String(week));
    await store.save();
  }
}

export const settingsService = new SettingsService();
