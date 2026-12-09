<script setup lang="ts">
// Every interviewer's scores and notes, and the recording. Panel members only.
interface Card {
  name: string;
  scores: Record<string, number>;
  notes: string;
}
interface Summary {
  candidateName: string;
  position: string;
  room: string;
  consentAt: number | null;
  finishedAt: number | null;
  recording: { state: string; files: string[]; error?: string };
  cards: Card[];
  totals: Record<string, { average: number | null; count: number }>;
}

const route = useRoute();
const id = String(route.params.id);
const { interviewer } = await useInterviewer();
if (!interviewer.value) await navigateTo('/');

const { data: s, error } = await useFetch<Summary>(`/api/interviews/${id}/summary`);
if (error.value?.statusCode === 404) throw createError({ statusCode: 404, statusMessage: 'No such interview', fatal: true });
const utc = (ms: number) => new Date(ms).toUTCString();
</script>

<template>
  <template v-if="s">
    <h1>Summary: {{ s.candidateName }}</h1>
    <p>
      {{ s.position }} · {{ s.finishedAt ? `finished ${utc(s.finishedAt)}` : 'not finished' }} · <NuxtLink to="/">All interviews</NuxtLink>
    </p>
    <table id="summary">
      <thead>
        <tr>
          <th>Criterion</th>
          <th>Average</th>
          <th v-for="(c, i) in s.cards" :key="i">{{ c.name }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="c in CRITERIA" :key="c">
          <td>{{ c }}</td>
          <td>{{ s.totals[c]?.average ?? '-' }}</td>
          <td v-for="(card, i) in s.cards" :key="i">{{ card.scores[c] ?? '-' }}</td>
        </tr>
      </tbody>
    </table>
    <h2>Notes</h2>
    <section v-for="(c, i) in s.cards" :key="i">
      <h3>{{ c.name }}</h3>
      <p class="pre">{{ c.notes || '-' }}</p>
    </section>
    <h2>Recording</h2>
    <p id="recording">
      {{ s.consentAt ? `Consent given ${utc(s.consentAt)}.` : 'No consent.' }} State: {{ s.recording.state }}.{{
        s.recording.error ? ` ${s.recording.error}` : ''
      }}
    </p>
    <ul id="files">
      <li v-for="f in s.recording.files" :key="f">
        <code>{{ f }}</code> (in <code>recordings/{{ s.room }}/</code> on the recorder)
      </li>
    </ul>
  </template>
</template>
