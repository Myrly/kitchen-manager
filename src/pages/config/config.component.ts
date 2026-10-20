import { html } from "lit";
import { customElement, state } from "lit/decorators.js";
import { BaseComponent } from "../../core/base.component";

import './catalog.component'
import "../../ui/core/loader.component"

@customElement('page-config')
export class ConfigComponent extends BaseComponent {

  @state() private loading: boolean = true;

  override async connectedCallback() {
    super.connectedCallback();
    this.loading = false;
  }

  override render() {

    if (this.loading) return html`<app-loader></app-loader>`;

    return html`
      <config-catalog></config-catalog>
    `;
  }

}
