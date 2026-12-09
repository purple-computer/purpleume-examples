<script lang="ts">
  import '../app.css';

  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<svelte:head><title>Tutoring with a shared whiteboard</title></svelte:head>

<main>
  <h1>Tutoring with a shared whiteboard</h1>
  {@render children()}
</main>
