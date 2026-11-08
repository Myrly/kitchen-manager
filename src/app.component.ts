import { html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { BaseComponent } from "./core/base.component";

import './core/router.component';
import './pages/home.component';
import './pages/config.component';
import './pages/settings.component';
import './pages/menus/menus.component'
import './pages/production.component';
import './pages/meals/meals.component'
import './nav/nav.component';
import './ui/core/titlebar.component';
import { renderIcons } from "./core/icons";
import { syncService } from "./services/sync.service";
import { getCurrentWindow } from "@tauri-apps/api/window";


@customElement('app-root')
export class AppComponent extends BaseComponent {

  @state() private isSidebarOpen: boolean = true;

  override connectedCallback(): void {
    super.connectedCallback();
    void syncService.start().catch(error => {
      console.error('Unable to start synchronization:', error);
    });
  }

  private async maximizeOnDoubleClick(event: MouseEvent): Promise<void> {
    if (event.detail !== 2) return;
    await getCurrentWindow().toggleMaximize();
  }

  private toggleSidebar() {
    this.isSidebarOpen = !this.isSidebarOpen;
  }

  override updated() {
    renderIcons();
  }

  override render() {
    return html`
      <style>
        app-router { display: block; height: 100%; min-height: 0; }
        app-router > * { display: block; min-height: 0; }
        app-router > page-config, app-router > page-meals, app-router > page-settings {
          display: block; height: 100%; min-height: 0;
        }
      </style>
      <div class="flex h-screen bg-lime-900 rounded-2xl sidebar">
        ${this.isSidebarOpen ? html`<aside class="w-48 text-amber-50 flex flex-col">
          <div class="p-6 border-b border-lime-700" data-tauri-drag-region
               @dblclick=${(event: MouseEvent) => this.maximizeOnDoubleClick(event)}>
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

        <app-titlebar class="fixed w-full"></app-titlebar>
        <div class="flex-1 flex flex-col overflow-hidden mt-8">
          <main class="min-h-0 flex-1 overflow-y-auto p-8 bg-gray-50
            ${this.isSidebarOpen
                ? 'rounded-tl-2xl rounded-br-2xl'
                : 'rounded-b-2xl'
            }">
            <app-router class="block h-full min-h-0"></app-router>
          </main>
        </div>
      </div>
    `;
  }
}
