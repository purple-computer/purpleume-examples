<script setup lang="ts">
// /clinic/visit/<id>: the clinician in the visit, with End visit.
definePageMeta({ middleware: 'clinician' });

const id = String(useRoute().params.id ?? '');
const ended = ref('');

async function endVisit() {
  await $fetch(`/api/clinic/visits/${id}/end`, { method: 'POST' }).catch(() => undefined);
  await navigateTo('/clinic');
}
</script>

<template>
  <p v-if="ended" class="status">The visit is over for this page ({{ ended }}). <NuxtLink to="/clinic">Back to the clinic</NuxtLink></p>
  <VisitCall v-else :token-path="`/api/clinic/visits/${id}/token`" other="the patient" @ended="ended = $event || 'left'">
    <template #actions>
      <button id="end" type="button" class="secondary" @click="endVisit">End visit</button>
    </template>
  </VisitCall>
</template>
