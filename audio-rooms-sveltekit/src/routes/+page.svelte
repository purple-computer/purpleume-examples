<script lang="ts">
  // The rooms list, rendered on the server: the first paint already shows the
  // topics and speakers. The forms post to the actions in +page.server.ts.
  import { onMount } from 'svelte';
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';

  import NameForm from '#lib/components/NameForm.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();

  // The list changes while the page is open.
  onMount(() => {
    const timer = setInterval(() => void invalidateAll(), 10_000);
    return () => clearInterval(timer);
  });
</script>

<svelte:head><title>Audio rooms</title></svelte:head>

<h1>Live audio rooms</h1>
{#if !data.name}
  <NameForm error={form?.error} />
{:else}
  <form class="row" method="POST" action="?/create" use:enhance>
    <span>Hello, {data.name}.</span>
    <label>Topic <input id="topic" name="topic" maxlength="80" required /></label>
    <button id="create" type="submit">Open a room</button>
    {#if form?.error}
      <p role="alert">{form.error}</p>
    {/if}
  </form>
{/if}

<h2>Open rooms</h2>
{#if data.rooms.length}
  <ul class="rooms">
    {#each data.rooms as r (r.id)}
      <li>
        <a href="/rooms/{r.id}">{r.topic}</a>
        <span class="note"> with {r.speakers.join(', ')}</span>
      </li>
    {/each}
  </ul>
{:else}
  <p class="note">No rooms are open. Open one.</p>
{/if}
