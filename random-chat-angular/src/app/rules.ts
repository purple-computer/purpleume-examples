// The first page: the rules. Replace them with your own terms of use and age check.
import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';

const KEY = 'random-chat-agreed';

/** True once the visitor accepted the rules in this tab. */
export function agreed(): boolean {
  return sessionStorage.getItem(KEY) === '1';
}

@Component({
  selector: 'app-rules',
  template: `
    <section class="rules">
      <p>You will be paired with a random person for a video call. Before you start:</p>
      <ul>
        <li>You must be 18 or older.</li>
        <li>No nudity, sexual content, violence or anything dangerous. Video is checked automatically and flagged video is hidden.</li>
        <li>Press Report if someone breaks the rules. People who are reported or flagged are removed.</li>
      </ul>
      <button id="agree" type="button" (click)="agree()">I am 18 or older and agree</button>
    </section>
  `,
})
export class RulesComponent {
  readonly #router = inject(Router);

  agree(): void {
    sessionStorage.setItem(KEY, '1');
    void this.#router.navigate(['/chat']);
  }
}
