import { html } from "lit";
import { customElement } from "lit/decorators.js";
import { BaseComponent } from "../core/base.component";
import { Tab } from '../ui/core/tabs.component';
import { allergenService } from "../services/config/allergen.service";
import { mealTypeService } from "../services/config/meal-type.service";

import '../ui/core/tabs.component'
import '../ui/core/table.component'
import '../ui/core/toggle.component'
import { siteService } from "../services/config/site.service";
import { servingService } from "../services/config/serving.service";
import { containerService } from "../services/config/container.service";
import { culinaryGroupService } from "../services/config/culinary-group.service";

@customElement('page-config')
export class ConfigComponent extends BaseComponent {
  private tabs: Tab[] = [
    {
      title: 'Types de plat',
      content: html`
        <entity-table
          type="meal_type"
          title="type de plat"
          .list=${() => mealTypeService.list()}
          .create=${(v: Record<string, unknown>) => mealTypeService.create(String(v.name), v.color ? String(v.color) : undefined)}
          .edit=${(id: number, v: Record<string, unknown>) => mealTypeService.update(id, { name: String(v.name), color: v.color ? String(v.color) : undefined })}
          .move=${(id: number, dir: -1 | 1) => mealTypeService.move(id, dir)}
          .archive=${(id: number) => mealTypeService.archive(id)}>
        </entity-table>`,
    },
    {
      title: 'Catégories culinaires',
      content: html`
        <entity-table
          type="culinary_group"
          title="catégorie culinaire"
          .list=${() => culinaryGroupService.list()}
          .create=${(v: Record<string, unknown>) => culinaryGroupService.create(String(v.name))}
          .edit=${(id: number, v: Record<string, unknown>) => culinaryGroupService.update(id, String(v.name))}
          .move=${(id: number, dir: -1 | 1) => culinaryGroupService.move(id, dir)}
          .archive=${(id: number) => culinaryGroupService.archive(id)}>
        </entity-table>`,
    },
    {
      title: 'Allergènes',
      content: html`
        <entity-table
          type="allergen"
          title="allergène"
          .list=${() => allergenService.list()}
          .create=${(v: Record<string, unknown>) => allergenService.create(String(v.name), {
            color: v.color ? String(v.color) : undefined,
            symbol: v.symbol ? String(v.symbol) : undefined,
            alternative: Boolean(v.is_alternative_offered),
          })}
          .edit=${(id: number, v: Record<string, unknown>) => allergenService.update(id, {
            name: String(v.name),
            color: v.color ? String(v.color) : undefined,
            symbol: v.symbol ? String(v.symbol) : undefined,
            alternative: Boolean(v.is_alternative_offered),
          })}
          .archive=${(id: number) => allergenService.archive(id)}>
        </entity-table>`,
    },
    {
      title: 'Liaisons',
      content: html`
        <entity-table
          type="site_chain"
          title="liaison"
          .list=${() => siteService.listChains()}
          .create=${(v: Record<string, unknown>) => siteService.createChain(
            String(v.name),
            v.color ? String(v.color) : undefined,
            v.corresponding_fridge ? String(v.corresponding_fridge) : undefined,
          )}
          .edit=${(id: number, v: Record<string, unknown>) => siteService.updateChain(id, {
            name: String(v.name),
            color: v.color ? String(v.color) : undefined,
            corresponding_fridge: v.corresponding_fridge ? String(v.corresponding_fridge) : undefined,
          })}
          .move=${(id: number, dir: -1 | 1) => siteService.moveChain(id, dir)}
          .archive=${(id: number) => siteService.archiveChain(id)}>
        </entity-table>`,
    },
    {
      title: 'Groupes de portion',
      content: html`
        <entity-table
          type="weight_group"
          title="groupe de portion"
          .list=${() => siteService.listWeightGroups()}
          .create=${(v: Record<string, unknown>) => siteService.createWeightGroup(
            String(v.name),
            Number(v.multiplier),
          )}
          .edit=${(id: number, v: Record<string, unknown>) => siteService.updateWeightGroup(id, {
            name: String(v.name),
            multiplier: v.multiplier != null && String(v.multiplier) !== '' ? Number(v.multiplier) : undefined,
          })}
          .archive=${(id: number) => siteService.archiveWeightGroup(id)}>
        </entity-table>`,
    },
    {
      title: 'Services',
      content: html`
        <entity-table
          type="serving"
          title="service"
          .list=${() => servingService.list()}
            .create=${(v: Record<string, unknown>) => servingService.create(
              String(v.name),
              v.current_price != null && String(v.current_price) !== '' ? Number(v.current_price) : undefined,
              (v.valid_days as string[]) ?? undefined,
            )}
            .edit=${(id: number, v: Record<string, unknown>) => servingService.update(id, {
              name: String(v.name),
              price: v.current_price != null && String(v.current_price) !== '' ? Number(v.current_price) : undefined,
              valid_days: (v.valid_days as string[]) ?? undefined,
          })}
          .move=${(id: number, dir: -1 | 1) => servingService.move(id, dir)}
          .archive=${(id: number) => servingService.archive(id)}>
        </entity-table>`,
    },
    {
      title: 'Sites',
      content: html`
        <entity-table
          type="site"
          title="site"
          .list=${() => siteService.list()}
          .groupBy=${{
            key: 'chain_id',
            label: 'Liaison',
            labelKey: 'chain_name',
            colorKey: 'chain_color',
          }}
          .create=${(v: Record<string, unknown>) => siteService.create({
            group: v.group ? String(v.group) : undefined,
            delivery: v.delivery ? String(v.delivery) : undefined,
            place: v.place ? String(v.place) : undefined,
            chainId: Number(v.chain_id),
            weightGroupId: Number(v.weight_group_id),
            maxSize: (v.max_size as '1/1' | '1/2' | '1/3') ?? '1/1',
          })}
          .edit=${(id: number, v: Record<string, unknown>) => siteService.update(id, {
            group: v.group ? String(v.group) : undefined,
            delivery: v.delivery ? String(v.delivery) : undefined,
            place: v.place ? String(v.place) : undefined,
            chain_id: Number(v.chain_id),
            weight_group_id: Number(v.weight_group_id),
            max_size: v.max_size as '1/1' | '1/2' | '1/3',
          })}
          .move=${(id: number, dir: -1 | 1) => siteService.move(id, dir)}
          .archive=${(id: number) => siteService.archive(id)}>
        </entity-table>`,
    },
    {
      title: 'Contenants',
      content: html`
        <entity-table
          type="container"
          title="contenant"
          .list=${() => containerService.list()}
          .create=${(v: Record<string, unknown>) => containerService.create({
            name: String(v.name),
            size: String(v.size),
            height: Number(v.height),
            formula: v.formula != null && String(v.formula) !== '' ? Number(v.formula) : undefined,
          })}
          .edit=${(id: number, v: Record<string, unknown>) => containerService.update(id, {
            name: String(v.name),
            size: String(v.size),
            height: Number(v.height),
            formula: v.formula != null && String(v.formula) !== '' ? Number(v.formula) : undefined,
          })}
          .archive=${(id: number) => containerService.archive(id)}>
        </entity-table>`,
    },
  ];

  override render() {
    return html`
      <div class="h-full min-h-0">
        <tabs-container .tabs=${this.tabs}></tabs-container>
      </div>
    `;
  }
}
