<script lang="ts">
  // The host's page: the sign-in form, then the console. The endpoints under
  // /api/host check the host's cookie on every request; this page only
  // decides what to show.
  import { onMount } from 'svelte';
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';

  import StageGrid from '#lib/components/StageGrid.svelte';
  import { Host } from '#lib/host.svelte.ts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();

  let host = $state<Host>();
  let mounted = $state(false);
  onMount(() => (mounted = true));

  // The console runs while the host is signed in, in the browser only.
  $effect(() => {
    if (!mounted || !data.signedIn) return;
    const h = new Host(() => void invalidateAll());
    host = h;
    const stop = h.start();
    return () => {
      stop();
      host = undefined;
    };
  });
</script>

<svelte:head>
  <title>Live stage: host</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<h1>Live stage: host</h1>

{#if !data.signedIn}
  {#if data.problem}
    <p role="alert">{data.problem}</p>
  {/if}
  <form class="join" method="POST" action="?/signIn" use:enhance>
    {#if form?.error}
      <p role="alert">{form.error}</p>
    {/if}
    <label>Host passcode <input id="passcode" name="passcode" type="password" autocomplete="current-password" /></label>
    <button id="sign-in">Sign in</button>
  </form>
{:else if host}
  <p role="status" class="status">
    {#if !host.room && !host.note}Connecting...{:else if host.room}{host.live ? 'You are live.' : 'You are not live. Go live with the camera, or broadcast from OBS.'}{/if}
    {#if host.note}<span class="note"> {host.note}</span>{/if}
  </p>

  <div class="controls">
    {#if host.room && !host.live}
      <button id="go-live" type="button" onclick={() => host?.goLive()}>Go live with camera</button>
    {:else if host.room}
      <button id="stop-camera" type="button" onclick={() => host?.stopCamera()}>Stop camera</button>
    {/if}
    {#if !host.whip}
      <button id="obs" type="button" onclick={() => host?.showWhip()}>Broadcast from OBS</button>
    {/if}
    {#if host.room && host.playbackBlocked}
      <button type="button" onclick={() => host?.resumePlayback()}>Play sound</button>
    {/if}
    <form method="POST" action="?/signOut" use:enhance><button id="sign-out">Sign out</button></form>
  </div>

  {#if host.whip}
    <section class="whip" aria-label="OBS settings">
      <p>
        In OBS, open <b>Settings &gt; Stream</b>, choose the service <b>WHIP</b> and enter these. OBS can connect with this token for {host.whip.hours} hours.
        Treat it like a password. Stop the camera here first: the page and OBS would both be on stage.
      </p>
      <label>Server <input id="whip-server" readonly value={host.whip.server} onfocus={(e) => e.currentTarget.select()} /></label>
      <label>Bearer Token <input id="whip-token" readonly type="password" value={host.whip.token} onfocus={(e) => e.currentTarget.select()} /></label>
    </section>
  {/if}

  <div class="host">
    <div>
      {#if host.room}
        <StageGrid room={host.room} version={host.version} empty="Nobody is on stage." />
      {/if}
    </div>
    <aside>
      <h2>Raised hands</h2>
      {#if host.hands.length === 0}
        <p class="note">None.</p>
      {:else}
        <ul class="people">
          {#each host.hands as p (p.id)}
            <li>{p.name || 'Guest'} <button type="button" class="bring" onclick={() => host?.act('/api/host/bring', p.id)}>Bring on stage</button></li>
          {/each}
        </ul>
      {/if}
      <h2>On stage</h2>
      {#if host.stage.length === 0}
        <p class="note">No guests.</p>
      {:else}
        <ul class="people">
          {#each host.stage as p (p.id)}
            <li>
              {p.name || 'Guest'}{#if p.identity && !host.inRoom.has(p.identity)}<span class="note"> (joining)</span>{/if}
              <button type="button" class="send-back" onclick={() => host?.act('/api/host/send-back', p.id)}>Send back</button>
            </li>
          {/each}
        </ul>
      {/if}
    </aside>
  </div>
{:else}
  <p role="status" class="status">Loading...</p>
{/if}
