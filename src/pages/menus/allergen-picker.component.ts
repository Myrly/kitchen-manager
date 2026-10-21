import { html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base.component';
import { allergenService } from '../../services/config/allergen.service';
import { menuService } from '../../services/menu.service';

@customElement('allergen-picker')
export class AllergenPickerComponent extends BaseComponent {
  @property({ type: Number }) menuMealId = 0;
  @property({ type: Array, attribute: false }) selected: number[] = [];
  @state() private all: { id: number; name: string; color: string | null }[] = [];
  @state() private open = false;
  @property({ type: Boolean }) hasAllergens = false;

  private outsideHandler = (e: MouseEvent) => {
    if (!e.composedPath().includes(this)) this.open = false;
  };

  private setOpen(open: boolean) {
    this.open = open;
    if (open) document.addEventListener('click', this.outsideHandler, true);
    else document.removeEventListener('click', this.outsideHandler, true);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener('click', this.outsideHandler, true);
  }

  override async connectedCallback() {
    super.connectedCallback();
    this.all = (await allergenService.list()).map(a => ({ id: a.id, name: a.name, color: a.color }));
  }

  private async toggle(id: number) {
    const next = this.selected.includes(id)
      ? this.selected.filter(x => x !== id)
      : [...this.selected, id];
    this.selected = next;
    await menuService.setAllergens(this.menuMealId, next);
    this.dispatchEvent(new CustomEvent('allergens-changed', { bubbles: true, composed: true }));
  }

  override render() {
      return html`
        <div class="relative">
          <button @click=${() => this.setOpen(!this.open)}
                  class="ml-auto flex gap-1 align-middle text-[10px] px-1.5 py-0.5 rounded border border-gray-200 text-gray-400 hover:bg-gray-50 cursor-pointer">
            <i con=${this.hasAllergens ? 'pencil' : 'plus'} class="w-2.5 h-2.5 mt-0.5 block"></i>
            Allergènes
          </button>
          ${this.open ? html`
            <div class="absolute z-30 mt-1 left-0 w-44 bg-white border border-gray-200 rounded-lg shadow-lg p-2 max-h-48 overflow-y-auto">
              ${this.all.map(a => html`
                <label class="flex items-center gap-2 px-1 py-1 text-sm hover:bg-gray-50 cursor-pointer">
                  <input type="checkbox" .checked=${this.selected.includes(a.id)} @change=${() => this.toggle(a.id)} />
                  ${a.color ? html`<span class="w-2.5 h-2.5 rounded-full" style="background:${a.color}"></span>` : nothing}
                  ${a.name}
                </label>`)}
            </div>` : nothing}
        </div>`;
    }
  }
