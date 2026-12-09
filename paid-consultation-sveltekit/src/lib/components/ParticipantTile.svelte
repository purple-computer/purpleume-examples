<script lang="ts">
  // One participant: their camera in a <video>, their sound in an <audio>, and
  // a caption that says when moderation hid the video.
  import { track } from '#lib/attach.ts';
  import type { Tile } from '#lib/consultation.svelte.ts';

  let { tile, label, id }: { tile: Tile | undefined; label: string; id: string } = $props();
</script>

<figure {id} data-identity={tile?.identity} data-moderation={tile?.moderation ?? 'none'}>
  {#if tile?.video}
    <video {@attach track(tile.video)} playsinline muted></video>
  {:else}
    <div class="no-video"></div>
  {/if}
  {#if tile?.audio}
    <audio {@attach track(tile.audio)}></audio>
  {/if}
  <figcaption>
    {label}{#if tile?.moderation === 'flagged'}{tile.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation'}{/if}
  </figcaption>
</figure>
