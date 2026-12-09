<script setup lang="ts">
// /visit/<id>: the patient's page. The check, the waiting room, then the
// visit. The waiting room asks the server for the visit's status; the token
// route answers only once the clinician has pressed Admit.
type Phase = 'check' | 'waiting' | 'call' | 'ended';

const id = String(useRoute().params.id ?? '');
const phase = ref<Phase>('check');
const name = ref('');
const note = ref('');
const busy = ref(false);
let timer: ReturnType<typeof setInterval> | undefined;

function show(status: string) {
  if (status === 'admitted') phase.value = 'call';
  else if (status === 'ended') phase.value = 'ended';
  else phase.value = 'waiting';
  if (phase.value !== 'waiting') clearInterval(timer);
}

async function poll() {
  try {
    show((await $fetch<{ status: string }>(`/api/visits/${id}/status`)).status);
  } catch (err) {
    note.value = describeError(err);
  }
}

async function checkIn() {
  busy.value = true;
  note.value = '';
  try {
    const { status } = await $fetch<{ status: string }>(`/api/visits/${id}/check-in`, { method: 'POST', body: { name: name.value } });
    show(status);
    if (phase.value === 'waiting') timer = setInterval(() => void poll(), 3000);
  } catch (err) {
    note.value = describeError(err);
  } finally {
    busy.value = false;
  }
}

function ended(reason: string) {
  phase.value = 'ended';
  if (reason !== 'room_closed' && reason !== 'client_initiated') note.value = `The connection ended (${reason}). Open the link again to come back.`;
}

onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <section v-if="phase === 'check'">
    <PreVisitCheck />
    <form @submit.prevent="checkIn">
      <label>Your name <input id="name" v-model="name" required maxlength="40" autocomplete="name" /></label>
      <button id="ready" :disabled="busy">I am ready</button>
    </form>
  </section>
  <p v-else-if="phase === 'waiting'" id="waiting" class="banner">You are in the waiting room. The clinician will let you in shortly.</p>
  <VisitCall v-else-if="phase === 'call'" :token-path="`/api/visits/${id}/token`" other="the clinician" @ended="ended" />
  <p v-else id="ended" class="status">The visit has ended. You can close this page.</p>
  <p v-if="note" class="error">{{ note }}</p>
</template>
