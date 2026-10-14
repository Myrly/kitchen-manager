import { LitElement, html, type TemplateResult } from "lit";

export class BaseComponent extends LitElement {

  protected createRenderRoot(): this {
    return this;
  }

  /**
   * Override in subclasses. Return a TemplateResult
   */
  override render(): TemplateResult {
    return html``;
  }

  override updated(_changedProperties: Map<string, any>): void {
    return;
  }

}
