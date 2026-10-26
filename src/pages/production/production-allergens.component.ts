/**
 * Headcounts of people carrying an allergen, per site, for the day.
 * Feeds the alternative sheets only — the standard sheet always keeps EVERYONE,
 * and the subtraction happens at print time.
 */
import { html } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { productionService } from '../../services/production/production.service';
import type { AllergenDayCount, DaySite } from '../../types/production/production.model';
import '../../ui/core/editable-cell.component';

@customElement('production-allergens')
export class ProductionAllergensComponent extends BaseComponent {
  @property({ type: Array }) counts: AllergenDayCount[] = [];
  @property({ type: Array }) sites: DaySite[] = [];
  @property({ type: Number }) menuId = 0;

  private async set(allergenId: number, siteId: number, people: number) {
    await productionService.setAllergenCount(this.menuId, siteId, allergenId, people);
    this.dispatchEvent(new CustomEvent('allergens-changed', { bubbles: true, composed: true }));
  }

  override render() {
    if (this.counts.length === 0 || this.sites.length === 0) return html``;

    return html`
      <div class="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div class="px-5 py-3 bg-gray-50 border-b border-gray-200">
          <span class="text-sm font-semibold text-gray-800">Alternatives</span>
          <span class="ml-2 text-xs text-gray-500">
            Nombre de personnes concernées par site — la fiche standard continue de compter tout le monde.
          </span>
        </div>

        ${this.counts.map(allergen => {
          const total = this.sites.reduce((s, site) => s + (allergen.perSite[site.siteId] ?? 0), 0);
          return html`
            <div class="px-5 py-2 border-t border-gray-100">
              <div class="flex items-center gap-2 mb-1">
                <span class="text-[10px] px-1.5 py-0.5 rounded border"
                      style=${`background:${allergen.color ?? '#fef3c7'}22;border-color:${allergen.color ?? '#fde68a'}66;color:${allergen.color ?? '#b45309'}`}
                      >Sans ${allergen.allergenName}</span>
                <span class="text-xs text-gray-500">${total} personne${total > 1 ? 's' : ''}</span>
              </div>
              <div class="flex flex-wrap gap-x-4 gap-y-1">
                ${this.sites.map(site => html`
                  <label class="flex items-center gap-1.5 text-xs text-gray-600">
                    <span class="truncate max-w-40">${site.label}</span>
                    <editable-cell .value=${String(allergen.perSite[site.siteId] ?? 0)}
                                   kind="number" .min=${0} .step=${1}
                                   displayClass="tabular-nums text-gray-900"
                                   @edit-commit=${(e: CustomEvent) => this.set(allergen.allergenId, site.siteId, e.detail.value as number)}>
                    </editable-cell>
                  </label>`)}
              </div>
            </div>`;
        })}
      </div>`;
  }
}
