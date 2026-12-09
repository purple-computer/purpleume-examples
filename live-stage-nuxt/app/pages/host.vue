<script setup lang="ts">
// The host's page at /host. The server routes under /api/host check the
// host's cookie on every request; this page only shows the sign-in form when
// they answer 401.
useHead({ title: 'Live stage: host', meta: [{ name: 'robots', content: 'noindex' }] });
</script>

<template>
  <h1>Live stage: host</h1>
  <HostConsole />
</template>
