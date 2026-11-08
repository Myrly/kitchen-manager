import { html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { open, save } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { BaseComponent } from "../core/base.component";
import { settingsService } from "../services/settings.service";
import { syncService, type SyncConflict, type SyncStatus } from "../services/sync.service";
import type { Tab } from "../ui/core/tabs.component";
import "./../ui/core/tabs.component";
import "./../ui/core/sync-conflict-panel.component";

@customElement("page-settings")
export class SettingsComponent extends BaseComponent {
  @state() private passphrase = "";
  @state() private draftPassphrase = "";
  @state() private typedPassphrase = "";
  @state() private syncInterval = 5;
  @state() private lastSync: string | null = null;
  @state() private syncStatus: SyncStatus = {
    status: "idle",
    message: "Synchronisation non démarrée.",
  };
  @state() private conflictCount = 0;
  @state() private showRemovalConfirmation = false;
  @state() private showConflicts = false;
  @state() private saving = false;
  @state() private loading = true;
  @state() private message = "";
  @state() private error = "";
  @state() private importPath: string | null = null;
  @state() private schoolYear = new Date().getFullYear();
  @state() private schoolYearStartWeek = 36;
  private unsubscribe: (() => void) | null = null;

  override connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = syncService.subscribe(status => {
      this.syncStatus = status;
      if (status.status === "synced") {
        void this.refreshSyncDetails().catch(error => {
          this.error = this.errorMessage(error);
        });
      }
    });
    void this.initialize();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private async initialize(): Promise<void> {
    try {
      [this.passphrase, this.syncInterval, this.lastSync] = await Promise.all([
        settingsService.getSyncPassphrase(),
        settingsService.getSyncIntervalMinutes(),
        syncService.getLastSync(),
      ]);
      await this.refreshConflictCount();
      this.schoolYearStartWeek = await settingsService.getSchoolWeek1(this.schoolYear);
      await syncService.start();
    } catch (error) {
      this.error = this.errorMessage(error);
    } finally {
      this.loading = false;
    }
  }

  private async refreshSyncDetails(): Promise<void> {
    this.lastSync = await syncService.getLastSync();
    await this.refreshConflictCount();
  }

  private async refreshConflictCount(): Promise<void> {
    const conflicts: SyncConflict[] = await syncService.getConflicts();
    this.conflictCount = conflicts.length;
  }

  private async conflictsUpdated(): Promise<void> {
    try {
      await this.refreshConflictCount();
    } catch (error) {
      this.error = this.errorMessage(error);
    }
  }

  private async savePassphrase(): Promise<void> {
    if (!this.draftPassphrase.trim() || this.saving) return;
    this.saving = true;
    this.error = "";
    try {
      await settingsService.setSyncPassphrase(this.draftPassphrase);
      this.passphrase = this.draftPassphrase.trim();
      this.draftPassphrase = "";
      this.message = "Phrase de la cuisine enregistrée.";
      await syncService.syncNow();
    } catch (error) {
      this.error = this.errorMessage(error);
    } finally {
      this.saving = false;
    }
  }

  private async saveFrequency(): Promise<void> {
    this.error = "";
    try {
      await syncService.setFrequency(this.syncInterval);
      this.message = "Fréquence de synchronisation enregistrée.";
    } catch (error) {
      this.error = this.errorMessage(error);
    }
  }

  private async changeSchoolYear(year: number): Promise<void> {
    if (!Number.isInteger(year) || year < 1 || year > 9999) return;
    this.schoolYear = year;
    this.schoolYearStartWeek = await settingsService.getSchoolWeek1(year);
  }

  private async saveSchoolYearStart(): Promise<void> {
    this.error = "";
    try {
      await settingsService.setSchoolWeek1(this.schoolYear, this.schoolYearStartWeek);
      this.message = `Début de l’année scolaire ${this.schoolYear} enregistré.`;
    } catch (error) {
      this.error = this.errorMessage(error);
    }
  }

  private async exportDatabase(): Promise<void> {
    this.error = "";
    try {
      const destination = await save({
        title: "Exporter la base de données",
        defaultPath: "cuisine-du-parc-backup.db",
        filters: [{ name: "Base de données SQLite", extensions: ["db"] }],
      });
      if (!destination) return;
      await invoke("sync_export_database", { destination });
      this.message = "La sauvegarde de la base de données a été créée.";
    } catch (error) {
      this.error = this.errorMessage(error);
    }
  }

  private async chooseDatabaseImport(): Promise<void> {
    this.error = "";
    try {
      const path = await open({
        title: "Importer une base de données",
        multiple: false,
        filters: [{ name: "Base de données SQLite", extensions: ["db", "sqlite", "sqlite3"] }],
      });
      if (typeof path === "string") this.importPath = path;
    } catch (error) {
      this.error = this.errorMessage(error);
    }
  }

  private async importDatabase(): Promise<void> {
    if (!this.importPath || this.saving) return;
    if (!window.confirm("Les données actuelles seront remplacées par cette sauvegarde. Continuer ?")) return;
    this.saving = true;
    this.error = "";
    this.message = "";
    try {
      const report = await invoke<{
        imported_tables: string[];
        skipped_tables: string[];
        imported_rows: number;
      }>("sync_import_database", { source: this.importPath });
      this.importPath = null;
      this.message = `${report.imported_rows} lignes importées dans ${report.imported_tables.length} tables. ${report.skipped_tables.length} tables absentes ou incompatibles ont été laissées vides.`;
      await this.refreshSyncDetails();
    } catch (error) {
      this.error = this.errorMessage(error);
    } finally {
      this.saving = false;
    }
  }

  private async removePassphrase(): Promise<void> {
    if (this.typedPassphrase !== this.passphrase || this.saving) return;
    this.saving = true;
    this.error = "";
    this.message = "";
    try {
      const destination = await save({
        title: "Sauvegarder la base avant de recommencer",
        defaultPath: "cuisine-du-parc-backup.db",
        filters: [{ name: "Base de données SQLite", extensions: ["db"] }],
      });
      if (!destination) return;
      await invoke("sync_export_database", { destination });
      await invoke("sync_reset_database");
      await settingsService.resetKitchenSettings();
      this.passphrase = "";
      this.typedPassphrase = "";
      this.showRemovalConfirmation = false;
      this.lastSync = null;
      this.conflictCount = 0;
      this.message = "Sauvegarde créée. La base a été réinitialisée et peut être configurée pour une nouvelle cuisine.";
    } catch (error) {
      this.error = this.errorMessage(error);
    } finally {
      this.saving = false;
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private formatLastSync(): string {
    if (!this.lastSync) return "Aucune synchronisation terminée sur cet ordinateur.";
    return new Intl.DateTimeFormat("fr-FR", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(this.lastSync));
  }

  private renderDatabaseTab() {
    return html`
      <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section class="rounded-xl border border-gray-200 bg-white p-5">
          <h2 class="font-semibold text-gray-900">Phrase de la cuisine</h2>
          <p class="mt-1 text-sm text-gray-600">
            Tous les ordinateurs de la cuisine doivent utiliser la même phrase.
          </p>
          ${this.passphrase
            ? html`
              <p class="mt-4 break-words rounded-lg bg-gray-50 p-3 text-sm text-gray-900">
                ${this.passphrase}
              </p>
              <button @click=${() => (this.showRemovalConfirmation = true)}
                      class="mt-3 rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700
                             hover:bg-red-50 cursor-pointer">
                Retirer la phrase et recommencer
              </button>`
            : html`
              <label class="mt-4 block text-sm font-medium text-gray-700" for="kitchen-passphrase">
                Définir la phrase de la cuisine
              </label>
              <input id="kitchen-passphrase" type="text" autocomplete="off"
                     .value=${this.draftPassphrase}
                     @input=${(event: Event) => {
                       this.draftPassphrase = (event.target as HTMLInputElement).value;
                       this.message = "";
                     }}
                     class="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
              <button @click=${() => this.savePassphrase()}
                      ?disabled=${this.saving || !this.draftPassphrase.trim()}
                      class="mt-3 rounded-lg bg-slate-900 px-3 py-2 text-sm text-white
                             disabled:opacity-50 cursor-pointer">
                Enregistrer la phrase
              </button>`}
        </section>

        <section class="rounded-xl border border-gray-200 bg-white p-5">
          <h2 class="font-semibold text-gray-900">Sauvegarde et importation</h2>
          <p class="mt-1 text-sm text-gray-600">
            Exportez une copie complète de la base de données vers l’emplacement de votre choix.
          </p>
          <button @click=${() => this.exportDatabase()} ?disabled=${this.saving}
                  class="mt-4 rounded-lg border border-gray-300 px-3 py-2 text-sm
                         text-gray-700 hover:bg-gray-50 disabled:opacity-50 cursor-pointer">
            Exporter la base de données
          </button>
          <div class="mt-3 border-t border-gray-100 pt-3">
            <p class="text-sm font-medium text-gray-700">Importer une base de données</p>
            <p class="mt-1 text-xs text-gray-500">
              L’import remplace les données locales. Les tables ou lignes incompatibles sont ignorées.
            </p>
            <button @click=${() => this.chooseDatabaseImport()} ?disabled=${this.saving}
                    class="mt-2 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50 cursor-pointer">
              Choisir un fichier…
            </button>
            ${this.importPath ? html`
              <div class="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p class="break-all text-xs text-amber-900">${this.importPath}</p>
                <p class="mt-1 text-xs text-amber-800">Cette action remplacera les données locales.</p>
                <div class="mt-2 flex gap-2">
                  <button @click=${() => this.importDatabase()} ?disabled=${this.saving}
                          class="rounded-lg bg-red-700 px-3 py-2 text-sm text-white disabled:opacity-50 cursor-pointer">
                    ${this.saving ? "Importation…" : "Remplacer et importer"}
                  </button>
                  <button @click=${() => (this.importPath = null)}
                          class="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-white cursor-pointer">
                    Annuler
                  </button>
                </div>
              </div>` : nothing}
          </div>
        </section>

        <section class="rounded-xl border border-gray-200 bg-white p-5">
          <h2 class="font-semibold text-gray-900">Synchronisation</h2>
          <p class="mt-1 text-sm text-gray-600">${this.syncStatus.message}</p>
          <p class="mt-3 text-xs text-gray-500">Dernière synchronisation : ${this.formatLastSync()}</p>
          <div class="mt-4 flex flex-wrap gap-2">
            <button @click=${() => syncService.syncNow()}
                    ?disabled=${this.syncStatus.status === "syncing"}
                    class="flex items-center gap-2 rounded-lg bg-lime-900 px-3 py-2 text-sm
                           font-medium text-white hover:bg-lime-800 disabled:opacity-50 cursor-pointer">
              <i con="refresh-cw" class=${this.syncStatus.status === "syncing" ? "animate-spin" : ""}></i>
              Synchroniser
            </button>
            <button @click=${() => (this.showConflicts = true)}
                    class="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm
                           text-amber-900 hover:bg-amber-100 cursor-pointer">
              Conflits à examiner (${this.conflictCount})
            </button>
          </div>
        </section>

        <section class="rounded-xl border border-gray-200 bg-white p-5">
          <h2 class="font-semibold text-gray-900">Fréquence de synchronisation</h2>
          <p class="mt-1 text-sm text-gray-600">
            Chaque ordinateur demande une synchronisation à son propre rythme. Le rythme le plus
            rapide s’applique, et toute synchronisation reçue redémarre le délai local.
          </p>
          <label class="mt-4 block text-sm font-medium text-gray-700" for="sync-frequency">
            Intervalle, en minutes
          </label>
          <div class="mt-1 flex items-center gap-2">
            <input id="sync-frequency" type="number" min="1" max="1440" step="1"
                   .value=${String(this.syncInterval)}
                   @input=${(event: Event) => {
                     this.syncInterval = Number((event.target as HTMLInputElement).value);
                     this.message = "";
                   }}
                   class="w-28 rounded-lg border border-gray-300 px-3 py-2 text-sm">
            <button @click=${() => this.saveFrequency()}
                    class="rounded-lg border border-gray-300 px-3 py-2 text-sm
                           text-gray-700 hover:bg-gray-50 cursor-pointer">
              Enregistrer
            </button>
          </div>
        </section>
      </div>
      ${this.message ? html`<p class="mt-3 text-sm text-green-700">${this.message}</p>` : nothing}
      ${this.error ? html`<p class="mt-3 text-sm text-red-700">${this.error}</p>` : nothing}
      <sync-conflict-panel
        .open=${this.showConflicts}
        @close=${() => (this.showConflicts = false)}
        @conflicts-updated=${() => this.conflictsUpdated()}>
      </sync-conflict-panel>
      ${this.showRemovalConfirmation ? html`
        <div class="fixed inset-0 z-50 flex items-center justify-center">
          <div class="absolute inset-0 bg-black/40"
               @click=${() => {
                 this.showRemovalConfirmation = false;
                 this.typedPassphrase = "";
               }}></div>
          <section class="relative mx-4 w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl">
            <h2 class="text-lg font-semibold text-red-700">Réinitialiser la base de la cuisine ?</h2>
            <p class="text-sm text-gray-700">
              Une sauvegarde complète sera créée avant la suppression. La base locale sera ensuite
              vidée et les données de la cuisine devront être recréées ou synchronisées à nouveau.
              Cette action est irréversible sans la sauvegarde.
            </p>
            <label class="block text-sm font-medium text-gray-700" for="confirm-passphrase">
              Saisissez la phrase exacte pour confirmer : <span class="font-semibold">${this.passphrase}</span>
            </label>
            <input id="confirm-passphrase" type="text" autocomplete="off"
                   .value=${this.typedPassphrase}
                   @input=${(event: Event) => (this.typedPassphrase = (event.target as HTMLInputElement).value)}
                   class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
            <div class="flex justify-end gap-2">
              <button @click=${() => {
                this.showRemovalConfirmation = false;
                this.typedPassphrase = "";
              }}
                      class="rounded-lg px-3 py-2 text-sm text-gray-600 hover:bg-gray-100 cursor-pointer">
                Annuler
              </button>
              <button @click=${() => this.removePassphrase()}
                      ?disabled=${this.saving || this.typedPassphrase !== this.passphrase}
                      class="rounded-lg bg-red-600 px-3 py-2 text-sm text-white
                             hover:bg-red-700 disabled:opacity-50 cursor-pointer">
                Sauvegarder et réinitialiser
              </button>
            </div>
          </section>
        </div>` : nothing}
    `;
  }

  private renderSchoolYearTab() {
    return html`
      <section class="max-w-xl rounded-xl border border-gray-200 bg-white p-5">
        <h2 class="font-semibold text-gray-900">Début de l’année scolaire</h2>
        <p class="mt-1 text-sm text-gray-600">
          Configurez la semaine civile correspondant à la semaine scolaire 1 pour chaque année.
        </p>
        <div class="mt-4 flex flex-wrap items-end gap-3">
          <label class="block text-sm font-medium text-gray-700">
            Année
            <input type="number" min="1" max="9999" step="1"
                   .value=${String(this.schoolYear)}
                   @change=${(event: Event) => this.changeSchoolYear(Number((event.target as HTMLInputElement).value))}
                   class="mt-1 block w-32 rounded-lg border border-gray-300 px-3 py-2 text-sm">
          </label>
          <label class="block text-sm font-medium text-gray-700">
            Semaine civile de début
            <select .value=${String(this.schoolYearStartWeek)}
                    @change=${(event: Event) => this.schoolYearStartWeek = Number((event.target as HTMLSelectElement).value)}
                    class="mt-1 block rounded-lg border border-gray-300 px-3 py-2 text-sm">
              ${Array.from({ length: 53 }, (_, index) => index + 1).map(week => html`
                <option value=${week}>Semaine ${week}</option>`)}
            </select>
          </label>
          <button @click=${() => this.saveSchoolYearStart()}
                  class="rounded-lg bg-slate-900 px-3 py-2 text-sm text-white hover:bg-slate-700 cursor-pointer">
            Enregistrer
          </button>
        </div>
      </section>
      ${this.message ? html`<p class="mt-3 text-sm text-green-700">${this.message}</p>` : nothing}
      ${this.error ? html`<p class="mt-3 text-sm text-red-700">${this.error}</p>` : nothing}
    `;
  }

  override render() {
    if (this.loading) {
      return html`<p class="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-500">
        Chargement des paramètres…
      </p>`;
    }
    const tabs: Tab[] = [
      { title: "Base de données", content: this.renderDatabaseTab() },
      { title: "Année scolaire", content: this.renderSchoolYearTab() },
    ];
    return html`<tabs-container class="block h-full min-h-0" .tabs=${tabs}></tabs-container>`;
  }
}
