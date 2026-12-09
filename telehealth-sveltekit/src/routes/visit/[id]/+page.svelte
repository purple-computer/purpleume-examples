<script lang="ts">
  // /visit/<id>: the patient's page. The check, the waiting room, then the
  // visit. The waiting room asks the server for the visit's status; the token
  // route answers only once the clinician has pressed Admit.
  import { onMount } from 'svelte';
  import { page } from '$app/state';

  import PreVisitCheck from '#lib/components/PreVisitCheck.svelte';
  import VisitCall from '#lib/components/VisitCall.svelte';
  import { call, describeError } from '#lib/describe.ts';

  type Phase = 'check' | 'waiting' | 'call' | 'ended';

  const id = $derived(page.params.id ?? '');
  let phase = $state<Phase>('check');
  let name = $state('');
  let note = $state('');
  let busy = $state(false);
  let timer: ReturnType<typeof setInterval> | undefined;

  function show(status: string) {
    phase = status === 'admitted' ? 'call' : status === 'ended' ? 'ended' : 'waiting';
    if (phase !== 'waiting') clearInterval(timer);
  }

  async function poll() {
    try {
      show((await call<{ status: string }>('GET', `/api/visits/${id}/status`)).status);
    } catch (err) {
      note = describeError(err);
    }
  }

  async function checkIn(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    note = '';
    try {
      show((await call<{ status: string }>('POST', `/api/visits/${id}/check-in`, { name })).status);
      if (phase === 'waiting') timer = setInterval(() => void poll(), 3000);
    } catch (err) {
      note = describeError(err);
    } finally {
      busy = false;
    }
  }

  function ended(reason: string) {
    phase = 'ended';
    if (reason !== 'room_closed' && reason !== 'client_initiated') note = `The connection ended (${reason}). Open the link again to come back.`;
  }

  onMount(() => () => clearInterval(timer));
</script>

{#if phase === 'check'}
  <section>
    <PreVisitCheck />
    <form onsubmit={checkIn}>
      <label>Your name <input id="name" bind:value={name} required maxlength="40" autocomplete="name" /></label>
      <button id="ready" disabled={busy}>I am ready</button>
    </form>
  </section>
{:else if phase === 'waiting'}
  <p id="waiting" class="banner">You are in the waiting room. The clinician will let you in shortly.</p>
{:else if phase === 'call'}
  <VisitCall tokenPath="/api/visits/{id}/token" other="the clinician" onended={ended} />
{:else}
  <p id="ended" class="status">The visit has ended. You can close this page.</p>
{/if}
{#if note}<p class="error">{note}</p>{/if}
