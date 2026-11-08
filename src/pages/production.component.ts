import { html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { BaseComponent } from '../core/base.component';
import { formatFrenchDate } from '../core/dates';
import {
  productionService,
  type ProductionBatch,
  type ProductionItem,
  type ProductionMealPlan,
  type ProductionPart,
} from '../services/production.service';
import { router } from '../core/router.service';
import { statusBadge, statusBadgeClasses } from '../ui/core/status-badge';

type ProductionStatus = 'todo' | 'ongoing' | 'done' | 'canceled';

const PRODUCTION_STATUSES: ProductionStatus[] = ['todo', 'ongoing', 'done', 'canceled'];

@customElement('page-production')
export class ProductionComponent extends BaseComponent {
  @state() private batch: ProductionBatch | null = null;
  @state() private productions: { id: number; date: string; serving_name: string; status: string; meal_count: number }[] = [];
  @state() private selectedStatus: ProductionStatus = 'todo';
  @state() private plans: ProductionMealPlan[] = [];
  @state() private loading = true;
  @state() private error = '';
  @state() private stepIndex = 0;
  @state() private selectedSheetIndex = 0;

  private get canEdit(): boolean {
    return this.batch !== null && this.batch.status !== 'done' && this.batch.status !== 'canceled';
  }

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  private async load(): Promise<void> {
    this.loading = true;
    this.error = '';
    try {
      const batchId = Number(new URLSearchParams(location.search).get('batchId'));
      if (Number.isInteger(batchId) && batchId > 0) {
        this.batch = await productionService.get(batchId);
        if (!this.batch) throw new Error('Production introuvable.');
        this.plans = await productionService.plans(this.batch);
      } else {
        this.batch = null;
        this.productions = await productionService.listAll();
      }
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.loading = false;
    }
  }

  private async reloadBatch(): Promise<void> {
    if (!this.batch) return;
    const updated = await productionService.get(this.batch.id);
    if (!updated) throw new Error('Production introuvable.');
    this.batch = updated;
    this.plans = await productionService.plans(updated);
  }

  private async updateSite(siteId: number, patch: { included?: boolean; peopleCount?: number }): Promise<void> {
    try {
      const site = this.batch?.sites.find(row => row.site_id === siteId);
      if (!site) return;
      await productionService.setSite(site.id, patch);
      await this.reloadBatch();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private async updateItem(item: ProductionItem, patch: Parameters<typeof productionService.updateItem>[1]): Promise<void> {
    try {
      await productionService.updateItem(item, patch);
      await this.reloadBatch();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private async updatePart(partId: number, patch: Partial<ProductionPart>): Promise<void> {
    try {
      await productionService.updatePart(partId, patch);
      await this.reloadBatch();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private async toggleSplit(item: ProductionItem, enabled: boolean): Promise<void> {
    try {
      await productionService.setSplit(item, enabled);
      await this.reloadBatch();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private async addPart(item: ProductionItem): Promise<void> {
    try {
      await productionService.addPart(item);
      await this.reloadBatch();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private async deletePart(part: ProductionPart): Promise<void> {
    try {
      await productionService.deletePart(part);
      await this.reloadBatch();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private async print(): Promise<void> {
    if (!this.batch) return;
    try {
      await productionService.markPrinted(this.batch.id);
      await this.reloadBatch();
      window.print();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private openBatch(id: number): void {
    router.navigate(`/production?batchId=${id}`);
  }

  private get filteredProductions() {
    return this.productions.filter(row => row.status === this.selectedStatus);
  }

  private statusCount(status: ProductionStatus): number {
    return this.productions.filter(row => row.status === status).length;
  }

  private splitWarning(item: ProductionItem): string {
    if (!item.split_enabled || !item.parts.length) return '';
    if (item.parts.every(part => part.proportion_kind === 'none')) {
      return 'Au moins une partie doit avoir une proportion en pourcentage ou une quantité par personne.';
    }
    if (item.parts.every(part => part.proportion_kind === 'percent')) {
      const total = item.parts.reduce((sum, part) => sum + (part.proportion_value ?? 0), 0);
      return Math.abs(total - 100) < 0.01 ? '' : `Les proportions totalisent ${this.number(total)} %, et non 100 %.`;
    }
    if (item.unit_type === 'weight' && item.parts.every(part => part.proportion_kind === 'weight')) {
      const total = item.parts.reduce((sum, part) => sum + (part.proportion_value ?? 0), 0);
      return Math.abs(total - item.quantity_per_person) < 0.01
        ? ''
        : `Les portions totalisent ${this.number(total)} g, pour ${this.number(item.quantity_per_person)} g au menu.`;
    }
    return '';
  }

  private number(value: number): string {
    return new Intl.NumberFormat('fr-CH', { maximumFractionDigits: 2 }).format(value);
  }

  private unit(unitType: 'weight' | 'count'): string {
    return unitType === 'weight' ? 'g' : 'pièce(s)';
  }

  private quantity(value: number, unitType: 'weight' | 'count'): string {
    const amount = this.number(value);
    return unitType === 'weight' ? `${amount} g` : `${amount} pièce${value > 1 ? 's' : ''}`;
  }

  private formatContainers(plan: ProductionMealPlan['sites'][number]): string {
    if (plan.noContainer) return 'Sans bac';
    if (!plan.amounts.length) return '—';
    const groups = new Map<number, number>();
    for (const amount of plan.amounts) {
      const rounded = Math.round(amount * 100) / 100;
      groups.set(rounded, (groups.get(rounded) ?? 0) + 1);
    }
    return [...groups.entries()]
      .map(([amount, count]) => `${count} × ${this.quantity(amount, plan.unitType)}`)
      .join(' + ');
  }

  private get workflowSteps(): { label: string; description: string }[] {
    if (!this.batch) return [];
    return [
      { label: 'Sites', description: 'Effectifs par site' },
      ...this.batch.items.map(item => ({ label: item.meal_name, description: 'Réglages du plat' })),
      { label: 'Fiches', description: 'Vérifier et imprimer' },
    ];
  }

  private get sheets(): { item: ProductionItem; part: ProductionPart | null; label: string }[] {
    if (!this.batch) return [];
    const sheets: { item: ProductionItem; part: ProductionPart | null; label: string }[] = [];
    for (const item of this.batch.items.filter(candidate => candidate.status !== 'canceled')) {
      if (item.split_enabled) {
        sheets.push(...item.parts.map(part => ({ item, part, label: `${item.meal_name} · ${part.name}` })));
      } else {
        sheets.push({ item, part: null, label: item.meal_name });
      }
    }
    return sheets;
  }

  private async setStep(index: number): Promise<void> {
    this.stepIndex = Math.max(0, Math.min(index, this.workflowSteps.length - 1));
    if (this.stepIndex === this.workflowSteps.length - 1) {
      this.selectedSheetIndex = Math.min(this.selectedSheetIndex, Math.max(0, this.sheets.length - 1));
    }
  }

  override render() {
    if (this.loading) return html`<p class="text-sm text-gray-500">Chargement de la production…</p>`;
    if (this.error && !this.batch) {
      return html`<div class="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">${this.error}</div>`;
    }
    if (!this.batch) {
      return html`
        <div class="flex flex-col gap-5">
          <div>
            <h1 class="text-2xl font-semibold text-gray-900">Production</h1>
            <p class="mt-1 text-sm text-gray-500">Productions à préparer et en cours.</p>
          </div>
          <div class="flex gap-2 overflow-x-auto border-b border-gray-200 pb-2" role="tablist" aria-label="Statut des productions">
            ${PRODUCTION_STATUSES.map(status => html`
              <button role="tab" aria-selected=${this.selectedStatus === status}
                      @click=${() => this.selectedStatus = status}
                      class="flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors cursor-pointer
                             ${this.selectedStatus === status
                               ? statusBadgeClasses(status)
                               : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'}">
                ${statusBadge(status)}
                <span>${this.statusCount(status)}</span>
              </button>`)}
          </div>
          ${this.filteredProductions.length ? html`
            <div class="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              ${this.filteredProductions.map(row => html`
                <button @click=${() => this.openBatch(row.id)}
                        class="rounded-xl border border-gray-200 bg-white p-4 text-left shadow-sm hover:border-lime-700 cursor-pointer">
                  <div class="flex items-center justify-between gap-3">
                    <span class="font-medium text-gray-900">${formatFrenchDate(row.date)}</span>
                    ${statusBadge(row.status)}
                  </div>
                  <div class="mt-2 text-sm text-gray-600">${row.serving_name} · ${row.meal_count} plat${row.meal_count === 1 ? '' : 's'}</div>
                </button>`)}
            </div>`
            : html`<div class="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">
                Aucune production avec ce statut.
              </div>`}
        </div>`;
    }

    return html`
      <style>
        @media print {
          body * { visibility: hidden !important; }
          #production-print, #production-print * { visibility: visible !important; }
          #production-print { position: absolute; inset: 0; width: 100%; padding: 1rem; }
        }
      </style>
      <div class="flex flex-col gap-5">
        <div class="print:hidden flex flex-wrap items-center justify-between gap-3">
          <div>
            <button @click=${() => router.navigate('/production')}
                    class="mb-2 text-sm text-lime-800 hover:underline cursor-pointer">← Productions</button>
            <h1 class="text-2xl font-semibold text-gray-900">Production · ${formatFrenchDate(this.batch.date)}</h1>
            <div class="mt-1 flex items-center gap-2 text-sm text-gray-500">
              <span>${this.batch.serving_name}</span>
              ${statusBadge(this.batch.status)}
            </div>
          </div>
          <button @click=${this.print}
                  ?disabled=${!this.canEdit || this.sheets.length === 0 || this.stepIndex !== this.workflowSteps.length - 1}
                  class="rounded-lg bg-lime-800 px-4 py-2 text-sm font-medium text-white hover:bg-lime-700 cursor-pointer">
            Imprimer les fiches
          </button>
        </div>

        ${this.error ? html`<div class="print:hidden rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">${this.error}</div>` : nothing}

        <nav class="print:hidden flex gap-2 overflow-x-auto rounded-xl border border-gray-200 bg-white p-3" aria-label="Étapes de production">
          ${this.workflowSteps.map((step, index) => html`
            <button @click=${() => this.setStep(index)}
                    aria-current=${index === this.stepIndex ? 'step' : nothing}
                    class="flex min-w-36 shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors
                           ${index === this.stepIndex ? 'bg-lime-800 text-white' : index < this.stepIndex ? 'bg-lime-50 text-lime-900' : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}">
              <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold
                           ${index === this.stepIndex ? 'bg-white/20' : 'bg-white'}">${index + 1}</span>
              <span class="min-w-0">
                <span class="block truncate text-xs font-semibold">${step.label}</span>
                <span class="block truncate text-[10px] opacity-75">${step.description}</span>
              </span>
            </button>`)}
        </nav>

        ${this.stepIndex === 0 ? html`
        <section class="print:hidden rounded-xl border border-gray-200 bg-white p-5">
          <h2 class="font-semibold text-gray-900">Sites et effectifs</h2>
          <p class="mt-1 text-sm text-gray-500">Préremplis depuis la même journée et le même service des trois semaines précédentes au maximum.</p>
          <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            ${this.batch.sites.map((site, index) => html`
              <div class="rounded-lg border border-gray-200 p-3 ${index % 2 ? 'bg-gray-50' : 'bg-white'}">
                <label class="flex items-center gap-2 text-sm font-medium text-gray-800">
                  <input type="checkbox" .checked=${site.included === 1}
                         ?disabled=${!this.canEdit}
                         @change=${(event: Event) => this.updateSite(site.site_id, { included: (event.currentTarget as HTMLInputElement).checked })}>
                  ${site.chain_color ? html`<span class="h-3 w-3 rounded-full" style="background:${site.chain_color}"></span>` : nothing}
                  ${site.chain_name ? html`<span>${site.chain_name} ·</span>` : nothing}${site.site_name}
                </label>
                <label class="mt-3 flex items-center justify-between gap-3 text-xs text-gray-500">
                  Nombre de personnes
                  <input type="number" min="0" step="1" .value=${String(site.people_count)}
                         ?disabled=${!this.canEdit || site.included !== 1}
                         @change=${(event: Event) => this.updateSite(site.site_id, { peopleCount: Number((event.currentTarget as HTMLInputElement).value) })}
                         class="w-24 rounded-md border border-gray-200 px-2 py-1 text-right text-sm text-gray-800 disabled:bg-gray-100">
                </label>
              </div>`)}
          </div>
        </section>
        ` : nothing}

        ${this.stepIndex > 0 && this.stepIndex <= this.batch.items.length
          ? this.renderItem(this.batch.items[this.stepIndex - 1])
          : nothing}

        ${this.stepIndex === this.workflowSteps.length - 1 ? this.renderProductionDay() : nothing}

        <div class="print:hidden flex justify-between gap-3">
          <button @click=${() => this.setStep(this.stepIndex - 1)}
                  ?disabled=${this.stepIndex === 0}
                  class="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer">
            ← Précédent
          </button>
          ${this.stepIndex < this.workflowSteps.length - 1 ? html`
            <button @click=${() => this.setStep(this.stepIndex + 1)}
                    class="rounded-lg bg-lime-800 px-4 py-2 text-sm font-medium text-white hover:bg-lime-700 cursor-pointer">
              ${this.stepIndex === this.batch.items.length ? 'Voir les fiches' : 'Continuer →'}
            </button>` : html`
            <button @click=${() => this.setStep(Math.max(0, this.batch!.items.length))}
                    class="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 cursor-pointer">
              Modifier les étapes
            </button>`}
        </div>

        <section id="production-print" class="hidden rounded-xl border border-gray-200 bg-white p-5 print:block">
          <h2 class="text-xl font-semibold text-gray-900">Fiches de production · ${formatFrenchDate(this.batch.date)}</h2>
          <p class="mt-1 text-sm text-gray-600">${this.batch.serving_name}</p>
          ${this.batch.items.filter(item => item.status === 'canceled').map(item => html`
            <div class="mt-5 border-t border-gray-200 pt-4">
              <h3 class="font-semibold">${item.meal_name} · Annulé</h3>
              <p class="mt-2 text-sm text-gray-600">Plat annulé — ne pas produire.</p>
            </div>`)}
          ${this.sheets.map(sheet => this.renderSheet(sheet.item, sheet.part, true))}
        </section>
      </div>
    `;
  }

  private renderItem(item: ProductionItem) {
    const warning = this.splitWarning(item);
    const mealOptions = this.batch!.items.filter(candidate =>
      candidate.id !== item.id && candidate.status !== 'canceled' && candidate.no_container !== 1);
    return html`
      <section class="print:hidden rounded-xl border border-gray-200 p-5 ${this.batch!.items.indexOf(item) % 2 ? 'bg-gray-50' : 'bg-white'}">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex items-center gap-2">
            <h2 class="text-lg font-semibold text-gray-900">${item.meal_name}</h2>
            ${statusBadge(item.status)}
          </div>
          <div>
            <p class="mt-1 text-xs text-gray-500">Plat prévu : ${item.quantity_per_person}${item.unit_type === 'weight' ? ' g' : ' pièce(s)'} par personne.</p>
          </div>
          <label class="flex items-center gap-2 text-sm text-gray-700">
            Statut
            <select .value=${item.status}
                    ?disabled=${!this.canEdit}
                    @change=${(event: Event) => this.updateItem(item, { status: (event.currentTarget as HTMLSelectElement).value as ProductionItem['status'] })}
                    class="rounded-lg border border-gray-200 bg-white px-2 py-1.5">
              <option value="ongoing">En cours</option>
              <option value="todo">À produire</option>
              <option value="done">Produit</option>
              <option value="canceled">Annulé</option>
            </select>
          </label>
        </div>

        <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          <label class="text-xs text-gray-500">
            Quantité par personne (${this.unit(item.unit_type)})
            <input type="number" min="0" step=${item.unit_type === 'count' ? '1' : '0.1'}
                   .value=${String(item.quantity_per_person)}
                   ?disabled=${!this.canEdit}
                   @change=${(event: Event) => this.updateItem(item, { quantity_per_person: Number((event.currentTarget as HTMLInputElement).value) })}
                   class="mt-1 w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm text-gray-800">
          </label>
          <label class="text-xs text-gray-500">
            Maximum par bac GN 1/1 (${this.unit(item.unit_type)})
            <input type="number" min="0" step=${item.unit_type === 'count' ? '1' : '10'}
                   .value=${item.max_per_gn1_1 == null ? '' : String(item.max_per_gn1_1)}
                   ?disabled=${!this.canEdit || item.no_container === 1}
                   @change=${(event: Event) => this.updateItem(item, {
                     max_per_gn1_1: (event.currentTarget as HTMLInputElement).value === '' ? null : Number((event.currentTarget as HTMLInputElement).value),
                   })}
                   class="mt-1 w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm text-gray-800">
          </label>
          <label class="text-xs text-gray-500">
            Hériter du nombre de bacs
            <select .value=${String(item.inherited_from_item_id ?? '')}
                    ?disabled=${!this.canEdit}
                    @change=${(event: Event) => this.updateItem(item, {
                      inherited_from_item_id: (event.currentTarget as HTMLSelectElement).value ? Number((event.currentTarget as HTMLSelectElement).value) : null,
                    })}
                    class="mt-1 w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800">
              <option value="">Calculer indépendamment</option>
              ${mealOptions.map(candidate => html`<option value=${candidate.id}>${candidate.meal_name}</option>`)}
            </select>
          </label>
        </div>

        <label class="mt-3 flex items-center gap-2 text-xs text-gray-600">
          <input type="checkbox" .checked=${item.no_container === 1}
                 ?disabled=${!this.canEdit}
                 @change=${(event: Event) => this.updateItem(item, {
                   no_container: (event.currentTarget as HTMLInputElement).checked ? 1 : 0,
                 })}>
          Ne pas répartir en bacs
        </label>

        <label class="mt-3 flex items-center gap-2 text-xs text-gray-600">
          <input type="checkbox" .checked=${item.allow_overfill === 1}
                 ?disabled=${!this.canEdit}
                 @change=${(event: Event) => this.updateItem(item, { allow_overfill: (event.currentTarget as HTMLInputElement).checked ? 1 : 0 })}>
          Autoriser jusqu’à 5 % de dépassement pour éviter un bac supplémentaire.
        </label>

        <div class="mt-4 border-t border-gray-100 pt-4">
          <label class="flex items-center gap-2 text-sm font-medium text-gray-800">
            <input type="checkbox" .checked=${item.split_enabled === 1}
                   ?disabled=${!this.canEdit}
                   @change=${(event: Event) => this.toggleSplit(item, (event.currentTarget as HTMLInputElement).checked)}>
            Diviser ce plat en plusieurs éléments
          </label>
          ${item.split_enabled ? html`
            <div class="mt-3 flex flex-col gap-3">
              ${item.parts.map(part => this.renderPart(item, part))}
              ${warning ? html`<p class="text-xs text-amber-700">${warning}</p>` : nothing}
              <button @click=${() => this.addPart(item)}
                      ?disabled=${!this.canEdit}
                      class="self-start rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 cursor-pointer">
                + Ajouter une partie
              </button>
            </div>` : nothing}
        </div>

        ${this.renderPlan(item)}
      </section>
    `;
  }

  private renderPart(item: ProductionItem, part: ProductionPart) {
    return html`
      <div class="grid grid-cols-1 items-end gap-2 rounded-lg bg-gray-50 p-3 md:grid-cols-6">
        <label class="text-xs text-gray-500 md:col-span-2">
          Partie
          <input .value=${part.name}
                 ?disabled=${!this.canEdit}
                 @change=${(event: Event) => this.updatePart(part.id, { name: (event.currentTarget as HTMLInputElement).value })}
                 class="mt-1 w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800">
        </label>
        <label class="text-xs text-gray-500">
          Proportion
          <select .value=${part.proportion_kind}
                  ?disabled=${!this.canEdit}
                  @change=${(event: Event) => this.updatePart(part.id, { proportion_kind: (event.currentTarget as HTMLSelectElement).value as ProductionPart['proportion_kind'] })}
                  class="mt-1 w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800">
            <option value="percent">% du plat</option>
            <option value="weight">Quantité / personne</option>
            <option value="none">Sans proportion (garniture)</option>
          </select>
        </label>
        ${part.proportion_kind === 'none' ? html`
          <label class="text-xs text-gray-500">
            ${part.no_container === 1 || item.no_container === 1 ? 'Quantité par personne' : 'Quantité par bac'}
            <input type="number" min="0" step="0.1"
                   .value=${part.topping_quantity == null ? '' : String(part.topping_quantity)}
                   ?disabled=${!this.canEdit}
                   @change=${(event: Event) => this.updatePart(part.id, {
                     topping_quantity: (event.currentTarget as HTMLInputElement).value === '' ? null : Number((event.currentTarget as HTMLInputElement).value),
                   })}
                   class="mt-1 w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800">
          </label>` : html`
          <label class="text-xs text-gray-500">
            ${part.proportion_kind === 'percent' ? 'Pourcentage' : `Quantité (${this.unit(item.unit_type)})`}
            <input type="number" min="0" step="0.1"
                   .value=${part.proportion_value == null ? '' : String(part.proportion_value)}
                   ?disabled=${!this.canEdit}
                   @change=${(event: Event) => this.updatePart(part.id, {
                     proportion_value: (event.currentTarget as HTMLInputElement).value === '' ? null : Number((event.currentTarget as HTMLInputElement).value),
                   })}
                   class="mt-1 w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800">
          </label>`}
        <label class="text-xs text-gray-500">
          Max. GN 1/1 (${this.unit(item.unit_type)})
          <input type="number" min="0" step="10"
                 .value=${part.max_per_gn1_1 == null ? '' : String(part.max_per_gn1_1)}
                 ?disabled=${!this.canEdit || item.no_container === 1 || part.no_container === 1}
                 @change=${(event: Event) => this.updatePart(part.id, {
                   max_per_gn1_1: (event.currentTarget as HTMLInputElement).value === '' ? null : Number((event.currentTarget as HTMLInputElement).value),
                 })}
                 class="mt-1 w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800">
        </label>
        <label class="flex items-center gap-2 text-xs text-gray-600">
          <input type="checkbox" .checked=${part.no_container === 1}
                 ?disabled=${!this.canEdit}
                 @change=${(event: Event) => this.updatePart(part.id, {
                   no_container: (event.currentTarget as HTMLInputElement).checked ? 1 : 0,
                 })}>
          Sans bac
        </label>
        <button @click=${() => this.deletePart(part)}
                ?disabled=${!this.canEdit || (item.split_enabled === 1 && item.parts.length <= 2)}
                class="mb-1 justify-self-end text-xs text-red-600 hover:underline cursor-pointer">Supprimer</button>
      </div>`;
  }

  private renderPlan(item: ProductionItem) {
    const plan = this.plans.find(row => row.item.id === item.id);
    if (!plan) return nothing;
    if (item.status === 'canceled') {
      return html`<p class="mt-4 border-t border-gray-100 pt-4 text-sm text-gray-500">Plat annulé.</p>`;
    }
    return html`
      <div class="mt-4 border-t border-gray-100 pt-4">
        <h3 class="text-sm font-semibold text-gray-800">Répartition calculée</h3>
        ${plan.sites.length ? html`
          <div class="mt-2 overflow-x-auto">
            <table class="w-full min-w-[36rem] text-left text-xs">
              <thead><tr class="text-gray-500">
                <th class="py-2 pr-3">Site / partie</th>
                <th class="py-2 pr-3">Total</th>
                <th class="py-2 pr-3">Capacité par bac</th>
                <th class="py-2 pr-3">Bacs et quantités</th>
              </tr></thead>
              <tbody class="divide-y divide-gray-100">
                ${plan.sites.map((sitePlan, siteIndex) => html`
                  <tr class="${siteIndex % 2 ? 'bg-gray-50' : 'bg-white'}">
                    <td class="py-2 pr-3">${sitePlan.site.site_name}${item.split_enabled ? ` · ${sitePlan.part?.name ?? ''}` : ''}</td>
                    <td class="py-2 pr-3">${this.quantity(sitePlan.total, sitePlan.unitType)}</td>
                    <td class="py-2 pr-3">${sitePlan.noContainer ? '—' : sitePlan.capacity == null ? 'Non renseignée' : this.quantity(sitePlan.capacity, sitePlan.unitType)}</td>
                    <td class="py-2 pr-3">${this.formatContainers(sitePlan)}</td>
                  </tr>`)}
              </tbody>
            </table>
          </div>`
          : html`<p class="mt-2 text-xs text-gray-500">Sélectionnez un site et indiquez son effectif pour calculer les quantités.</p>`}
      </div>`;
  }

  private renderProductionDay() {
    const sheet = this.sheets[this.selectedSheetIndex];
    return html`
      <section class="print:hidden rounded-xl border border-gray-200 bg-white p-5">
        <div class="mb-4">
          <h2 class="text-lg font-semibold text-gray-900">Fiches de production · ${formatFrenchDate(this.batch!.date)}</h2>
          <p class="mt-1 text-sm text-gray-500">${this.batch!.serving_name} · ${this.batch!.sites.filter(site => site.included && site.people_count > 0).length} sites avec effectif</p>
        </div>
        ${this.sheets.length ? html`
          <div class="mb-4 flex gap-2 overflow-x-auto border-b border-gray-200 pb-2" role="tablist" aria-label="Fiches de production">
            ${this.sheets.map((entry, index) => html`
              <button role="tab" aria-selected=${this.selectedSheetIndex === index}
                      @click=${() => this.selectedSheetIndex = index}
                      class="shrink-0 rounded-lg px-3 py-2 text-sm font-medium cursor-pointer
                             ${this.selectedSheetIndex === index ? 'bg-lime-100 text-lime-900' : 'text-gray-600 hover:bg-gray-50'}">
                ${entry.label}
              </button>`)}
          </div>
          ${sheet ? this.renderSheet(sheet.item, sheet.part) : nothing}
        ` : html`<p class="rounded-lg bg-gray-50 p-4 text-sm text-gray-600">Aucun plat à produire. Les plats annulés restent archivés.</p>`}
      </section>`;
  }

  private renderSheet(item: ProductionItem, part: ProductionPart | null, print = false) {
    const mealPlan = this.plans.find(plan => plan.item.id === item.id);
    if (!mealPlan) return nothing;
    const sitePlans = mealPlan.sites.filter(sitePlan => !part || sitePlan.part?.id === part.id);
    const title = part ? `${item.meal_name} · ${part.name}` : item.meal_name;
    return html`
      <section class="rounded-lg border border-gray-200 p-4 ${print ? 'mt-5 break-inside-avoid' : 'bg-white'}">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="font-semibold text-gray-900">${title}</h3>
          ${statusBadge(item.status)}
        </div>
        <p class="mt-1 text-xs text-gray-600">Hauteur de livraison : ${item.delivery_height} cm</p>
        ${sitePlans.length ? html`
          <div class="mt-3 overflow-x-auto">
            <table class="w-full border-collapse text-sm">
              <thead><tr class="border-b border-gray-300 text-left text-xs uppercase text-gray-500">
                <th class="py-2 pr-3">Site</th>
                <th class="py-2 pr-3">Quantité totale</th>
                <th class="py-2 pr-3">Capacité par bac</th>
                <th class="py-2 pr-3">Répartition</th>
              </tr></thead>
              <tbody>
                ${sitePlans.map((sitePlan, index) => html`
                  <tr class="${index % 2 ? 'bg-gray-50' : 'bg-white'}">
                    <td class="py-2 pr-3">${sitePlan.site.chain_name ? `${sitePlan.site.chain_name} · ` : ''}${sitePlan.site.site_name}</td>
                    <td class="py-2 pr-3">${this.quantity(sitePlan.total, sitePlan.unitType)}</td>
                    <td class="py-2 pr-3">${sitePlan.noContainer ? '—' : sitePlan.capacity == null ? 'Non renseignée' : this.quantity(sitePlan.capacity, sitePlan.unitType)}</td>
                    <td class="py-2 pr-3">${this.formatContainers(sitePlan)}</td>
                  </tr>`)}
              </tbody>
            </table>
          </div>`
          : html`<p class="mt-3 text-sm text-gray-500">Aucun site avec un effectif supérieur à zéro.</p>`}
      </section>`;
  }
}
