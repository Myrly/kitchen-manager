import { html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { BaseComponent } from "./core/base.component";

import './core/router.component';
import './pages/home.component';
import './pages/config.component';
import './pages/menus/menus.component'
import './pages/meals/meals.component'
import './nav/nav.component';
import './ui/core/titlebar.component';
import { renderIcons } from "./core/icons";
import { syncService, type SyncConflict, type SyncStatus } from "./services/sync.service";
import './ui/core/sync-conflict-panel.component';


@customElement('app-root')
export class AppComponent extends BaseComponent {

  @state() private isSidebarOpen: boolean = true;
  @state() private syncStatus: SyncStatus = {
    status: 'idle',
    message: 'Synchronisation non démarrée.',
  };
  @state() private conflictCount = 0;
  @state() private isReviewOpen = false;
  private unsubscribeSync: (() => void) | null = null;

  override connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribeSync = syncService.subscribe(status => {
      this.syncStatus = status;
      if (status.status === 'synced') void this.loadConflictCount();
    });
    void this.startSync();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribeSync?.();
    this.unsubscribeSync = null;
  }

  private async startSync(): Promise<void> {
    try {
      await syncService.start();
      await this.loadConflictCount();
    } catch (error) {
      this.syncStatus = {
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async loadConflictCount(): Promise<void> {
    try {
      const conflicts: SyncConflict[] = await syncService.getConflicts();
      this.conflictCount = conflicts.length;
    } catch (error) {
      console.error('Unable to load synchronization conflicts:', error);
    }
  }

  private toggleSidebar() {
    this.isSidebarOpen = !this.isSidebarOpen;
  }

  override updated() {
    renderIcons();
  }

  override render() {
    return html`
      <div class="flex h-screen bg-lime-900 rounded-2xl sidebar">
        ${this.isSidebarOpen ? html`<aside class="w-48 text-amber-50 flex flex-col">
          <div class="p-6 border-b border-lime-700" data-tauri-drag-region>
            <img data-tauri-drag-region src="../../icons/app-icon.png" alt="Logo">
          </div>
          <app-nav data-tauri-drag-region class="flex-1"></app-nav>
        </aside>` : nothing}

        <button
          @click=${this.toggleSidebar}
          class="w-8 h-8 text-amber-50 rounded-md
                fixed bottom-4 left-4 z-10 p-1
                hover:bg-black/30 cursor-pointer
                flex justify-center align-middle
                ${!this.isSidebarOpen ? 'bg-lime-900' : ''}">
          ${this.isSidebarOpen
            ? html`<i con='panel-left-close'></i>`
            : html`<i con='panel-left-open'></i>`
          }
        </button>

        <div class="fixed bottom-4 right-5 z-30 flex max-w-[calc(100vw-6rem)] items-center gap-2">
          <span class="max-w-72 truncate text-xs text-gray-600" title=${this.syncStatus.message}>
            ${this.syncStatus.message}
          </span>
          ${this.conflictCount > 0 ? html`
            <button
              @click=${() => (this.isReviewOpen = !this.isReviewOpen)}
              class="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm
                     text-amber-900 shadow cursor-pointer">
              Doublons ${this.conflictCount}
            </button>` : nothing}
          <button
            @click=${() => syncService.syncNow()}
            ?disabled=${this.syncStatus.status === 'syncing'}
            class="flex items-center gap-2 rounded-lg bg-lime-900 px-4 py-2 text-sm
                   font-medium text-amber-50 shadow hover:bg-lime-800
                   disabled:opacity-60 cursor-pointer">
            <i con="refresh-cw"
               class=${this.syncStatus.status === 'syncing' ? 'animate-spin' : ''}></i>
            Sync
          </button>
        </div>
        <sync-conflict-panel
          .open=${this.isReviewOpen}
          @close=${() => (this.isReviewOpen = false)}
          @conflicts-updated=${() => this.loadConflictCount()}>
        </sync-conflict-panel>

        <app-titlebar class="fixed w-full"></app-titlebar>
        <div class="flex-1 flex flex-col overflow-hidden mt-8">
          <main class="flex-1 overflow-y-auto p-8 bg-gray-50
            ${this.isSidebarOpen
                ? 'rounded-tl-2xl rounded-br-2xl'
                : 'rounded-b-2xl'
            }">
            <app-router></app-router>
          </main>
        </div>
      </div>
    `;
  }
}
