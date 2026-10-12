import { html } from "lit";
import { customElement, state } from "lit/decorators.js";
import { BaseComponent } from "../core/base.component";

import "../shared/ui/stat-card.component";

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
      return html`
        <div class="flex items-center justify-center h-64">
          <div class="animate-spin w-8 h-8 border-4 border-green-600 border-t-transparent rounded-full"></div>
        </div>
      `;
    }

    return html`
      <div class="flex flex-col gap-6">
        <div class="space-y-6">
          <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
            ${this.stats.map(
              (stat) => html`
                <stat-card
                  label=${stat.label}
                  value=${stat.value}
                  change=${stat.change}
                  ?positive=${stat.positive}
                  @card-click=${(e: CustomEvent) => console.log(e.detail)}
                ></stat-card>
              `,
            )}
          </div>
        </div>

        <div class="bg-white rounded-xl border border-gray-200 p-6">
          <h3 class="font-semibold text-gray-800 mb-4">Recent Activity</h3>
          <div class="divide-y divide-gray-100">
            <div class="py-3 flex justify-between items-center">
              <span class="text-sm text-gray-600">User "Blaaa" updated settings"</span>
              <span class="text-xs text-gray-400">2 min ago</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }
}
