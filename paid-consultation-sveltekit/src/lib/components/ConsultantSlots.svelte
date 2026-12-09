<script lang="ts">
  // Publishing slots and the list of slots with their bookings, refreshed
  // every 20 seconds.
  import { onMount } from 'svelte';

  import { call, errorText } from '#lib/api.ts';
  import { formatPrice, formatTime, minutesOf } from '#lib/format.ts';
  import type { ConsultantSlot } from '#lib/server/views.ts';

  let slots = $state.raw<ConsultantSlot[] | null>(null);
  let start = $state('');
  let minutes = $state(30);
  let price = $state(30);
  let error = $state('');

  async function refresh() {
    try {
      slots = (await call<{ slots: ConsultantSlot[] }>('GET', '/api/consultant/slots')).slots;
    } catch (err) {
      error = errorText(err);
    }
  }

  onMount(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 20_000);
    return () => clearInterval(timer);
  });

  async function add(e: SubmitEvent) {
    e.preventDefault();
    error = '';
    try {
      // datetime-local is this computer's local time; the server gets UTC.
      await call('POST', '/api/consultant/slots', { start: new Date(start).toISOString(), minutes, price: Math.round(price * 100) });
      start = '';
    } catch (err) {
      error = errorText(err);
    }
    await refresh();
  }

  async function remove(id: string) {
    try {
      await call('DELETE', `/api/consultant/slots/${id}`);
    } catch (err) {
      error = errorText(err);
    }
    await refresh();
  }
</script>

<h2>Publish a slot</h2>
<form id="add-slot" class="add-slot" onsubmit={add}>
  <label>Start <input id="start" bind:value={start} type="datetime-local" required /></label>
  <label>Minutes <input id="minutes" bind:value={minutes} type="number" min="15" max="120" step="5" required /></label>
  <label>Price <input id="price" bind:value={price} type="number" min="0.5" max="1000" step="0.01" required /></label>
  <button>Publish</button>
  {#if error}<p role="alert">{error}</p>{/if}
</form>

<h2>Your slots</h2>
{#if slots?.length === 0}<p>No slots yet.</p>{/if}
<ul id="slots" class="slots">
  {#each slots ?? [] as slot (slot.id)}
    <li>
      <span>{formatTime(slot.start)}, {minutesOf(slot)} minutes, {formatPrice(slot.price, slot.currency)}:</span>
      {#if !slot.booking}
        free <button type="button" onclick={() => remove(slot.id)}>Remove</button>
      {:else if slot.booking.status === 'pending'}
        {slot.booking.clientName} is paying
      {:else if slot.booking.status === 'paid'}
        booked by {slot.booking.clientName} <a href="/consultant/booking/{slot.booking.id}">Open</a>
      {/if}
    </li>
  {/each}
</ul>
