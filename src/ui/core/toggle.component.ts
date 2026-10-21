import { html } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';

@customElement('ui-toggle')
export class UiToggleComponent extends BaseComponent {
  @property({ type: Boolean }) checked = false;

  private toggle() {
    this.checked = !this.checked;
    this.dispatchEvent(new CustomEvent('change', {
      bubbles: true, composed: true, detail: { checked: this.checked },
    }));
  }

  override render() {
    return html`
      <button type="button" @click=${() => this.toggle()} role="switch" aria-checked=${this.checked}
              class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer
                     ${this.checked ? 'bg-slate-900' : 'bg-gray-300'}">
        <span class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform
                     ${this.checked ? 'translate-x-6' : 'translate-x-1'}"></span>
      </button>
    `;
  }
}
