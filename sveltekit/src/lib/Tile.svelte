<script lang="ts">
  // One participant's tile: their camera, their sound, name and connection.
  import { track } from '#lib/attach.ts';
  import type { Tile } from '#lib/call.svelte.ts';

  let { tile }: { tile: Tile } = $props();
  // The tiles are rebuilt on every room event. A $derived only changes when
  // the track itself changes, so the video is not detached and attached again
  // (which would show nothing for a moment).
  const camera = $derived(tile.camera);
  const microphone = $derived(tile.microphone);
</script>

<div class="tile" class:muted={tile.micMuted} data-identity={tile.identity}>
  <video {@attach track(camera)}></video>
  {#if !tile.isLocal}
    <audio {@attach track(microphone)} hidden></audio>
  {/if}
  <span class="name">{tile.name}</span>
  <span class="quality" title="Connection quality">{tile.quality}</span>
</div>
