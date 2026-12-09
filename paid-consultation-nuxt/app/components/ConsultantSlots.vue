<script setup lang="ts">
// Publishing slots and the list of slots with their bookings, fetched in the
// browser so that the times are in the consultant's time zone.
import type { ConsultantSlot } from '~~/server/lib/views';

const { data, refresh } = await useFetch<{ slots: ConsultantSlot[] }>('/api/consultant/slots', { server: false });
const start = ref('');
const minutes = ref(30);
const price = ref(30);
const error = ref('');

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => (timer = setInterval(() => void refresh(), 20_000)));
onBeforeUnmount(() => clearInterval(timer));

async function add() {
  error.value = '';
  try {
    await $fetch('/api/consultant/slots', {
      method: 'POST',
      // datetime-local is this computer's local time; the server gets UTC.
      body: { start: new Date(start.value).toISOString(), minutes: minutes.value, price: Math.round(price.value * 100) },
    });
    start.value = '';
  } catch (err) {
    error.value = errorText(err);
  }
  await refresh();
}

async function remove(id: string) {
  try {
    await $fetch(`/api/consultant/slots/${id}`, { method: 'DELETE' });
  } catch (err) {
    error.value = errorText(err);
  }
  await refresh();
}
</script>

<template>
  <h2>Publish a slot</h2>
  <form id="add-slot" class="add-slot" @submit.prevent="add">
    <label>Start <input id="start" v-model="start" type="datetime-local" required /></label>
    {{ ' ' }}<label>Minutes <input id="minutes" v-model.number="minutes" type="number" min="15" max="120" step="5" required /></label>
    {{ ' ' }}<label>Price <input id="price" v-model.number="price" type="number" min="0.5" max="1000" step="0.01" required /></label>
    {{ ' ' }}<button>Publish</button>
    <p v-if="error" role="alert">{{ error }}</p>
  </form>

  <h2>Your slots</h2>
  <p v-if="data?.slots.length === 0">No slots yet.</p>
  <ul id="slots" class="slots">
    <li v-for="slot in data?.slots ?? []" :key="slot.id">
      <span>{{ formatTime(slot.start) }}, {{ minutesOf(slot) }} minutes, {{ formatPrice(slot.price, slot.currency) }}: </span>
      <template v-if="!slot.booking">free <button type="button" @click="remove(slot.id)">Remove</button></template>
      <template v-else-if="slot.booking.status === 'pending'">{{ slot.booking.clientName }} is paying</template>
      <template v-else-if="slot.booking.status === 'paid'">
        booked by {{ slot.booking.clientName }} <NuxtLink :to="`/consultant/booking/${slot.booking.id}`">Open</NuxtLink>
      </template>
    </li>
  </ul>
</template>
