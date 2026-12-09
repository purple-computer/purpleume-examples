<script setup lang="ts">
// The candidate's page. The key of the link is after # and never reaches the
// server with the page; CandidateRoom sends it with the token request.
const route = useRoute();
const id = String(route.params.id);
</script>

<template>
  <h1>Your video interview</h1>
  <CandidateRoom :id="id" />
</template>
