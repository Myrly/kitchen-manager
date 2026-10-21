import { html } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { menuService, type MenuCard } from '../../services/menu.service';
import { servingService, type Serving } from '../../services/config/serving.service';
import { settingsService } from '../../services/settings.service';
import { isoWeek, mondayOfWeek, weekDates, schoolWeek, mondayOfIsoWeek } from '../../core/dates';
import { DaySlot } from '../../types/menu/day-slot';
import './menu-card.component';
import './due-meals.component';

@customElement('page-menus')
export class MenusComponent extends BaseComponent {
  @state() private anchor = new Date();          // any date inside the chosen week
  @state() private servingId = 0;
  @state() private servings: Serving[] = [];
  @state() private schoolWeek1 = 36;
  @state() private year = new Date().getFullYear();
  @state() private days: DaySlot[] = [];
  @state() private addDate = '';

  private get monday() { return mondayOfWeek(this.anchor); }
  private get dates() { return weekDates(this.monday); }
  private get civilWeek() { return isoWeek(this.monday); }
  private get yearOptions(): number[] {
    const now = new Date().getFullYear();
    return [now - 1, now, now + 1]; // adjust range if you plan further ahead
  }

  override async connectedCallback() {
    super.connectedCallback();
    const s = await servingService.list();
    this.servings = s;
    this.servingId = s[0]?.id ?? 0;
    this.schoolWeek1 = await settingsService.getSchoolWeek1(this.anchor.getFullYear());
    await this.load();
  }

  private async load() {
    if (!this.servingId) { this.days = []; return; }
    const serving = this.servings.find(s => s.id === this.servingId);
    const valid = new Set((serving?.valid_days ?? '1,2,3,4,5').split(',').map(Number));


    this.days = await Promise.all(this.dates.map(async (d, i) => {
      const served = valid.has(i + 1);
      return { date: d, served, card: served ? await menuService.getMenu(d, this.servingId) : null };
    }));
    this.addDate = this.days.find(d => d.served)?.date ?? this.dates[0];
  }

  private jumpToWeek(week: number) {
    this.anchor = mondayOfIsoWeek(this.year, week);
    this.load();
  }

  private goToday() {
    this.anchor = new Date();
    this.year = this.anchor.getFullYear();
    this.load();
  }

  private shiftWeek(days: number) {
    const d = new Date(this.anchor);
    d.setDate(d.getDate() + days);
    this.anchor = d;
    this.load();
  }

  private async placeDueMeal(detail: { date: string; mealId: number }) {
    const menuId = await menuService.ensureMenu(detail.date, this.servingId);
    await menuService.addMeal(menuId, detail.mealId, 150, 'weight'); // inherits allergens from last time
    await this.load();
  }

  override render() {
    const sw = schoolWeek(this.civilWeek, this.schoolWeek1);
    return html`
      <div class="space-y-4">
        <div class="flex items-center gap-3 flex-wrap">
          <select .value=${String(this.year)}
                  @change=${(e: Event) => { this.year = Number((e.target as HTMLSelectElement).value); this.jumpToWeek(this.civilWeek); }}
                  class="px-2 py-1.5 text-sm rounded-lg border border-gray-200">
            ${this.yearOptions.map(y => html`<option value=${y} ?selected=${y === this.year}>${y}</option>`)}
          </select>

          <select .value=${String(this.civilWeek)}
                  @change=${(e: Event) => this.jumpToWeek(Number((e.target as HTMLSelectElement).value))}
                  class="px-2 py-1.5 text-sm rounded-lg border border-gray-200">
            ${Array.from({ length: 53 }, (_, i) => i + 1).map(w => html`
              <option value=${w} ?selected=${w === this.civilWeek}>Semaine ${w}</option>`)}
          </select>
          <button @click=${() => this.shiftWeek(-7)} class="px-3 py-1.5 rounded-lg border border-gray-200 cursor-pointer">←</button>

          <div class="text-sm">
            <span class="font-semibold">Semaine civile ${this.civilWeek}</span>
            <span class="text-gray-400">· école ${sw}</span>
            <span class="text-gray-400 ml-2">${this.dates[0]} → ${this.dates[6]}</span>
          </div>

          <button @click=${() => this.shiftWeek(7)}  class="px-3 py-1.5 rounded-lg border border-gray-200 cursor-pointer">→</button>
          <button @click=${() => this.goToday()}     class="px-3 py-1.5 text-sm rounded-lg border border-gray-200 cursor-pointer hover:bg-gray-50">Aujourd'hui</button>

          <select .value=${String(this.servingId)}
                  @change=${(e: Event) => { this.servingId = Number((e.target as HTMLSelectElement).value); this.load(); }}
                  class="px-3 py-1.5 text-sm rounded-lg border border-gray-200 ml-auto">
            ${this.servings.map(s => html`<option value=${s.id} ?selected=${s.id === this.servingId}>${s.name}</option>`)}
          </select>
        </div>

        ${this.servingId === 0
          ? html`<p class="text-sm text-gray-500">Créez d'abord un service dans la configuration.</p>`
          : html`
            <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
              ${this.days.map(day => !day.served ? html`` : html`
                <menu-card .card=${day.card} .servingId=${this.servingId} .date=${day.date}
                           @menu-changed=${() => this.load()}></menu-card>`)}
            </div>`}
        <due-meals .anchor=${this.anchor}
                   @place-due-meal=${(e: CustomEvent) => this.placeDueMeal(e.detail)}></due-meals>
      </div>
    `;
  }
}
