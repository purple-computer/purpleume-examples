<script setup lang="ts">
// /clinic: the visits, who is waiting and for how long, Admit, Join and End visit.
definePageMeta({ middleware: 'clinician' });

interface ClinicVisit {
  id: string;
  path: string;
  status: 'open' | 'waiting' | 'admitted' | 'ended';
  name?: string;
  waitingSince?: number;
  roomStartedAt?: number;
  roomFinishedAt?: number;
}

const { data, refresh, error } = await useFetch<{ visits: ClinicVisit[]; now: number }>('/api/clinic/visits');
const origin = useRequestURL().origin;
const note = ref('');

// The waiting list is asked for every three seconds while the page is open.
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => (timer = setInterval(() => void refresh(), 3000)));
onBeforeUnmount(() => clearInterval(timer));

const minutes = (since: number | undefined) => (since && data.value ? Math.max(0, Math.floor((data.value.now - since) / 60000)) : 0);
const time = (at: number | undefined) => (at ? new Date(at).toLocaleTimeString() : '');

async function act(path: string) {
  note.value = '';
  try {
    await $fetch(path, { method: 'POST' });
  } catch (err) {
    note.value = describeError(err);
  }
  await refresh();
}

async function admit(v: ClinicVisit) {
  await act(`/api/clinic/visits/${v.id}/admit`);
  if (!note.value) await navigateTo(`/clinic/visit/${v.id}`);
}

async function signOut() {
  await $fetch('/api/clinic/session', { method: 'DELETE' });
  await navigateTo('/clinic/sign-in');
}
</script>

<template>
  <div class="controls">
    <button id="new-visit" type="button" @click="act('/api/clinic/visits')">New visit</button>
    <button type="button" class="secondary" @click="signOut">Sign out</button>
  </div>
  <p v-if="note || error" class="error">{{ note || describeError(error) }}</p>
  <table id="visits">
    <tbody>
      <tr v-for="v in data?.visits ?? []" :key="v.id" :data-status="v.status">
        <td><input class="link" readonly :value="origin + v.path" @focus="($event.target as HTMLInputElement).select()" /></td>
        <td>{{ v.name ?? 'Nobody yet' }}</td>
        <td class="state">
          <template v-if="v.status === 'waiting'">Waiting for {{ minutes(v.waitingSince) }} min</template>
          <template v-else-if="v.status === 'admitted'">In the visit</template>
          <template v-else-if="v.status === 'ended'">Ended</template>
          <template v-else>Link not opened</template>
          <!-- In the browser's time zone, so rendered in the browser only. -->
          <ClientOnly>
            <small v-if="v.roomStartedAt"> started {{ time(v.roomStartedAt) }}</small>
            <small v-if="v.roomFinishedAt">, finished {{ time(v.roomFinishedAt) }}</small>
          </ClientOnly>
        </td>
        <td>
          <button v-if="v.status === 'waiting'" class="admit" type="button" @click="admit(v)">Admit</button>
          <NuxtLink v-if="v.status === 'admitted'" class="join" :to="`/clinic/visit/${v.id}`">Join</NuxtLink>
          <button v-if="v.status !== 'ended'" class="end secondary" type="button" @click="act(`/api/clinic/visits/${v.id}/end`)">End visit</button>
        </td>
      </tr>
    </tbody>
  </table>
</template>
