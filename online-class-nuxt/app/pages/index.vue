<script setup lang="ts">
// The two forms: join a class with its code, or start one as the teacher.
// Rendered on the server like any Nuxt page: it has nothing to do with the SDK.
const route = useRoute();
// Why the visitor is back here (the class ended, they left), set by /class.
const note = useState('class-note', () => '');

// After a reload, go back into the class the cookie belongs to.
const { data: me } = await useFetch<{ role: string | null; ended?: boolean }>('/api/me', { key: 'me-home' });
if (me.value?.role) await navigateTo('/class');
if (me.value?.ended && !note.value) note.value = 'The class has ended.';

// A link from the teacher, /?code=K7MQ2D, fills in the code.
const code = ref(typeof route.query.code === 'string' ? route.query.code.toUpperCase() : '');
const name = ref('');
const passcode = ref('');
const busy = ref(false);

async function submit(path: string, body: Record<string, string>): Promise<void> {
  busy.value = true;
  try {
    await $fetch(path, { method: 'POST', body });
    note.value = '';
    await navigateTo('/class');
  } catch (err) {
    // $fetch errors carry the route's JSON answer in data.
    const data = (err as { data?: { error?: string }; statusCode?: number }).data;
    note.value = data?.error ?? `The server answered ${(err as { statusCode?: number }).statusCode ?? 'with an error'}.`;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <p v-if="note" class="note" role="status">{{ note }}</p>
  <div class="forms">
    <form aria-label="Join as a student" @submit.prevent="submit('/api/join', { code, name })">
      <h2>Join a class</h2>
      <label>Class code <input id="code" v-model="code" maxlength="6" autocomplete="off" required @input="code = code.toUpperCase()" /></label>
      <label>Your name <input id="name" v-model="name" maxlength="40" required /></label>
      <button id="join" :disabled="busy">Join</button>
    </form>

    <!-- Stands in for your sign-in: replace it with your own accounts. -->
    <form aria-label="Start a class as the teacher" @submit.prevent="submit('/api/teacher', { passcode })">
      <h2>Teach a class</h2>
      <label>Teacher passcode <input id="passcode" v-model="passcode" type="password" required /></label>
      <button id="start" :disabled="busy">Start a class</button>
    </form>
  </div>
</template>
