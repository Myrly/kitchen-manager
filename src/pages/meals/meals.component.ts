import { html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { mealService, type MealRow } from '../../services/meal.service';
import { TASTE_LABEL, COMEBACK_LABEL, DIFFICULTY_LABEL } from '../../types/enums';
import '../../ui/core/loader.component';
import '../../ui/core/modal.component';
import '../../ui/core/tabs.component';
import type { Tab } from '../../ui/core/tabs.component';
import './rotation-rules.component';

@customElement('page-meals')
export class MealsComponent extends BaseComponent {
  @state() private all: MealRow[] = [];
  @state() private archived: MealRow[] = [];
  @state() private query = '';
  @state() private loading = true;
  @state() private confirmArchive: MealRow | null = null;
  @state() private familyFor: MealRow | null = null;
  @state() private familyOptions: { name: string; meals: number }[] = [];
  @state() private familyDraft = '';
  @state() private rulesToken = 0;
  @state() private creating = false;

  // A getter, not a field: Tab.content is a TemplateResult, so a field would be
  // built once at construction and never see this.all again.
  private get tabs(): Tab[] {
    return [
      { title: 'Plats', content: this.renderMeals() },
      {
        title: 'Rotation',
        content: html`<rotation-rules .reloadToken=${this.rulesToken}></rotation-rules>`,
      },
      { title: 'Archivés', content: this.renderArchived() },
    ];
  }

  private get filtered(): MealRow[] {
    const q = this.query.trim().toLowerCase();
    if (!q) return this.all;
    return this.all.filter(m =>
      m.name.toLowerCase().includes(q)
      || (m.type_name ?? '').toLowerCase().includes(q)
      || (m.family ?? '').toLowerCase().includes(q));
  }

  private get filteredArchived(): MealRow[] {
    const q = this.query.trim().toLowerCase();
    if (!q) return this.archived;
    return this.archived.filter(m =>
      m.name.toLowerCase().includes(q) || (m.type_name ?? '').toLowerCase().includes(q));
  }

  override async connectedCallback() {
    super.connectedCallback();
    await this.load();
  }

  private async load() {
    this.loading = true;
    const [active, archived, families] = await Promise.all([
      mealService.list(),
      mealService.listArchived(),
      mealService.listFamilies(),
    ]);
    this.all = active;
    this.archived = archived;
    this.familyOptions = families;
    this.loading = false;
  }

  private async createMeal(values: Record<string, unknown>) {
    const name = String(values.name ?? '').trim();
    if (!name) return;
    await mealService.create({
      name,
      mealTypeId: Number(values.meal_type_id),
      deliveryHeight: Number(values.delivery_height) || 5,
    });
    this.creating = false;
    await this.load();
  }

  private openFamily(m: MealRow) {
    this.familyFor = m;
    this.familyDraft = m.family ?? '';
  }

  private async applyFamily(value: string) {
    if (!this.familyFor) return;
    await mealService.setFamily(this.familyFor.id, value);
    this.familyFor = null;
    this.rulesToken++;          // candidate counts on the rules changed
    await this.load();
  }

  private async confirm() {
    if (!this.confirmArchive) return;
    await mealService.archive(this.confirmArchive.id);
    this.confirmArchive = null;
    await this.load();
  }

  private async restore(row: MealRow) {
    await mealService.unarchive(row.id);
    await this.load();
  }

  private badge(label: string | null, map: Record<string, string>) {
    if (!label) return nothing;
    return html`<span class="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">${map[label]}</span>`;
  }

  private fmtArchived(iso: string | null | undefined) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—'
      : new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  }

  override render() {
    if (this.loading) return html`<app-loader></app-loader>`;

    return html`
      <div class="h-full">
        <tabs-container .tabs=${this.tabs}></tabs-container>
      </div>

      ${this.familyFor ? this.renderFamilyModal() : nothing}

      <entity-modal type="meal" title="plat" mode="create"
                    .open=${this.creating}
                    @modal-close=${() => (this.creating = false)}
                    @modal-save=${(e: CustomEvent) => this.createMeal(e.detail.values)}>
      </entity-modal>

      ${this.confirmArchive ? this.renderConfirm() : nothing}
    `;
  }

  // ─── PANEL · PLATS ───────────────────────────────────────────
  private renderMeals() {
    return html`
      <div class="space-y-4">
        <div class="flex items-center gap-3 flex-wrap">
          <input type="text" .value=${this.query}
                 @input=${(e: Event) => (this.query = (e.target as HTMLInputElement).value)}
                 placeholder="Filtrer par nom, type ou famille…"
                 class="flex-1 min-w-56 px-3 py-2 text-sm rounded-lg border border-gray-200" />
          <button @click=${() => (this.creating = true)}
                  class="px-3 py-2 text-sm rounded-lg bg-slate-900 text-white hover:bg-slate-700 cursor-pointer">
            + Nouveau plat
          </button>
        </div>

        <div class="rounded-xl border border-gray-200 overflow-hidden">
          <table class="w-full">
            <thead class="bg-gray-50 border-b border-gray-200">
              <tr>
                <th class="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Nom</th>
                <th class="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Type</th>
                <th class="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Famille</th>
                <th class="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Hauteur</th>
                <th class="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Dernier retour</th>
                <th class="w-24"></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100">
              ${this.filtered.map(m => html`
                <tr class="hover:bg-gray-50"
                    style=${m.type_color ? `background:${m.type_color}14` : ''}>
                  <td class="px-6 py-3 text-sm font-medium text-gray-900">${m.name}</td>
                  <td class="px-6 py-3 text-sm text-gray-600">${m.type_name ?? '—'}</td>

                  <td class="px-6 py-3 text-sm">
                    <button @click=${() => this.openFamily(m)}
                            class="text-xs px-2 py-0.5 rounded-full border cursor-pointer
                                   ${m.family ? 'border-slate-200 bg-slate-50 text-slate-700'
                                              : 'border-dashed border-gray-300 text-gray-400 hover:text-gray-600'}">
                      ${m.family ?? '+ Famille'}
                    </button>
                  </td>

                  <td class="px-6 py-3 text-sm text-gray-600">${m.delivery_height} cm</td>

                  <td class="px-6 py-3 text-sm">
                    <div class="flex gap-1 flex-wrap">
                      ${this.badge(m.taste_rating, TASTE_LABEL)}
                      ${this.badge(m.comeback_level, COMEBACK_LABEL)}
                      ${this.badge(m.prep_difficulty, DIFFICULTY_LABEL)}
                    </div>
                  </td>

                  <td class="px-6 py-3">
                    <div class="flex gap-2 justify-end">
                      <button @click=${() => (this.confirmArchive = m)} title="Archiver"
                              class="text-gray-400 hover:text-red-600 cursor-pointer">
                        <i con="archive"></i>
                      </button>
                    </div>
                  </td>
                </tr>`)}
              ${this.filtered.length === 0 ? html`
                <tr><td colspan="6" class="px-6 py-8 text-center text-gray-400 text-sm">Aucun plat</td></tr>` : nothing}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // ─── PANEL · ARCHIVÉS ────────────────────────────────────────
  private renderArchived() {
    return html`
      <div class="space-y-4">
        <input type="text" .value=${this.query}
               @input=${(e: Event) => (this.query = (e.target as HTMLInputElement).value)}
               placeholder="Filtrer les plats archivés…"
               class="w-full max-w-sm px-3 py-2 text-sm rounded-lg border border-gray-200" />

        <div class="rounded-xl border border-gray-200 overflow-hidden">
          <table class="w-full">
            <thead class="bg-gray-50 border-b border-gray-200">
              <tr>
                <th class="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Nom</th>
                <th class="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Type</th>
                <th class="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Famille</th>
                <th class="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Archivé le</th>
                <th class="w-24"></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100">
              ${this.filteredArchived.map(m => html`
                <tr class="hover:bg-gray-50">
                  <td class="px-6 py-3 text-sm font-medium text-gray-900">${m.name}</td>
                  <td class="px-6 py-3 text-sm text-gray-600">${m.type_name ?? '—'}</td>
                  <td class="px-6 py-3 text-sm text-gray-600">${m.family ?? '—'}</td>
                  <td class="px-6 py-3 text-sm text-gray-600">${this.fmtArchived(m.archived_at)}</td>
                  <td class="px-6 py-3">
                    <div class="flex justify-end">
                      <button @click=${() => this.restore(m)} title="Restaurer"
                              class="text-gray-400 hover:text-gray-700 cursor-pointer">
                        <i con="rotate-ccw"></i>
                      </button>
                    </div>
                  </td>
                </tr>`)}
              ${this.filteredArchived.length === 0 ? html`
                <tr><td colspan="5" class="px-6 py-8 text-center text-gray-400 text-sm">
                  Aucun plat archivé</td></tr>` : nothing}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // ─── OVERLAYS ────────────────────────────────────────────────
  private renderFamilyModal() {
    const m = this.familyFor!;
    return html`
      <div class="fixed inset-0 z-50 flex items-center justify-center">
        <div class="absolute inset-0 bg-black/40" @click=${() => (this.familyFor = null)}></div>
        <div class="relative bg-white rounded-2xl shadow-xl w-full max-w-sm mx-4 p-6 space-y-3">
          <h3 class="text-lg font-semibold">Famille de « ${m.name} »</h3>
          <p class="text-sm text-gray-600">
            Les plats d'une même famille sont proposés les uns après les autres par
            une seule règle de rotation.
          </p>

          <input type="text" .value=${this.familyDraft}
                 @input=${(e: Event) => (this.familyDraft = (e.target as HTMLInputElement).value)}
                 @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') this.applyFamily(this.familyDraft); }}
                 placeholder="Pizza"
                 class="w-full px-3 py-2 text-sm rounded-lg border border-gray-200" />

          ${this.familyOptions.length ? html`
            <div class="flex flex-wrap gap-1.5">
              ${this.familyOptions.map(f => html`
                <button @click=${() => this.applyFamily(f.name)}
                        class="text-xs px-2 py-1 rounded-full border border-gray-200 text-gray-600 hover:bg-gray-50 cursor-pointer">
                  ${f.name} · ${f.meals}
                </button>`)}
            </div>` : nothing}

          <div class="flex justify-between gap-2 pt-1">
            ${m.family ? html`
              <button @click=${() => this.applyFamily('')}
                      class="px-3 py-2 text-sm rounded-lg text-gray-500 hover:bg-gray-100 cursor-pointer">Retirer</button>`
              : html`<span></span>`}
            <div class="flex gap-2">
              <button @click=${() => (this.familyFor = null)}
                      class="px-4 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-100 cursor-pointer">Annuler</button>
              <button @click=${() => this.applyFamily(this.familyDraft)}
                      class="px-4 py-2 text-sm rounded-lg bg-slate-900 text-white hover:bg-slate-700 cursor-pointer">OK</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  private renderConfirm() {
    const m = this.confirmArchive!;
    const upcoming = m.upcoming ?? 0;
    return html`
      <div class="fixed inset-0 z-50 flex items-center justify-center">
        <div class="absolute inset-0 bg-black/40"
             @click=${() => (this.confirmArchive = null)}></div>
        <div class="relative bg-white rounded-2xl shadow-xl w-full max-w-sm mx-4 p-6 space-y-3">
          <h3 class="text-lg font-semibold">Archiver « ${m.name} » ?</h3>
          <p class="text-sm text-gray-600">
            Le plat disparaît du catalogue et des sélecteurs. Les menus passés,
            les retours et les fiches de production sont conservés.
          </p>
          ${upcoming > 0 ? html`
            <p class="text-sm rounded-lg bg-amber-50 text-amber-800 px-3 py-2">
              ⚠ Il est encore planifié sur ${upcoming} menu${upcoming > 1 ? 's' : ''} à venir.
              Ces lignes resteront visibles dans les menus, mais vous ne pourrez plus
              le réajouter ailleurs.
            </p>` : nothing}
          <div class="flex justify-end gap-2 pt-1">
            <button @click=${() => (this.confirmArchive = null)}
                    class="px-4 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-100 cursor-pointer">Annuler</button>
            <button @click=${() => this.confirm()}
                    class="px-4 py-2 text-sm rounded-lg bg-red-600 text-white hover:bg-red-700 cursor-pointer">Archiver</button>
          </div>
        </div>
      </div>`;
  }
}
