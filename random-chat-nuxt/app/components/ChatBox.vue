<script setup lang="ts">
export type Line = { id: number; from: 'you' | 'them'; text: string };

defineProps<{ lines: Line[]; canSend: boolean }>();
const emit = defineEmits<{ send: [text: string] }>();

const text = ref('');

function submit() {
  emit('send', text.value.slice(0, 500));
  text.value = '';
}
</script>

<template>
  <section class="chat" aria-label="Chat">
    <ol>
      <!-- {{ }} renders text as text: Vue escapes it. -->
      <li v-for="line in lines" :key="line.id" :class="line.from">
        <b>{{ line.from === 'you' ? 'You' : 'Stranger' }}:</b> {{ line.text }}
      </li>
    </ol>
    <form @submit.prevent="submit">
      <input v-model="text" maxlength="500" placeholder="Type a message" :disabled="!canSend" aria-label="Message" />{{ ' ' }}
      <button :disabled="!canSend || !text.trim()">Send</button>
    </form>
  </section>
</template>
