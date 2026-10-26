/**
 * One production sheet, fully rendered: header with the editable references
 * (name, share, max weight per GN 1/1) then the lines grouped by delivery chain,
 * in fridge order. The maths lives in core/production.calc — this only renders it.
 */
import { html } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { productionService } from '../../services/production/production.service';
import { STATUS_LABEL } from '../../types/enums';
import { fmtAmount, fmtKg, fmtPortion } from '../../core/units';
import type { CalcLine, DaySite, ProductionStatus, SheetView } from '../../types/production/production.model';
import '../../ui/core/editable-cell.component';

@customElement('production-sheet-detail')
export class ProductionSheetDetailComponent extends BaseComponent {
  @property({ type: Object }) view: SheetView | null = null;
  @property({ type: Array }) sites: DaySite[] = [];

  private changed() {
    this.dispatchEvent(new CustomEvent('sheet-changed', { bubbles: true, composed: true }));
  }

  private async set(e: Promise<unknown>) { await e; this.changed(); }

  private cycleStatus() {
    if (!this.view) return;
    const cur = this.view.effectiveStatus;
    const next: ProductionStatus = cur === 'todo' ? 'doing' : cur === 'doing' ? 'done' : 'todo';
    this.set(productionService.setStatus(this.view.sheet.id, next));
  }

  private removeSheet() {
    if (!this.view) return;
    if (!confirm(`Supprimer la fiche « ${this.view.sheet.name} » ?`)) return;
    this.dispatchEvent(new CustomEvent('sheet-deleted', { bubbles: true, composed: true }));
    productionService.deleteSheet(this.view.sheet.id);
  }

  override render() {
    const view = this.view;
    if (!view) return html``;
    const { sheet, calc } = view;
    const unit = calc.lines[0]?.parts ? this.unit(calc) : 'weight';
    const unbalanced = sheet.allergen_id == null && sheet.ignore_weight === 0
      && Math.abs(view.fractionTotal - 1) > 1e-3;

    return html`
      <div class="bg-white rounded-xl border border-gray-200 overflow-hidden">
        ${this.renderHeader(view, unbalanced)}

        ${calc.containers === 0
          ? html`<p class="px-5 py-8 text-sm text-gray-400 text-center">
              Rien à produire : aucun site sélectionné, aucun convive, ou portion nulle.
            </p>`
          : calc.groups.map(group => this.renderGroup(group, unit))}

        ${calc.containers > 0 ? html`
          <div class="flex items-center justify-between px-5 py-3 bg-gray-50 border-t border-gray-200 text-sm">
            <span class="text-gray-500">Total produit</span>
            <span class="tabular-nums font-semibold text-gray-900">
              ${calc.containers} contenant${calc.containers > 1 ? 's' : ''} ·
              ${fmtAmount(calc.produced, unit)}
              ${calc.produced > calc.amount + 1e-6
                ? html`<span class="text-xs text-gray-400 font-normal">
                    (pour ${fmtAmount(calc.amount, unit)} de besoins)</span>`
                : nothing}
            </span>
          </div>` : nothing}
      </div>`;
  }

  private get unit(): 'weight' | 'count' { return this.view?.unitType ?? 'weight'; }

  private renderHeader(view: SheetView, unbalanced: boolean) {
    const { sheet } = view;
    return html`
      <div class="px-5 py-4 border-b border-gray-200 space-y-3">
        <div class="flex items-center gap-3 flex-wrap">
          ${sheet.allergen_id != null ? html`
            <span class="text-[10px] px-1.5 py-0.5 rounded border"
                  style=${`background:${view.allergenColor ?? '#fef3c7'}22;border-color:${view.allergenColor ?? '#fde68a'}66;color:${view.allergenColor ?? '#b45309'}`}
                  >Alternative — sans ${view.allergenName}</span>` : nothing}

          <editable-cell .value=${sheet.name} kind="text"
                         displayClass="text-base font-semibold text-gray-900"
                         @edit-commit=${(e: CustomEvent) => this.set(productionService.renameSheet(sheet.id, e.detail.value as string))}>
          </editable-cell>

          <button @click=${() => this.cycleStatus()}
                  class="text-xs px-2 py-0.5 rounded cursor-pointer ${this.pill(view.effectiveStatus)}">
            ${STATUS_LABEL[view.effectiveStatus]}
          </button>

          <button @click=${() => this.removeSheet()}
                  class="ml-auto text-gray-300 hover:text-red-600 cursor-pointer" title="Supprimer la fiche">
            <i con="trash-2"></i>
          </button>
        </div>

        <div class="flex items-center gap-6 flex-wrap text-sm">
          <div class="flex items-center gap-2">
            <span class="text-xs text-gray-500">Part du plat</span>
            <editable-cell .value=${sheet.fraction.toFixed(3)} kind="number"
                           .min=${0} .max=${1} .step=${0.05}
                           displayClass="tabular-nums font-medium text-gray-900"
                           @edit-commit=${(e: CustomEvent) => this.set(productionService.setFraction(sheet.id, e.detail.value as number))}>
            </editable-cell>
            ${unbalanced
              ? html`<span class="text-[11px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700"
                        title="Somme des fiches du plat : ${view.fractionTotal.toFixed(3)}">
                  Somme ${view.fractionTotal.toFixed(2)}
                </span>`
              : nothing}
          </div>

          <label class="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
            <input type="checkbox" .checked=${sheet.ignore_weight === 1}
                   @change=${(e: Event) => this.set(productionService.setIgnoreWeight(sheet.id, (e.target as HTMLInputElement).checked))}
                   class="rounded border-gray-300 cursor-pointer" />
            Ne compte pas en poids
          </label>

          <div class="flex items-center gap-2">
            <span class="text-xs text-gray-500">Max / ${view.containerName ?? 'GN 1/1'}</span>
            <editable-cell .value=${sheet.max_weight_per_container ? String(sheet.max_weight_per_container) : ''}
                           kind="number" .min=${0} .step=${50} placeholder="à compléter"
                           displayClass="tabular-nums font-medium text-gray-900"
                           @edit-commit=${(e: CustomEvent) => this.set(productionService.setMaxWeight(sheet.id, e.detail.value as number))}>
            </editable-cell>
            <span class="text-xs text-gray-400">· hauteur ${view.deliveryHeight} cm</span>
          </div>
        </div>
      </div>`;
  }

