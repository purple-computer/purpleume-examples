<script lang="ts">
  // The visit itself, the same for both sides: the other person large,
  // yourself small, mute buttons and a chat. The call is created in onMount,
  // which runs in the browser only, and left in its cleanup.
  import { onMount, type Snippet } from 'svelte';

  import ParticipantTile from './ParticipantTile.svelte';
  import { VisitCall } from '#lib/visit-call.svelte.ts';

  let { tokenPath, other, onended, actions }: { tokenPath: string; other: string; onended: (reason: string) => void; actions?: Snippet } = $props();
  let call = $state<VisitCall>();
  let draft = $state('');

  onMount(() => {
    const c = new VisitCall(tokenPath);
    call = c;
    void c.join();
    return () => void c.leave();
  });

  $effect(() => {
    if (call?.status === 'disconnected') onended(call.endReason);
  });

  async function send(e: SubmitEvent) {
    e.preventDefault();
    const text = draft;
    draft = '';
    await call?.say(text);
  }
</script>

<section class="call">
  <p id="call-status" class="status">
    {#if !call || call.status === 'connecting'}Joining the visit...
    {:else if call.status === 'reconnecting'}Your connection dropped. Reconnecting...
    {:else if call.status === 'connected' && call.peer}In the visit with {other}.
    {:else if call.status === 'connected' && call.peerLeft}{other} left the visit ({call.peerLeft}). They can come back while the visit is open.
    {:else if call.status === 'connected'}Waiting for {other} to join...{/if}
  </p>
  {#if call?.error}<p class="error">{call.error}</p>{/if}
  {#if call?.soundBlocked}<button id="sound" type="button" onclick={() => call?.resumeSound()}>Turn on sound</button>{/if}
  <div class="visit">
    {#if call?.peer}
      <ParticipantTile id="peer" tile={{ ...call.peer, name: other }} />
    {:else}
      <div id="peer" class="tile empty"></div>
    {/if}
    {#if call?.self}
      <ParticipantTile id="self" tile={call.self} class="self" />
    {/if}
  </div>
  <div class="controls">
    <button id="mute" type="button" disabled={call?.status !== 'connected'} onclick={() => call?.toggle('microphone')}>{call?.micMuted ? 'Unmute' : 'Mute'}</button>
    <button id="camera" type="button" disabled={call?.status !== 'connected'} onclick={() => call?.toggle('camera')}>{call?.cameraOff ? 'Camera on' : 'Camera off'}</button>
    {@render actions?.()}
  </div>
  <ul id="lines" class="lines">
    {#each call?.lines ?? [] as line, i (i)}
      <li><b>{line.who}:</b> {line.text}</li>
    {/each}
  </ul>
  <form id="chat-form" onsubmit={send}>
    <input id="chat-input" bind:value={draft} maxlength="500" autocomplete="off" placeholder="Message" disabled={call?.status !== 'connected'} />
    <button type="submit" disabled={call?.status !== 'connected' || !draft.trim()}>Send</button>
  </form>
</section>
