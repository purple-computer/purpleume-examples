<script lang="ts">
  // A room: the topic is rendered on the server, the audio part
  // (AudioRoom.svelte) starts in the browser.
  import AudioRoom from '#lib/components/AudioRoom.svelte';
  import NameForm from '#lib/components/NameForm.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
</script>

<svelte:head><title>{data.room ? `${data.room.topic} - Audio rooms` : 'Audio rooms'}</title></svelte:head>

{#if !data.room}
  <p role="alert">This room is not open any more. <a href="/">Back to the rooms</a></p>
{:else}
  <h1>{data.room.topic}</h1>
  <p class="note">Hosted by {data.room.hostName}</p>
  {#if !data.me}
    <NameForm error={form && 'error' in form ? form.error : undefined} />
  {:else}
    {#key data.room.id}
      <AudioRoom roomId={data.room.id} hostIdentity={data.room.host} />
    {/key}
  {/if}
{/if}
