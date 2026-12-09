<script lang="ts">
  // The client's page: free slots, and booking one. The list is fetched in the
  // browser (onMount) so that the times are shown in the visitor's own time
  // zone.
  import { onMount } from 'svelte';

  import { call, errorText } from '#lib/api.ts';
  import { formatPrice, formatTime, minutesOf } from '#lib/format.ts';
  import type { PublicSlot } from '#lib/server/views.ts';

  let slots = $state.raw<PublicSlot[] | null>(null);
  let chosen = $state.raw<PublicSlot | null>(null);
  let name = $state('');
  let busy = $state(false);
  let error = $state('');

  async function refresh() {
    try {
      slots = (await call<{ slots: PublicSlot[] }>('GET', '/api/slots')).slots;
    } catch (err) {
      error = errorText(err);
    }
  }

  onMount(() => void refresh());

  async function book(e: SubmitEvent) {
    e.preventDefault();
    if (!chosen) return;
    busy = true;
    error = '';
    try {
      const answer = await call<{ bookingId: string; checkoutUrl: string }>('POST', '/api/bookings', { slotId: chosen.id, name });
      // To Stripe Checkout. Stripe sends the client back to /booking/<id>.
      window.location.assign(answer.checkoutUrl);
    } catch (err) {
      busy = false;
      error = errorText(err);
      chosen = null;
      await refresh();
    }
  }
</script>

<h1>Book a video consultation</h1>
{#if error}<p role="alert">{error}</p>{/if}
{#if !slots && !error}
  <p>Loading...</p>
{:else if slots?.length === 0}
  <p>No free times right now. Come back later.</p>
{/if}
{#if slots?.length}
  <ul id="slots" class="slots">
    {#each slots as slot (slot.id)}
      <li>
        <span>{formatTime(slot.start)}, {minutesOf(slot)} minutes, {formatPrice(slot.price, slot.currency)}</span>
        <button type="button" disabled={busy} onclick={() => (chosen = slot)}>Book</button>
      </li>
    {/each}
  </ul>
{/if}
{#if chosen}
  <form id="book" class="book" onsubmit={book}>
    <p>{formatTime(chosen.start)}, {formatPrice(chosen.price, chosen.currency)}. You pay with Stripe on the next page.</p>
    <label>Your name <input id="name" bind:value={name} maxlength="60" required /></label>
    <button id="pay" disabled={busy || !name.trim()}>{busy ? 'Opening the payment...' : 'Pay and book'}</button>
    <button type="button" disabled={busy} onclick={() => (chosen = null)}>Cancel</button>
  </form>
{/if}
<p class="footer"><a href="/consultant">Consultant sign-in</a></p>
