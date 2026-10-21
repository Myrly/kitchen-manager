import { html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { rotationService, type RotationRule } from '../../services/rotation.service';
import './rotation-rule-modal.component';

@customElement('rotation-rules')
export class RotationRulesComponent extends BaseComponent {
  /** bump to re-read after the meals table changed a family */
  @property({ type: Number }) reloadToken = 0;

  @state() private rules: RotationRule[] = [];
  @state() private loading = true;
  @state() private creating = false;
  @state() private confirmDelete: RotationRule | null = null;

  override async connectedCallback() { super.connectedCallback(); await this.load(); }
  override updated(changed: Map<string, unknown>) {
    if (changed.has('reloadToken') && this.reloadToken) void this.load();
  }

  private async load() {
    this.loading = true;
    this.rules = await rotationService.listRules();
    this.loading = false;
  }

  private async toggle(rule: RotationRule) {
    await rotationService.setActive(rule.id, !rule.active);
    await this.load();
  }

  private async archive() {
    if (!this.confirmDelete) return;
    await rotationService.archiveRule(this.confirmDelete.id);
    this.confirmDelete = null;
    await this.load();
  }

  private freq(f: number) {
    if (f % 7 === 0) { const w = f / 7; return w === 1 ? 'chaque semaine' : `toutes les ${w} semaines`; }
    return f === 1 ? 'chaque jour' : `tous les ${f} jours`;
  }

  private fmt(iso: string) {
    return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(new Date(iso + 'T00:00:00Z'));
  }

  override render() {
    return html`
      <section class="space-y-3">
        <div class="flex items-center gap-3">
          <h2 class="text-sm font-semibold text-gray-800">Règles de rotation</h2>
          <span class="text-xs text-gray-400">les plats proposés sur la page Menus</span>
          <button @click=${() => (this.creating = true)}
                  class="ml-auto px-3 py-1.5 text-sm rounded-lg bg-slate-900 text-white hover:bg-slate-700 cursor-pointer">
            + Nouvelle règle
          </button>
        </div>

        ${this.loading
          ? html`<p class="text-sm text-gray-400">Chargement…</p>`
          : this.rules.length === 0
            ? html`<p class="text-sm text-gray-400 rounded-xl border border-dashed border-gray-300 p-4">
                 Aucune règle. Créez-en une pour qu'un plat (ou une famille de plats)
                 revienne automatiquement.
               </p>`
            : html`
              <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                ${this.rules.map(r => html`
                  <div class="bg-white rounded-xl border border-gray-200 p-3 space-y-1.5 ${r.active ? '' : 'opacity-60'}">
                    <div class="flex items-center gap-2">
                      <span class="text-sm font-semibold text-gray-900 truncate">${r.name}</span>
                      ${r.family ? html`<span class="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 shrink-0">famille</span>` : nothing}
                      <button @click=${() => this.toggle(r)} title=${r.active ? 'Suspendre' : 'Réactiver'}
                              class="ml-auto shrink-0 cursor-pointer ${r.active ? 'text-green-600' : 'text-gray-300'}">
                        <i con=${r.active ? 'toggle-right' : 'toggle-left'} class="w-5 h-5"></i>
                      </button>
                      <button @click=${() => (this.confirmDelete = r)} title="Supprimer"
                              class="text-gray-300 hover:text-red-600 cursor-pointer shrink-0">
                        <i con="archive" class="w-4 h-4"></i>
                      </button>
                    </div>

                    <div class="text-xs text-gray-500">${this.freq(r.frequency)}</div>
                    <div class="text-xs text-gray-500">
                      ${r.candidates} plat${r.candidates > 1 ? 's' : ''} ·
                      ${r.last_used ? `dernier ${this.fmt(r.last_used)}` : 'jamais placé'} ·
                      <span class="text-gray-800">prochain ${this.fmt(r.next_due)}</span>
                    </div>
                    ${r.candidates === 0 ? html`
                      <div class="text-[11px] text-amber-700">Aucun plat actif dans cette famille.</div>` : nothing}
                  </div>`)}
              </div>`}

        <rotation-rule-modal .open=${this.creating}
                             @close=${() => (this.creating = false)}
                             @rule-saved=${() => this.load()}></rotation-rule-modal>

        ${this.confirmDelete ? html`
          <div class="fixed inset-0 z-50 flex items-center justify-center">
            <div class="absolute inset-0 bg-black/40" @click=${() => (this.confirmDelete = null)}></div>
            <div class="relative bg-white rounded-2xl shadow-xl w-full max-w-sm mx-4 p-6 space-y-3">
              <h3 class="text-lg font-semibold">Archiver « ${this.confirmDelete.name} » ?</h3>
              <p class="text-sm text-gray-600">
                Les menus déjà composés ne changent pas. Seules les propositions
                futures disparaissent.
              </p>
              <div class="flex justify-end gap-2">
                <button @click=${() => (this.confirmDelete = null)}
                        class="px-4 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-100 cursor-pointer">Annuler</button>
                <button @click=${() => this.archive()}
                        class="px-4 py-2 text-sm rounded-lg bg-red-600 text-white hover:bg-red-700 cursor-pointer">Archiver</button>
              </div>
            </div>
          </div>` : nothing}
      </section>`;
  }
}
