import { html } from "lit";
import { customElement } from "lit/decorators.js";
import { BaseComponent } from "./core/base.component";
import { router } from "./core/router.service";

import './core/router.component';
import './pages/home.component';
import './nav/nav.component'


@customElement('app-root')
export class AppComponent extends BaseComponent {
  // connectedCallback(): void {
  //   // router.onNavigate(() => this.updatePageTitle(''));
  // }

  private updatePageTitle(path: string) {
    console.log(path);
  }

  override render() {
    return html`
      <div class="flex h-screen bg-gray-50">
        <aside class="w-48 bg-lime-900 text-white flex flex-col">
          <div class="p-6 border-b border-lime-700">
            <img src="../../icons/app-icon.png" alt="Logo">
          </div>
          <app-nav class="flex-1"></app-nav>
        </aside>

        <div class="flex-1 flex flex-col overflow-hidden">
          <main class="flex-1 overflow-y-auto p-8">
            <app-router></app-router>
          </main>
        </div>
      </div>
    `;
  }
}
