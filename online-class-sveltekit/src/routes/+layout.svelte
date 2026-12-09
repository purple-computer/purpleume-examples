<script lang="ts">
  import '../app.css';

  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<svelte:head><title>Online class</title></svelte:head>
<main>
  <h1>Online class</h1>
  {@render children()}
</main>
