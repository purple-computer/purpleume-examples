<script lang="ts">
  // Presenters only: who joined and for how long, from the webhooks.
  import { loadAttendance } from '#lib/webinar.svelte.ts';

  let rows = $state.raw<Awaited<ReturnType<typeof loadAttendance>> | null>(null);

  async function load(e: Event & { currentTarget: HTMLDetailsElement }): Promise<void> {
    if (e.currentTarget.open) rows = await loadAttendance();
  }
</script>

<details id="attendance" ontoggle={load}>
  <summary>Attendance (from webhooks)</summary>
  {#if rows && rows.length === 0}<p>Nothing yet. Set up the webhook endpoint (see the README).</p>{/if}
  {#if rows && rows.length > 0}
    <ul>
      {#each rows as r (r.identity)}<li>{r.name ?? r.identity}: {Math.round(r.seconds / 60)} min{r.present ? ', here now' : ''}</li>{/each}
    </ul>
  {/if}
</details>
