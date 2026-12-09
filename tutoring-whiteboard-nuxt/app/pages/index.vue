<script setup lang="ts">
// The tutor types the passcode and opens a lesson; the page moves to the
// tutor's link. Rendered on the server like any Nuxt page: it has nothing to
// do with the SDK.
const passcode = ref('');
const busy = ref(false);
const error = ref('');
// The student's link goes along in shared state, for the tutor to copy on the lesson page.
const studentLink = useState('student-link', () => '');

async function open() {
  busy.value = true;
  error.value = '';
  try {
    const links = await $fetch<{ room: string; tutor: string; student: string }>('/api/lesson', { method: 'POST', body: { passcode: passcode.value } });
    studentLink.value = links.student;
    await navigateTo({ path: '/lesson', hash: `#lesson=${links.tutor}` });
  } catch (err) {
    error.value = describeError(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form @submit.prevent="open">
    <label>Tutor passcode <input id="passcode" v-model="passcode" type="password" required autocomplete="current-password" /></label>
    <button id="open" :disabled="busy">Open a lesson</button>
  </form>
  <p id="status" class="status error">{{ error }}</p>
</template>
