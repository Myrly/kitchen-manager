import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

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

  async start(): Promise<void> {
    if (this.unlisten) return;
    this.unlisten = await listen<SyncStatus>("sync-status", event => {
      this.notify(event.payload);
    });
    window.setTimeout(() => void this.syncNow(false), 3000);
    window.setInterval(() => {
      void this.syncNow(false);
    }, 5 * 60 * 1000);
  }

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async syncNow(force = true): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await invoke("sync_now", { force });
    } catch (error) {
      this.notify({
        status: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.running = false;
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
    for (const listener of this.listeners) listener(status);
  }
}

export const syncService = new SyncService();
