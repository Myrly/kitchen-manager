/**
 * Production page: same week chrome as the menus page, then either the week
 * (one card per served day) or a single day, chosen by clicking a card.
 */
import { html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { servingService, type Serving } from '../../services/config/serving.service';
import { menuService } from '../../services/menu.service';
import { settingsService } from '../../services/settings.service';
import { isoWeek, mondayOfWeek, weekDates, schoolWeek, mondayOfIsoWeek } from '../../core/dates';
import { CLOSURE_LABEL } from '../../types/enums';
import './production-day.component';
import '../../ui/core/editable-cell.component';

interface DayCell {
  date: string;
  served: boolean;
  menu: { id: number; closure_type: string | null } | null;
  sheets: number;
}

@customElement('page-production')
export class ProductionComponent extends BaseComponent {
  @state() private anchor = new Date();
  @state() private servingId = 0;
  @state() private servings: Serving[] = [];
  @state() private schoolWeek1 = 36;
  @state() private year = new Date().getFullYear();
  @state() private days: DayCell[] = [];
  @state() private openDate: string | null = null;
  @state() private loading = true;

  private get monday() { return mondayOfWeek(this.anchor); }
  private get dates() { return weekDates(this.monday); }
  private get civilWeek() { return isoWeek(this.monday); }
  private get yearOptions(): number[] {
    const now = new Date().getFullYear();
    return [now - 1, now, now + 1];
  }

  override async connectedCallback() {
    super.connectedCallback();
    this.servings = await servingService.list();
    this.servingId = this.servings[0]?.id ?? 0;
    this.schoolWeek1 = await settingsService.getSchoolWeek1(this.anchor.getFullYear());
    await this.load();
  }

  /** Read-only peek at the week: which days exist, how many sheets each one holds. */
  private async load() {
    this.loading = true;
    const serving = this.servings.find(s => s.id === this.servingId);
    const valid = new Set((serving?.valid_days ?? '1,2,3,4,5').split(',').map(Number));

    this.days = await Promise.all(this.dates.map(async (date, i) => {
      const served = valid.has(i + 1);
      if (!served) return { date, served, menu: null, sheets: 0 };
      const menu = await menuService.getMenu(date, this.servingId);
      const sheets = menu
        ? await menuService.sheetCount(menu.id)
        : 0;
      return { date, served, menu: menu ? { id: menu.id, closure_type: menu.closure_type } : null, sheets };
    }));

    this.loading = false;
  }

  private jumpToWeek(week: number) { this.anchor = mondayOfIsoWeek(this.year, week); this.openDate = null; this.load(); }
  private shiftWeek(days: number) {
    const d = new Date(this.anchor);
    d.setDate(d.getDate() + days);
    this.anchor = d;
    this.openDate = null;
    this.load();
  }
  private goToday() { this.anchor = new Date(); this.year = this.anchor.getFullYear(); this.openDate = null; this.load(); }

  private openDay(date: string) { this.openDate = date; }
  private closeDay() { this.openDate = null; this.load(); }

  override render() {
    const sw = schoolWeek(this.civilWeek, this.schoolWeek1);
    const open = this.days.find(d => d.date === this.openDate);

    return html`
      <div class="space-y-4">
        <div class="flex items-center gap-3 flex-wrap">
          <select .value=${String(this.year)}
                  @change=${(e: Event) => { this.year = Number((e.target as HTMLSelectElement).value); this.jumpToWeek(this.civilWeek); }}
                  class="px-2 py-1.5 text-sm rounded-lg border border-gray-200 cursor-pointer">
            ${this.yearOptions.map(y => html`<option value=${y} ?selected=${y === this.year}>${y}</option>`)}
          </select>

          <select .value=${String(this.civilWeek)}
                  @change=${(e: Event) => this.jumpToWeek(Number((e.target as HTMLSelectElement).value))}
                  class="px-2 py-1.5 text-sm rounded-lg border border-gray-200 cursor-pointer">
            ${Array.from({ length: 53 }, (_, i) => i + 1).map(w => html`
              <option value=${w} ?selected=${w === this.civilWeek}>Semaine ${w}</option>`)}
          </select>

          <button @click=${() => this.shiftWeek(-7)} class="px-3 py-1.5 rounded-lg border border-gray-200 cursor-pointer hover:bg-lime-50">←</button>
          <div class="text-sm">
            <span class="font-semibold">Semaine civile ${this.civilWeek}</span>
            <span class="text-gray-400">· école ${sw}</span>
            <span class="text-gray-400 ml-2">${this.dates[0]} → ${this.dates[6]}</span>
          </div>
          <button @click=${() => this.shiftWeek(7)} class="px-3 py-1.5 rounded-lg border border-gray-200 cursor-pointer hover:bg-lime-50">→</button>
          <button @click=${() => this.goToday()} class="px-3 py-1.5 text-sm rounded-lg border border-gray-200 cursor-pointer hover:bg-lime-50">Aujourd'hui</button>

          <select .value=${String(this.servingId)}
                  @change=${(e: Event) => { this.servingId = Number((e.target as HTMLSelectElement).value); this.openDate = null; this.load(); }}
                  class="px-3 py-1.5 text-sm rounded-lg border border-gray-200 ml-auto cursor-pointer">
            ${this.servings.map(s => html`<option value=${s.id} ?selected=${s.id === this.servingId}>${s.name}</option>`)}
          </select>
        </div>

        ${this.servingId === 0
          ? html`<p class="text-sm text-gray-500">Créez d'abord un service dans la configuration.</p>`
          : open
            ? html`
              <button @click=${() => this.closeDay()}
                      class="text-sm text-gray-500 hover:text-gray-800 cursor-pointer">← ${this.dates[0]} → ${this.dates[6]}</button>
              <production-day .date=${open.date} .servingId=${this.servingId}
                              @day-closed=${() => this.closeDay()}></production-day>`
            : html`
              <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
                ${this.days.map(day => !day.served ? nothing : this.renderCard(day))}
              </div>`}
      </div>`;
  }

  private renderCard(day: DayCell) {
    const label = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
      .format(new Date(day.date + 'T00:00:00'));

    if (day.menu?.closure_type) {
      return html`
        <div class="min-h-32 bg-gray-50 rounded-xl border border-gray-200 p-4">
          <div class="text-sm font-medium text-gray-700">${label}</div>
          <span class="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">
            ${CLOSURE_LABEL[day.menu.closure_type]}
          </span>
        </div>`;
    }

    return html`
      <button @click=${() => this.openDay(day.date)}
              class="min-h-32 text-left bg-white rounded-xl border border-gray-200 p-4 cursor-pointer
                     hover:border-lime-400 hover:bg-lime-50/40 transition-colors">
        <div class="text-sm font-medium text-gray-700">${label}</div>
        <div class="mt-2 text-xs ${day.sheets ? 'text-lime-700' : 'text-gray-400'}">
          ${day.sheets ? `${day.sheets} fiche${day.sheets > 1 ? 's' : ''} de production` : 'Pas encore préparée'}
        </div>
      </button>`;
  }
}
