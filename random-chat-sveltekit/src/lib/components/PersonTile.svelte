<script lang="ts">
  // One person: their video and, for the other person, their sound.
  import { track } from '#lib/attach.ts';
  import type { View } from '#lib/random-chat.svelte.ts';

  let { view, label }: { view: View | undefined; label: string } = $props();
</script>

<figure data-label={label}>
  {#if view?.video}
    <video {@attach track(view.video)} playsinline muted></video>
  {:else}
    <div class="no-video"></div>
  {/if}
  {#if view?.audio}
    <audio {@attach track(view.audio)}></audio>
  {/if}
  <figcaption>
    {label}{#if view?.flagged}{view.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation'}{/if}
  </figcaption>
</figure>
