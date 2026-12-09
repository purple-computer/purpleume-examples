<script lang="ts">
  import '../app.css';

  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<svelte:head><title>Random video chat</title></svelte:head>

<main>
  <h1>Random video chat</h1>
  {@render children()}
</main>
