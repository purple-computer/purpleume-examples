<script setup lang="ts">
// Browser only (the .client suffix): this component and the SDK it imports
// through useLesson never run during server rendering. The join form, the two
// videos, Leave and Mute, and the board.
const props = defineProps<{ link: string; studentUrl: string }>();
const lesson = useLesson(props.link);
const { seat, tiles, state, error, leftReason, micMuted, playbackBlocked } = lesson;
const name = useState('display-name', () => '');

function join() {
  name.value = name.value.trim();
  void lesson.join(name.value);
}

function select(e: Event) {
  (e.target as HTMLInputElement).select();
}
</script>

<template>
  <template v-if="state === 'idle'">
    <p v-if="studentUrl">Send this link to the student: <input id="student-link" class="wide" readonly :value="studentUrl" @focus="select" /></p>
    <form @submit.prevent="join">
      <label>Your name <input id="name" v-model="name" required maxlength="40" autocomplete="nickname" /></label>
      <button id="join">Join the lesson</button>
    </form>
  </template>
  <p v-else-if="state === 'connecting'" id="status" class="status">Joining the lesson...</p>
  <p v-else-if="state === 'disconnected'" id="status" class="status">
    Left the lesson: {{ leftReason || 'not connected' }}. <NuxtLink to="/">Start page</NuxtLink>
  </p>
  <div v-else class="lesson">
    <section id="people" class="people">
      <ParticipantTile v-for="tile in tiles" :key="tile.identity" :tile="tile" />
      <p class="controls">
        <button id="leave" type="button" class="secondary" @click="lesson.leave()">Leave</button>
        <button id="mute" type="button" class="secondary" @click="lesson.toggleMicrophone()">{{ micMuted ? 'Unmute' : 'Mute' }}</button>
        <button v-if="playbackBlocked" type="button" @click="lesson.resumePlayback()">Play sound</button>
      </p>
      <p id="status" class="status">
        {{ state === 'reconnecting' ? 'Reconnecting: the board is read-only' : `In the lesson as the ${seat?.role}` }}
      </p>
      <p v-if="studentUrl" class="small">Student link: <input readonly :value="studentUrl" @focus="select" /></p>
    </section>
    <LessonWhiteboard :lesson="lesson" />
  </div>
  <p v-if="error" class="error">{{ error }}</p>
</template>
