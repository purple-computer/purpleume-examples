<script lang="ts">
  import '../app.css';

  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<svelte:head><title>Group video meeting</title></svelte:head>
<main>
  <h1>Group video meeting</h1>
  {@render children()}
</main>
