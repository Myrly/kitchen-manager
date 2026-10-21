import { html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { mealService } from '../../services/meal.service';
import { menuService } from '../../services/menu.service';
import { MealRow } from '../../services/meal.service';
import '../../ui/core/modal.component';

interface Pick { id: number; name: string; archived: boolean }

@customElement('meal-quick-add')
export class MealQuickAddComponent extends BaseComponent {
  @property({ type: Number }) menuId = 0;
  @property({ type: Number }) servingId = 0;
  @property({ type: String }) addDate = '';

  @state() private all: Pick[] = [];
  @state() private query = '';
  @state() private openCreate = false;
  @state() private newMeal: Record<string, unknown> = {};

  override async connectedCallback() {
    super.connectedCallback();
    await this.reloadMeals();
  }

  private async reloadMeals() {
    this.all = (await mealService.list()).map(m => ({ id: m.id, name: m.name, archived: false }));
  }

  private get getMatches(): Pick[] {
    const q = this.query.trim().toLowerCase();
    if (!q) return [];
    return this.all.filter(m => m.name.toLowerCase().includes(q)).slice(0, 6);
  }

  private get exactExists() {
    const q = this.query.trim().toLowerCase();
    return this.all.some(m => m.name.toLowerCase() === q);
  }

  /**
   * An archived dish with the exact typed name. `all` only holds active meals,
   * so this is one lookup per keystroke — negligible on a local SQLite file.
   */
  private async archivedMatch(): Promise<MealRow | null> {
    const name = this.query.trim();
    if (!name) return null;
    const row = await mealService.findByName(name);
    return row?.archived_at ? row : null;
  }

  private async resolveMenuId(): Promise<number> {
    if (this.menuId) return this.menuId;
    return menuService.ensureMenu(this.addDate, this.servingId);
  }

  private async add(mealId: number) {
    const menuId = await this.resolveMenuId();
    await menuService.addMeal(menuId, mealId, 150, 'weight');
    this.query = '';
    this.dispatchEvent(new CustomEvent('menu-changed', { bubbles: true, composed: true }));
  }

  /** Unarchive, then place it on this menu — the user typed it to use it now. */
  private async restoreAndAdd(mealId: number) {
    await mealService.unarchive(mealId);
    await this.reloadMeals();
    await this.add(mealId);
  }

  private openCreateModal() {
    this.newMeal = { name: this.query.trim(), quantity: 150, unit: 'weight', deliveryHeight: 5 };
    this.query = '';
    this.openCreate = true;
  }

  private async createAndAdd(values: Record<string, unknown>) {
    const name = String(values.name ?? '').trim();
    if (!name || !values.mealTypeId) return;

    const menuId = await this.resolveMenuId();
    const id = await mealService.create({
      name,
      mealTypeId: Number(values.mealTypeId),
      deliveryHeight: Number(values.deliveryHeight) || 5,
    });
    await menuService.addMeal(menuId, id,
      Number(values.quantity) || 150,
      (values.unit as 'weight' | 'count') ?? 'weight');

    await this.reloadMeals();
    this.query = '';
    this.openCreate = false;
    this.newMeal = {};
    this.dispatchEvent(new CustomEvent('menu-changed', { bubbles: true, composed: true }));
  }

  /** Enter: first match wins; if none but an archived exact match exists, restore it. */
  private async onEnter(e: KeyboardEvent) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!this.query.trim()) return;
    const first = this.getMatches[0];
    if (first) {
      first.archived ? await this.restoreAndAdd(first.id) : await this.add(first.id);
      return;
    }
    const archived = await this.archivedMatch();
    if (archived) await this.restoreAndAdd(archived.id);
  }

  override render() {
    const showDropdown = !!this.query.trim()
      && (this.getMatches.length > 0 || !this.exactExists);

    return html`
      <div class="relative pt-2 border-t border-gray-50">
        <input type="text" .value=${this.query}
               @input=${(e: Event) => (this.query = (e.target as HTMLInputElement).value)}
               @keydown=${(e: KeyboardEvent) => this.onEnter(e)}
               placeholder="Ajouter un plat…"
               class="w-full px-2 py-1.5 text-sm rounded border border-gray-200" />

        ${showDropdown ? html`
          <div class="absolute z-20 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
            ${this.getMatches.map(m => m.archived ? html`
              <button type="button" @click=${() => this.restoreAndAdd(m.id)}
                      title="Restaurer et ajouter à ce menu"
                      class="flex items-center gap-2 w-full text-left px-3 py-1.5 text-sm text-gray-400 hover:bg-gray-50 cursor-pointer">
                <span class="truncate italic">${m.name}</span>
                <span class="ml-auto text-[10px] px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-500 shrink-0">
                  archivé
                </span>
                <i con="rotate-ccw" class="w-3 h-3 shrink-0"></i>
              </button>`
              : html`
              <button type="button" @click=${() => this.add(m.id)}
                      class="block w-full text-left px-3 py-1.5 text-sm hover:bg-gray-50 cursor-pointer">${m.name}</button>`)}

            ${!this.exactExists ? html`
              <button type="button" @click=${() => this.restoreFromExact()}
                      class="block w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer border-t border-gray-100">
                <span data-create>+ Créer « ${this.query} »</span>
              </button>` : nothing}
          </div>` : nothing}

        <entity-modal type="meal_create" title="nouveau plat" mode="create"
                      .open=${this.openCreate} .record=${this.newMeal}
                      @modal-close=${() => (this.openCreate = false)}
                      @modal-save=${(e: CustomEvent) => this.createAndAdd(e.detail.values)}>
        </entity-modal>
      </div>`;
  }

  /** Bottom row: restore if an archived twin exists, otherwise open the create form. */
  private async restoreFromExact() {
    const archived = await this.archivedMatch();
    if (archived) await this.restoreAndAdd(archived.id);
    else this.openCreateModal();
  }
}
