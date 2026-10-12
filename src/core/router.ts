import { customElement, state } from 'lit/decorators.js';
import { BaseComponent } from './base.component';
import { html, unsafeStatic } from 'lit/static-html.js';

type Route = {
  path: string;
  component: string;
}

@customElement('app-router')
export class RouterComponent extends BaseComponent {
  @state() private currentComponent = 'page-home';
  @state() private params: Record<string, string> = {};

  private routes: Route[] = [
    { path: '/', component: 'page-home' },
    { path: '/users', component: 'page-home' },
    { path: '/settings', component: 'page-home' },
  ];

  private boundResolve = () => this.resolve();

  connectedCallback(): void {
    super.connectedCallback();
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

  navigate(path: string) {
    history.pushState(null, '', path);
    this.resolve();
  }

  private resolve() {
    const path = location.pathname;
    const match = this.routes.find(r => r.path === path);
    this.currentComponent = match?.component ?? 'page-home'; // OR 'page-not-found' if any
  }

  override render() {
    const tag = unsafeStatic(this.currentComponent);
    return html`<${tag}></${tag}>`;
  }
}
