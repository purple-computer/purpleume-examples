<script lang="ts">
  import '../app.css';

  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<main>
  <p class="brand"><a href="/">Audio rooms</a></p>
  {@render children()}
</main>
