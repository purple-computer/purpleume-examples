<script setup lang="ts">
// Start a party, the invite link, the join form, and the party itself.
import { errorOf, inviteFromHash, join, startParty, type Session } from '~/utils/session';

useHead({ title: 'Watch party', htmlAttrs: { lang: 'en' } });

// The invite lives after #invite= in the address, which only the browser reads.
const invite = ref<string | null>(null);
const session = shallowRef<Session | null>(null);
const status = ref('');
const busy = ref(false);
const passcode = ref('');
const video = ref('');
const name = ref('');
onMounted(() => (invite.value = inviteFromHash(location.hash)));

const link = computed(() => (invite.value && import.meta.client ? `${location.origin}${location.pathname}#invite=${invite.value}` : ''));

async function run(work: () => Promise<void>): Promise<void> {
  busy.value = true;
  status.value = '';
  try {
    await work();
  } catch (err) {
    status.value = errorOf(err);
  } finally {
    busy.value = false;
  }
}

function onStart(): void {
  void run(async () => {
    const made = await startParty(passcode.value, video.value);
    history.replaceState(null, '', `#invite=${made}`);
    invite.value = made;
  });
}

function onJoin(): void {
  void run(async () => {
    session.value = await join(invite.value!, name.value);
  });
}

function copy(): void {
  if (link.value) void navigator.clipboard?.writeText(link.value);
}

function onLeft(why: string): void {
  session.value = null;
  status.value = why;
}
</script>

<template>
  <main>
    <!-- WatchParty.client.vue runs in the browser only: it uses the camera. -->
    <WatchParty v-if="session" :session="session" @left="onLeft" />
    <template v-else>
      <h1>Watch party</h1>
      <form v-if="!invite" @submit.prevent="onStart">
        <label>
          Host passcode <input id="passcode" v-model="passcode" type="password" required />
        </label>
        <label class="wide">
          Video URL <input id="video" v-model="video" type="url" required placeholder="https://.../film.mp4" />
        </label>
        <button id="start" :disabled="busy">Start a party</button>
      </form>
      <template v-else>
        <p>
          Invite link: <input id="invite-link" class="wide" readonly :value="link" @focus="($event.target as HTMLInputElement).select()" />
          <button type="button" @click="copy()">Copy</button>
        </p>
        <form @submit.prevent="onJoin">
          <label>
            Your name <input id="name" v-model="name" required maxlength="40" />
          </label>
          <button id="join" :disabled="busy">Join the party</button>
        </form>
      </template>
      <p role="status" id="status">{{ status }}</p>
    </template>
  </main>
</template>
