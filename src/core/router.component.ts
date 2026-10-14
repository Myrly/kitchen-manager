import { customElement, state } from 'lit/decorators.js';
import { BaseComponent } from './base.component';
import { html, unsafeStatic } from 'lit/static-html.js';
import { ROUTES, DEFAULT_ROUTE } from './routes';
import { router } from './router.service';

@customElement('app-router')
export class RouterComponent extends BaseComponent {
  @state() private currentComponent = 'page-home';
  // @state() private params: Record<string, string> = {};

  private boundResolve = () => this.resolve();

  connectedCallback(): void {
    super.connectedCallback();
    router.onNavigate(() => this.resolve());
    window.addEventListener('popstate', () => this.boundResolve);
    document.addEventListener('click', this.handleLinkClick);
    this.resolve();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener('popstate', () => this.boundResolve);
    document.removeEventListener('click', this.handleLinkClick);
  }

  private handleLinkClick = (e: MouseEvent) => {
    const anchor = (e.target as HTMLElement).closest('a[data-route]');
    if (anchor) {
      e.preventDefault();
      const href = anchor.getAttribute('href')!;
      history.pushState(null, '', href);
      this.resolve();
    }
  }

  private resolve() {
    const path = location.pathname;
    const match = ROUTES.find(r => r.path === path);
    this.currentComponent = match?.component ?? DEFAULT_ROUTE.component; // OR 'page-not-found' if any
  }

  override render() {
    const tag = unsafeStatic(this.currentComponent);
    return html`<${tag}></${tag}>`;
  }
}
