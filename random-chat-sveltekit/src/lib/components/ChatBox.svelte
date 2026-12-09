<script lang="ts">
  import type { Line } from '#lib/random-chat.svelte.ts';

  let { lines, canSend, onsend }: { lines: Line[]; canSend: boolean; onsend: (text: string) => void } = $props();
  let text = $state('');

  function submit(e: SubmitEvent) {
    e.preventDefault();
    onsend(text.slice(0, 500));
    text = '';
  }
</script>

<section class="chat" aria-label="Chat">
  <ol>
    <!-- {line.text} renders text as text: Svelte escapes it. -->
    {#each lines as line (line.id)}
      <li class={line.from}><b>{line.from === 'you' ? 'You' : 'Stranger'}:</b> {line.text}</li>
    {/each}
  </ol>
  <form onsubmit={submit}>
    <input bind:value={text} maxlength="500" placeholder="Type a message" disabled={!canSend} aria-label="Message" />
    <button disabled={!canSend || !text.trim()}>Send</button>
  </form>
</section>
