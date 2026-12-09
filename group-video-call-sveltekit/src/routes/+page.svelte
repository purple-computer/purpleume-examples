<script lang="ts">
  import { enhance } from '$app/forms';
  import { page } from '$app/state';

  import type { PageProps } from './$types';

  let { form }: PageProps = $props();
  const path = $derived(form?.path ?? '');
  const link = $derived(path ? new URL(path, page.url.origin).href : '');
</script>

{#if path}
  <section aria-label="Your meeting">
    <p>Send this link to the people you want in the meeting:</p>
    <p><a id="meeting-link" href={path}>{link}</a></p>
    <p><a class="button" href={path}>Open the meeting</a></p>
  </section>
{:else}
  <form method="POST" aria-label="New meeting" use:enhance>
    <label>Host passcode <input id="passcode" name="passcode" type="password" required /></label>
    <button id="create">New meeting</button>
  </form>
  {#if form?.error}
    <p role="alert">{form.error}</p>
  {/if}
{/if}
