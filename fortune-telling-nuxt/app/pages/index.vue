<script setup lang="ts">
// The client's page: the price, the longest reading, and the way to Stripe.
import { describeError, money } from '~/utils/reading';

type Status = { readerAvailable: boolean; pricePerMinute: number; currency: string; choices: number[] };

const { data: status, error: loadError, refresh } = await useFetch<Status>('/api/status');
const name = ref('');
const minutes = ref(10);
const busy = ref(false);
const error = ref('');
const shown = computed(() => error.value || (loadError.value ? describeError(loadError.value) : ''));

// Asks again every 10 seconds, so the button turns on when the reader comes.
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => (timer = setInterval(() => void refresh(), 10_000)));
onBeforeUnmount(() => clearInterval(timer));

async function start(): Promise<void> {
  busy.value = true;
  error.value = '';
  try {
    const { checkoutUrl } = await $fetch<{ checkoutUrl: string }>('/api/readings', { method: 'POST', body: { name: name.value, minutes: minutes.value } });
    // To Stripe Checkout. Stripe sends the client back to /reading/<id>.
    await navigateTo(checkoutUrl, { external: true });
  } catch (err) {
    busy.value = false;
    error.value = describeError(err);
    void refresh();
  }
}
</script>

<template>
  <h1>Video reading</h1>
  <p v-if="shown" role="alert">{{ shown }}</p>
  <template v-if="status">
    <p>
      {{ money(status.pricePerMinute, status.currency) }} a minute. You choose the longest the reading may last; Stripe holds that amount on your card, and after the
      reading you are charged only for the minutes you and the reader were both in the call. The first 30 seconds are free.
    </p>
    <p v-if="!status.readerAvailable" class="note">The reader is not available right now. This page checks again every few seconds.</p>
    <form class="book" @submit.prevent="start">
      <label>Your name <input id="name" v-model="name" maxlength="60" required /></label>
      <label>
        Up to
        <select id="minutes" v-model.number="minutes">
          <option v-for="m in status.choices" :key="m" :value="m">{{ m }} minutes ({{ money(m * status.pricePerMinute, status.currency) }})</option>
        </select>
      </label>
      <button id="pay" :disabled="busy || !name.trim() || !status.readerAvailable">{{ busy ? 'Opening the payment...' : 'Continue to payment' }}</button>
    </form>
  </template>
  <p class="footer"><NuxtLink to="/reader">Reader sign-in</NuxtLink></p>
</template>
