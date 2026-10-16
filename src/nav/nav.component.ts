import { BaseComponent } from "../core/base.component";
import { customElement } from "lit/decorators.js";
import { html } from "lit";
import { ROUTES } from "../core/routes";
import { router } from "../core/router.service";

@customElement('app-nav')
export class NavComponent extends BaseComponent {

  override updated(): void {
    ROUTES.forEach(route => {
      let routeElement = document.getElementById(route.id);
      routeElement?.addEventListener("click", (_event: Event) => {
        router.navigate(route.path);
        this.checkNewSelectedPath();
      });
    });
    this.checkNewSelectedPath();
  }

  private checkNewSelectedPath(): void {
    ROUTES.forEach(route => {
      let routeElement = document.getElementById(route.id);
      if (router.pwd() === route.path) {
        routeElement?.setAttribute('aria-selected', 'true');
      } else {
        routeElement?.setAttribute('aria-selected', 'false');
      }
    })
  }

  override render() {
    return html`
      <div class="flex flex-col gap-6 p-6" data-tauri-drag-region>
        ${ROUTES.map(route => {
          if (route.hidden) return;
          return html`
            <h3
              class="select-none
              cursor-pointer
              rounded-lg
              px-4
              py-2
              flex
              gap-2
              align-middle
              hover:bg-black/20
              aria-selected:text-amber-50/50
              text-sm
              "
              id="${route.id}">
                <!--<i con="${route.icon}" class="h-5"></i>-->
                ${route.label}
              </h3>
          `;
        })}
      </div>
    `;
  }

}
