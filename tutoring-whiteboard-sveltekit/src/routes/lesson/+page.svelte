<script lang="ts">
  // /lesson#lesson=<link>. The page needs a well-formed link in the hash;
  // without one it goes back to the start page. The server checks the
  // signature and the expiry when the page asks for a token.
  import { goto } from '$app/navigation';
  import { page } from '$app/state';

  import LessonRoom from '#lib/components/LessonRoom.svelte';
  import { linkFromHash } from '#lib/lesson.svelte.ts';

  const link = $derived(linkFromHash(page.url.hash));
  // Set when this tutor has just opened the lesson on the start page.
  const studentUrl = $derived.by(() => {
    const student = page.state.studentLink ?? '';
    return link && student.startsWith(`${link.split('.')[0]}.student.`) ? `${page.url.origin}/lesson#lesson=${student}` : '';
  });

  $effect(() => {
    if (!link) void goto('/', { replaceState: true });
  });
</script>

{#if link}
  {#key link}
    <LessonRoom {link} {studentUrl} />
  {/key}
{/if}
