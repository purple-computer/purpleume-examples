<script lang="ts">
  // One participant: their camera in a <video>, their sound in an <audio>.
  import { track } from '#lib/attach.ts';
  import type { Tile } from '#lib/lesson.svelte.ts';

  let { tile }: { tile: Tile } = $props();
</script>

<figure class="tile" data-identity={tile.identity} data-local={tile.isLocal}>
  {#if tile.camera}
    <video {@attach track(tile.camera)} playsinline muted></video>
  {:else}
    <div class="off">Camera off</div>
  {/if}
  {#if !tile.isLocal}
    <audio {@attach track(tile.microphone)} hidden></audio>
  {/if}
  <span class="name">{tile.name}{tile.isLocal ? ' (you)' : ''} · {tile.role}</span>
</figure>
