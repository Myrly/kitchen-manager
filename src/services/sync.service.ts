import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { settingsService } from "./settings.service";

export interface SyncConflict {
  table_name: string;
  local_id: number;
  remote_id: number;
  local_name: string;
  remote_name: string;
  local_details: string;
  remote_details: string;
}

export interface SyncStatus {
  status: string;
  message: string;
}

type StatusListener = (status: SyncStatus) => void;
export type ConflictStrategy = "keep_first" | "keep_second" | "keep_both";

class SyncService {
  private listeners = new Set<StatusListener>();
  private unlisten: UnlistenFn | null = null;
  private running = false;
  private timer: number | null = null;
  private currentStatus: SyncStatus = {
    status: "idle",
    message: "Synchronisation non démarrée.",
  };

  async start(): Promise<void> {
    if (this.unlisten) return;
    this.unlisten = await listen<SyncStatus>("sync-status", event => {
      this.notify(event.payload);
      if (event.payload.status === "synced") {
        void this.recordSync().catch(error => {
          this.notify({
            status: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        });
      }
    });
    this.schedule(3000);
  }

  async setFrequency(minutes: number): Promise<void> {
    await settingsService.setSyncIntervalMinutes(minutes);
    this.schedule(minutes * 60 * 1000);
  }

  getLastSync(): Promise<string | null> {
    return settingsService.getLastSync();
  }

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.currentStatus);
    return () => this.listeners.delete(listener);
  }

  async syncNow(): Promise<void> {
    if (this.running) {
      await this.schedule();
      return;
    }
    this.running = true;
    try {
      await invoke("sync_now");
    } catch (error) {
      this.notify({
        status: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.running = false;
      await this.schedule();
    }
  }

  getConflicts(): Promise<SyncConflict[]> {
    return invoke<SyncConflict[]>("sync_conflicts");
  }

  async resolveConflict(
    conflict: SyncConflict,
    strategy: ConflictStrategy,
  ): Promise<void> {
    await invoke("resolve_sync_conflict", {
      tableName: conflict.table_name,
      localId: conflict.local_id,
      remoteId: conflict.remote_id,
      strategy,
    });
  }

  private notify(status: SyncStatus): void {
    this.currentStatus = status;
    for (const listener of this.listeners) listener(status);
  }

  private async recordSync(): Promise<void> {
    await settingsService.setLastSync(new Date().toISOString());
    await this.schedule();
  }

  private async schedule(delay?: number): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer);
    const interval = delay ?? (await settingsService.getSyncIntervalMinutes()) * 60 * 1000;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.syncNow().catch(error => {
        this.notify({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      });
    }, interval);
  }
}

export const syncService = new SyncService();
