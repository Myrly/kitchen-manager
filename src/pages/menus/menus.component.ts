import { html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { menuService } from '../../services/menu.service';
import { servingService, type Serving } from '../../services/config/serving.service';
import { settingsService } from '../../services/settings.service';
import { isoWeek, isoWeekYear, mondayOfWeek, weekDates, schoolWeek, mondayOfIsoWeek, formatFrenchDate } from '../../core/dates';
import { DaySlot } from '../../types/menu/day-slot';
import './menu-card.component';
import './due-meals.component';

@customElement('page-menus')
export class MenusComponent extends BaseComponent {
  @state() private anchor = new Date();          // any date inside the chosen week
  @state() private selectedServingIds: number[] = [];
  @state() private servings: Serving[] = [];
  @state() private servingPickerOpen = false;
  @state() private schoolWeek1 = 36;
  @state() private year = new Date().getFullYear();
  @state() private days: DaySlot[] = [];
  @state() private menuYears: number[] = [];

  private get monday() { return mondayOfWeek(this.anchor); }
  private get dates() { return weekDates(this.monday); }
  private get civilWeek() { return isoWeek(this.monday); }
  private get yearOptions(): number[] {
    const now = new Date().getFullYear();
    return [...new Set([now + 1, now, now - 1, ...this.menuYears])].sort((a, b) => b - a);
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

  override disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener('click', this.outsideServingPicker, true);
  }

  override async connectedCallback() {
    super.connectedCallback();
    this.year = isoWeekYear(this.anchor);
    const s = await servingService.list();
    this.servings = s;
    const savedServingIds = await settingsService.getSelectedServingIds();
    this.selectedServingIds = savedServingIds === null
      ? (s[0] ? [s[0].id] : [])
      : savedServingIds.filter(id => s.some(serving => serving.id === id));
    this.schoolWeek1 = await settingsService.getSchoolWeek1(this.year);
    this.menuYears = await menuService.listYears();
    await this.load();
  }

  private async refreshMenus(): Promise<void> {
    this.menuYears = await menuService.listYears();
    await this.load();
  }

  private async load() {
    this.days = await Promise.all(this.dates.map(async (d, i) => {
      const cards = [];
      for (const serving of this.servings) {
        const servingId = serving.id;
        if (!this.selectedServingIds.includes(servingId)
          || !serving.valid_days.split(',').map(Number).includes(i + 1)) continue;
        cards.push({
          servingId,
          servingName: serving.name,
          card: await menuService.getMenu(d, servingId),
        });
      }
      return { date: d, cards };
    }));
    this.days = this.days.filter(day => day.cards.length > 0);
  }

  private setServingPickerOpen(open: boolean): void {
    this.servingPickerOpen = open;
    if (open) document.addEventListener('click', this.outsideServingPicker, true);
    else document.removeEventListener('click', this.outsideServingPicker, true);
  }

  private toggleServing(id: number): void {
    this.selectedServingIds = this.selectedServingIds.includes(id)
      ? this.selectedServingIds.filter(selectedId => selectedId !== id)
      : [...this.selectedServingIds, id];
    void settingsService.setSelectedServingIds(this.selectedServingIds).catch(error => {
      console.error('Unable to save selected servings:', error);
    });
    void this.load();
  }

  private async jumpToWeek(week: number) {
    this.schoolWeek1 = await settingsService.getSchoolWeek1(this.year);
    this.anchor = mondayOfIsoWeek(this.year, week);
    this.load();
  }

  private async goToday() {
    this.anchor = new Date();
    this.year = isoWeekYear(this.anchor);
    this.schoolWeek1 = await settingsService.getSchoolWeek1(this.year);
    this.load();
  }

  private async shiftWeek(days: number) {
    const d = new Date(this.anchor);
    d.setDate(d.getDate() + days);
    this.anchor = d;
    this.year = isoWeekYear(d);
    this.schoolWeek1 = await settingsService.getSchoolWeek1(this.year);
    this.load();
  }

  private async placeDueMeal(detail: { date: string; mealId: number; servingId: number }) {
    const servingId = detail.servingId;
    if (!servingId) return;
    const menuId = await menuService.ensureMenu(detail.date, servingId);
    await menuService.addMeal(menuId, detail.mealId, 150, 'weight'); // inherits allergens from last time
    await this.refreshMenus();
  }

  override render() {
    const sw = schoolWeek(this.civilWeek, this.schoolWeek1);
    return html`
      <div class="space-y-4">
        <div class="flex items-center gap-3 flex-wrap">
          <select .value=${String(this.year)}
                  @change=${(e: Event) => { this.year = Number((e.target as HTMLSelectElement).value); void this.jumpToWeek(this.civilWeek); }}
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
            <span class="text-gray-400 ml-2">${formatFrenchDate(this.dates[0])} → ${formatFrenchDate(this.dates[6])}</span>
          </div>

          <button @click=${() => this.shiftWeek(7)}  class="px-3 py-1.5 rounded-lg border border-gray-200 cursor-pointer">→</button>
          <button @click=${() => this.goToday()}     class="px-3 py-1.5 text-sm rounded-lg border border-gray-200 cursor-pointer hover:bg-gray-50">Aujourd'hui</button>

          <div class="relative ml-auto" data-serving-picker>
            <button @click=${() => this.setServingPickerOpen(!this.servingPickerOpen)}
                    aria-label="Choisir les services affichés"
                    aria-expanded=${this.servingPickerOpen}
                    class="min-w-44 flex items-center justify-between gap-3 px-3 py-2 text-sm rounded-lg border border-gray-200 bg-white cursor-pointer">
              <span class="truncate">${this.selectedServingIds.length
                ? `${this.selectedServingIds.length} service${this.selectedServingIds.length === 1 ? '' : 's'}`
                : 'Choisir les services'}</span>
              <i con="chevron-down" class="w-4 h-4"></i>
            </button>
            ${this.servingPickerOpen ? html`
              <div class="absolute right-0 top-full z-30 mt-1 min-w-48 max-h-64 overflow-y-auto rounded-lg border border-gray-200 bg-white p-2 shadow-lg">
                ${this.servings.map(serving => html`
                  <label class="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-gray-50 cursor-pointer">
                    <input type="checkbox" .checked=${this.selectedServingIds.includes(serving.id)}
                           @change=${() => this.toggleServing(serving.id)}>
                    <span>${serving.name}</span>
                  </label>`)}
              </div>` : nothing}
          </div>
        </div>

        ${this.servings.length === 0
          ? html`<p class="text-sm text-gray-500">Créez d'abord un service dans la configuration.</p>`
          : html`
            <div class="max-h-[70vh] overflow-y-auto">
            <div class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
              ${this.days.map(day => html`
                <section class="flex min-w-0 flex-col gap-3">
                  <h2 class="sticky top-0 z-10 rounded-lg bg-gray-50 py-1 text-sm font-semibold text-gray-700">
                    ${formatFrenchDate(day.date)}
                  </h2>
                  ${day.cards.map(item => html`
                    <menu-card .card=${item.card} .servingId=${item.servingId}
                               .servingName=${item.servingName} .date=${day.date}
                               @menu-changed=${() => this.refreshMenus()}></menu-card>`)}
                </section>`)}
            </div>
            </div>`}
        <due-meals .anchor=${this.anchor}
                   .selectedServingIds=${this.selectedServingIds}
                   @place-due-meal=${(e: CustomEvent) => this.placeDueMeal(e.detail)}></due-meals>
      </div>
    `;
  }
}
