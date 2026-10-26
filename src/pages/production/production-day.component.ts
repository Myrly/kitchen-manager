/**
 * One production day. The ONLY component that calls productionService directly:
 * it prepares the day once, holds the context, and pushes plain objects down.
 * One sheet is open at a time — a day can hold a dozen of them.
 */
import { html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { productionService } from '../../services/production/production.service';
import { STATUS_LABEL } from '../../types/enums';
import { fmtAmount, fmtPortion } from '../../core/units';
import type { MealGroup, ProductionDay, SheetView } from '../../types/production/production.model';
import './production-sites.component';
import './production-allergens.component';
import './production-sheet-details.component';
import './production-split-modal.component';

@customElement('production-day')
export class ProductionDayComponent extends BaseComponent {
  @property() date = '';
  @property({ type: Number }) servingId = 0;

  @state() private day: ProductionDay | null = null;
  @state() private openSheetId: number | null = null;
  @state() private splitFor: MealGroup | null = null;
  @state() private error = '';
  @state() private loading = true;

  private get openSheet(): SheetView | null {
    if (!this.day || this.openSheetId == null) return null;
    for (const meal of this.day.meals) {
      const found = meal.sheets.find(s => s.sheet.id === this.openSheetId);
      if (found) return found;
    }
    return null;
  }

  override async connectedCallback() { super.connectedCallback(); await this.load(); }
  override async updated(changed: Map<string, unknown>) {
    if (changed.has('date') || changed.has('servingId')) await this.load();
  }

  private async load() {
    if (!this.date || !this.servingId) return;
    this.loading = true;
    this.error = '';
    try {
      await productionService.prepareDay(this.date, this.servingId);
      this.day = await productionService.getDay(this.date, this.servingId);
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.loading = false;
    }
  }

  /** Every child mutation funnels here: reload once, keep the open sheet. */
  private async refresh() { await this.load(); }

  private async setStatus(e: CustomEvent<{ sheetId: number; status: string }>) {
    await productionService.setStatus(e.detail.sheetId, e.detail.status as never);
    await this.refresh();
  }

  private async onSplit(e: CustomEvent<{ name: string; fraction: number; ignoreWeight: boolean }>) {
    if (!this.splitFor) return;
    await productionService.createPart({
      menuMealId: this.splitFor.menuMealId,
      name: e.detail.name,
      fraction: e.detail.fraction,
      ignoreWeight: e.detail.ignoreWeight,
    });
    this.splitFor = null;
    await this.refresh();
  }

  override render() {
    if (this.loading) return html`<p class="text-sm text-gray-400">Chargement…</p>`;
    if (this.error) return html`
      <div class="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        ${this.error}
        <button @click=${() => this.load()} class="ml-3 underline cursor-pointer">Réessayer</button>
      </div>`;
    if (!this.day) return html`<p class="text-sm text-gray-500">Aucun menu ce jour.</p>`;

    if (this.day.closure_type) {
      return html`<p class="text-sm text-gray-500">Jour fermé — rien à produire.</p>`;
    }

    if (this.openSheet) {
      return html`
        <div class="space-y-4">
          <button @click=${() => (this.openSheetId = null)}
                  class="text-sm text-gray-500 hover:text-gray-800 cursor-pointer">← Toutes les fiches</button>
          <production-sheet-detail .view=${this.openSheet} .sites=${this.day.sites}
                                   @sheet-changed=${() => this.refresh()}
                                   @sheet-deleted=${() => { this.openSheetId = null; this.refresh(); }}>
          </production-sheet-detail>
        </div>`;
    }

    return html`
      <div class="space-y-5">
        <production-sites .sites=${this.day.sites} .menuId=${this.day.menuId}
                          @sites-changed=${() => this.refresh()}></production-sites>

        <production-allergens .counts=${this.day.allergenCounts} .sites=${this.day.sites}
                              .menuId=${this.day.menuId}
                              @allergens-changed=${() => this.refresh()}></production-allergens>

        ${this.day.meals.length === 0
          ? html`<p class="text-sm text-gray-500">Aucun plat dans ce menu.</p>`
          : this.day.meals.map(meal => this.renderMeal(meal))}

        <production-split-modal .open=${!!this.splitFor}
                                .mealName=${this.splitFor?.mealName ?? ''}
                                @split-save=${(e: CustomEvent) => this.onSplit(e)}
                                @close=${() => (this.splitFor = null)}></production-split-modal>
      </div>`;
  }

  private renderMeal(meal: MealGroup) {
    return html`
      <div class="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div class="flex items-center gap-3 px-5 py-3 bg-gray-50 border-b border-gray-200">
          <span class="text-sm font-semibold text-gray-800">${meal.mealName}</span>
          <span class="text-xs text-gray-500">
            ${fmtPortion(meal.quantityPerPerson, meal.unitType)} / pers.
          </span>
          <span class="text-xs px-2 py-0.5 rounded-full ${this.pill(meal.status)}">${STATUS_LABEL[meal.status]}</span>
          <button @click=${() => (this.splitFor = meal)}
                  class="ml-auto text-xs px-2.5 py-1 rounded-lg border border-gray-200 cursor-pointer hover:bg-lime-50 hover:border-lime-400">
            + Diviser en fiches
          </button>
        </div>

        <table class="w-full">
          <thead class="text-xs text-gray-500 uppercase">
            <tr>
              <th class="text-left px-5 py-2 font-medium">Fiche</th>
              <th class="text-right px-3 py-2 font-medium">Part</th>
              <th class="text-right px-3 py-2 font-medium">Sites</th>
              <th class="text-right px-3 py-2 font-medium">Contenants</th>
              <th class="text-right px-3 py-2 font-medium">Quantité</th>
              <th class="text-right px-5 py-2 font-medium">Statut</th>
              <th class="w-28"></th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100">
            ${meal.sheets.map(sheet => this.renderSheetRow(meal, sheet))}
          </tbody>
        </table>
      </div>`;
  }

  private renderSheetRow(meal: MealGroup, view: SheetView) {
    const { sheet, calc } = view;
    const alternative = sheet.allergen_id != null;
    const unbalanced = !alternative && sheet.ignore_weight === 0 && Math.abs(view.fractionTotal - 1) > 1e-3;

    return html`
      <tr class="hover:bg-gray-50">
        <td class="px-5 py-3">
          <div class="flex items-center gap-2">
            ${alternative
              ? html`<span class="text-[10px] px-1.5 py-0.5 rounded border"
                        style=${`background:${view.allergenColor ?? '#fef3c7'}22;border-color:${view.allergenColor ?? '#fde68a'}66;color:${view.allergenColor ?? '#b45309'}`}
                        >Sans ${view.allergenName}</span>`
              : nothing}
            <span class="text-sm text-gray-900">${sheet.name}</span>
            ${sheet.ignore_weight ? html`<span class="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">sans poids</span>` : nothing}
            ${unbalanced
              ? html`<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700"
                        title="La somme des fiches de ce plat fait ${view.fractionTotal.toFixed(3)}, pas 1.">
                  Somme ${view.fractionTotal.toFixed(2)}
                </span>`
              : nothing}
          </div>
        </td>
        <td class="px-3 py-3 text-right text-sm tabular-nums text-gray-700">
          ${sheet.ignore_weight ? '—' : sheet.fraction.toFixed(2)}
        </td>
        <td class="px-3 py-3 text-right text-sm tabular-nums text-gray-700">${calc.lines.length}</td>
        <td class="px-3 py-3 text-right text-sm tabular-nums text-gray-900 font-medium">${calc.containers}</td>
        <td class="px-3 py-3 text-right text-sm tabular-nums text-gray-700">${fmtAmount(calc.produced, meal.unitType)}</td>
        <td class="px-5 py-3 text-right">
          <button @click=${() => this.cycleStatus(view)}
                  class="text-xs px-2 py-0.5 rounded cursor-pointer ${this.pill(view.effectiveStatus)}">
            ${STATUS_LABEL[view.effectiveStatus]}
          </button>
        </td>
        <td class="px-5 py-3 text-right">
          <button @click=${() => (this.openSheetId = sheet.id)}
                  class="text-xs px-2.5 py-1 rounded-lg bg-slate-900 text-white cursor-pointer hover:bg-slate-700">
            Détails
          </button>
        </td>
      </tr>`;
  }

  private async cycleStatus(view: SheetView) {
    const next = view.effectiveStatus === 'todo' ? 'doing' : view.effectiveStatus === 'doing' ? 'done' : 'todo';
    await productionService.setStatus(view.sheet.id, next);
    await this.refresh();
  }

  private pill(s: string) {
    return s === 'done' ? 'bg-green-100 text-green-700'
         : s === 'doing' ? 'bg-amber-100 text-amber-700'
         : 'bg-gray-100 text-gray-600';
  }
}
