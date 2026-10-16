import { customElement } from "lit/decorators.js";
import { BaseComponent } from "../../core/base.component";
import { html } from "lit/static-html.js";

@customElement('app-loader')
export class LoaderComponent extends BaseComponent {

  override render() {
    return html`
      <div class="flex items-center justify-center h-64">
        <div class="animate-spin w-8 h-8 border-4 border-lime-600 border-t-transparent rounded-full"></div>
      </div>
    `;
  }
}
