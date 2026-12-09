<script setup lang="ts">
// The room itself. The .client suffix keeps it out of server rendering:
// WebRTC exists only in the browser.
const props = defineProps<{ roomId: string; hostIdentity: string }>();

const { room, version, role, phase, note, hands, handRaised, mutedByHost, speaking, view, raiseHand, toggleMute, host, endRoom, leave, resumeAudio } = useAudioRoom(props.roomId, props.hostIdentity);

const isHost = computed(() => role.value === 'host');
const nameOf = (identity: string) => room.value?.remoteParticipants.get(identity)?.name ?? identity;

// Some browsers play no sound, and measure no levels, until the user clicks.
function playSound() {
  void room.value?.resumePlayback();
  resumeAudio();
}
</script>

<template>
  <div @click.capture="resumeAudio()">
    <p role="status" class="status">
      <template v-if="phase === 'connecting'">Connecting...</template>
      <template v-else-if="phase === 'live'">{{ view.reconnecting ? 'Reconnecting...' : isHost ? 'You are hosting.' : role === 'speaker' ? 'You are on stage.' : 'You are listening.' }}</template>
      <template v-else>Not in the room.</template>
      <template v-if="note">{{ ' ' }}<span class="note">{{ note }}</span></template>
    </p>

    <div v-if="phase === 'live'" class="controls">
      <button v-if="role !== 'listener'" id="mute-self" type="button" @click="toggleMute()">{{ view.micMuted ? 'Unmute' : 'Mute' }}</button>
      <button v-if="role === 'listener'" id="hand" type="button" :disabled="!view.canSend" @click="raiseHand(!handRaised)">{{ handRaised ? 'Lower hand' : 'Raise hand' }}</button>
      <button v-if="view.playbackBlocked" type="button" @click="playSound()">Play sound</button>
      <button id="leave" type="button" @click="leave()">Leave</button>
      <button v-if="isHost" id="end" type="button" @click="endRoom()">End room</button>
    </div>

    <template v-if="room">
      <h2>On stage</h2>
      <ul class="stage">
        <SpeakerTile
          v-for="p in view.stage"
          :key="p.identity"
          :person="p"
          :host="p.identity === hostIdentity"
          :speaking="speaking.includes(p.identity)"
          :version="version"
        >
          <span v-if="isHost && !p.isLocal" class="actions">
            <button v-if="mutedByHost.includes(p.identity)" type="button" data-action="unmute" @click="host('unmute', p.identity)">Unmute</button>
            <button v-else type="button" data-action="mute" @click="host('mute', p.identity)">Mute</button>
            <button type="button" data-action="audience" @click="host('audience', p.identity)">To audience</button>
            <button type="button" data-action="remove" @click="host('remove', p.identity)">Remove</button>
          </span>
        </SpeakerTile>
      </ul>

      <section v-if="isHost && hands.length" class="hands">
        <h2>Raised hands</h2>
        <ol>
          <li v-for="id in hands" :key="id" :data-identity="id">
            {{ nameOf(id) }}
            <button type="button" data-action="invite" @click="host('invite', id)">Invite to speak</button>
          </li>
        </ol>
      </section>

      <h2>Listening: <span id="listeners">{{ view.audience.length }}</span></h2>
      <ul v-if="isHost" class="audience">
        <li v-for="p in view.audience" :key="p.identity" :data-identity="p.identity">
          {{ p.name ?? p.identity }}{{ p.isLocal ? ' (you)' : '' }}
          <button type="button" data-action="invite" @click="host('invite', p.identity)">Invite</button>
          <button type="button" data-action="remove" @click="host('remove', p.identity)">Remove</button>
        </li>
      </ul>
    </template>
    <p v-else-if="phase === 'ended'"><NuxtLink to="/">Back to the rooms</NuxtLink></p>
  </div>
</template>
