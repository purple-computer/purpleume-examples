<script lang="ts">
  // One person: their camera in a <video> (or their initial), their sound in an <audio>.
  import { track } from '#lib/attach.ts';
  import type { Tile } from '#lib/watch-party.svelte.ts';

  let { tile }: { tile: Tile } = $props();
</script>

<figure class="tile" data-identity={tile.identity}>
  {#if tile.video}
    <video {@attach track(tile.video)} playsinline muted></video>
  {:else}
    <div class="off">{tile.initial}</div>
  {/if}
  {#if tile.audio}
    <audio {@attach track(tile.audio)}></audio>
  {/if}
  <figcaption>{tile.label}</figcaption>
</figure>
