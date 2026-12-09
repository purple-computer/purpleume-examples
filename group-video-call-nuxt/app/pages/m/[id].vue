<script setup lang="ts">
// /m/<id>: the meeting link. The page renders on the server; an id this
// server did not make is a 404 here, and the token route checks it again,
// since that check is the one that matters.
import type { Devices } from '~/composables/useMeeting';

const route = useRoute();
const id = String(route.params.id ?? '');
const { error } = await useFetch(`/api/meetings/${id}`, { key: `meeting-${id}` });
if (error.value) throw createError({ statusCode: 404, statusMessage: 'No such meeting', fatal: true });

// null: in the lobby. The lobby hands over the chosen devices to the call.
const devices = ref<Devices | null>(null);
const note = ref('');

function end(why: string) {
  devices.value = null;
  note.value = why;
}
</script>

<template>
  <div class="wide">
    <MeetingLobby v-if="!devices" :id="id" :note="note" @join="(d) => ((note = ''), (devices = d))" />
    <MeetingCall v-else :id="id" :devices="devices" @end="end" />
  </div>
</template>
