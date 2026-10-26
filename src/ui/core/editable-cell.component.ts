/**
 * One inline editor for the whole app: shows a value, becomes an input on
 * double-click, commits on Enter/blur, cancels on Escape.
 * Used for headcounts, fractions, max weights and sheet names.
 */
import { html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';

@customElement('editable-cell')
export class EditableCellComponent extends BaseComponent {
  @property() value = '';
  /** text | number — number commits a parsed float and rejects NaN. */
  @property() kind: 'text' | 'number' = 'text';
  @property({ type: Number }) step = 1;
  @property({ type: Number }) min: number | undefined;
  @property({ type: Number }) max: number | undefined;
  @property() placeholder = '—';
  /** Extra classes for the display span (alignment, colour). */
  @property() displayClass = '';
  @property({ type: Boolean, attribute: 'allow-empty' }) allowEmpty = false;

  @state() private editing = false;
  @state() private draft = '';

  private start() {
    this.draft = String(this.value ?? '');
    this.editing = true;
  }

  private commit() {
    this.editing = false;
    const raw = this.draft.trim();
    if (raw === '') {
      if (this.allowEmpty) {
        this.dispatchEvent(new CustomEvent('edit-commit', { detail: { value: '' }, bubbles: true, composed: true }));
      }
      return;
    }
    if (this.kind === 'number') {
      const n = Number(raw.replace(',', '.'));
      if (Number.isNaN(n)) return;
      const clamped = Math.min(this.max ?? Infinity, Math.max(this.min ?? -Infinity, n));
      if (clamped === Number(this.value)) return;
      this.dispatchEvent(new CustomEvent('edit-commit', { detail: { value: clamped }, bubbles: true, composed: true }));
      return;
    }
    if (raw === String(this.value)) return;
    this.dispatchEvent(new CustomEvent('edit-commit', { detail: { value: raw }, bubbles: true, composed: true }));
  }

  private onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
    if (e.key === 'Escape') { this.editing = false; this.requestUpdate(); }
  }

  override render() {
    if (this.editing) {
      return html`
        <input type=${this.kind === 'number' ? 'number' : 'text'}
               step=${this.step}
               .value=${this.draft}
               @input=${(e: Event) => (this.draft = (e.target as HTMLInputElement).value)}
               @keydown=${(e: KeyboardEvent) => this.onKeyDown(e)}
               @blur=${() => this.commit()}
               class="w-full px-1.5 py-0.5 text-sm rounded border border-lime-400 focus:outline-none focus:ring-2 focus:ring-lime-300" />`;
    }
    const empty = this.value === '' || this.value == null;
    return html`
      <span @dblclick=${() => this.start()}
            title="Double-cliquer pour modifier"
            class="${this.displayClass} ${empty ? 'text-gray-300' : ''} cursor-pointer select-none hover:bg-lime-50 rounded px-1 -mx-1 transition-colors">
        ${empty ? this.placeholder : this.value}
      </span>`;
  }
}