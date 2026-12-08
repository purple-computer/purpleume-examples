<script lang="ts">
  import { enhance } from '$app/forms';

  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  // The same rule as ROOM_RE on the server, for the browser's own check.
  const ROOM_PATTERN = '[a-z0-9][a-z0-9\\-]{2,39}';
</script>

<form method="POST" use:enhance>
  <label>Room <input id="room" name="room" required pattern={ROOM_PATTERN} value={form?.room ?? data.room} autocomplete="off" /></label>
  <label>Your name <input id="name" name="name" required maxlength="40" value={data.name} autocomplete="nickname" /></label>
  <button id="join">Join</button>
</form>
{#if form?.error}
  <p class="error">{form.error}</p>
{:else if data.left}
  <p class="status">Left the room: {data.left}</p>
{/if}
