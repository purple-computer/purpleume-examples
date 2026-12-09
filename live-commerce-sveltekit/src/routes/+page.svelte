<script lang="ts">
  // The join form, rendered on the server. Once the form action has set the
  // session cookie and answered with the role, LiveShow joins the room.
  import { enhance } from '$app/forms';

  import LiveShow from '#lib/components/LiveShow.svelte';
  import type { PageProps } from './$types';

  let { form }: PageProps = $props();
  const me = $derived(form?.role && form.name ? { role: form.role, name: form.name } : null);
</script>

{#if me}
  <LiveShow role={me.role} name={me.name} />
{:else}
  <form class="join" method="POST" use:enhance>
    <label>Your name <input id="name" name="name" required maxlength="40" autocomplete="name" /></label>
    <label>Host passcode <input id="passcode" name="passcode" type="password" placeholder="leave empty to watch" /></label>
    <button id="join">Join</button>
  </form>
  {#if form?.error}
    <p role="alert">{form.error}</p>
  {/if}
{/if}
