<script setup lang="ts">
// Interviewers sign in and schedule here. Candidates open the link they were sent.
interface Row {
  id: string;
  candidateName: string;
  position: string;
  consentAt: number | null;
  finishedAt: number | null;
}

const { interviewer, refresh: refreshSession } = await useInterviewer();
const { data: interviews, refresh: refreshList } = await useFetch<Row[]>('/api/interviews', { key: 'interviews', default: () => [] });

const name = ref('');
const passcode = ref('');
const candidateName = ref('');
const position = ref('');
const link = ref('');
const error = ref('');

async function signIn() {
  error.value = '';
  try {
    await $fetch('/api/session', { method: 'POST', body: { name: name.value, passcode: passcode.value } });
    passcode.value = '';
    await refreshSession();
    await refreshList();
  } catch (err) {
    error.value = describeError(err);
  }
}

async function signOut() {
  await $fetch('/api/session', { method: 'DELETE' });
  await refreshSession();
}

async function schedule() {
  error.value = '';
  try {
    const r = await $fetch<{ candidateLink: string }>('/api/interviews', { method: 'POST', body: { candidateName: candidateName.value, position: position.value } });
    link.value = new URL(r.candidateLink, location.href).href;
    candidateName.value = '';
    position.value = '';
    await refreshList();
  } catch (err) {
    error.value = describeError(err);
  }
}

const stateOf = (i: Row) => (i.finishedAt ? 'finished' : i.consentAt ? 'consent given' : 'scheduled');
</script>

<template>
  <h1>Video interviews</h1>
  <template v-if="!interviewer">
    <p>Interviewers sign in here. Candidates open the link they were sent.</p>
    <form @submit.prevent="signIn">
      <label>Your name <input id="iv-name" v-model="name" required maxlength="60" /></label>
      <label>Interviewer passcode <input id="iv-passcode" v-model="passcode" type="password" required /></label>
      <button id="sign-in">Sign in</button>
    </form>
  </template>
  <template v-else>
    <p class="controls">Signed in as {{ interviewer.name }} <button id="sign-out" @click="signOut">Sign out</button></p>
    <h2>Schedule an interview</h2>
    <form @submit.prevent="schedule">
      <label>Candidate <input id="candidate-name" v-model="candidateName" required maxlength="80" /></label>
      <label>Position <input id="position" v-model="position" required maxlength="80" /></label>
      <button id="schedule">Schedule</button>
    </form>
    <p v-if="link">
      Send this link to the candidate:
      <input id="candidate-link" class="wide" readonly :value="link" @focus="($event.target as HTMLInputElement).select()" />
    </p>
    <h2>Interviews</h2>
    <table>
      <tbody>
        <tr v-for="i in interviews" :key="i.id">
          <td>{{ i.candidateName }}</td>
          <td>{{ i.position }}</td>
          <td>{{ stateOf(i) }}</td>
          <td>
            <NuxtLink :to="`/interview/${i.id}`">Open</NuxtLink> · <NuxtLink :to="`/interview/${i.id}/summary`">Summary</NuxtLink>
          </td>
        </tr>
      </tbody>
    </table>
  </template>
  <p v-if="error" role="alert">{{ error }}</p>
</template>
