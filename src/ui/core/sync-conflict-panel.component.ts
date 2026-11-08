import { html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { BaseComponent } from "../../core/base.component";
import {
  syncService,
  type ConflictStrategy,
  type SyncConflict,
} from "../../services/sync.service";

const TABLE_LABELS: Record<string, string> = {
  meal_type: "Type de plat",
  meal: "Plat",
  allergen: "Allergène",
  serving: "Service",
  weight_group: "Groupe de portion",
  site_chain: "Liaison",
  container: "Contenant",
  rotation: "Règle de rotation",
};
const FIELD_LABELS: Record<string, string> = {
  name: "Nom",
  color: "Couleur",
  position: "Ordre",
  meal_type_id: "Type de plat",
  delivery_height: "Hauteur de livraison",
  family: "Famille",
  is_alternative_offered: "Alternative proposée",
  symbol: "Symbole",
  valid_days: "Jours de service",
  serving_id: "Service",
  multiplier: "Multiplicateur",
  corresponding_fridge: "Réfrigérateur correspondant",
  group: "Groupe",
  delivery: "Livraison",
  place: "Lieu",
  chain_id: "Liaison",
  weight_group_id: "Groupe de portion",
  max_size: "Taille maximale",
  size: "Taille",
  height: "Hauteur",
  formula: "Formule",
  picture: "Image",
  anchor_date: "Date de référence",
  frequency: "Fréquence",
  active: "Active",
  archived_at: "Archivée le",
};

@customElement("sync-conflict-panel")
export class SyncConflictPanel extends BaseComponent {
  @property({ type: Boolean }) open = false;
  @state() private conflicts: SyncConflict[] = [];
  @state() private error = "";
  @state() private loading = true;

  override async connectedCallback(): Promise<void> {
    super.connectedCallback();
    await this.load();
  }

  private async load(): Promise<void> {
    this.loading = true;
    try {
      this.conflicts = await syncService.getConflicts();
      this.error = "";
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.loading = false;
    }
  }

  private async resolve(
    conflict: SyncConflict,
    strategy: ConflictStrategy,
  ): Promise<void> {
    try {
      await syncService.resolveConflict(conflict, strategy);
      this.conflicts = this.conflicts.filter(item =>
        item.table_name !== conflict.table_name
        || item.local_id !== conflict.local_id
        || item.remote_id !== conflict.remote_id);
      this.dispatchEvent(new CustomEvent("conflicts-updated", { bubbles: true, composed: true }));
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private details(raw: string): [string, string][] {
    try {
      const value: unknown = JSON.parse(raw);
      if (value == null || typeof value !== "object" || Array.isArray(value)) return [];
      return Object.entries(value).map(([field, detail]) => [
        FIELD_LABELS[field] ?? field,
        detail == null ? "—" : String(detail),
      ]);
    } catch {
      return [];
    }
  }

  private close(): void {
    this.dispatchEvent(new CustomEvent("close", { bubbles: true, composed: true }));
  }

  override render() {
    if (!this.open) return html``;
    return html`
      <section class="fixed bottom-20 right-5 z-40 flex max-h-[70vh] w-[min(26rem,calc(100vw-2rem))]
                      flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl">
        <header class="flex items-center justify-between border-b border-gray-200 p-4">
          <div>
            <h2 class="font-semibold text-gray-900">Doublons à examiner</h2>
            <p class="text-xs text-gray-500">${this.conflicts.length} conflit(s) détecté(s)</p>
          </div>
          <button @click=${this.close} aria-label="Fermer"
                  class="rounded p-1 text-gray-500 hover:bg-gray-100 cursor-pointer">
            <i con="x"></i>
          </button>
        </header>
        <div class="overflow-y-auto p-4">
          ${this.loading ? html`<p class="text-sm text-gray-500">Chargement…</p>` : nothing}
          ${this.error ? html`<p class="text-sm text-red-700">${this.error}</p>` : nothing}
          ${!this.loading && !this.error && this.conflicts.length === 0
            ? html`<p class="text-sm text-gray-500">Aucun doublon à examiner.</p>`
            : nothing}
          <ul class="space-y-3">
            ${this.conflicts.map(conflict => html`
              <li class="rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p class="text-xs font-medium text-amber-900">
                  ${TABLE_LABELS[conflict.table_name] ?? conflict.table_name}
                </p>
                <details class="mt-2">
                  <summary class="cursor-pointer text-sm text-gray-900">
                    Première fiche : ${conflict.local_name}
                  </summary>
                  <dl class="mt-2 space-y-1 text-xs">
                    ${this.details(conflict.local_details).map(([field, value]) => html`
                      <div class="grid grid-cols-2 gap-2">
                        <dt class="text-gray-500">${field}</dt><dd class="break-words">${value}</dd>
                      </div>`)}
                  </dl>
                </details>
                <details class="mt-1">
                  <summary class="cursor-pointer text-sm text-gray-700">
                    Seconde fiche : ${conflict.remote_name}
                  </summary>
                  <dl class="mt-2 space-y-1 text-xs">
                    ${this.details(conflict.remote_details).map(([field, value]) => html`
                      <div class="grid grid-cols-2 gap-2">
                        <dt class="text-gray-500">${field}</dt><dd class="break-words">${value}</dd>
                      </div>`)}
                  </dl>
                </details>
                <p class="mt-2 text-xs text-gray-600">
                  La fusion conserve les champs de la fiche choisie et rattache ses éléments associés.
                  « Conserver les deux » ne supprime aucune fiche.
                </p>
                <div class="mt-3 flex flex-wrap gap-2">
                  <button @click=${() => this.resolve(conflict, "keep_first")}
                          class="rounded border border-gray-300 bg-white px-2.5 py-1.5
                                 text-xs text-gray-700 hover:bg-gray-50 cursor-pointer">
                    Fusionner vers la première
                  </button>
                  <button @click=${() => this.resolve(conflict, "keep_second")}
                          class="rounded border border-gray-300 bg-white px-2.5 py-1.5
                                 text-xs text-gray-700 hover:bg-gray-50 cursor-pointer">
                    Fusionner vers la seconde
                  </button>
                  <button @click=${() => this.resolve(conflict, "keep_both")}
                          class="rounded border border-gray-300 bg-white px-2.5 py-1.5
                                 text-xs text-gray-700 hover:bg-gray-50 cursor-pointer">
                    Conserver les deux
                  </button>
                </div>
              </li>`)}
          </ul>
        </div>
      </section>`;
  }
}
