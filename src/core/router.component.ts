import { customElement, state } from 'lit/decorators.js';
import { BaseComponent } from './base.component';
import { html, unsafeStatic } from 'lit/static-html.js';
import { keyed } from 'lit/directives/keyed.js';
import { ROUTES, DEFAULT_ROUTE } from './routes';
import { router } from './router.service';

@customElement('app-router')
export class RouterComponent extends BaseComponent {
  @state() private currentComponent = 'page-home';
  @state() private routeKey = '';

  private boundResolve = () => router.syncLocation();
  private removeNavigateListener: (() => void) | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    this.removeNavigateListener = router.onNavigate(() => this.resolve());
    window.addEventListener('popstate', this.boundResolve);
    document.addEventListener('click', this.handleLinkClick);
    router.syncLocation();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeNavigateListener?.();
    window.removeEventListener('popstate', this.boundResolve);
    document.removeEventListener('click', this.handleLinkClick);
  }

  private handleLinkClick = (e: MouseEvent) => {
    const anchor = (e.target as HTMLElement).closest('a[data-route]');
    if (anchor) {
      e.preventDefault();
      const href = anchor.getAttribute('href')!;
      router.navigate(href);
    }
  }

  private resolve() {
    const path = location.pathname;
    const match = ROUTES.find(r => r.path === path);
    this.currentComponent = match?.component ?? DEFAULT_ROUTE.component;
    this.routeKey = `${this.currentComponent}:${location.search}`;
  }

  override render() {
    const tag = unsafeStatic(this.currentComponent);
    return html`${keyed(this.routeKey, html`<${tag}></${tag}>`)}`;
  }
}
