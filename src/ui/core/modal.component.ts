import { html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component'
import { FIELD_SCHEMAS, type FieldConfig } from '../../types/field-schemas';

export type ModalMode = 'create' | 'edit';

@customElement('entity-modal')
export class EntityModalComponent extends BaseComponent {
  /** which schema to render */
  @property({ type: String }) type = '';
  /** display schema for the modal title */
  @property({ type: String }) title = '';
  /** 'edit' when a record is present */
  @property({ type: String }) mode: ModalMode = 'create';
  /** the record being edited (edit mode) */
  @property({ type: Object }) record: Record<string, unknown> | null = null;
  /** open/close */
  @property({ type: Boolean }) open = false;

  @state() private values: Record<string, unknown> = {};
  @state() private optionCache: Record<string, { value: string | number; label: string }[]> = {};
  @state() private creatingOptionFor: string | null = null;
  @state() private optionName = '';
  @state() private optionError = '';

  private get fields(): FieldConfig[] {
    return (FIELD_SCHEMAS[this.type] ?? []).filter(f => !f.hideInForm);
  }

  // Prefill / reset when opened or record changes
  override updated(changed: Map<string, unknown>) {
    if (changed.has('open') && this.open) {
      this.values = this.record ? { ...this.record } : {};
      this.creatingOptionFor = null;
      this.optionName = '';
      this.optionError = '';
      this.loadOptions();
    }
  }

  private async loadOptions() {
    for (const f of this.fields) {
      if ((f.kind === 'select' || f.kind === 'multiselect') && f.options && !this.optionCache[f.key]) {
        this.optionCache[f.key] = await f.options();
        this.requestUpdate();
      }
    }
  }

  private set(key: string, value: unknown) {
    this.values = { ...this.values, [key]: value };
  }

  private async createOption(field: FieldConfig): Promise<void> {
    const name = this.optionName.trim();
    if (!field.createOption || !name) return;
    this.optionError = '';
    try {
      const option = await field.createOption(name);
      this.optionCache = {
        ...this.optionCache,
        [field.key]: [...(this.optionCache[field.key] ?? []), option],
      };
      this.set(field.key, option.value);
      this.creatingOptionFor = null;
      this.optionName = '';
    } catch (error) {
      this.optionError = error instanceof Error ? error.message : String(error);
    }
  }

  private close() {
    this.open = false;
    this.dispatchEvent(new CustomEvent('modal-close', { bubbles: true, composed: true }));
  }

  private save() {
    // basic required validation
    for (const f of this.fields) {
      if (f.required && !this.values[f.key]) {
        console.warn(`"${f.label}" is required`);
        return;
      }
    }
    this.dispatchEvent(new CustomEvent('modal-save', {
      bubbles: true, composed: true,
      detail: { mode: this.mode, values: this.values, record: this.record },
    }));
    this.close();
  }

  override render() {
    if (!this.open) return html``;

    return html`
      <div class="fixed inset-0 z-50 flex items-center justify-center">
        <div class="absolute inset-0 bg-black/40" @click=${() => this.close()}></div>

        <div class="relative bg-white rounded-2xl shadow-xl w-full max-w-md mx-4 p-6">
          <h3 class="text-lg font-semibold mb-4">
          ${this.mode === 'edit' ? 'Modifier un/e' : 'Nouveau/velle'} ${this.title !== '' ? this.title : this.type.replace(/_/g, ' ')}
          </h3>

          <div class="space-y-4">
            ${this.fields.map(f => this.renderField(f))}
          </div>

          <div class="flex justify-end gap-2 mt-6">
            <button @click=${() => this.close()}
                    class="px-4 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-100 cursor-pointer">
              Cancel
            </button>
            <button @click=${() => this.save()}
              class="px-4 py-2 text-sm rounded-lg bg-slate-900 text-white hover:bg-slate-700 cursor-pointer">
              ${this.mode === 'edit' ? 'Save' : 'Create'}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private renderField(f: FieldConfig) {
    const val = this.values[f.key] ?? '';
    const base = 'w-full px-3 py-2 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-slate-900/20';

    switch (f.kind) {
      case 'price':
        return html`
          <label class="block">
            <span class="text-sm text-gray-600">${f.label}</span>
            <input type="number" step="0.05" .value=${String(val)}
                   @input=${(e: Event) => this.set(f.key, Number((e.target as HTMLInputElement).value))}
                   class="${base} mt-1" />
            <span class="text-xs text-gray-400 mt-1">Modifier crée une nouvelle plage de prix (historique conservé).</span>
          </label>`;

      case 'icon':
        return html`
        <span class="text-sm text-gray-600">
                ${f.label} —
                <a class="underline cursor-pointer" target="_blank"
                    href="https://lucide.dev/icons/">liste des icônes</a>
              </span>
        <label class="block">
          <input type="text" .value=${String(val)}
                  @input=${(e: Event) => this.set(f.key, (e.target as HTMLInputElement).value)}
                  class="${base} mt-1" />
        </label>`;

      case 'color':
        return html`
          <label class="block">
            <span class="text-sm text-gray-600">${f.label}</span>
            <input type="color"
                   .value=${typeof val === 'string' && val ? val : '#000000'}
                   @input=${(e: Event) => this.set(f.key, (e.target as HTMLInputElement).value)}
                   class="mt-1 h-10 w-16 rounded cursor-pointer border border-gray-200" />
          </label>`;

      case 'select': {
        const opts = this.optionCache[f.key] ?? [];
        return html`
          <label class="block">
            <span class="text-sm text-gray-600">${f.label}</span>
            <select .value=${String(val)}
                    @change=${(e: Event) => this.set(f.key, (e.target as HTMLSelectElement).value)}
                    class="${base} mt-1">
              <option value="">—</option>
              ${opts.map(o => html`
                <option value=${String(o.value)} ?selected=${String(o.value) === String(val)}>
                  ${o.label}
                </option>`)}
            </select>
            ${f.createOption ? html`
                ${this.creatingOptionFor === f.key ? html`
                  <div class="mt-2 flex gap-2">
                    <input type="text" .value=${this.optionName}
                           @input=${(event: Event) => this.optionName = (event.currentTarget as HTMLInputElement).value}
                           @keydown=${(event: KeyboardEvent) => {
                             if (event.key === 'Enter') {
                               event.preventDefault();
                               void this.createOption(f);
                             }
                           }}
                           placeholder="Nom de la catégorie"
                           class="${base}">
                    <button type="button" @click=${() => this.createOption(f)}
                            class="shrink-0 rounded-lg bg-lime-800 px-3 py-2 text-sm text-white hover:bg-lime-700 cursor-pointer">
                      Créer
                    </button>
                  </div>
                  ${this.optionError ? html`<p class="mt-1 text-xs text-red-600" role="alert">${this.optionError}</p>` : ''}
                ` : html`
                  <button type="button" @click=${() => { this.creatingOptionFor = f.key; this.optionError = ''; }}
                          class="mt-2 text-xs font-medium text-lime-800 hover:underline cursor-pointer">
                    + Créer une catégorie culinaire
                  </button>`}
            ` : ''}
          </label>`;
      }

      case 'multiselect': {
        const opts = this.optionCache[f.key] ?? [];
        // tolerate array (fresh) OR CSV string (prefill from DB)
        const selected = new Set(
          Array.isArray(val) ? val
          : typeof val === 'string' && val ? val.split(',')
          : []
        );
        return html`
          <label class="block">
            <span class="text-sm text-gray-600">${f.label}</span>
            <div class="mt-1 flex flex-wrap gap-2">
              ${opts.map(o => html`
                <label class="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg border cursor-pointer
                              ${selected.has(String(o.value))
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-gray-200 text-gray-700 hover:bg-gray-50'}">
                  <input type="checkbox" class="sr-only" .checked=${selected.has(String(o.value))}
                         @change=${() => {
                           const next = new Set(selected);
                           next.has(String(o.value)) ? next.delete(String(o.value)) : next.add(String(o.value));
                           this.set(f.key, [...next]);
                         }} />
                  ${o.label}
                </label>`)}
            </div>
          </label>`;
      }

      case 'number':
        return html`
          <label class="block">
            <span class="text-sm text-gray-600">${f.label}</span>
            <input type="number" .value=${String(val)}
                   @input=${(e: Event) => this.set(f.key, Number((e.target as HTMLInputElement).value))}
                   class="${base} mt-1" />
          </label>`;

      case 'boolean':
        return html`
          <label class="flex items-center justify-between">
            <span class="text-sm text-gray-600">${f.label}</span>
            <ui-toggle .checked=${Boolean(val)}
                        @change=${(e: CustomEvent) => this.set(f.key, e.detail.checked)}>
            </ui-toggle>
          </label>`;

      default: // text
        return html`
          <label class="block">
            <span class="text-sm text-gray-600">${f.label}</span>
            <input type="text" .value=${String(val)}
                   @input=${(e: Event) => this.set(f.key, (e.target as HTMLInputElement).value)}
                   class="${base} mt-1" />
          </label>`;
    }
  }
}
