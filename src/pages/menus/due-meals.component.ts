import { html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { rotationService, type DueMeal } from '../../services/rotation.service';
import { mealService } from '../../services/meal.service';
import { weekDates, mondayOfWeek, formatFrenchDate } from '../../core/dates';
import '../../ui/core/modal.component';

const NEW = '__new__';

@customElement('due-meals')
export class DueMealsComponent extends BaseComponent {
  @state() private slots: DueMeal[] = [];
  @state() private anchor = new Date();
  @property({ type: Array, attribute: false }) selectedServingIds: number[] = [];
  @state() private creating: DueMeal | null = null;
  @state() private newMeal: Record<string, unknown> = {};
  // per-slot draft: rotation_id → { date, mealId }
  private draft = new Map<number, { date: string; mealId: number }>();

  private get weekDays(): string[] { return weekDates(mondayOfWeek(this.anchor)); }
  private get weekEnd(): string { return this.weekDays[6]; }
  private availableDays(slot: DueMeal): string[] {
    const valid = new Set(slot.serving_valid_days.split(',').map(Number));
    return this.weekDays.filter(day => valid.has(new Date(`${day}T00:00:00Z`).getUTCDay() || 7));
  }

  override async updated(changed: Map<string, unknown>) {
    if (changed.has('anchor') || changed.has('selectedServingIds')) await this.load();
  }
  override async connectedCallback() { super.connectedCallback(); await this.load(); }

  private async load() {
    const slots = await rotationService.dueSlots(this.weekEnd);
    this.slots = slots.filter(slot => this.selectedServingIds.includes(slot.serving_id));
    for (const s of this.slots) {
      if (!this.draft.has(s.rotation_id)) {
        const available = this.availableDays(s);
        const date = available.includes(s.next_due) ? s.next_due : available[0];
        if (!date) continue;
        this.draft.set(s.rotation_id, { date, mealId: s.candidates[0].meal_id });
      }
    }
    this.requestUpdate();
  }

  private place(rotationId: number) {
    const d = this.draft.get(rotationId);
    if (!d) return;
    this.dispatchEvent(new CustomEvent('place-due-meal', {
      bubbles: true, composed: true,
      detail: {
        date: d.date,
        mealId: d.mealId,
        servingId: this.slots.find(s => s.rotation_id === rotationId)!.serving_id,
      },
    }));
    this.draft.delete(rotationId);
  }

  private async startCreate(s: DueMeal) {
    if (!s.family) return;
    const members = await mealService.familyMembers(s.family);
    this.newMeal = {
      family: s.family,
      meal_type_id: members[0]?.meal_type_id ?? '',
      delivery_height: members[0]?.delivery_height ?? 5,
    };
    this.creating = s;
  }

  private async createAndPlace(values: Record<string, unknown>) {
    const s = this.creating;
    const name = String(values.name ?? '').trim();
    if (!s || !name) return;

    const id = await mealService.create({
      name,
      mealTypeId: Number(values.meal_type_id),
      deliveryHeight: Number(values.delivery_height) || 5,
      family: String(values.family ?? s.family),
    });

    const d = this.draft.get(s.rotation_id);
    this.creating = null;
    this.newMeal = {};
    this.draft.delete(s.rotation_id);

    // Same event the "Placer" button fires — page-menus resolves the menu
    // (it owns servingId) and adds the meal.
    this.dispatchEvent(new CustomEvent('place-due-meal', {
      bubbles: true, composed: true,
      detail: {
        date: d?.date ?? this.weekDays[0],
        mealId: id,
        servingId: s.serving_id,
      },
    }));
  }

  override render() {
    if (this.slots.length === 0)
      return html`<p class="text-sm text-gray-400">Aucun plat en attente.</p>`;

    return html`
      <div class="flex gap-3 overflow-x-auto pb-2">
        ${this.slots.map(s => {
          const d = this.draft.get(s.rotation_id);
          if (!d) return nothing;
          return html`
            <div class="shrink-0 w-64 rounded-xl border border-gray-200 p-3 space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-sm font-semibold text-gray-900">${s.name}</span>
                ${s.overdue > 0 ? html`
                  <span class="text-[10px] px-1.5 py-0.5 rounded-full bg-red-100 text-red-700">
                    En retard ${s.overdue}j
                  </span>` : html`
                  <span class="text-[10px] px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-500">
                    tous les ${s.frequency}j
                  </span>`}
              </div>
              <div class="text-xs text-gray-500">${s.serving_name}</div>

              <div class="text-xs text-gray-400">
                ${s.last_used
                  ? `Placé le ${formatFrenchDate(s.last_used)} · prochain ${formatFrenchDate(s.next_due)}`
                  : `Jamais placé · prochain ${formatFrenchDate(s.next_due)}`}
              </div>

              <!-- day picker -->
              <select .value=${d.date}
                      @change=${(e: Event) => { d.date = (e.target as HTMLSelectElement).value; this.requestUpdate(); }}
                      class="w-full px-2 py-1 text-sm rounded border border-gray-200">
                ${this.availableDays(s).map(day => html`
                  <option value=${day} ?selected=${day === d.date}>
                    ${formatFrenchDate(day)}
                  </option>`)}
              </select>

              <!-- meal picker (the concrete dish for this slot) -->
              <select .value=${String(d.mealId)}
                      @change=${(e: Event) => {
                        const v = (e.target as HTMLSelectElement).value;
                        if (v === NEW) { void this.startCreate(s); return; }
                        d.mealId = Number(v); this.requestUpdate();
                      }}
                      class="w-full px-2 py-1 text-sm rounded border border-gray-200">
                ${s.candidates.map(c => html`
                  <option value=${c.meal_id} ?selected=${c.meal_id === d.mealId}>${c.name}</option>`)}
                ${s.family ? html`
                  <option value=${NEW}>+ Nouveau « ${s.family} »…</option>` : nothing}
              </select>

              <button @click=${() => this.place(s.rotation_id)}
                      class="w-full text-sm px-2 py-1.5 rounded bg-slate-900 text-white cursor-pointer">
                Placer
              </button>
            </div>`;
        })}
        ${this.creating ? html`
                <entity-modal type="meal" title="${this.creating.family}" mode="create"
                              .open=${true} .record=${this.newMeal}
                              @modal-close=${() => (this.creating = null)}
                              @modal-save=${(e: CustomEvent) => this.createAndPlace(e.detail.values)}>
                </entity-modal>` : nothing}
      </div>`;
  }
}
