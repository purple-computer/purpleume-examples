<script lang="ts">
  // One participant: their camera in a <video>, their sound in an <audio>.
  import { track } from '#lib/attach.ts';
  import type { Tile } from '#lib/visit-call.svelte.ts';

  let { tile, id, class: className = '' }: { tile: Tile; id?: string; class?: string } = $props();
</script>

<div {id} class="tile {className}" class:muted={tile.micMuted} data-identity={tile.identity}>
  <video {@attach track(tile.camera)} playsinline muted></video>
  {#if !tile.isLocal}
    <audio {@attach track(tile.microphone)} hidden></audio>
  {/if}
  <span class="name">{tile.name}</span>
</div>
