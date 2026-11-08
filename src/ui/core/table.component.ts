import { html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { FIELD_SCHEMAS, type FieldConfig } from '../../types/field-schemas';
import { DAY_LABEL } from '../../types/enums';
import './modal.component'

@customElement('entity-table')
export class EntityTableComponent extends BaseComponent {
  @property({ type: String }) type = '';
  @property({ type: String }) title = '';
  @property({ type: Object, attribute: false }) groupBy?: {
    key: string;
    label: string;
    labelKey?: string;
    colorKey?: string;
  };

  // Functions are OPTIONAL — missing one hides its control.
  @property({ type: Object, attribute: false }) list?: () => Promise<Record<string, unknown>[]>;
  @property({ type: Object, attribute: false }) create?: (v: Record<string, unknown>) => Promise<void>;
  @property({ type: Object, attribute: false }) edit?: (id: number, v: Record<string, unknown>) => Promise<void>;
  @property({ type: Object, attribute: false }) archive?: (id: number) => Promise<void>;
  @property({ type: Object, attribute: false }) move?: (id: number, dir: -1 | 1) => Promise<void>;

  @state() private rows: Record<string, unknown>[] = [];
  @state() private loading = true;
  @state() private modalOpen = false;
  @state() private editing: Record<string, unknown> | null = null;

  private get fields(): FieldConfig[] {
    return (FIELD_SCHEMAS[this.type] ?? []).filter(f => !f.hideInTable);
  }

  override async connectedCallback() {
    super.connectedCallback();
    await this.refresh();
  }

  private async refresh() {
    this.loading = true;
    this.rows = this.list ? await this.list() : [];
    this.loading = false;
  }

  private openCreate() { this.editing = null; this.modalOpen = true; }
  private openEdit(row: Record<string, unknown>) { this.editing = row; this.modalOpen = true; }

  private async onMove(id: number, dir: -1 | 1) {
    if (this.move) { await this.move(id, dir); await this.refresh(); }
  }

  private async onSave(e: CustomEvent) {
    const { mode, values, record } = e.detail;
    if (mode === 'edit' && this.edit && record) {
      await this.edit(record['id'] as number, values);
    } else if (this.create) {
      await this.create(values);
    }
    await this.refresh();
  }

  private async onArchive(id: number) {
    if (this.archive) { await this.archive(id); await this.refresh(); }
  }

  private get rowGroups(): { label: string; color: string | null; rows: Record<string, unknown>[] }[] {
    if (!this.groupBy) return [{ label: '', color: null, rows: this.rows }];
    const groups = new Map<string, { label: string; color: string | null; rows: Record<string, unknown>[] }>();
    for (const row of this.rows) {
      const key = String(row[this.groupBy.key] ?? '—');
      const group = groups.get(key) ?? {
        label: String(row[this.groupBy.labelKey ?? this.groupBy.key] ?? '—'),
        color: this.groupBy.colorKey ? String(row[this.groupBy.colorKey] ?? '') || null : null,
        rows: [],
      };
      group.rows.push(row);
      groups.set(key, group);
    }
    return [...groups.values()];
  }

  override render() {
    return html`
      <style>
        entity-table { display: block; min-height: 0; }
        entity-table [data-table-wrap] { min-height: 0; }
        entity-table [data-table-scroll] {
          max-height: calc(100vh - 19rem);
          overflow: auto;
        }
      </style>
      <div data-table-wrap class="relative flex min-h-0 flex-col">
        <div data-table-scroll class="min-h-0 overflow-auto rounded-xl border border-gray-200 bg-white">
          <table class="w-full">
            <thead class="sticky top-0 z-10 border-b border-gray-200 bg-gray-50">
              <tr>
                ${this.fields.map(f => html`
                  <th class="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">${f.label}</th>`)}
                ${(this.edit || this.archive || this.move) ? html`<th class="w-24"></th>` : nothing}
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100">
              ${this.loading
                ? html`<tr><td colspan=${this.fields.length + 1} class="px-6 py-8 text-center text-gray-400 text-sm">Loading…</td></tr>`
                : this.rowGroups.map(group => html`
                  ${this.groupBy ? html`
                    <tr class="bg-gray-100">
                      <th colspan=${this.fields.length + 1}
                          class="px-6 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-600">
                        <span class="inline-flex items-center gap-2">
                          ${group.color ? html`<span class="h-3 w-3 rounded-full border border-gray-300"
                                                        style="background:${group.color}"></span>` : nothing}
                          ${this.groupBy.label} : ${group.label}
                        </span>
                      </th>
                    </tr>` : nothing}
                  ${group.rows.map(row => this.renderRow(row))}`)}
            </tbody>
          </table>
        </div>

        ${this.create ? html`<div class="flex shrink-0 justify-end mt-3">
                  <button @click=${() => this.openCreate()}
                          class="px-4 py-2 text-sm rounded-lg bg-slate-900 text-white hover:bg-slate-700 cursor-pointer">+ Ajouter</button>
                </div>`
          : nothing}
      </div>

      <entity-modal
        type=${this.type}
        title=${this.title}
        mode=${this.editing ? 'edit' : 'create'}
        .record=${this.editing}
        .open=${this.modalOpen}
        @modal-close=${() => (this.modalOpen = false)}
        @modal-save=${(e: CustomEvent) => this.onSave(e)}>
      </entity-modal>
    `;
  }

  private renderRow(row: Record<string, unknown>) {
    return html`
      <tr class="hover:bg-gray-50">
        ${this.fields.map(f => this.renderCell(f, row))}
        ${(this.edit || this.archive) ? html`
          <td class="px-6 py-4">
            <div class="flex gap-2 justify-end">
              ${this.move ? html`
                <button @click=${() => this.onMove(row['id'] as number, -1)} class="text-gray-400 hover:text-gray-700 cursor-pointer" title="Monter">
                  <i con="chevron-up"></i>
                </button>
                <button @click=${() => this.onMove(row['id'] as number, 1)} class="text-gray-400 hover:text-gray-700 cursor-pointer" title="Descendre">
                  <i con="chevron-down"></i>
                </button>` : nothing}
              ${this.edit ? html`
                <button @click=${() => this.openEdit(row)} class="text-gray-400 hover:text-gray-700 cursor-pointer" title="Edit">
                  <i con="square-pen"></i>
                </button>` : nothing}
              ${this.archive ? html`
                <button @click=${() => this.onArchive(row['id'] as number)} class="text-gray-400 hover:text-red-600 cursor-pointer" title="Archive">
                  <i con="archive"></i>
                </button>` : nothing}
            </div>
          </td>` : nothing}
      </tr>
    `;
  }

  private renderCell(f: FieldConfig, row: Record<string, unknown>) {
    const v = row[f.key];
    if (f.kind === 'icon') {
      return html`
        <td class="px-6 py-4">
          <i con="${v}"></i>
        </td>
      `;
    }
    if (f.kind === 'color') {
      return html`
        <td class="px-6 py-4">
          ${v ? html`<span class="inline-block w-6 h-6 rounded-full border border-gray-200" style="background:${String(v)}"></span>` : '—'}
        </td>`;
    }
    if (f.kind === 'price') {
      return html`<td class="px-6 py-4 text-sm text-gray-900 tabular-nums">
        ${v == null ? '—' : `${Number(v).toFixed(2)} CHF`}
      </td>`;
    }
    if (f.kind === 'boolean') {
      return html`<td class="px-6 py-4">
        ${v ? html`<span class="text-green-600 text-sm">Oui</span>`
            : html`<span class="text-red-600 text-sm">Non</span>`}
      </td>`;
    }
    if (f.kind === 'multiselect') {
      const raw = Array.isArray(v) ? v : String(v ?? '').split(',').filter(Boolean);
      return html`<td class="px-6 py-4">
        <div class="flex gap-1 flex-wrap">
          ${raw.map(d => html`
            <span class="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">
              ${DAY_LABEL[Number(d)] ?? d}
            </span>`)}
        </div>
      </td>`;
    }
    return html`<td class="px-6 py-4 text-sm text-gray-900">${v == null ? '—' : String(v)}</td>`;
  }
}
