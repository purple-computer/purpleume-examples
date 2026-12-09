<script setup lang="ts">
// The interviewer's side of the call: video, Remove, and panel chat sent with
// `to` the other interviewers. Rendered in the browser only.
const props = defineProps<{ id: string }>();

const status = ref('');
const text = ref('');
const chatError = ref('');

// The token route checks the session cookie; the SDK asks again when it reconnects.
const getToken = async () => (await $fetch<{ token: string }>(`/api/interviews/${props.id}/token`, { method: 'POST', body: {} })).token;
const room = useInterviewRoom({ getToken, messages: true, onEnd: (note) => (status.value = note) });
const joined = computed(() => room.state.value !== 'idle');

async function remove(identity: string, name: string) {
  try {
    await $fetch(`/api/interviews/${props.id}/remove`, { method: 'POST', body: { identity } });
    room.note.value = `Removed ${name}`;
  } catch (err) {
    room.note.value = describeError(err);
  }
}

async function sendLine() {
  const line = text.value.trim();
  if (!line) return;
  try {
    await room.send(line);
    text.value = '';
    chatError.value = '';
  } catch (err) {
    chatError.value = describeError(err);
  }
}
</script>

<template>
  <div v-if="!joined">
    <p class="controls">
      <button id="join" @click="room.join()">Join the interview</button>
      <span role="status">{{ status }}</span>
    </p>
  </div>
  <div v-else>
    <p v-if="room.state.value === 'connecting'" role="status">Connecting...</p>
    <section>
      <p class="controls">
        <button id="leave" @click="room.leave()">Leave</button>
        <button id="mute" @click="room.toggleMicrophone()">{{ room.micMuted.value ? 'Unmute' : 'Mute' }}</button>
        <button v-if="room.playbackBlocked.value" @click="room.resumePlayback()">Play sound</button>
        <span v-if="room.recording.value" id="rec-badge" class="recording">Recording</span>
        <span id="room-note" role="status">{{ room.note.value }}</span>
      </p>
      <div class="tiles">
        <PersonTile
          v-for="p in room.people.value"
          :key="p.identity"
          :person="p"
          :label="p.isLocal ? '(you)' : isInterviewer(p.identity) ? '(panel)' : '(candidate)'"
        >
          <button v-if="!p.isLocal" class="remove" @click="remove(p.identity, p.name)">Remove</button>
        </PersonTile>
      </div>
    </section>
    <section class="side">
      <section>
        <h2>Panel chat (the candidate does not see it)</h2>
        <ol id="panel-lines" class="lines">
          <li v-for="l in room.lines.value" :key="l.id">
            <strong>{{ l.from }}</strong> {{ l.payload }}
          </li>
        </ol>
        <form @submit.prevent="sendLine">
          <input
            id="panel-text"
            v-model="text"
            maxlength="1000"
            :placeholder="room.panelTo.value ? 'To the panel' : 'No other interviewer here'"
            :disabled="!room.canSend.value || !room.panelTo.value"
          />
          <button id="panel-send" :disabled="!room.canSend.value || !room.panelTo.value || !text.trim()">Send</button>
        </form>
        <p v-if="chatError" role="alert">{{ chatError }}</p>
      </section>
    </section>
  </div>
</template>
