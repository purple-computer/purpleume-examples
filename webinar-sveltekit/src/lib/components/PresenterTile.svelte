<script lang="ts">
  // One presenter: their camera in a <video>, their sound in an <audio>.
  import { track } from '#lib/attach.ts';
  import type { Tile } from '#lib/webinar.svelte.ts';

  let { tile }: { tile: Tile } = $props();
</script>

<figure data-identity={tile.identity}>
  {#if tile.video}
    <video {@attach track(tile.video)} playsinline muted></video>
  {:else}
    <div class="no-video"></div>
  {/if}
  {#if tile.audio}
    <audio {@attach track(tile.audio)}></audio>
  {/if}
  <figcaption>{tile.label}</figcaption>
</figure>
