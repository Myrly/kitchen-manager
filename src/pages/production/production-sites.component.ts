/**
 * Which sites this day feeds, and how many people each one has.
 * A site is "selected" when it has a site_count row; 0 people keeps it listed
 * but produces nothing. Double-click a headcount to change it.
 */
import { html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { productionService } from '../../services/production/production.service';
import { siteService, type Site } from '../../services/config/site.service';
import type { DaySite } from '../../types/production/production.model';
import '../../ui/core/editable-cell.component';

@customElement('production-sites')
export class ProductionSitesComponent extends BaseComponent {
  @property({ type: Array }) sites: DaySite[] = [];
  @property({ type: Number }) menuId = 0;

  @state() private adding = false;
  @state() private candidates: Site[] = [];

  private refresh() {
    this.dispatchEvent(new CustomEvent('sites-changed', { bubbles: true, composed: true }));
  }

  private async openAdd() {
    const taken = new Set(this.sites.map(s => s.siteId));
    this.candidates = (await siteService.list()).filter(s => !taken.has(s.id));
    this.adding = true;
  }

  private async add(e: Event) {
    const id = Number((e.target as HTMLSelectElement).value);
    if (!id) return;
    await productionService.addSite(this.menuId, id);
    this.adding = false;
    this.refresh();
  }

  private async setPeople(siteId: number, people: number) {
    await productionService.setPeople(this.menuId, siteId, people);
    this.refresh();
  }

  private async removeSite(siteId: number) {
    await productionService.removeSite(this.menuId, siteId);
    this.refresh();
  }

  override render() {
    const total = this.sites.reduce((s, x) => s + x.people, 0);
    return html`
      <div class="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div class="flex items-center gap-3 px-5 py-3 bg-gray-50 border-b border-gray-200">
          <span class="text-sm font-semibold text-gray-800">Sites livrés</span>
          <span class="text-xs text-gray-500">${this.sites.length} sites · ${total} personnes</span>
          ${this.sites.length === 0
            ? html`<span class="text-xs text-amber-600">Aucune reprise possible — saisissez les sites à la main.</span>`
            : nothing}
          <button @click=${() => this.openAdd()}
                  class="ml-auto text-xs px-2.5 py-1 rounded-lg border border-gray-200 cursor-pointer hover:bg-lime-50 hover:border-lime-400">
            + Ajouter un site
          </button>
        </div>

        ${this.adding ? html`
          <div class="px-5 py-2 border-b border-gray-100 bg-lime-50/50">
            <select @change=${(e: Event) => this.add(e)} @blur=${() => (this.adding = false)}
                    class="px-2 py-1.5 text-sm rounded-lg border border-gray-200 cursor-pointer">
              <option value="">Choisir un site…</option>
              ${this.candidates.map(c => html`
                <option value=${c.id}>${[c.group, c.delivery].filter(Boolean).join(' ')} — ${c.place}</option>`)}
            </select>
          </div>` : nothing}

        <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-6">
          ${this.sites.map(site => html`
            <div class="flex items-center gap-2 px-5 py-2 border-t border-gray-100 group">
              <span class="w-2 h-2 rounded-full shrink-0"
                    style=${`background:${site.chainColor ?? '#d1d5db'}`}></span>
              <div class="min-w-0 flex-1">
                <div class="text-sm text-gray-900 truncate">${site.label}</div>
                <div class="text-[11px] text-gray-400 truncate">
                  ${site.place ?? ''} · ${site.maxSize} · ×${site.multiplier}
                  <span class="text-gray-300">${site.weightGroupName ? ` · ${site.weightGroupName}` : ''}</span>
                </div>
              </div>
              <editable-cell .value=${String(site.people)} kind="number" .min=${0} .step=${1}
                             displayClass="text-sm tabular-nums text-gray-900 font-medium"
                             @edit-commit=${(e: CustomEvent) => this.setPeople(site.siteId, e.detail.value as number)}>
              </editable-cell>
              <button @click=${() => this.removeSite(site.siteId)}
                      class="opacity-0 group-hover:opacity-100 text-gray-300 hover:text-red-600 cursor-pointer transition-opacity"
                      title="Retirer ce site">
                <i con="x"></i>
              </button>
            </div>`)}
        </div>
      </div>`;
  }
}
