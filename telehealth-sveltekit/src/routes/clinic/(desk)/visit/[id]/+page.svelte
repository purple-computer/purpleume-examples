<script lang="ts">
  import { enhance } from '$app/forms';

  import VisitCall from '#lib/components/VisitCall.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let ended = $state('');
</script>

{#if ended}
  <p class="status">The visit is over for this page ({ended}). <a href="/clinic">Back to the clinic</a></p>
{:else}
  <VisitCall tokenPath="/api/clinic/visits/{data.id}/token" other="the patient" onended={(reason) => (ended = reason || 'left')}>
    {#snippet actions()}
      <form method="POST" action="?/end" use:enhance><button id="end" class="secondary">End visit</button></form>
    {/snippet}
  </VisitCall>
{/if}
