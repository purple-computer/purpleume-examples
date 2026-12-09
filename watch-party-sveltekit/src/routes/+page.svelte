<script lang="ts">
  // Start a party, the invite link, the join form, and the party itself.
  import { onMount } from 'svelte';

  import WatchParty from '#lib/components/WatchParty.svelte';
  import { inviteFromHash, join, startParty, type Session } from '#lib/session.ts';

  // The invite lives after #invite= in the address, which only the browser reads.
  let invite = $state<string | null>(null);
  let session = $state.raw<Session | null>(null);
  let status = $state('');
  let busy = $state(false);
  let passcode = $state('');
  let video = $state('');
  let name = $state('');
  let link = $state('');

  onMount(() => (invite = inviteFromHash(location.hash)));
  $effect(() => {
    link = invite ? `${location.origin}${location.pathname}#invite=${invite}` : '';
  });

  async function run(work: () => Promise<void>): Promise<void> {
    busy = true;
    status = '';
    try {
      await work();
    } catch (err) {
      status = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  function onStart(e: SubmitEvent): void {
    e.preventDefault();
    void run(async () => {
      const made = await startParty(passcode, video);
      history.replaceState(history.state, '', `#invite=${made}`);
      invite = made;
    });
  }

  function onJoin(e: SubmitEvent): void {
    e.preventDefault();
    void run(async () => {
      session = await join(invite!, name);
    });
  }

  function onLeft(why: string): void {
    session = null;
    status = why;
  }
</script>

{#if session}
  <WatchParty {session} onleft={onLeft} />
{:else}
  <h1>Watch party</h1>
  {#if !invite}
    <form onsubmit={onStart}>
      <label>Host passcode <input id="passcode" bind:value={passcode} type="password" required /></label>
      <label class="wide">Video URL <input id="video" bind:value={video} type="url" required placeholder="https://.../film.mp4" /></label>
      <button id="start" disabled={busy}>Start a party</button>
    </form>
  {:else}
    <p>
      Invite link: <input id="invite-link" class="wide" readonly value={link} onfocus={(e) => e.currentTarget.select()} />
      <button type="button" onclick={() => void navigator.clipboard?.writeText(link)}>Copy</button>
    </p>
    <form onsubmit={onJoin}>
      <label>Your name <input id="name" bind:value={name} required maxlength="40" /></label>
      <button id="join" disabled={busy}>Join the party</button>
    </form>
  {/if}
  <p role="status" id="status">{status}</p>
{/if}
