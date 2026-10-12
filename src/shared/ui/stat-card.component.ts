import { html } from "lit";
import { customElement, property } from "lit/decorators.js";
import { BaseComponent } from "../../core/base.component";

@customElement("stat-card")
export class StatCardComponent extends BaseComponent {
  @property({ type: String }) label = "";
  @property({ type: String }) value = "";
  @property({ type: String }) change = "";
  @property({ type: Boolean }) positive = false;

  private handleClick() {
    this.dispatchEvent(
      new CustomEvent("card-click", {
        bubbles: true,
        composed: true,
        detail: { label: this.label },
      }),
    );
  }

  override render() {
    return html`
      <div
        @click=${this.handleClick}
        class="bg-white rounded-xl border border-gray-200 p-6 shadow-sm"
      >
        <p class="text-sm text-gray-500">${this.label}</p>
        <p class="text-2xl font-bold mt-1">${this.value}</p>
        <span
          class="text-xs mt-2 inline-block px-2 py-0.5 rounded-full ${this.positive ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}"
        >
          ${this.change}
        </span>
      </div>
    `;
  }
}
