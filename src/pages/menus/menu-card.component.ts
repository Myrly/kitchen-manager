import { html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { menuService, type MenuCard } from '../../services/menu.service';
import { MenuMealRow } from '../../services/menu.service';
import { STATUS_LABEL, CLOSURE_LABEL } from '../../types/enums';
// import { allergenService } from '../../services/config/allergen.service';
import './meal-quick-add.component';
import './allergen-picker.component'
import './quantity-modal.component'

@customElement('menu-card')
export class MenuCardComponent extends BaseComponent {
  @property({ type: Object }) card: MenuCard | null = null;
  @property({ type: Number }) servingId = 0;
  @property({ type: String }) date = '';

  @state() private closing = false;
  @state() private qtyFor: MenuMealRow | null = null;

  private async refresh() {
    this.dispatchEvent(new CustomEvent('menu-changed', { bubbles: true, composed: true }));
  }

  private async setClosure(type: string | null) {
    await menuService.setClosure(this.date, this.servingId, type);
    this.closing = false;
    this.refresh();
  }

  private async cycleStatus(menuMealId: string, current: string) {
    const next = current === 'todo' ? 'doing' : current === 'doing' ? 'done' : 'todo';
    await menuService.setMealStatus(Number(menuMealId), next);
    this.refresh();
  }

  private async saveQty(detail: { value: number; unit: string }) {
    if (this.qtyFor && !Number.isNaN(detail.value) && detail.value >= 0) {
      await menuService.updateQuantity(this.qtyFor.id, detail.value, detail.unit as 'weight' | 'count');
    }
    this.qtyFor = null;
    this.refresh();
  }


  private fmtDate(iso: string): string {
    const d = new Date(iso + 'T00:00:00Z');
    const s = new Intl.DateTimeFormat('fr-FR', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
      timeZone: 'UTC',
    }).format(d);
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  private parseAllergens(raw: string | null): { name: string; color: string | null }[] {
    if (!raw) return [];
    try {
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch { return []; }
  }

  override render() {
    if (!this.card || !this.card.meals) {
      return html`
        <div class="relative min-h-45 bg-white rounded-xl border border-dashed border-gray-300 p-4 flex flex-col gap-2">
          <div class="text-sm font-medium text-gray-700 truncate whitespace-nowrap">${this.fmtDate(this.date)}</div>
          <button @click=${() => this.startMenu()}
                  class="px-3 py-1.5 text-sm rounded-lg bg-slate-900 text-white cursor-pointer">+ Démarrer</button>
          <button @click=${() => (this.closing = true)}
                  class="px-3 py-1.5 text-sm rounded-lg border border-gray-200 text-gray-600 cursor-pointer">Fermer ce jour</button>

          ${this.closing ? html`
            <div class="absolute inset-0 z-30 bg-white rounded-xl overflow-y-auto
                        flex flex-col items-stretch gap-1.5 p-3">
              <span class="text-xs text-gray-500 text-center mb-0.5">Motif de fermeture</span>
              <button @click=${() => this.setClosure('holiday')}  class="text-sm px-2 py-1.5 rounded border border-gray-200 cursor-pointer hover:bg-gray-50">Férié</button>
              <button @click=${() => this.setClosure('vacation')} class="text-sm px-2 py-1.5 rounded border border-gray-200 cursor-pointer hover:bg-gray-50">Vacances</button>
              <button @click=${() => this.setClosure('closure')}  class="text-sm px-2 py-1.5 rounded border border-gray-200 cursor-pointer hover:bg-gray-50">Fermeture</button>
              <button @click=${() => (this.closing = false)}      class="text-xs text-gray-400 cursor-pointer mt-0.5">Annuler</button>
            </div>` : nothing}
        </div>`;
    }

    if (this.card.closure_type) {
      return html`
        <div class="bg-gray-50 min-h-45 rounded-xl border border-gray-200 p-4">
          <div class="text-sm font-medium text-gray-700 truncate whitespace-nowrap">${this.fmtDate(this.date)}</div>
          <span class="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">
            ${CLOSURE_LABEL[this.card.closure_type]}
          </span>
          <button @click=${() => this.setClosure(null)}
                  class="block mt-2 text-xs text-gray-400 hover:text-gray-600 cursor-pointer">Rouvrir</button>
        </div>`;
    }

    return html`
      <div class="relative bg-white min-h-45 rounded-xl border border-gray-200 p-4 space-y-2">
        <div class="flex flex-col gap-1 items-center justify-between">
          <span class="text-sm font-medium text-gray-700 truncate whitespace-nowrap">${this.fmtDate(this.date)}</span>
          <div class="flex items-center gap-2">
            <span class="text-xs px-2 py-0.5 rounded-full ${this.statusPill(this.card.status)}">
              ${STATUS_LABEL[this.card.status]}
            </span>
            <button @click=${() => (this.closing = true)}
                    class="text-xs text-gray-400 hover:text-gray-600 cursor-pointer">Fermer</button>
          </div>
        </div>

        ${this.card.meals.map((mm, idx, arr) => {
          const allergens = this.parseAllergens(mm.allergens);
          return html`
            <div class="py-1.5 ${idx === 0 ? '' : 'border-t border-gray-200'} space-y-1">

              <div class="flex items-center gap-2 mt-1">
                <span class="text-sm flex-1 truncate min-w-0"
                      style=${mm.type_color ? `color:${mm.type_color}` : ''}>
                  ${mm.meal_name}
                </span>
                <span @dblclick=${() => (this.qtyFor = mm)}
                      class="text-xs text-gray-500 cursor-pointer select-none hover:text-gray-800 shrink-0"
                      title="Double-cliquer pour modifier">
                  ${mm.quantity_per_person}${mm.unit_type === 'weight' ? ' g' : ' ×'}
                </span>
                <button @click=${() => this.cycleStatus(String(mm.id), mm.status)}
                        class="text-xs px-2 py-0.5 rounded cursor-pointer shrink-0 ${this.statusPill(mm.status)}">
                  ${STATUS_LABEL[mm.status]}
                </button>
              </div>

              <div class="flex items-center justify-between">
                <div class="flex items-center gap-1 flex-wrap">
                ${allergens.length
                  ? allergens.map(a => html`
                      <span class="text-[10px] px-1.5 py-0.5 rounded border"
                            style=${a.color
                              ? `background:${a.color}22;border-color:${a.color}66;color:${a.color}`
                              : 'background:#fef3c7;border-color:#fde68a;color:#b45309'}">
                        ${a.name}
                      </span>`)
                  : html`<span class="text-[10px] text-gray-300">Aucun allergène</span>`}
                </div>
                <allergen-picker .menuMealId=${mm.id}
                                 .hasAllergens=${allergens.length > 0}
                                 @allergens-changed=${() => this.refresh()}></allergen-picker>
              </div>
            </div>`;
        })}

        <quantity-modal .open=${!!this.qtyFor} .value=${this.qtyFor?.quantity_per_person ?? 0}
          .unit=${this.qtyFor?.unit_type ?? 'weight'}
          @save=${(e: CustomEvent) => this.saveQty(e.detail)}
          @close=${() => (this.qtyFor = null)}></quantity-modal>

        <meal-quick-add .servingId=${this.servingId} .menuId=${this.card.id}
          .addDate=${this.date}></meal-quick-add>

        ${this.closing ? html`
          <div class="absolute inset-0 z-30 bg-white rounded-xl overflow-y-auto
                      flex flex-col items-stretch gap-1.5 p-3">
            <span class="text-xs text-gray-500 text-center mb-0.5">Motif de fermeture</span>
            <button @click=${() => this.setClosure('holiday')}  class="text-sm px-2 py-1.5 rounded border border-gray-200 cursor-pointer hover:bg-gray-50">Férié</button>
            <button @click=${() => this.setClosure('vacation')} class="text-sm px-2 py-1.5 rounded border border-gray-200 cursor-pointer hover:bg-gray-50">Vacances</button>
            <button @click=${() => this.setClosure('closure')}  class="text-sm px-2 py-1.5 rounded border border-gray-200 cursor-pointer hover:bg-gray-50">Fermeture</button>
            <button @click=${() => (this.closing = false)}
                    class="text-xs text-gray-400 hover:text-gray-600 cursor-pointer mt-0.5 text-center">Annuler</button>
          </div>` : nothing}

      </div>`;
  }

  private statusPill(s: string) {
    return s === 'done' ? 'bg-green-100 text-green-700'
         : s === 'doing' ? 'bg-amber-100 text-amber-700'
         : 'bg-gray-100 text-gray-600';
  }

  private async startMenu() { await menuService.ensureMenu(this.date, this.servingId); this.refresh(); }
}
