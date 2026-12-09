<script lang="ts">
  // The join form (a form action that puts the role in a signed cookie), then
  // the webinar. The token route reads the role from that cookie.
  import { enhance } from '$app/forms';

  import Webinar from '#lib/components/Webinar.svelte';

  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
</script>

{#if data.me}
  {#key data.me}<Webinar role={data.me.role} name={data.me.name} />{/key}
{:else}
  <main>
    <h1>Webinar</h1>
    <form class="join" method="POST" action="?/join" use:enhance>
      <label>Your name <input id="name" name="name" required maxlength="40" autocomplete="name" value={form?.name ?? ''} /></label>
      <label>Presenter passcode <input id="passcode" name="passcode" type="password" placeholder="leave empty to attend" /></label>
      <button id="join">Join</button>
    </form>
    {#if form?.error}<p role="alert">{form.error}</p>{/if}
  </main>
{/if}
