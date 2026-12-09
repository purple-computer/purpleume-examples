<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';

  import { Call } from '#lib/call.svelte.ts';
  import Tile from '#lib/Tile.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let call = $state<Call>();

  // onMount runs in the browser only. Its cleanup runs when the page is left
  // by a client-side navigation, which does not reload the page, so the call
  // would otherwise keep running.
  onMount(() => {
    const c = new Call(data.room, data.name);
    call = c;
    void c.join();
    return () => void c.leave();
  });

  async function leave() {
    await call?.leave();
    await goto(`/?room=${encodeURIComponent(data.room)}`);
  }
</script>

{#if call && call.status !== 'disconnected'}
  <div class="controls">
    <button id="mute" type="button" disabled={call.status !== 'connected'} onclick={() => call?.toggleMicrophone()}>{call.micMuted ? 'Unmute' : 'Mute'}</button>
    <button id="camera" type="button" disabled={call.status !== 'connected'} onclick={() => call?.toggleCamera()}>{call.cameraOff ? 'Camera on' : 'Camera off'}</button>
    <button id="leave" type="button" class="secondary" onclick={leave}>Leave</button>
  </div>
{/if}

{#if call?.status === 'reconnecting'}
  <p class="banner">Reconnecting...</p>
{:else if call?.status === 'connected'}
  <p class="status">In room {data.room}</p>
{:else if call?.status === 'disconnected'}
  <p class="status">Left the room{call.leftReason ? `: ${call.leftReason}` : ''}. <a href="/?room={data.room}">Join again</a></p>
{:else}
  <p class="status">Connecting to {data.room}...</p>
{/if}
{#if call?.error}
  <p class="error">{call.error}</p>
{/if}

<div class="grid">
  {#each call?.tiles ?? [] as tile (tile.identity)}
    <Tile {tile} />
  {/each}
</div>
