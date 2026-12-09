<script lang="ts">
  // The consultant's page for one booking.
  import Consultation from '#lib/components/Consultation.svelte';

  import type { PageProps } from './$types';

  let { params }: PageProps = $props();
</script>

<h1>Consultation</h1>
{#key params.id}<Consultation bookingId={params.id} role="consultant" />{/key}
<p class="footer"><a href="/consultant">All slots</a></p>
