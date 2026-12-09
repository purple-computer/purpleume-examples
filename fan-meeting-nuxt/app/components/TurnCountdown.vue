<script setup lang="ts">
// The seconds left in the turn, with a warning in the last ten.
import { formatLeft } from '~/utils/clock';

const props = defineProps<{ endsAt: number; source?: string }>();
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => (timer = setInterval(() => (now.value = Date.now()), 250)));
onBeforeUnmount(() => clearInterval(timer));
const left = computed(() => Math.max(0, Math.ceil((props.endsAt - now.value) / 1000)));
</script>

<template>
  <span v-if="!endsAt" class="muted">The countdown starts when both of you are in the room.</span>
  <span v-else id="clock" :class="left <= 10 ? 'clock warn' : 'clock'" :data-source="source">
    {{ formatLeft(left) }}<template v-if="left <= 10 && left > 0"> - time to say goodbye</template>
  </span>
</template>