  private renderGroup(group: SheetView['calc']['groups'][number], unit: 'weight' | 'count') {
    return html`
      <div>
        <div class="flex items-center gap-2 px-5 py-2 bg-gray-50/70 border-t border-gray-200">
          <span class="w-2.5 h-2.5 rounded-full" style=${`background:${group.color ?? '#9ca3af'}`}></span>
          <span class="text-xs font-semibold text-gray-700 uppercase tracking-wide">${group.chainName}</span>
          ${group.fridge ? html`<span class="text-xs text-gray-500">→ ${group.fridge}</span>` : nothing}
          <span class="ml-auto text-xs tabular-nums text-gray-500">
            ${group.containers} contenant${group.containers > 1 ? 's' : ''} · ${fmtAmount(group.amount, unit)}
          </span>
        </div>

        <table class="w-full">
          <thead class="text-[11px] text-gray-400 uppercase">
            <tr>
              <th class="text-left px-5 py-1.5 font-medium">Site</th>
              <th class="text-right px-3 py-1.5 font-medium">Portion</th>
              <th class="text-right px-3 py-1.5 font-medium">Pers.</th>
              <th class="text-right px-3 py-1.5 font-medium">Total</th>
              <th class="text-right px-3 py-1.5 font-medium">GN</th>
              <th class="text-right px-5 py-1.5 font-medium">Répartition</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100">
            ${group.lines.map(line => this.renderLine(line, unit))}
          </tbody>
        </table>
      </div>`;
  }

  private renderLine(line: CalcLine, unit: 'weight' | 'count') {
    const { site } = line;
    const reduced = Math.abs(site.multiplier - 1) > 1e-6;
    return html`
      <tr class="hover:bg-gray-50">
        <td class="px-5 py-2">
          <div class="flex items-center gap-2">
            <span class="text-sm text-gray-900">${site.label}</span>
            ${reduced
              ? html`<span class="text-[10px] px-1.5 py-0.5 rounded bg-lime-100 text-lime-800 cursor-help"
                        title="Groupe de poids ×${site.multiplier}">×${site.multiplier}</span>`
              : nothing}
            ${site.place ? html`<span class="text-[11px] text-gray-400">${site.place}</span>` : nothing}
          </div>
        </td>
        <td class="px-3 py-2 text-right text-sm tabular-nums text-gray-600">
          ${fmtPortion(line.amount / (site.people || 1) / site.multiplier, unit)}
        </td>
        <td class="px-3 py-2 text-right text-sm tabular-nums text-gray-600">${site.people}</td>
        <td class="px-3 py-2 text-right text-sm tabular-nums text-gray-900 font-medium">
          ${unit === 'weight' ? `${fmtKg(line.amount)} kg` : fmtAmount(line.amount, unit)}
        </td>
        <td class="px-3 py-2 text-right text-sm tabular-nums text-gray-600">
          ${site.maxSize} <span class="text-gray-300">(${line.capacity ? fmtAmount(line.capacity, unit) : '—'})</span>
        </td>
        <td class="px-5 py-2 text-right text-sm tabular-nums text-gray-900">
          ${line.containers === 0 ? html`<span class="text-gray-300">—</span>` : line.spread}
        </td>
      </tr>`;
  }

  private pill(s: string) {
    return s === 'done' ? 'bg-green-100 text-green-700'
         : s === 'doing' ? 'bg-amber-100 text-amber-700'
         : 'bg-gray-100 text-gray-600';
  }
}
