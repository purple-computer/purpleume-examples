<script lang="ts">
  import type { Line } from '#lib/classroom.ts';

  let { lines, canSend, onsend }: { lines: Line[]; canSend: boolean; onsend: (text: string) => void } = $props();
  let text = $state('');

  function submit(event: SubmitEvent) {
    event.preventDefault();
    onsend(text.slice(0, 500));
    text = '';
  }
</script>

<section class="chat" aria-label="Chat">
  <ol>
    <!-- Text in braces is rendered as text: Svelte escapes it. -->
    {#each lines as line (line.id)}
      <li class:mine={line.mine}><b>{line.who}:</b> {line.text}</li>
    {/each}
  </ol>
  <form onsubmit={submit}>
    <input bind:value={text} maxlength="500" placeholder="Type a message" disabled={!canSend} aria-label="Message" />
    <button disabled={!canSend || !text.trim()}>Send</button>
  </form>
</section>
