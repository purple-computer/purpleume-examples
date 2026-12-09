<script lang="ts">
  // The consultant's page: sign-in, publishing slots, the bookings. Fetched in
  // the browser, so that the times are in the consultant's time zone.
  import { onMount } from 'svelte';

  import { call, errorText } from '#lib/api.ts';
  import ConsultantSlots from '#lib/components/ConsultantSlots.svelte';

  let signedIn = $state<boolean | null>(null);
  let passcode = $state('');
  let error = $state('');

  async function refresh() {
    try {
      signedIn = (await call<{ signedIn: boolean }>('GET', '/api/consultant/session')).signedIn;
    } catch (err) {
      error = errorText(err);
    }
  }

  onMount(() => void refresh());

  // A mock sign-in with one passcode (CONSULTANT_PASSCODE). Use your real sign-in instead.
  async function signIn(e: SubmitEvent) {
    e.preventDefault();
    error = '';
    try {
      await call('POST', '/api/consultant/session', { passcode });
      passcode = '';
      await refresh();
    } catch (err) {
      error = errorText(err);
    }
  }

  async function signOut() {
    await call('DELETE', '/api/consultant/session');
    await refresh();
  }
</script>

<h1>Consultant</h1>
{#if error}<p role="alert">{error}</p>{/if}
{#if signedIn === false}
  <form id="sign-in" onsubmit={signIn}>
    <label>Passcode <input id="passcode" bind:value={passcode} type="password" autocomplete="current-password" /></label>
    <button>Sign in</button>
  </form>
{:else if signedIn}
  <ConsultantSlots />
  <p class="footer"><button id="sign-out" type="button" onclick={signOut}>Sign out</button></p>
{/if}
