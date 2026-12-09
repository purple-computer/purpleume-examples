<script setup lang="ts">
// The client's page for one reading. Stripe sends the client here after
// Checkout, but arriving here confirms nothing: the reading can start only
// when Stripe's webhook says the hold on the card is in place.
const id = String(useRoute().params.id);
</script>

<template>
  <h1>Your reading</h1>
  <p class="note">Keep this page's address. It opens only in this browser.</p>
  <ReadingCall :reading-id="id" role="client" />
  <p class="footer"><NuxtLink to="/">Start page</NuxtLink></p>
</template>
