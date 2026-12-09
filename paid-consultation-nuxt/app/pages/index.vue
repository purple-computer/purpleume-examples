<script setup lang="ts">
// The client's page: free slots, and booking one. The list is fetched in the
// browser (server: false) so that the times are shown in the visitor's own
// time zone.
import type { PublicSlot } from '~~/server/lib/views';

const { data, error, refresh } = await useFetch<{ slots: PublicSlot[] }>('/api/slots', { server: false });
const chosen = ref<PublicSlot | null>(null);
const name = ref('');
const busy = ref(false);
const bookError = ref('');

async function book() {
  if (!chosen.value) return;
  busy.value = true;
  bookError.value = '';
  try {
    const answer = await $fetch<{ bookingId: string; checkoutUrl: string }>('/api/bookings', {
      method: 'POST',
      body: { slotId: chosen.value.id, name: name.value },
    });
    // To Stripe Checkout. Stripe sends the client back to /booking/<id>.
    await navigateTo(answer.checkoutUrl, { external: true });
  } catch (err) {
    busy.value = false;
    bookError.value = errorText(err);
    chosen.value = null;
    await refresh();
  }
}
</script>

<template>
  <h1>Book a video consultation</h1>
  <p v-if="error || bookError" role="alert">{{ bookError || errorText(error) }}</p>
  <p v-if="!data && !error">Loading...</p>
  <p v-else-if="data?.slots.length === 0">No free times right now. Come back later.</p>
  <ul v-if="data?.slots.length" id="slots" class="slots">
    <li v-for="slot in data.slots" :key="slot.id">
      <span>{{ formatTime(slot.start) }}, {{ minutesOf(slot) }} minutes, {{ formatPrice(slot.price, slot.currency) }}</span>
      {{ ' ' }}<button type="button" :disabled="busy" @click="chosen = slot">Book</button>
    </li>
  </ul>
  <form v-if="chosen" id="book" class="book" @submit.prevent="book">
    <p>{{ formatTime(chosen.start) }}, {{ formatPrice(chosen.price, chosen.currency) }}. You pay with Stripe on the next page.</p>
    <label>Your name <input id="name" v-model="name" maxlength="60" required /></label>
    {{ ' ' }}<button id="pay" :disabled="busy || !name.trim()">{{ busy ? 'Opening the payment...' : 'Pay and book' }}</button>
    {{ ' ' }}<button type="button" :disabled="busy" @click="chosen = null">Cancel</button>
  </form>
  <p class="footer"><NuxtLink to="/consultant">Consultant sign-in</NuxtLink></p>
</template>
