<script lang="ts">
  import '../app.css';

  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<main>
  <h1>Video call</h1>
  {@render children()}
</main>
