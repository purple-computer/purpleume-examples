<script lang="ts">
  // One participant: their camera (or initials), name, connection and sound.
  import { track } from '#lib/attach.ts';
  import type { Tile } from '#lib/meeting.svelte.ts';

  let { tile, speaking }: { tile: Tile; speaking: boolean } = $props();
  // Tiles are rebuilt on every room event. A $derived only changes when the
  // track itself changes, so the element is not detached and attached again.
  const camera = $derived(tile.camera);
  const microphone = $derived(tile.microphone);

  const initials = $derived(
    tile.name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join(''),
  );
</script>

<figure class="tile" class:speaking data-identity={tile.identity} data-speaking={speaking || undefined}>
  {#if camera}
    <video {@attach track(camera)} playsinline muted class:mirror={tile.isLocal} data-source="camera"></video>
  {:else}
    <div class="off">{initials}</div>
  {/if}
  <!-- Your own sound is not played back to you. -->
  {#if !tile.isLocal && microphone}
    <audio {@attach track(microphone)}></audio>
  {/if}
  <figcaption>
    <span class="quality" data-quality={tile.quality} title="Connection: {tile.quality}"></span>
    {tile.isLocal ? `${tile.name} (you)` : tile.name}{tile.micMuted ? ' (muted)' : ''}
  </figcaption>
</figure>
