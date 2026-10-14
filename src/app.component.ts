import { html } from "lit";
import { customElement } from "lit/decorators.js";
import { BaseComponent } from "./core/base.component";

import './core/router.component';
import './pages/home.component';
import './shared/nav/nav.component'

@customElement('app-root')
export class AppComponent extends BaseComponent {
  override render() {
    return html`
      <div class="flex h-screen bg-gray-50">
        <aside class="w-64 bg-slate-900 text-white flex flex-col">
          <div class="p-6 border-b border-slate-700">
            <h1 class="text-xl font-bold tracking-tight">Kitchen Manager</h1>
          </div>
          <app-nav class="flex-1"></app-nav>
        </aside>

        <div class="flex-1 flex flex-col overflow-hidden">
          <header class="bg-white border-b border-gray-200 px-8 py-4">
            <h2 class="text-lg font-semibold text-gray-800">Dashboard</h2>
          </header>
          <main class="flex-1 overflow-y-auto p-8">
            <app-router></app-router>
          </main>
        </div>
      </div>
    `;
  }
}
