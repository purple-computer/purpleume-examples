<script lang="ts">
  import '../app.css';

  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<svelte:head><title>Video consultations</title></svelte:head>

<main>
  {@render children()}
</main>
