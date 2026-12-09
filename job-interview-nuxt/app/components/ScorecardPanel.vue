<script setup lang="ts">
// The signed-in interviewer's own scores and notes, saved as they type.
interface Card {
  scores: Record<string, number>;
  notes: string;
}
const props = defineProps<{ id: string; initial: Card | null }>();

const card = reactive<Card>({ scores: { ...(props.initial?.scores ?? {}) }, notes: props.initial?.notes ?? '' });
const saved = ref(props.initial ? 'Saved' : '');

function setScore(criterion: string, value: string) {
  if (value) card.scores[criterion] = Number(value);
  else delete card.scores[criterion];
}

// Saved 0.7 seconds after the last change.
let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  card,
  () => {
    saved.value = 'Saving...';
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        await $fetch(`/api/interviews/${props.id}/scorecard`, { method: 'PUT', body: { scores: { ...card.scores }, notes: card.notes } });
        saved.value = 'Saved';
      } catch (err) {
        saved.value = `Not saved: ${describeError(err)}`;
      }
    }, 700);
  },
  { deep: true },
);
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <section class="scores">
    <h2>Your scorecard</h2>
    <label v-for="c in CRITERIA" :key="c">
      {{ c }}
      <select :value="card.scores[c] ?? ''" :data-criterion="c" @change="setScore(c, ($event.target as HTMLSelectElement).value)">
        <option value="">-</option>
        <option v-for="n in 5" :key="n" :value="n">{{ n }}</option>
      </select>
    </label>
    <textarea id="notes" v-model="card.notes" rows="6" maxlength="5000" placeholder="Notes" />
    <p id="saved">{{ saved }}</p>
  </section>
</template>
