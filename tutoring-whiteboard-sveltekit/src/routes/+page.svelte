<script lang="ts">
  // The tutor types the passcode and opens a lesson; the page moves to the
  // tutor's link. Rendered on the server like any SvelteKit page: it has
  // nothing to do with the SDK.
  import { goto } from '$app/navigation';

  import { describeError, post } from '#lib/lesson.svelte.ts';

  let passcode = $state('');
  let busy = $state(false);
  let error = $state('');

  async function open(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      const links = await post<{ room: string; tutor: string; student: string }>('/api/lesson', { passcode });
      // The student's link goes along in the history entry's state, for the
      // tutor to copy on the lesson page. It never goes into the address.
      await goto(`/lesson#lesson=${links.tutor}`, { state: { studentLink: links.student } });
    } catch (err) {
      error = describeError(err);
    } finally {
      busy = false;
    }
  }
</script>

<form onsubmit={open}>
  <label>Tutor passcode <input id="passcode" bind:value={passcode} type="password" required autocomplete="current-password" /></label>
  <button id="open" disabled={busy}>Open a lesson</button>
</form>
<p id="status" class="status error">{error}</p>
