import { html } from "lit";
import { state, customElement } from "lit/decorators.js";
import { BaseComponent } from "../core/base.component";
import { Tab } from '../ui/core/tabs.component';
import { allergenService } from "../services/config/allergen.service";
import { mealTypeService } from "../services/config/meal-type.service";

import '../ui/core/loader.component'
import '../ui/core/tabs.component'
import '../ui/core/table.component'
import '../ui/core/toggle.component'
import { siteService } from "../services/config/site.service";
import { servingService } from "../services/config/serving.service";
import { containerService } from "../services/config/container.service";
import { settingsService } from "../services/settings.service";

@customElement('page-config')
export class ConfigComponent extends BaseComponent {
  @state() private loading: boolean = true;
  @state() private syncPassphrase = '';
  @state() private syncSaveMessage = '';

  private tabs: Tab[] = [
    {
      title: 'Réseau',
      content: html`
        <section class="max-w-2xl rounded-xl border border-gray-200 bg-white p-6">
          <h2 class="text-lg font-semibold text-gray-900">Synchronisation entre ordinateurs</h2>
          <p class="mt-2 text-sm text-gray-600">
            Les ordinateurs utilisant la même phrase secrète synchronisent leurs données
            lorsqu’ils sont connectés au même réseau.
          </p>
          <label class="mt-5 block text-sm font-medium text-gray-700" for="sync-passphrase">
            Phrase secrète de la cuisine
          </label>
          <input
            id="sync-passphrase"
            type="password"
            autocomplete="new-password"
            .value=${this.syncPassphrase}
            @input=${(event: Event) => {
              this.syncPassphrase = (event.target as HTMLInputElement).value;
              this.syncSaveMessage = '';
            }}
            class="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
          <p class="mt-2 text-xs text-gray-500">
            La phrase doit être identique sur chaque ordinateur. Elle sert à éviter de
            mélanger les données de cuisines différentes.
          </p>
          <div class="mt-4 flex items-center gap-3">
            <button
              @click=${() => this.saveSyncPassphrase()}
              class="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white cursor-pointer">
              Enregistrer
            </button>
            <span class="text-sm text-gray-600">${this.syncSaveMessage}</span>
          </div>
        </section>`,
    },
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
            capacity: v.capacity != null && String(v.capacity) !== '' ? Number(v.capacity) : undefined,
            formula: v.formula != null && String(v.formula) !== '' ? Number(v.formula) : undefined,
          })}
          .edit=${(id: number, v: Record<string, unknown>) => containerService.update(id, {
            name: String(v.name),
            size: String(v.size),
            height: Number(v.height),
            capacity: v.capacity != null && String(v.capacity) !== '' ? Number(v.capacity) : undefined,
            formula: v.formula != null && String(v.formula) !== '' ? Number(v.formula) : undefined,
          })}
          .archive=${(id: number) => containerService.archive(id)}>
        </entity-table>`,
    },
  ];

  override async connectedCallback(): Promise<void> {
    super.connectedCallback();
    this.syncPassphrase = await settingsService.getSyncPassphrase();
    this.loading = false;
  }

  private async saveSyncPassphrase(): Promise<void> {
    try {
      await settingsService.setSyncPassphrase(this.syncPassphrase);
      this.syncSaveMessage = 'Phrase secrète enregistrée.';
    } catch (error) {
      console.error('Unable to save the synchronization passphrase:', error);
      this.syncSaveMessage = 'Impossible d’enregistrer la phrase secrète.';
    }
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
