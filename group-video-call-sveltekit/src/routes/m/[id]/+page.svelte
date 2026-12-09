<script lang="ts">
  import Call from '#lib/components/Call.svelte';
  import Lobby from '#lib/components/Lobby.svelte';
  import type { Devices } from '#lib/meeting.svelte.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  // null: in the lobby. The lobby hands the chosen devices to the call.
  let devices = $state<Devices | null>(null);
  let note = $state('');
</script>

<div class="wide">
  {#if devices}
    <Call id={data.id} {devices} onend={(why) => ((note = why), (devices = null))} />
  {:else}
    <Lobby {note} onjoin={(d) => ((note = ''), (devices = d))} />
  {/if}
</div>
