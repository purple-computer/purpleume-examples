<script lang="ts">
  // The client's page for one booking. Stripe sends the client here after the
  // payment, but arriving here confirms nothing: the booking becomes paid only
  // when Stripe's webhook says so.
  import Consultation from '#lib/components/Consultation.svelte';

  import type { PageProps } from './$types';

  let { params }: PageProps = $props();
</script>

<h1>Your consultation</h1>
<p class="note">Keep this page's address. It opens only in this browser.</p>
{#key params.id}<Consultation bookingId={params.id} role="client" />{/key}
<p class="footer"><a href="/">All times</a></p>
