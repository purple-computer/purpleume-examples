<script setup lang="ts">
// The call: the grid with pages, the presenter layout, mute, camera, screen
// share, device menus and leave. Browser only (the .client suffix): this
// component and the SDK it uses through useMeeting never run on the server.
import type { Devices } from '~/composables/useMeeting';

const props = defineProps<{ id: string; devices: Devices }>();
const emit = defineEmits<{ end: [note: string] }>();

const meeting = useMeeting(props.id, (note) => emit('end', note));
const { state, note, pending, participants, screen, micMuted, cameraOn, sharing, playbackBlocked, cameraDevices, microphoneDevices } = meeting;
const speaker = useActiveSpeaker(participants);
const page = ref(0);

const grid = computed(() => pageOf(participants.value, page.value));
const pages = computed(() => pageCount(participants.value.length));
const cols = computed(() => columns(grid.value.items.length));

onMounted(() => void meeting.join(props.devices));
</script>

<template>
  <p v-if="state === 'connecting'" role="status">Joining...</p>
  <template v-else>
    <p v-if="state === 'reconnecting'" class="banner" role="status">Connection lost. Reconnecting...</p>
    <button v-if="playbackBlocked" type="button" @click="meeting.resumePlayback()">Turn on the sound</button>

    <!-- Presenter layout: the shared screen large, every camera in a strip. -->
    <div v-if="screen" class="presenter">
      <figure class="stage" data-source="screen" :data-identity="screen.identity">
        <MediaTrack :track="screen.track" />
        <figcaption>{{ screen.isLocal ? 'Your screen' : `${screen.name}'s screen` }}</figcaption>
      </figure>
      <div class="strip">
        <ParticipantTile v-for="p in participants" :key="p.identity" :tile="p" :speaking="p.identity === speaker" />
      </div>
    </div>
    <template v-else>
      <div class="grid" :style="{ gridTemplateColumns: `repeat(${cols}, 1fr)` }">
        <ParticipantTile v-for="p in grid.items" :key="p.identity" :tile="p" :speaking="p.identity === speaker" />
      </div>
      <p v-if="pages > 1" class="pages">
        <button type="button" :disabled="grid.page === 0" @click="page = grid.page - 1">Previous</button>
        Page {{ grid.page + 1 }} of {{ pages }}
        <button type="button" :disabled="grid.page === pages - 1" @click="page = grid.page + 1">Next</button>
      </p>
    </template>

    <div class="controls">
      <button id="mute" type="button" :disabled="pending" @click="meeting.toggleMicrophone()">{{ micMuted ? 'Unmute' : 'Mute' }}</button>
      <button id="camera" type="button" :disabled="pending" @click="meeting.toggleCamera()">{{ cameraOn ? 'Stop camera' : 'Start camera' }}</button>
      <!-- The browser opens its screen picker only from a click. -->
      <button id="share" type="button" :disabled="pending || (screen !== undefined && !screen.isLocal)" @click="meeting.toggleScreen()">
        {{ sharing ? 'Stop sharing' : 'Share screen' }}
      </button>
      <!-- The menus update when a headset or webcam is plugged in or removed. -->
      <select aria-label="Camera" @change="meeting.switchCamera(($event.target as HTMLSelectElement).value)">
        <option value="" disabled selected>Camera</option>
        <option v-for="(d, i) in cameraDevices" :key="d.deviceId || i" :value="d.deviceId">{{ d.label || `Camera ${i + 1}` }}</option>
      </select>
      <select aria-label="Microphone" @change="meeting.switchMicrophone(($event.target as HTMLSelectElement).value)">
        <option value="" disabled selected>Microphone</option>
        <option v-for="(d, i) in microphoneDevices" :key="d.deviceId || i" :value="d.deviceId">{{ d.label || `Microphone ${i + 1}` }}</option>
      </select>
      <button id="leave" type="button" @click="meeting.leave()">Leave</button>
    </div>
    <p v-if="note" role="alert">{{ note }}</p>
  </template>
</template>
