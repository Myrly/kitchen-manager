import { html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { BaseComponent } from '../core/base.component';
import {
  formatFrenchDate,
  isoWeek,
  mondayOfWeek,
  weekDates,
} from '../core/dates';
import { router } from '../core/router.service';
import { productionService, type ProductionBatch, type ProductionItem } from '../services/production.service';
import { servingService, type Serving } from '../services/config/serving.service';
import { settingsService } from '../services/settings.service';
import { statusBadge } from '../ui/core/status-badge';

@customElement('page-home')
export class HomeComponent extends BaseComponent {
  @state() private batches: ProductionBatch[] = [];
  @state() private servings: Serving[] = [];
  @state() private selectedServingIds: number[] = [];
  @state() private servingPickerOpen = false;
  @state() private attendanceOpen = new Set<number>();
  @state() private mealEditsOpen = new Set<number>();
  @state() private anchor = new Date();
  @state() private loading = true;
  @state() private error = '';

  private get dates(): string[] {
    return weekDates(mondayOfWeek(this.anchor));
  }

  private get weekNumber(): number {
    return isoWeek(mondayOfWeek(this.anchor));
  }

  private outsideServingPicker = (event: MouseEvent) => {
    const insidePicker = event.composedPath().some(
      target => target instanceof HTMLElement && target.hasAttribute('data-serving-picker'),
    );
    if (!insidePicker) {
      this.servingPickerOpen = false;
      document.removeEventListener('click', this.outsideServingPicker, true);
    }
  };

  override connectedCallback(): void {
    super.connectedCallback();
    void this.initialize();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener('click', this.outsideServingPicker, true);
  }

  private async initialize(): Promise<void> {
    this.loading = true;
    try {
      this.servings = await servingService.list();
      const saved = await settingsService.getSelectedServingIds();
      this.selectedServingIds = saved === null
        ? (this.servings[0] ? [this.servings[0].id] : [])
        : saved.filter(id => this.servings.some(serving => serving.id === id));
      await this.load();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.loading = false;
    }
  }

  private async load(): Promise<void> {
    try {
      const rows = await productionService.listActive();
      const batches = await Promise.all(rows.map(row => productionService.get(row.id)));
      this.batches = batches.filter((batch): batch is ProductionBatch => batch !== null);
      this.error = '';
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private setServingPickerOpen(open: boolean): void {
    this.servingPickerOpen = open;
    if (open) document.addEventListener('click', this.outsideServingPicker, true);
    else document.removeEventListener('click', this.outsideServingPicker, true);
  }

  private toggleServing(id: number): void {
    this.selectedServingIds = this.selectedServingIds.includes(id)
      ? this.selectedServingIds.filter(selected => selected !== id)
      : [...this.selectedServingIds, id];
    void settingsService.setSelectedServingIds(this.selectedServingIds).catch(error => {
      console.error('Unable to save selected servings:', error);
    });
  }

  private shiftWeek(amount: number): void {
    const next = new Date(this.anchor);
    next.setDate(next.getDate() + amount * 7);
    this.anchor = next;
  }

  private goToday(): void {
    this.anchor = new Date();
  }

  private async updateSite(site: ProductionBatch['sites'][number], patch: { included?: boolean; peopleCount?: number }): Promise<void> {
    try {
      await productionService.setSite(site.id, patch);
      await this.load();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private async updateMeal(item: ProductionItem, patch: Parameters<typeof productionService.updateItem>[1]): Promise<void> {
    try {
      await productionService.updateItem(item, patch);
      await this.load();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private toggleAttendance(batchId: number): void {
    const next = new Set(this.attendanceOpen);
    next.has(batchId) ? next.delete(batchId) : next.add(batchId);
    this.attendanceOpen = next;
  }

  private toggleMealEdits(itemId: number): void {
    const next = new Set(this.mealEditsOpen);
    next.has(itemId) ? next.delete(itemId) : next.add(itemId);
    this.mealEditsOpen = next;
  }

  private batchesForDay(date: string, dayIndex: number): ProductionBatch[] {
    const servingIds = new Set(this.servings
      .filter(serving => this.selectedServingIds.includes(serving.id)
        && serving.valid_days.split(',').map(Number).includes(dayIndex + 1))
      .map(serving => serving.id));
    return this.batches.filter(batch => batch.date === date && servingIds.has(batch.serving_id));
  }

  private get hasVisibleBatches(): boolean {
    return this.dates.some((date, index) => this.batchesForDay(date, index).length > 0);
  }

  private renderBatch(batch: ProductionBatch) {
    return html`
      <article class="rounded-xl border border-gray-200 bg-white p-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <h3 class="font-semibold text-gray-900">${batch.serving_name}</h3>
            ${statusBadge(batch.status)}
          </div>
          <button @click=${() => this.toggleAttendance(batch.id)}
                  class="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 cursor-pointer">
            ${this.attendanceOpen.has(batch.id) ? 'Masquer les effectifs' : 'Modifier les effectifs par site'}
          </button>
        </div>

        ${this.attendanceOpen.has(batch.id) ? html`
          <div class="mt-3 grid grid-cols-1 gap-2 border-b border-gray-100 pb-3 sm:grid-cols-2 xl:grid-cols-3">
            ${batch.sites.map((site, index) => html`
              <div class="flex items-center justify-between gap-3 rounded-lg px-3 py-2 ${index % 2 ? 'bg-gray-50' : 'bg-white'}">
                <label class="flex min-w-0 items-center gap-2 text-sm text-gray-700">
                  <input type="checkbox" .checked=${site.included === 1}
                         @change=${(event: Event) => this.updateSite(site, { included: (event.currentTarget as HTMLInputElement).checked })}>
                  ${site.chain_color ? html`<span class="h-2.5 w-2.5 shrink-0 rounded-full" style="background:${site.chain_color}"></span>` : nothing}
                  <span class="truncate">${site.chain_name ? `${site.chain_name} · ` : ''}${site.site_name}</span>
                </label>
                <input type="number" min="0" step="1" .value=${String(site.people_count)}
                       ?disabled=${site.included !== 1}
                       aria-label=${`Nombre de personnes — ${site.site_name}`}
                       @change=${(event: Event) => this.updateSite(site, { peopleCount: Number((event.currentTarget as HTMLInputElement).value) })}
                       class="w-20 rounded-md border border-gray-200 px-2 py-1 text-right text-sm disabled:bg-gray-100">
              </div>`)}
          </div>` : nothing}

        <div class="mt-3 divide-y divide-gray-100">
          ${batch.items.map((item, index) => html`
            <div class="py-3 ${index % 2 ? 'bg-gray-50' : 'bg-white'}">
              <div class="flex flex-wrap items-center justify-between gap-2 px-2">
                <div class="flex min-w-0 items-center gap-2">
                  <span class="truncate text-sm font-medium text-gray-900">${item.meal_name}</span>
                  ${statusBadge(item.status)}
                </div>
                <div class="flex items-center gap-2">
                  <select .value=${item.status}
                          aria-label=${`Statut — ${item.meal_name}`}
                          @change=${(event: Event) => this.updateMeal(item, { status: (event.currentTarget as HTMLSelectElement).value as ProductionItem['status'] })}
                          class="rounded-md border border-gray-200 bg-white px-2 py-1 text-xs">
                    <option value="todo">À produire</option>
                    <option value="ongoing">En cours</option>
                    <option value="done">Produit</option>
                    <option value="canceled">Annulé</option>
                  </select>
                  <button @click=${() => this.toggleMealEdits(item.id)}
                          ?disabled=${batch.status === 'done' || batch.status === 'canceled' || item.status === 'canceled'}
                          class="rounded-lg border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-white disabled:opacity-40 cursor-pointer">
                    ${this.mealEditsOpen.has(item.id) ? 'Fermer' : 'QPP / bacs'}
                  </button>
                </div>
              </div>
              ${this.mealEditsOpen.has(item.id) ? html`
                <div class="mt-2 grid grid-cols-1 gap-2 px-2 sm:grid-cols-2">
                  <label class="text-xs text-gray-500">Quantité par personne (${item.unit_type === 'weight' ? 'g' : 'pièce(s)'})
                    <input type="number" min="0" step=${item.unit_type === 'count' ? '1' : '0.1'}
                           .value=${String(item.quantity_per_person)}
                           ?disabled=${batch.status === 'done' || batch.status === 'canceled'}
                           @change=${(event: Event) => this.updateMeal(item, { quantity_per_person: Number((event.currentTarget as HTMLInputElement).value) })}
                           class="mt-1 w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm text-gray-800">
                  </label>
                  <label class="text-xs text-gray-500">Maximum par bac GN 1/1 (${item.unit_type === 'weight' ? 'g' : 'pièce(s)'})
                    <input type="number" min="0" step=${item.unit_type === 'count' ? '1' : '10'}
                           .value=${item.max_per_gn1_1 == null ? '' : String(item.max_per_gn1_1)}
                           ?disabled=${batch.status === 'done' || batch.status === 'canceled' || item.no_container === 1}
                           @change=${(event: Event) => this.updateMeal(item, {
                             max_per_gn1_1: (event.currentTarget as HTMLInputElement).value === '' ? null : Number((event.currentTarget as HTMLInputElement).value),
                           })}
                           class="mt-1 w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm text-gray-800">
                  </label>
                </div>` : nothing}
              ${item.status !== 'canceled' ? html`
                <button @click=${() => router.navigate(`/production?batchId=${batch.id}`)}
                        class="mt-2 px-2 text-xs font-medium text-lime-800 hover:underline cursor-pointer">
                  Ouvrir les étapes et fiches →
                </button>` : nothing}
            </div>`)}
        </div>
      </article>`;
  }

  override render() {
    if (this.loading) return html`<p class="text-sm text-gray-500">Chargement du tableau de bord…</p>`;
    return html`
      <div class="flex flex-col gap-5">
        <header class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 class="text-2xl font-semibold text-gray-900">Tableau de bord</h1>
            <p class="mt-1 text-sm text-gray-500">Effectifs, plats et productions à suivre.</p>
          </div>
          <div class="relative" data-serving-picker>
            <button @click=${() => this.setServingPickerOpen(!this.servingPickerOpen)}
                    aria-label="Choisir les services affichés"
                    aria-expanded=${this.servingPickerOpen}
                    class="min-w-44 flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm cursor-pointer">
              <span class="truncate">${this.selectedServingIds.length
                ? `${this.selectedServingIds.length} service${this.selectedServingIds.length === 1 ? '' : 's'}`
                : 'Choisir les services'}</span>
              <i con="chevron-down" class="h-4 w-4"></i>
            </button>
            ${this.servingPickerOpen ? html`
              <div class="absolute right-0 top-full z-30 mt-1 max-h-64 min-w-48 overflow-y-auto rounded-lg border border-gray-200 bg-white p-2 shadow-lg">
                ${this.servings.map(serving => html`
                  <label class="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-gray-50">
                    <input type="checkbox" .checked=${this.selectedServingIds.includes(serving.id)}
                           @change=${() => this.toggleServing(serving.id)}>
                    <span>${serving.name}</span>
                  </label>`)}
              </div>` : nothing}
          </div>
        </header>

        <div class="flex flex-wrap items-center gap-3">
          <button @click=${() => this.shiftWeek(-1)} class="rounded-lg border border-gray-200 px-3 py-1.5 text-sm cursor-pointer">←</button>
          <span class="text-sm font-semibold text-gray-700">Semaine ${this.weekNumber}</span>
          <button @click=${() => this.shiftWeek(1)} class="rounded-lg border border-gray-200 px-3 py-1.5 text-sm cursor-pointer">→</button>
          <button @click=${() => this.goToday()} class="rounded-lg border border-gray-200 px-3 py-1.5 text-sm hover:bg-gray-50 cursor-pointer">Aujourd’hui</button>
          <button @click=${() => this.load()} class="ml-auto rounded-lg border border-gray-200 px-3 py-1.5 text-sm hover:bg-gray-50 cursor-pointer">Actualiser</button>
        </div>

        ${this.error ? html`<p class="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">${this.error}</p>` : nothing}
        ${this.selectedServingIds.length ? html`
          <div class="flex flex-col gap-4">
            ${this.dates.map((date, index) => {
              const batches = this.batchesForDay(date, index);
              if (!batches.length) return nothing;
              return html`
                <section class="rounded-xl border border-gray-200 bg-gray-50 p-4">
                  <h2 class="mb-3 text-sm font-semibold text-gray-800">${formatFrenchDate(date)}</h2>
                  <div class="flex flex-col gap-3">${batches.map(batch => this.renderBatch(batch))}</div>
                </section>`;
            })}
          </div>`
          : html`<p class="rounded-xl border border-dashed border-gray-300 bg-white p-6 text-center text-sm text-gray-500">Choisissez au moins un service pour afficher les productions.</p>`}

        ${this.batches.length > 0 && this.selectedServingIds.length > 0 && !this.hasVisibleBatches
          ? html`<p class="rounded-xl border border-dashed border-gray-300 bg-white p-6 text-center text-sm text-gray-500">Aucune production pour les services sélectionnés cette semaine.</p>`
          : nothing}
        ${this.batches.length === 0 ? html`
          <section class="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center">
            <p class="text-sm text-gray-600">Aucune production à préparer pour le moment.</p>
            <button @click=${() => router.navigate('/menus')}
                    class="mt-3 rounded-lg bg-lime-800 px-3 py-2 text-sm text-white hover:bg-lime-700 cursor-pointer">
              Ouvrir les menus
            </button>
          </section>` : nothing}
      </div>
    `;
  }
}
