<script setup lang="ts">
useHead({ title: 'Random video chat', htmlAttrs: { lang: 'en' } });

const agreed = ref(false);
</script>

<template>
  <main>
    <h1>Random video chat</h1>
    <!-- RandomChat.client.vue runs in the browser only: it uses the camera. -->
    <RandomChat v-if="agreed" />
    <!-- Replace these rules with your own terms of use and age check. -->
    <section v-else class="rules">
      <p>You will be paired with a random person for a video call. Before you start:</p>
      <ul>
        <li>You must be 18 or older.</li>
        <li>No nudity, sexual content, violence or anything dangerous. Video is checked automatically and flagged video is hidden.</li>
        <li>Press Report if someone breaks the rules. People who are reported or flagged are removed.</li>
      </ul>
      <button type="button" @click="agreed = true">I am 18 or older and agree</button>
    </section>
  </main>
</template>
