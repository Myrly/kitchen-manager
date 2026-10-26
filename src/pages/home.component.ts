import { html } from "lit";
import { customElement, state } from "lit/decorators.js";
import { BaseComponent } from "../core/base.component";

import "../ui/core/loader.component"
import './production/production-dashboard.component';

interface Stat {
  label: string;
  value: string;
  change: string;
  positive: boolean;
}

@customElement("page-home")
export class HomeComponent extends BaseComponent {
  @state() private stats: Stat[] = [
    { label: "Active Users", value: "1284", change: "+12%", positive: true },
    { label: "Revenue", value: "40000€", change: "+2%", positive: true },
    { label: "Open Tickets", value: "23", change: "-5%", positive: false },
  ];

  @state() private loading = false;

  connectedCallback(): void {
    super.connectedCallback();
    this.loadData();
  }

  private async loadData() {
    this.loading = true;
    await new Promise((r) => setTimeout(r, 300));
    this.loading = false;
  }

  override render() {
    if (this.loading) {
      return html`<app-loader></app-loader>`;
    }

    return html`
      <production-dashboard></production-dashboard>
    `;
  }
}
