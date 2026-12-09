<script lang="ts">
  // A stand-in for your sign-in: the name people see in the rooms. Posts to the
  // page's `name` form action, which sets the cookies; use:enhance then loads
  // the page's data again.
  import { enhance } from '$app/forms';

  let { error }: { error?: string } = $props();
</script>

<form class="row" method="POST" action="?/name" use:enhance>
  <label>Your name <input id="name" name="name" maxlength="40" required autocomplete="nickname" /></label>
  <button id="save-name" type="submit">Continue</button>
  {#if error}
    <p role="alert">{error}</p>
  {/if}
</form>
