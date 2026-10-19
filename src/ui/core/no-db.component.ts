import { html } from "lit";
import { BaseComponent } from "../../core/base.component";
import { customElement } from "lit/decorators.js";

import './titlebar.component'

@customElement('nodb-error')
export class NoDBErrorComponent extends BaseComponent {

  override render() {
    return html`
      <div class="flex h-screen bg-lime-900 rounded-2xl sidebar">
        <app-titlebar class="fixed w-full"></app-titlebar>
        <div class="flex-1 flex flex-col overflow-hidden mt-8">
          <main class="flex-1 overflow-y-auto p-8 bg-red-50 rounded-b-2xl text-red-700">
            <h3>There is no Database file path selected. In such case, the app cannot work. Restart the app and pick a path.</h3>
            <br>
            <h3>Il n'y a pas de répertoire vers un fichier de base de donnée configuré. Dans ce cas, l'application ne peut fonctionner. Redémarrez l'application et sélectionnez un répértoire.</h3>
          </main>
        </div>
      </div>
    `;
  }
}
