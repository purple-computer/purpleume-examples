<script lang="ts">
  // /clinic: the visits, Admit, Join and End visit. The list is loaded on the
  // server and loaded again every three seconds with invalidateAll().
  import { onMount } from 'svelte';
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  import { page } from '$app/state';

  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();

  onMount(() => {
    const timer = setInterval(() => void invalidateAll(), 3000);
    return () => clearInterval(timer);
  });

  const minutes = (since: number | undefined) => (since ? Math.max(0, Math.floor((data.now - since) / 60000)) : 0);
  // In the browser's time zone, so shown once the page runs in the browser.
  let mounted = $state(false);
  onMount(() => (mounted = true));
  const time = (at: number | undefined) => (at && mounted ? new Date(at).toLocaleTimeString() : '');
  const select = (e: Event) => (e.target as HTMLInputElement).select();
</script>

<div class="controls">
  <form method="POST" action="?/create" use:enhance><button id="new-visit">New visit</button></form>
  <form method="POST" action="?/signOut" use:enhance><button class="secondary">Sign out</button></form>
</div>
{#if form?.error}
  <p class="error">{form.error}</p>
{/if}
<table id="visits">
  <tbody>
    {#each data.visits as v (v.id)}
      <tr data-status={v.status}>
        <td><input class="link" readonly value={page.url.origin + v.path} onfocus={select} /></td>
        <td>{v.name ?? 'Nobody yet'}</td>
        <td class="state">
          {#if v.status === 'waiting'}Waiting for {minutes(v.waitingSince)} min
          {:else if v.status === 'admitted'}In the visit
          {:else if v.status === 'ended'}Ended
          {:else}Link not opened{/if}
          {#if time(v.roomStartedAt)}<small> started {time(v.roomStartedAt)}</small>{/if}
          {#if time(v.roomFinishedAt)}<small>, finished {time(v.roomFinishedAt)}</small>{/if}
        </td>
        <td>
          {#if v.status === 'waiting'}
            <form method="POST" action="?/admit" use:enhance><input type="hidden" name="id" value={v.id} /><button class="admit">Admit</button></form>
          {/if}
          {#if v.status === 'admitted'}<a class="join" href="/clinic/visit/{v.id}">Join</a>{/if}
          {#if v.status !== 'ended'}
            <form method="POST" action="?/end" use:enhance><input type="hidden" name="id" value={v.id} /><button class="end secondary">End visit</button></form>
          {/if}
        </td>
      </tr>
    {/each}
  </tbody>
</table>
