import { html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { mealService, type MealRow } from '../../services/meal.service';
import { rotationService } from '../../services/rotation.service';
import { servingService, type Serving } from '../../services/config/serving.service';

const todayIso = () => new Date().toISOString().slice(0, 10);

@customElement('rotation-rule-modal')
export class RotationRuleModalComponent extends BaseComponent {
  @property({ type: Boolean }) open = false;

  @state() private stems: { stem: string; label: string; count: number }[] = [];
  @state() private families: { name: string; meals: number }[] = [];
  @state() private family = '';
  @state() private every = 3;
  @state() private unit: 'days' | 'weeks' = 'weeks';
  @state() private anchor = todayIso();
  @state() private members: MealRow[] = [];
  @state() private servings: Serving[] = [];
  @state() private servingId = 0;
  @state() private saving = false;

  private get frequency() { return this.unit === 'weeks' ? this.every * 7 : this.every; }

  override updated(changed: Map<string, unknown>) {
    if (changed.has('open') && this.open) void this.reset();
    if (changed.has('family')) void this.preview();
  }

  private async reset() {
    this.family = '';
    this.every = 3;
    this.unit = 'weeks';
    this.anchor = todayIso();
    this.members = [];
    [this.stems, this.families, this.servings] = await Promise.all([
      mealService.nameStems(),
      mealService.listFamilies(),
      servingService.list(),
    ]);
    this.servingId = this.servings[0]?.id ?? 0;
  }

  private async preview() {
    this.members = await mealService.familyMembers(this.family);
    this.requestUpdate();
  }

  private setFamily(value: string) {
    this.family = value;
    void this.preview();
  }

  /** Prefix matches with no family yet — what saving will tag. */
  private get toTag() { return this.members.filter(m => !m.family); }

  private async save() {
    const name = this.family.trim();
    if (!name || this.saving) return;
    this.saving = true;
    try {
      const stamped = await mealService.assignFamily(name);
      await rotationService.createRule({
        name, family: name, frequency: this.frequency, anchorDate: this.anchor,
        servingId: this.servingId,
      });
      this.dispatchEvent(new CustomEvent('rule-saved', {
        bubbles: true, composed: true,
        detail: { family: name, frequency: this.frequency, stamped: stamped.length },
      }));
      this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }));
    } finally {
      this.saving = false;
    }
  }

  private get freqLabel() {
    const f = this.frequency;
    if (f % 7 === 0) { const w = f / 7; return w === 1 ? 'chaque semaine' : `toutes les ${w} semaines`; }
    return f === 1 ? 'chaque jour' : `tous les ${f} jours`;
  }

  override render() {
    if (!this.open) return html``;
    const name = this.family.trim();

    return html`
      <div class="fixed inset-0 z-50 flex items-center justify-center">
        <div class="absolute inset-0 bg-black/40"
              @click=${() => this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))}></div>

        <div class="relative bg-white rounded-2xl shadow-xl w-full max-w-md mx-4 p-6 space-y-4 max-h-[85vh] overflow-y-auto">
          <h3 class="text-lg font-semibold">Nouvelle règle de rotation</h3>

          <label class="block space-y-1">
            <span class="text-sm text-gray-600">Service concerné</span>
            <select .value=${String(this.servingId)}
                    @change=${(event: Event) => (this.servingId = Number((event.target as HTMLSelectElement).value))}
                    class="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
              ${this.servings.map(serving => html`
                <option value=${serving.id}>${serving.name}</option>`)}
            </select>
          </label>

          <!-- 1 · which family -->
          <div class="space-y-2">
            <span class="text-sm text-gray-600">Famille de plats</span>
            <input type="text" .value=${this.family}
                    @input=${(e: Event) => { this.family = (e.target as HTMLInputElement).value; void this.preview(); }}
                    placeholder="Pizza"
                    class="w-full px-3 py-2 text-sm rounded-lg border border-gray-200" />

            ${this.families.length ? html`
              <div class="flex flex-wrap gap-1.5">
                ${this.families.map(f => html`
                  <button type="button" @click=${() => this.setFamily(f.name)}
                          class="text-xs px-2 py-1 rounded-full border cursor-pointer
                                  ${this.family === f.name
                                    ? 'border-slate-900 bg-slate-900 text-white'
                                    : 'border-gray-200 text-gray-600 hover:bg-gray-50'}">
                    ${f.name} · ${f.meals}
                  </button>`)}
              </div>` : nothing}

            ${this.stems.length ? html`
              <div class="text-xs text-gray-400">
                Plats similaires détectés :
                ${this.stems.slice(0, 8).map(s => html`
                  <button type="button" @click=${() => this.setFamily(s.label)}
                          class="underline cursor-pointer hover:text-gray-700 mr-2">
                    ${s.label} (${s.count})</button>`)}
              </div>` : nothing}
          </div>

          <!-- 2 · how often -->
          <div class="flex justify-around">
            <label class="block">
              <span class="text-sm text-gray-600">Tou(te)s les</span>
              <input type="number" min="1" step="1" .value=${String(this.every)}
                      @input=${(e: Event) => (this.every = Math.max(1, Number((e.target as HTMLInputElement).value) || 1))}
                      class="mt-1 w-20 px-3 py-2 text-sm rounded-lg border border-gray-200" />
            </label>
            <label class="block">
              <span class="text-sm text-gray-600">Unité</span>
              <select .value=${this.unit}
                      @change=${(e: Event) => (this.unit = (e.target as HTMLSelectElement).value as 'days' | 'weeks')}
                      class="mt-1 px-3 py-2 text-sm rounded-lg border border-gray-200">
                <option value="weeks">Semaines</option>
                <option value="days">Jours</option>
              </select>
            </label>
            <label class="block">
              <span class="text-sm text-gray-600">Premier passage</span>
              <input type="date" .value=${this.anchor}
                      @change=${(e: Event) => (this.anchor = (e.target as HTMLInputElement).value)}
                      class="mt-1 px-3 py-2 text-sm rounded-lg border border-gray-200" />
            </label>
          </div>

          <!-- 3 · who is in it -->
          <div class="rounded-lg bg-gray-50 border border-gray-200 p-3 space-y-1">
            ${!name ? html`<p class="text-xs text-gray-400">
              Donnez un nom pour voir les plats concernés.</p>`
              : this.members.length === 0 ? html`<p class="text-xs text-amber-700">
              Aucun plat ne correspond. La règle existera, mais ne proposera rien
              tant qu'un plat ne portera pas cette famille.</p>`
              : html`
                <p class="text-xs text-gray-500">
                  ${this.members.length} plat${this.members.length > 1 ? 's' : ''} ·
                  ${this.freqLabel} · on proposera le moins récent
                </p>
                <ul class="text-sm text-gray-800 max-h-32 overflow-y-auto">
                  ${this.members.map(m => html`
                    <li class="flex items-center gap-2 py-0.5">
                      <span class="truncate">${m.name}</span>
                      ${!m.family ? html`<span class="ml-auto text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 shrink-0">à classer</span>` : nothing}
                    </li>`)}
                </ul>`}
          </div>

          ${this.toTag.length ? html`
            <p class="text-xs text-gray-500">
              ${this.toTag.length} plat${this.toTag.length > 1 ? 's' : ''} sera${this.toTag.length > 1 ? 'ont' : ''}
              classé${this.toTag.length > 1 ? 's' : ''} automatiquement dans « ${name} ».
            </p>` : nothing}

          <div class="flex justify-end gap-2 pt-1">
            <button @click=${() => this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))}
                    class="px-4 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-100 cursor-pointer">Annuler</button>
            <button @click=${() => this.save()} ?disabled=${!name || !this.servingId || this.saving}
                    class="px-4 py-2 text-sm rounded-lg bg-slate-900 text-white hover:bg-slate-700 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
              Créer la règle
            </button>
          </div>
        </div>
      </div>`;
  }
}
