<script setup lang="ts">
// The viewer's page. The page renders on the server; WatchStage is a .client
// component, so the SDK and the camera code load in the browser only.
</script>

<template>
  <h1>Live stage</h1>
  <p class="note">Watch the broadcast. Raise your hand and the host can bring you on stage, on camera.</p>
  <WatchStage />
</template>
