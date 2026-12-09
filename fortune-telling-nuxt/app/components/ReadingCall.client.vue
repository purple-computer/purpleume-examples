<script setup lang="ts">
// The reading page for either side: the status, the minutes so far and the
// call. The minutes come from the server, which counts them from purpleUMe's
// webhooks; the page only shows them. A .client component: Nuxt renders it
// in the browser only, where the SDK can run.
import type { ReadingView } from '~~/server/lib/views';
import { clock, describeError, money, statusText, type Role } from '~/utils/reading';

const props = defineProps<{ readingId: string; role: Role }>();

const view = ref<ReadingView | null>(null);
const error = ref('');

async function load(): Promise<void> {
  try {
    view.value = await $fetch<ReadingView>(`/api/readings/${props.readingId}`, { query: { as: props.role } });
    error.value = '';
  } catch (err) {
    // 429: asked too often; the next poll asks again.
    if ((err as { statusCode?: number }).statusCode !== 429) error.value = describeError(err);
  }
}

const call = useReadingCall(props.readingId, props.role, () => void load());
const { version, joining, note, connected, reconnecting, local, peer, playbackBlocked, moderationPaused } = call;

// Every 3 seconds while waiting for Stripe, every 5 during the reading,
// every 15 after it. Each request also lets the server end readings whose
// minutes are used up and charge ended ones.
const pace = computed(() => (!view.value || view.value.status === 'pending' ? 3000 : view.value.ended && view.value.billedMinutes !== null ? 15_000 : 5000));
let timer: ReturnType<typeof setInterval> | undefined;
watch(
  pace,
  (ms) => {
    clearInterval(timer);
    timer = setInterval(() => void load(), ms);
  },
  { immediate: true },
);
onMounted(() => void load());
onBeforeUnmount(() => clearInterval(timer));

// When the server says the reading has ended (its minutes are used up, or
// the other side ended it), the page leaves the call by itself. The server
// closes the room as well, for anyone whose page does not.
watch([() => view.value?.ended, connected], ([ended, inCall]) => {
  if (ended && inCall) void call.leave();
});

const other = computed(() => (props.role === 'reader' ? (view.value?.clientName ?? 'The client') : 'The reader'));
const left = computed(() => (view.value ? Math.max(0, view.value.maxMinutes * 60 - view.value.togetherSeconds) : 0));
</script>

<template>
  <p v-if="error && !view" role="alert">{{ error === 'no such reading' ? 'This reading does not exist, or it was started in another browser.' : error }}</p>
  <p v-else-if="!view">Loading...</p>
  <template v-else>
    <dl class="booking">
      <template v-if="role === 'reader'">
        <dt>Client</dt>
        <dd>{{ view.clientName }}</dd>
      </template>
      <dt>Price</dt>
      <dd>
        {{ money(view.pricePerMinute, view.currency) }} a minute, up to {{ view.maxMinutes }} minutes ({{ money(view.pricePerMinute * view.maxMinutes, view.currency) }} held on the card)
      </dd>
      <dt>Status</dt>
      <dd role="status" :data-status="view.status">{{ statusText(view) }}</dd>
      <template v-if="view.status !== 'pending' && view.status !== 'expired'">
        <dt>Together</dt>
        <dd data-testid="together">
          {{ clock(view.togetherSeconds) }}, {{ view.minutesSoFar }} {{ view.minutesSoFar === 1 ? 'minute' : 'minutes' }} so far<template v-if="!view.ended && view.togetherSeconds > 0">, {{ clock(left) }} left</template>
        </dd>
      </template>
    </dl>

    <p v-if="view.status === 'pending' && view.checkoutUrl">Closed the payment page? <a :href="view.checkoutUrl">Go back to the payment</a>.</p>

    <p v-if="note" class="note">{{ note }}</p>

    <p v-if="view.status === 'authorized' && !view.ended && !connected" class="controls">
      <button id="join" :disabled="joining" @click="call.join()">{{ joining ? 'Joining...' : 'Join the reading' }}</button>
      <button id="end" @click="call.end()">{{ view.togetherSeconds > 0 ? 'End the reading' : 'Cancel the reading' }}</button>
    </p>

    <template v-if="connected">
      <div class="controls">
        <button id="end" @click="call.end()">End the reading</button>
        <!-- Some browsers do not play sound until the user clicks something. -->
        <button v-if="playbackBlocked" @click="call.resumePlayback()">Play sound</button>
        <span>{{ reconnecting ? 'Reconnecting...' : peer ? 'Connected. Minutes count while you are both here.' : `Waiting for ${other} to join...` }}</span>
      </div>
      <p v-if="moderationPaused" role="status" class="paused">Moderation is paused, so video in this call is not being checked right now.</p>
      <div class="stage">
        <ReadingTile :participant="peer" :label="other" :version="version" />
        <ReadingTile :participant="local" label="You" :version="version" />
      </div>
    </template>
  </template>
</template>
