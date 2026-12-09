<script lang="ts">
  // The viewer's page. SvelteKit renders it on the server too; the room is
  // joined only from the Watch button, in the browser.
  import { onMount } from 'svelte';

  import StageGrid from '#lib/components/StageGrid.svelte';
  import { Watch } from '#lib/watch.svelte.ts';

  const watch = new Watch();
  // Leaving the page (a link, the back button) leaves the room.
  onMount(() => () => watch.destroy());
</script>

<h1>Live stage</h1>
<p class="note">Watch the broadcast. Raise your hand and the host can bring you on stage, on camera.</p>

{#if watch.phase === 'idle' || watch.phase === 'stopped'}
  <form
    class="join"
    onsubmit={(e) => {
      e.preventDefault();
      void watch.join();
    }}
  >
    {#if watch.note}
      <p role="status" class="status">{watch.note}</p>
    {/if}
    <label>Your name, shown if you go on stage <input id="name" bind:value={watch.name} maxlength="40" placeholder="Guest" /></label>
    <button id="watch">Watch</button>
  </form>
{:else}
  <p role="status" class="status">
    {#if watch.phase === 'connecting'}Connecting...{:else if watch.reconnecting}Reconnecting...{:else if watch.place === 'raised'}Your hand is up. The host can bring you on stage.{/if}
    {#if watch.note}<span class="note"> {watch.note}</span>{/if}
  </p>
  <div class="controls">
    {#if watch.phase === 'watching' && watch.place === 'audience'}
      <button id="raise" type="button" onclick={() => watch.raiseHand(true)}>Raise hand</button>
    {:else if watch.phase === 'watching' && watch.place === 'raised'}
      <button id="lower" type="button" onclick={() => watch.raiseHand(false)}>Lower hand</button>
    {:else if watch.phase === 'watching' && watch.place === 'stage'}
      <button id="leave-stage" type="button" onclick={() => watch.leaveStage()}>Leave the stage</button>
    {/if}
    <!-- Some browsers do not play sound until the user clicks something. -->
    {#if watch.room && watch.playbackBlocked}
      <button type="button" onclick={() => watch.resumePlayback()}>Play sound</button>
    {/if}
  </div>
  {#if watch.room}
    <StageGrid room={watch.room} version={watch.version} empty="Waiting for the host to go live." />
  {/if}
{/if}
