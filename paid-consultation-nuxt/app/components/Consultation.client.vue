<script setup lang="ts">
// The consultation for either side: the booking's status, a countdown, and
// the call, with @purpleume/rtc. Everything it may do comes from the server;
// the page only shows the times the server sent. The .client suffix keeps it
// out of server rendering.
import { moderationPaused, useConsultation, type Role } from '~/composables/useConsultation';
import { canJoin, statusText } from '~/utils/booking';

const props = defineProps<{ bookingId: string; role: Role }>();
const { view, error, note, room, version, joining, now, join, leave, resumePlayback } = useConsultation(props.bookingId, props.role);

const other = computed(() => (props.role === 'consultant' ? (view.value?.clientName ?? 'Client') : 'Consultant'));
// Read `version` so these follow the room's changes in place.
const call = computed(() => {
  void version.value;
  const r = room.value;
  if (!r) return null;
  return {
    peer: [...r.remoteParticipants.values()][0],
    local: r.localParticipant,
    reconnecting: r.state === 'reconnecting',
    playbackBlocked: r.playbackBlockedElements.length > 0,
    paused: moderationPaused(r),
  };
});
</script>

<template>
  <p v-if="error && !view" role="alert">
    {{ error === 'no such booking' ? 'This booking does not exist, or it was made in another browser.' : error }}
  </p>
  <p v-else-if="!view">Loading...</p>
  <template v-else>
    <dl class="booking">
      <dt>When</dt>
      <dd>{{ formatTime(view.start) }} to {{ formatClock(view.end) }}</dd>
      <template v-if="role === 'consultant'">
        <dt>Client</dt>
        <dd>{{ view.clientName }}</dd>
      </template>
      <dt>Status</dt>
      <dd id="status" role="status" :data-status="view.status">{{ statusText(view, now) }}</dd>
    </dl>

    <p v-if="view.status === 'pending' && view.checkoutUrl">
      Closed the payment page? <a :href="view.checkoutUrl">Go back to the payment</a>.
    </p>

    <p v-if="note" class="note">{{ note }}</p>

    <button v-if="view.status === 'paid' && !room && now < view.end" id="join" type="button" :disabled="!canJoin(view, now) || joining" @click="join">
      {{ joining ? 'Joining...' : 'Join the consultation' }}
    </button>

    <template v-if="call">
      <div class="controls">
        <button id="leave" type="button" @click="leave">Leave</button>
        <!-- Some browsers do not play sound until the user clicks something. -->
        <button v-if="call.playbackBlocked" type="button" @click="resumePlayback">Play sound</button>
        <span id="call-status">{{ call.reconnecting ? 'Reconnecting...' : call.peer ? 'Connected.' : `Waiting for ${other} to join...` }}</span>
      </div>
      <p v-if="call.paused" role="status" class="paused">Moderation is paused, so video in this call is not being checked right now.</p>
      <div class="stage">
        <ParticipantTile id="peer" :participant="call.peer" :label="other" :version="version" />
        <ParticipantTile id="me" :participant="call.local" label="You" :version="version" />
      </div>
    </template>
  </template>
</template>
