import { html } from "lit";
import { state, customElement } from "lit/decorators.js";
import { BaseComponent } from "../../core/base.component";
import { Tab } from '../../ui/core/tabs.component';
import { allergenService } from "../../services/config/allergen.service";
import { mealTypeService } from "../../services/config/meal-type.service";

import '../../ui/core/loader.component'
import '../../ui/core/tabs.component'
import '../../ui/core/table.component'

@customElement('config-catalog')
export class CatalogComponent extends BaseComponent {
  @state() private loading: boolean = true;

  private tabs: Tab[] = [
    {
      id: 0, title: 'Types de plat', content: html`
        <entity-table
          type="meal_type"
          .list=${() => mealTypeService.list()}
          .create=${(v: Record<string, unknown>) => mealTypeService.create(String(v.name), String(v.color))}
          .edit=${(id: number, v: Record<string, unknown>) => mealTypeService.update(id, { name: String(v.name), color: String(v.color) })}
          .archive=${(id: number) => mealTypeService.archive(id)}>
        </entity-table>
    ` },
    {
      id: 1, title: 'Allergènes', content: html`
        <entity-table
          type="allergen"
          .list=${() => allergenService.list()}
          .create=${(v: Record<string, unknown>) => allergenService.create(String(v.name), { color: String(v.color), symbol: String(v.symbol) })}
          .edit=${(id: number, v: Record<string, unknown>) => allergenService.update(id, { name: String(v.name), color: String(v.color), symbol: String(v.symbol) })}
          .archive=${(id: number) => allergenService.archive(id)}>
        </entity-table>
    ` },
    { id: 2, title: 'Groupes de portion', content: html`` },
    { id: 3, title: 'Liaisons', content: html`` },
    { id: 4, title: 'Services', content: html`` },
  ]

  override async connectedCallback(): Promise<void> {
    super.connectedCallback();
    this.loading = false;
  }

  override render() {
    if (this.loading) return html`<app-loader></app-loader>`;
    return html`
      <div class="h-full">
        <tabs-container .tabs=${this.tabs}></tabs-container>
      </div>
    `;
  }
}
