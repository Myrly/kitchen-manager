import { html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';

@customElement('quantity-modal')
export class QuantityModalComponent extends BaseComponent {
  @property({ type: Boolean }) open = false;
  @property({ type: Number }) value = 0;
  @property({ type: String }) unit = 'weight';
  @state() private draftUnit = 'weight';

  @state() private draft = 0;

  override updated(changed: Map<string, unknown>) {
    if (changed.has('open') && this.open) { this.draft = this.value; this.draftUnit = this.unit; }
  }

  private save() {
    this.dispatchEvent(new CustomEvent('save', {
      bubbles: true, composed: true, detail: { value: this.draft, unit: this.draftUnit },
    }));
  }

  override render() {
    if (!this.open) return html``;
    return html`
      <div class="fixed inset-0 z-50 flex items-center justify-center">
        <div class="absolute inset-0 bg-black/40" @click=${() => this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))}></div>
        <div class="relative bg-white rounded-2xl shadow-xl w-72 p-5 space-y-3">
          <h3 class="text-sm font-semibold text-gray-800">
            Quantité par personne
          </h3>
          <select .value=${this.draftUnit}
                  @change=${(e: Event) => (this.draftUnit = (e.target as HTMLSelectElement).value)}
                  class="w-full px-3 py-2 text-sm rounded-lg border border-gray-200">
            <option value="weight">Poids (g)</option>
            <option value="count">Pièces</option>
          </select>
          <input type="number" min="0" step="1" .value=${String(this.draft)}
                 @input=${(e: Event) => (this.draft = Number((e.target as HTMLInputElement).value))}
                 @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') this.save(); }}
                 class="w-full px-3 py-2 text-sm rounded-lg border border-gray-200" autofocus />
          <div class="flex justify-end gap-2">
            <button @click=${() => this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))}
                    class="px-3 py-1.5 text-sm rounded-lg text-gray-600 hover:bg-gray-100 cursor-pointer">Annuler</button>
            <button @click=${() => this.save()}
                    class="px-3 py-1.5 text-sm rounded-lg bg-slate-900 text-white cursor-pointer">OK</button>
          </div>
        </div>
      </div>`;
  }
}
