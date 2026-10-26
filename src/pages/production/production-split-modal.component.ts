/**
 * Splitting a meal into parts. The share is typed as 0.35, never as a percentage,
 * and the remaining sheet silently takes the complement — so the sum stays 1
 * unless the user later edits a fraction by hand.
 */
import { html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';

@customElement('production-split-modal')
export class ProductionSplitModalComponent extends BaseComponent {
  @property({ type: Boolean }) open = false;
  @property() mealName = '';

  @state() private name = '';
  @state() private fraction = '0.5';
  @state() private ignoreWeight = false;

  override updated(changed: Map<string, unknown>) {
    if (changed.has('open') && this.open) {
      this.name = '';
      this.fraction = '0.5';
      this.ignoreWeight = false;
    }
  }

  private close() {
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }));
  }

  private save() {
    const value = this.ignoreWeight ? 0 : Math.min(1, Math.max(0, Number(this.fraction.replace(',', '.'))));
    if (!this.ignoreWeight && Number.isNaN(value)) return;
    const label = this.name.trim() || 'Nouvelle fiche';
    this.dispatchEvent(new CustomEvent('split-save', {
      bubbles: true, composed: true,
      detail: { name: label, fraction: value, ignoreWeight: this.ignoreWeight },
    }));
    this.close();
  }

  private get remainder(): number {
    const taken = this.ignoreWeight ? 0 : Math.min(1, Math.max(0, Number(this.fraction.replace(',', '.')) || 0));
    return Math.round((1 - taken) * 1000) / 1000;
  }

  override render() {
    if (!this.open) return html``;
    const base = 'w-full px-3 py-2 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-lime-300';

    return html`
      <div class="fixed inset-0 z-50 flex items-center justify-center">
        <div class="absolute inset-0 bg-black/40" @click=${() => this.close()}></div>

        <div class="relative bg-white rounded-2xl shadow-xl w-full max-w-md mx-4 p-6 space-y-4">
          <h3 class="text-lg font-semibold">Diviser « ${this.mealName} »</h3>
          <p class="text-sm text-gray-500 -mt-2">
            La fiche existante gardera automatiquement le complément, soit
            <span class="tabular-nums font-medium text-gray-800">${this.remainder.toFixed(3)}</span>.
          </p>

          <label class="block">
            <span class="text-sm text-gray-600">Nom de la nouvelle fiche</span>
            <input type="text" .value=${this.name} placeholder="Sauce, Poulet, Garniture…"
                   @input=${(e: Event) => (this.name = (e.target as HTMLInputElement).value)}
                   class="${base} mt-1" />
          </label>

          <label class="block">
            <span class="text-sm text-gray-600">Part du plat (0 à 1)</span>
            <input type="number" min="0" max="1" step="0.05" .value=${this.fraction}
                   ?disabled=${this.ignoreWeight}
                   @input=${(e: Event) => (this.fraction = (e.target as HTMLInputElement).value)}
                   class="${base} mt-1 disabled:bg-gray-50 disabled:text-gray-400" />
          </label>

          <label class="flex items-center justify-between cursor-pointer">
            <span class="text-sm text-gray-600">Ne compte pas en poids</span>
            <input type="checkbox" .checked=${this.ignoreWeight}
                   @change=${(e: Event) => (this.ignoreWeight = (e.target as HTMLInputElement).checked)}
                   class="rounded border-gray-300 cursor-pointer" />
          </label>
          <p class="text-xs text-gray-400 -mt-2">
            Pour un topping ou un accompagnement négligeable : la fiche reste visible mais ne pèse rien.
          </p>

          <div class="flex justify-end gap-2 pt-2">
            <button @click=${() => this.close()}
                    class="px-4 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-100 cursor-pointer">Annuler</button>
            <button @click=${() => this.save()}
                    class="px-4 py-2 text-sm rounded-lg bg-slate-900 text-white hover:bg-slate-700 cursor-pointer">Créer</button>
          </div>
        </div>
      </div>`;
  }
}
