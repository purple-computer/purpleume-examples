<script lang="ts">
  // The consultation for either side: the booking's status, a countdown, and
  // the call. Everything it may do comes from the server; the page only shows
  // the times the server sent. Created in onMount, which runs in the browser
  // only, and stopped (leaving the call) in its cleanup.
  import { onMount } from 'svelte';

  import ParticipantTile from './ParticipantTile.svelte';
  import { canJoin, statusText } from '#lib/booking.ts';
  import { Consultation, type Role } from '#lib/consultation.svelte.ts';
  import { formatClock, formatTime } from '#lib/format.ts';

  let { bookingId, role }: { bookingId: string; role: Role } = $props();
  let c = $state<Consultation>();

  onMount(() => {
    const consultation = new Consultation(bookingId, role);
    c = consultation;
    consultation.start();
    return () => consultation.stop();
  });

  const other = $derived(role === 'consultant' ? (c?.view?.clientName ?? 'Client') : 'Consultant');
</script>

{#if !c || (!c.view && !c.error)}
  <p>Loading...</p>
{:else if !c.view}
  <p role="alert">{c.error === 'no such booking' ? 'This booking does not exist, or it was made in another browser.' : c.error}</p>
{:else}
  {@const view = c.view}
  <dl class="booking">
    <dt>When</dt>
    <dd>{formatTime(view.start)} to {formatClock(view.end)}</dd>
    {#if role === 'consultant'}
      <dt>Client</dt>
      <dd>{view.clientName}</dd>
    {/if}
    <dt>Status</dt>
    <dd id="status" role="status" data-status={view.status}>{statusText(view, c.now)}</dd>
  </dl>

  {#if view.status === 'pending' && view.checkoutUrl}
    <p>Closed the payment page? <a href={view.checkoutUrl}>Go back to the payment</a>.</p>
  {/if}

  {#if c.note}<p class="note">{c.note}</p>{/if}

  {#if view.status === 'paid' && !c.inCall && c.now < view.end}
    <button id="join" type="button" disabled={!canJoin(view, c.now) || c.joining} onclick={() => c?.join()}>
      {c.joining ? 'Joining...' : 'Join the consultation'}
    </button>
  {/if}

  {#if c.inCall}
    <div class="controls">
      <button id="leave" type="button" onclick={() => c?.leave()}>Leave</button>
      <!-- Some browsers do not play sound until the user clicks something. -->
      {#if c.soundBlocked}<button type="button" onclick={() => c?.resumeSound()}>Play sound</button>{/if}
      <span id="call-status">{c.reconnecting ? 'Reconnecting...' : c.peer ? 'Connected.' : `Waiting for ${other} to join...`}</span>
    </div>
    {#if c.moderationPaused}
      <p role="status" class="paused">Moderation is paused, so video in this call is not being checked right now.</p>
    {/if}
    <div class="stage">
      <ParticipantTile id="peer" tile={c.peer} label={other} />
      <ParticipantTile id="me" tile={c.self} label="You" />
    </div>
  {/if}
{/if}
