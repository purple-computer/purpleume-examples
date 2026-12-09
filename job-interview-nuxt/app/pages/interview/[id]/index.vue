<script setup lang="ts">
// The interviewer page: the call and panel chat on the left, the recording
// and the scorecard on the right. Panel members only.
interface Data {
  id: string;
  candidateName: string;
  position: string;
  card: { scores: Record<string, number>; notes: string } | null;
}

const route = useRoute();
const id = String(route.params.id);
const { interviewer } = await useInterviewer();
if (!interviewer.value) await navigateTo('/');

const { data, error } = await useFetch<Data>(`/api/interviews/${id}`);
if (error.value?.statusCode === 404) throw createError({ statusCode: 404, statusMessage: 'No such interview', fatal: true });
</script>

<template>
  <template v-if="data">
    <h1>{{ data.candidateName }}: {{ data.position }}</h1>
    <p>
      <NuxtLink to="/">All interviews</NuxtLink> · <NuxtLink :to="`/interview/${id}/summary`">Summary</NuxtLink>
    </p>
    <div class="room">
      <InterviewerRoom :id="id" />
      <div class="side">
        <RecordingPanel :id="id" />
        <ScorecardPanel :id="id" :initial="data.card" />
      </div>
    </div>
  </template>
</template>
