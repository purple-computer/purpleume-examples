<script lang="ts">
  // The webinar page once joined. The webinar is created in onMount, which
  // runs in the browser only, and left in its cleanup.
  import { onMount } from 'svelte';
  import { enhance } from '$app/forms';

  import AttendanceReport from './AttendanceReport.svelte';
  import PresenterTile from './PresenterTile.svelte';
  import { track } from '#lib/attach.ts';
  import { MAX_QUESTION, type Role } from '#lib/roles.ts';
  import { Webinar } from '#lib/webinar.svelte.ts';

  let { role, name }: { role: Role; name: string } = $props();
  let w = $state<Webinar>();
  let question = $state('');

  onMount(() => {
    const webinar = new Webinar(role);
    w = webinar;
    void webinar.start();
    return () => webinar.stop();
  });

  async function ask(e: SubmitEvent) {
    e.preventDefault();
    if (await w?.ask(question)) question = '';
  }
</script>

{#if !w?.joined}
  <p role="status" id="status">{w?.status ?? 'Connecting...'}</p>
{:else}
  <main class={role}>
    <p role="status" id="status">
      {w.reconnecting ? 'Reconnecting...' : w.status} {name} · {w.count} in the room
      {#if w.note}<span class="note"> {w.note}</span>{/if}
    </p>
    {#if !w.ended}
      <div class="controls">
        {#if role === 'presenter'}
          <button id="slides" type="button" onclick={() => w?.toggleSlides()}>{w.sharing ? 'Stop sharing' : 'Share slides'}</button>
        {/if}
        <!-- Some browsers do not play sound until the user clicks something. -->
        {#if w.soundBlocked}<button type="button" onclick={() => w?.resumeSound()}>Play sound</button>{/if}
        <button id="leave" type="button" onclick={() => w?.leave()}>Leave</button>
      </div>
    {:else}
      <form method="POST" action="?/leave" use:enhance><button id="rejoin">Join again</button></form>
    {/if}

    <section class="stage">
      {#if w.slides}
        <figure class="slides"><video {@attach track(w.slides)} playsinline muted></video></figure>
      {/if}
      <div class="cameras">
        {#each w.presenters as tile (tile.identity)}<PresenterTile {tile} />{/each}
        {#if w.presenters.length === 0}<p class="wait">The presenters have not joined yet.</p>{/if}
      </div>
    </section>

    <section class="qa" aria-label="Questions">
      <h2>Questions</h2>
      <ol id="on-stage">
        <!-- Svelte renders text, never HTML: a question cannot inject markup. -->
        {#each w.ranked as q (q.key)}
          <li>
            <b>{q.asker}:</b> {q.text} <span class="votes">{q.votes} ▲</span>
            {#if role === 'attendee'}<button type="button" onclick={() => w?.upvote(q.key)}>Upvote</button>{/if}
          </li>
        {/each}
      </ol>
      {#if role === 'attendee'}
        <form id="ask" onsubmit={ask}>
          <input bind:value={question} maxlength={MAX_QUESTION} placeholder="Ask the presenters a question" aria-label="Question" disabled={!w.canSend} />
          <button disabled={!w.canSend || !question.trim()}>Ask</button>
        </form>
      {:else}
        <h3>Waiting for approval</h3>
        <ul id="incoming">
          {#each w.incoming as q (q.key)}
            <li>
              <b>{q.asker}:</b> {q.text}
              <button type="button" onclick={() => w?.approve(q)}>Approve</button>
              <button type="button" onclick={() => w?.dismiss(q.key)}>Dismiss</button>
            </li>
          {/each}
          {#if w.incoming.length === 0}<li class="wait">No questions yet.</li>{/if}
        </ul>
        <AttendanceReport />
      {/if}
    </section>
  </main>
{/if}
