<script lang="ts">
  import '../app.css';

  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<svelte:head><title>Live shopping</title></svelte:head>
<main>
  <h1>Live shopping</h1>
  {@render children()}
</main>
