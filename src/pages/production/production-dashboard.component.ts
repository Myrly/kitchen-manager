/**
 * Home widget: what is being produced over the coming week, read from the stored
 * snapshot (no recalculation), filterable by status and delivery chain.
 */
import { html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { productionService } from '../../services/production/production.service';
import { siteService } from '../../services/config/site.service';
import { localDate } from '../../core/dates';
import { STATUS_LABEL } from '../../types/enums';
import { fmtAmount } from '../../core/units';
import type { ProductionFilters, ProductionSummary } from '../../types/production/production.model';
import { router } from '../../core/router.service';

const HORIZON_DAYS = 7;

@customElement('production-dashboard')
export class ProductionDashboardComponent extends BaseComponent {
  @state() private rows: ProductionSummary[] = [];
  @state() private filters: ProductionFilters = { status: 'all', chainId: 0 };
  @state() private chains: { id: number; name: string }[] = [];
  @state() private loading = true;

  override async connectedCallback() {
    super.connectedCallback();
    const chains = await siteService.listChains();
    this.chains = chains.map(c => ({ id: c.id, name: c.name }));
    await this.load();
  }

  private async load() {
    const from = localDate(new Date());
    const to = new Date(Date.now() + HORIZON_DAYS * 86400000);
    this.rows = await productionService.listRange(from, localDate(to));
    this.loading = false;
  }

  private get visible(): ProductionSummary[] {
    return this.rows.filter(r =>
      (this.filters.status === 'all' || r.status === this.filters.status));
  }

  override render() {
    if (this.loading) return html`<p class="text-sm text-gray-400">Chargement…</p>`;

    return html`
      <div class="space-y-3">
        <div class="flex items-center gap-2 flex-wrap">
          <h2 class="text-base font-semibold text-gray-800">En production cette semaine</h2>
          <div class="ml-auto flex gap-1">
            ${(['all', 'todo', 'doing', 'done'] as const).map(s => html`
              <button @click=${() => (this.filters = { ...this.filters, status: s })}
                      class="px-3 py-1 text-xs rounded-lg border cursor-pointer transition-colors
                             ${this.filters.status === s
                               ? 'bg-lime-100 border-lime-300 text-lime-900'
                               : 'bg-white border-gray-200 text-gray-600 hover:bg-lime-50 hover:text-lime-800'}">
                ${s === 'all' ? 'Tout' : STATUS_LABEL[s]}
              </button>`)}
          </div>
        </div>

        ${this.visible.length === 0
          ? html`<p class="text-sm text-gray-400">Rien de prévu dans les ${HORIZON_DAYS} prochains jours.</p>`
          : html`
            <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              ${this.visible.map(row => this.renderCard(row))}
            </div>`}
      </div>`;
  }

  private renderCard(row: ProductionSummary) {
    return html`
      <button @click=${() => router.navigate('/production')}
              class="text-left bg-white rounded-xl border border-gray-200 p-4 cursor-pointer
                     hover:border-lime-400 hover:bg-lime-50/40 transition-colors">
        <div class="flex items-center gap-2">
          <span class="text-sm font-medium text-gray-900 truncate">${row.mealName}</span>
          <span class="ml-auto text-xs px-2 py-0.5 rounded-full shrink-0 ${this.pill(row.status)}">
            ${STATUS_LABEL[row.status]}
          </span>
        </div>
        <div class="mt-0.5 text-xs text-gray-500 truncate">${row.sheetName}</div>
        ${row.allergenName ? html`
          <div class="mt-1 text-[10px] px-1.5 py-0.5 rounded inline-block"
               style=${`background:${row.allergenColor ?? '#fef3c7'}22;color:${row.allergenColor ?? '#b45309'}`}
               >Sans ${row.allergenName}</div>` : nothing}
        <div class="mt-3 flex items-center justify-between text-xs text-gray-500">
          <span>${new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
            .format(new Date(row.date + 'T00:00:00'))} · ${row.servingName}</span>
          <span class="tabular-nums text-gray-900 font-medium">
            ${row.containers} GN · ${fmtAmount(row.amount, row.unitType)}
          </span>
        </div>
      </button>`;
  }

  private pill(s: string) {
    return s === 'done' ? 'bg-green-100 text-green-700'
         : s === 'doing' ? 'bg-amber-100 text-amber-700'
         : 'bg-gray-100 text-gray-600';
  }
}
