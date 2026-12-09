<script lang="ts">
  // The two forms. use:enhance posts them without a reload; the action's
  // redirect opens /class, and a refusal comes back as `form.error`.
  import { enhance } from '$app/forms';

  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  // svelte-ignore state_referenced_locally
  let code = $state(data.code);
  const note = $derived(form?.error ?? data.note);
</script>

{#if note}
  <p class="note" role="status">{note}</p>
{/if}
<div class="forms">
  <form method="POST" action="?/join" aria-label="Join as a student" use:enhance>
    <h2>Join a class</h2>
    <label>Class code <input id="code" name="code" bind:value={() => code, (v) => (code = v.toUpperCase())} maxlength="6" autocomplete="off" required /></label>
    <label>Your name <input id="name" name="name" maxlength="40" required /></label>
    <button id="join">Join</button>
  </form>

  <!-- Stands in for your sign-in: replace it with your own accounts. -->
  <form method="POST" action="?/teacher" aria-label="Start a class as the teacher" use:enhance>
    <h2>Teach a class</h2>
    <label>Teacher passcode <input id="passcode" name="passcode" type="password" required /></label>
    <button id="start">Start a class</button>
  </form>
</div>
