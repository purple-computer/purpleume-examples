<script lang="ts">
  import type { Snippet } from 'svelte';

  import { track } from '#lib/attach.ts';
  import type { PersonView } from '#lib/audio-room.svelte.ts';

  let { person, host, speaking, children }: { person: PersonView; host: boolean; speaking: boolean; children?: Snippet } = $props();
  // The views are rebuilt on every room event. A $derived only changes when the
  // track itself changes, so the <audio> is not detached and attached again.
  const audio = $derived(person.audio);
</script>

<li class="speaker" class:speaking data-identity={person.identity} data-speaking={speaking ? '' : undefined}>
  <span class="avatar" aria-hidden="true">{person.name.slice(0, 1).toUpperCase()}</span>
  <span class="name">{person.name}{person.isLocal ? ' (you)' : ''}</span>
  <span class="tag">{host ? 'Host' : 'Speaker'}{person.muted ? ' - muted' : ''}</span>
  {#if audio}
    <audio {@attach track(audio)}></audio>
  {/if}
  {@render children?.()}
</li>
