<script lang="ts">
  // The room itself. The client starts in onMount, which runs in the browser
  // only, and leaves in its cleanup, so any link away from the page leaves the
  // room. The host's buttons are forms that post to the page's form actions.
  import { onMount } from 'svelte';
  import { enhance, type SubmitFunction } from '$app/forms';

  import { AudioRoomClient } from '#lib/audio-room.svelte.ts';
  import SpeakerTile from './SpeakerTile.svelte';

  let { roomId, hostIdentity }: { roomId: string; hostIdentity: string } = $props();

  // svelte-ignore state_referenced_locally
  const client = new AudioRoomClient(roomId, hostIdentity);
  const isHost = $derived(client.role === 'host');

  onMount(() => {
    void client.join();
    return () => void client.leave();
  });

  /** After a host action: a note for a refusal, the host's own lists on success. */
  function done(action: string, identity: string): SubmitFunction {
    return () =>
      async ({ result }) => {
        if (result.type === 'failure') client.note = String(result.data?.error ?? `The server answered ${result.status}.`);
        else if (result.type === 'error') client.note = result.error?.message ?? 'The action failed.';
        else if (result.type === 'success') client.hostDone(action, identity);
      };
  }
</script>

{#snippet act(action: string, identity: string, label: string)}
  <form method="POST" action="?/{action}" class="inline" use:enhance={done(action, identity)}>
    <input type="hidden" name="identity" value={identity} />
    <button type="submit" data-action={action}>{label}</button>
  </form>
{/snippet}

<div role="presentation" onclickcapture={client.resumeAudio}>
  <p role="status" class="status">
    {#if client.phase === 'connecting'}
      Connecting...
    {:else if client.phase === 'live'}
      {client.view.reconnecting ? 'Reconnecting...' : isHost ? 'You are hosting.' : client.role === 'speaker' ? 'You are on stage.' : 'You are listening.'}
    {:else}
      Not in the room.
    {/if}
    {#if client.note}<span class="note">{client.note}</span>{/if}
  </p>

  {#if client.phase === 'live'}
    <div class="controls">
      {#if client.role !== 'listener'}
        <button id="mute-self" type="button" onclick={client.toggleMute}>{client.view.micMuted ? 'Unmute' : 'Mute'}</button>
      {:else}
        <button id="hand" type="button" disabled={!client.view.canSend} onclick={() => client.raiseHand(!client.handRaised)}>
          {client.handRaised ? 'Lower hand' : 'Raise hand'}
        </button>
      {/if}
      {#if client.view.playbackBlocked}
        <button type="button" onclick={client.playSound}>Play sound</button>
      {/if}
      <button id="leave" type="button" onclick={client.leave}>Leave</button>
      {#if isHost}
        <form method="POST" action="?/end" class="inline" use:enhance={done('end', '')}>
          <button id="end" type="submit">End room</button>
        </form>
      {/if}
    </div>

    <h2>On stage</h2>
    <ul class="stage">
      {#each client.view.stage as p (p.identity)}
        <SpeakerTile person={p} host={p.identity === hostIdentity} speaking={client.speaking.includes(p.identity)}>
          {#if isHost && !p.isLocal}
            <span class="actions">
              {#if client.mutedByHost.includes(p.identity)}
                {@render act('unmute', p.identity, 'Unmute')}
              {:else}
                {@render act('mute', p.identity, 'Mute')}
              {/if}
              {@render act('audience', p.identity, 'To audience')}
              {@render act('remove', p.identity, 'Remove')}
            </span>
          {/if}
        </SpeakerTile>
      {/each}
    </ul>

    {#if isHost && client.hands.length}
      <section class="hands">
        <h2>Raised hands</h2>
        <ol>
          {#each client.hands as id (id)}
            <li data-identity={id}>
              {client.nameOf(id)}
              {@render act('invite', id, 'Invite to speak')}
            </li>
          {/each}
        </ol>
      </section>
    {/if}

    <h2>Listening: <span id="listeners">{client.view.audience.length}</span></h2>
    {#if isHost}
      <ul class="audience">
        {#each client.view.audience as p (p.identity)}
          <li data-identity={p.identity}>
            {p.name}{p.isLocal ? ' (you)' : ''}
            {@render act('invite', p.identity, 'Invite')}
            {@render act('remove', p.identity, 'Remove')}
          </li>
        {/each}
      </ul>
    {/if}
  {:else if client.phase === 'ended'}
    <p><a href="/">Back to the rooms</a></p>
  {/if}
</div>
