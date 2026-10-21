import { TemplateResult, html } from "lit";
import { BaseComponent } from "../../core/base.component";
import { property, customElement, state } from "lit/decorators.js";

export interface Tab {
  title: string;
  content: TemplateResult;
}

@customElement("tabs-container")
export class TabsComponents extends BaseComponent {
  @property({ type: Array, attribute: false }) tabs: Tab[] = [];

  @state() private activeIndex: number = 0;

  private select(index: number) {
    this.activeIndex = index;
  }

  private get activeTab(): Tab | undefined {
    return this.tabs.find((_, i) => i === this.activeIndex);
  }

  override render() {
    if (this.tabs.length === 0) return html``;
    return html`
      <div class="flex flex-col gap-2">
        <div class="flex gap-1 w-full text-nowrap">
          ${this.tabs.map((tab, index) => html`
            <button
              @click=${() => this.select(index)}
              class="px-4 py-2 text-sm font-medium rounded-lg transition-colors hover:cursor-pointer hover:bg-lime-50 hover:text-lime-800
                      ${this.activeIndex === index
                        ? 'bg-lime-100 text-lime-900 border border-gray-200 '
                        : 'bg-white text-gray-700 border border-gray-200'}">
              ${tab.title}
            </button>
          `)}
        </div>
        <div class="bg-white border border-gray-200 rounded-xl p-6">
          ${this.activeTab?.content}
        </div>
      </div>
    `;
  }
}
