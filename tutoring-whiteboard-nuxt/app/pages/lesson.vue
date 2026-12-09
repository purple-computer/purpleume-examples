<script setup lang="ts">
// /lesson#lesson=<link>. The lesson-link middleware has checked the shape of
// the link; LessonRoom is a .client component that holds the SDK.
definePageMeta({ middleware: 'lesson-link' });

const route = useRoute();
const link = linkFromHash(route.hash)!;
// Set when this tutor has just opened the lesson on the start page.
const studentLink = useState('student-link', () => '');
const room = link.split('.')[0];
const studentUrl = computed(() => (studentLink.value.startsWith(`${room}.student.`) ? `${useRequestURL().origin}/lesson#lesson=${studentLink.value}` : ''));
</script>

<template>
  <LessonRoom :key="link" :link="link" :student-url="studentUrl" />
</template>
