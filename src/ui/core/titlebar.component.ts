import { customElement } from "lit/decorators.js";
import { BaseComponent } from "../../core/base.component";
import { html } from "lit";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { TitlebarIcon } from "../../types/core/titlebar-icon";

const APP_WINDOW = getCurrentWindow();
const TITLE_BAR_ICONS: TitlebarIcon[] = [
  {id: 'titlebar-minimize', icon: 'minus', title: 'minimize', click: () => APP_WINDOW.minimize()},
  {id: 'titlebar-maximize', icon: 'squircle', title: 'maximize', click: () => APP_WINDOW.toggleMaximize()},
  {id: 'titlebar-close', icon: 'x', title: 'close', click: () => APP_WINDOW.close()}
]

@customElement("app-titlebar")
export class TitlebarComponent extends BaseComponent {

  private async maximizeOnDoubleClick(event: MouseEvent): Promise<void> {
    if (event.detail !== 2 || (event.target as HTMLElement).closest('button')) return;
    await APP_WINDOW.toggleMaximize();
  }

  override updated() {
    TITLE_BAR_ICONS.forEach(icon => {
      document.getElementById(icon.id)?.addEventListener('click', icon.click);
    });
  }

  override render() {
    return html`
      <div class="h-8 w-full bg-lime-900 rounded-2xl" data-tauri-drag-region
           @dblclick=${(event: MouseEvent) => this.maximizeOnDoubleClick(event)}>
        <div data-tauri-drag-region class="w-full h-full flex justify-end items-center text-amber-50">
          ${TITLE_BAR_ICONS.map(icon => {
            return html`
              <button id="${icon.id}" title="${icon.title}" class="h-full px-3 ${icon.title==='close' ? 'hover:bg-red-600/90 rounded-tr-2xl' : 'hover:bg-black/30'}">
                <i con="${icon.icon}" class="h-4"></i>
              </button>
            `;
          })}
        </div>
      </div>
      `;
  }
}
