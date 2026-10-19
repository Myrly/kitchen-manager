import { html } from "lit";
import { customElement, state } from "lit/decorators.js";
import { BaseComponent } from "../core/base.component";
import { User } from "../types/test/user";
import { userService } from "../services/user.service";

import "../ui/core/loader.component"

@customElement('page-config')
export class ConfigComponent extends BaseComponent {

  @state() private users: User[] = [];
  @state() private loading = true;

  override async connectedCallback() {
    super.connectedCallback();
    this.users = await userService.getUsers();
    this.loading = false;
  }

  private async addUser(): Promise<void> {
    await userService.createUser({id: 0, name: 'Jake Peralta', email: 'jacob.peralta@nypd.gov'});
  }

  override render() {

    if (this.loading) {
      return html`<app-loader></app-loader>`;
    }

    return html`
      ${this.users.map(user => {
        return html`
          <h3>${user.name} : ${user.email}</h3>
        `;
      })}
      <button @click="${this.addUser}" class="h-5 w-20 bg-amber-400 text-lime-50 hover:bg-amber-950 cursor-pointer">Add User</button>
    `;
  }

}
