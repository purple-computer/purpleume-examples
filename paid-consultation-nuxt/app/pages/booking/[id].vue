<script setup lang="ts">
// The client's page for one booking. Stripe sends the client here after the
// payment, but arriving here confirms nothing: the booking becomes paid only
// when Stripe's webhook says so.
const route = useRoute();
const id = computed(() => String(route.params.id));
</script>

<template>
  <h1>Your consultation</h1>
  <p class="note">Keep this page's address. It opens only in this browser.</p>
  <Consultation :booking-id="id" role="client" />
  <p class="footer"><NuxtLink to="/">All times</NuxtLink></p>
</template>
