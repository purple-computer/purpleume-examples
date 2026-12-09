<script setup lang="ts">
// The visit itself, the same for both sides: the other person large, yourself
// small, mute buttons and a chat. Browser only (the .client suffix): this
// component and the SDK it imports through useVisitCall never run during
// server rendering.
const props = defineProps<{ tokenPath: string; other: string }>();
const emit = defineEmits<{ ended: [reason: string] }>();
const call = useVisitCall(props.tokenPath);
const { peer, self, lines, status, error, endReason, peerLeft, micMuted, cameraOff, soundBlocked } = call;
const draft = ref('');

onMounted(() => void call.join());
watch(status, (s) => {
  if (s === 'disconnected') emit('ended', endReason.value);
});

async function send() {
  const text = draft.value;
  draft.value = '';
  await call.say(text);
}
</script>

<template>
  <section class="call">
    <p id="call-status" class="status">
      <template v-if="status === 'connecting'">Joining the visit...</template>
      <template v-else-if="status === 'reconnecting'">Your connection dropped. Reconnecting...</template>
      <template v-else-if="status === 'connected' && peer">In the visit with {{ other }}.</template>
      <template v-else-if="status === 'connected' && peerLeft">{{ other }} left the visit ({{ peerLeft }}). They can come back while the visit is open.</template>
      <template v-else-if="status === 'connected'">Waiting for {{ other }} to join...</template>
    </p>
    <p v-if="error" class="error">{{ error }}</p>
    <button v-if="soundBlocked" id="sound" type="button" @click="call.resumeSound">Turn on sound</button>
    <div class="visit">
      <ParticipantTile v-if="peer" id="peer" :tile="{ ...peer, name: other }" />
      <div v-else id="peer" class="tile empty" />
      <ParticipantTile v-if="self" id="self" :tile="self" class="self" />
    </div>
    <div class="controls">
      <button id="mute" type="button" :disabled="status !== 'connected'" @click="call.toggleMicrophone">{{ micMuted ? 'Unmute' : 'Mute' }}</button>
      <button id="camera" type="button" :disabled="status !== 'connected'" @click="call.toggleCamera">{{ cameraOff ? 'Camera on' : 'Camera off' }}</button>
      <slot name="actions" />
    </div>
    <ul id="lines" class="lines">
      <li v-for="(line, i) in lines" :key="i"><b>{{ line.who }}:</b> {{ line.text }}</li>
    </ul>
    <form id="chat-form" @submit.prevent="send">
      <input id="chat-input" v-model="draft" maxlength="500" autocomplete="off" placeholder="Message" :disabled="status !== 'connected'" />
      <button type="submit" :disabled="status !== 'connected' || !draft.trim()">Send</button>
    </form>
  </section>
</template>
