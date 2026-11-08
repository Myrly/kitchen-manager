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
  @state() private overflowing = false;

  private readonly onWindowResize = () => this.measureOverflow();

  override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("resize", this.onWindowResize);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("resize", this.onWindowResize);
  }

  override updated(): void {
    requestAnimationFrame(() => this.measureOverflow());
  }

  private measureOverflow(): void {
    const strip = this.renderRoot.querySelector<HTMLElement>(".tabs-strip");
    if (!strip) return;
    const overflowing = strip.scrollWidth > strip.clientWidth;
    if (overflowing !== this.overflowing) this.overflowing = overflowing;
  }

  private onTabsWheel(event: WheelEvent): void {
    if (!this.overflowing || event.deltaY === 0) return;
    const strip = event.currentTarget as HTMLElement;
    strip.scrollLeft += event.deltaY;
    event.preventDefault();
  }

  private select(index: number) {
    this.activeIndex = index;
  }

  private get activeTab(): Tab | undefined {
    return this.tabs.find((_, i) => i === this.activeIndex);
  }

  override render() {
    if (this.tabs.length === 0) return html``;
    return html`
      <style>
        .tabs-strip::-webkit-scrollbar { display: none; }
      </style>
      <style>
        tabs-container { display: block; min-height: 0; height: 100%; }
        tabs-container .tabs-content {
          display: block;
          min-height: 0;
          max-height: calc(100vh - 13rem);
          overflow: visible;
        }
        tabs-container .tabs-content > entity-table { display: block; min-height: 0; }
      </style>
      <div class="flex h-full min-h-0 flex-col gap-2">
        <div
          class="tabs-strip flex w-full gap-1 text-nowrap
                 ${this.overflowing ? 'overflow-x-auto overflow-y-hidden' : 'overflow-hidden'}"
          style="scrollbar-width: none"
          @wheel=${(event: WheelEvent) => this.onTabsWheel(event)}>
          ${this.tabs.map((tab, index) => html`
            <button
              @click=${() => this.select(index)}
              class="shrink-0 px-4 py-2 text-sm font-medium rounded-lg transition-colors hover:cursor-pointer hover:bg-lime-50 hover:text-lime-800
                      ${this.activeIndex === index
                        ? 'bg-lime-100 text-lime-900 border border-gray-200 '
                        : 'bg-white text-gray-700 border border-gray-200'}">
              ${tab.title}
            </button>
          `)}
        </div>
        <div class="tabs-content min-h-0 rounded-xl border border-gray-200 bg-white p-6">
          ${this.activeTab?.content}
        </div>
      </div>
    `;
  }
}
