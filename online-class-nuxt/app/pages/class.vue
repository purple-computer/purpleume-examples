<script setup lang="ts">
// /class: the teacher's or a student's view, by the session behind the
// cookie. The page renders on the server; TeacherClass and StudentClass are
// .client components, so the server never imports the SDK.
type Me = { role: 'teacher'; code: string } | { role: 'student'; code: string; name: string } | { role: null; ended?: boolean };

const note = useState('class-note', () => '');
const { data: me } = await useFetch<Me>('/api/me', { key: 'me-class' });
if (!me.value?.role) {
  if (me.value && 'ended' in me.value && me.value.ended) note.value = 'The class has ended.';
  await navigateTo('/');
}

async function back(why: string) {
  note.value = why;
  await navigateTo('/');
}
</script>

<template>
  <TeacherClass v-if="me?.role === 'teacher'" :code="me.code" @ended="back" />
  <StudentClass v-else-if="me?.role === 'student'" :name="me.name" @left="back" />
</template>
