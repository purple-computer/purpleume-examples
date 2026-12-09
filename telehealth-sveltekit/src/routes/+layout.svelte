<script lang="ts">
  import '../app.css';

  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<svelte:head><title>Online clinic</title></svelte:head>

<main>
  <h1>Online clinic</h1>
  {@render children()}
</main>
