<script lang="ts">
  import { enhance } from '$app/forms';

  import type { PageProps } from './$types';

  let { form }: PageProps = $props();
</script>

<form method="POST" use:enhance>
  <label>Clinician passcode <input id="passcode" name="passcode" type="password" required autocomplete="current-password" /></label>
  <button id="sign-in">Sign in</button>
</form>
{#if form?.error}
  <p role="alert" class="error">{form.error}</p>
{/if}
