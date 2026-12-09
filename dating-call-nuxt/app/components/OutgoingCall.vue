<script setup lang="ts">
// "Calling Sam...", with Cancel.
defineProps<{
  /** The name of the person being called. */
  calleeName: string;
  photoUrl?: string;
}>();
defineEmits<{ cancel: [] }>();
</script>

<template>
  <section class="dc-ringing" :aria-label="`Calling ${calleeName}`">
    <CallAvatar :name="calleeName" :photo-url="photoUrl" />
    <p class="dc-title">{{ calleeName }}</p>
    <p role="status">Calling...</p>
    <div class="dc-controls">
      <button type="button" class="dc-hang-up" @click="$emit('cancel')">Cancel</button>
    </div>
  </section>
</template>

<style src="./call.css"></style>
