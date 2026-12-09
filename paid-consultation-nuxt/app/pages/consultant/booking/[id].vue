<script setup lang="ts">
// The consultant's page for one booking.
const route = useRoute();
const id = computed(() => String(route.params.id));
</script>

<template>
  <h1>Consultation</h1>
  <Consultation :booking-id="id" role="consultant" />
  <p class="footer"><NuxtLink to="/consultant">All slots</NuxtLink></p>
</template>
