<script lang="ts">
  import { goto } from '$app/navigation';

  import StudentView from '#lib/components/StudentView.svelte';
  import TeacherView from '#lib/components/TeacherView.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  // Back to the forms, which say why.
  const back = (why: string) => goto(`/?note=${why}`, { invalidateAll: true });
</script>

{#if data.role === 'teacher'}
  <TeacherView code={data.code} onended={back} />
{:else}
  <StudentView name={data.name} onleft={back} />
{/if}
