<script lang="ts">
  // The join form, the two videos, Leave and Mute, and the board. Created in
  // the browser only: the lesson page has ssr = false.
  import { onMount } from 'svelte';

  import Tile from './Tile.svelte';
  import Whiteboard from './Whiteboard.svelte';
  import { Lesson } from '#lib/lesson.svelte.ts';

  let { link, studentUrl }: { link: string; studentUrl: string } = $props();
  // The link does not change for this component: the page re-creates it ({#key}).
  // svelte-ignore state_referenced_locally
  const lesson = new Lesson(link);
  let name = $state('');

  // The cleanup runs when the page is left by a client-side navigation, which
  // does not reload the page, so the lesson would otherwise keep running.
  onMount(() => () => void lesson.leave());

  function join(e: SubmitEvent) {
    e.preventDefault();
    name = name.trim();
    void lesson.join(name);
  }

  function select(e: Event) {
    (e.target as HTMLInputElement).select();
  }
</script>

{#if lesson.state === 'idle'}
  {#if studentUrl}
    <p>Send this link to the student: <input id="student-link" class="wide" readonly value={studentUrl} onfocus={select} /></p>
  {/if}
  <form onsubmit={join}>
    <label>Your name <input id="name" bind:value={name} required maxlength="40" autocomplete="nickname" /></label>
    <button id="join">Join the lesson</button>
  </form>
{:else if lesson.state === 'connecting'}
  <p id="status" class="status">Joining the lesson...</p>
{:else if lesson.state === 'disconnected'}
  <p id="status" class="status">Left the lesson: {lesson.leftReason || 'not connected'}. <a href="/">Start page</a></p>
{:else}
  <div class="lesson">
    <section id="people" class="people">
      {#each lesson.tiles as tile (tile.identity)}
        <Tile {tile} />
      {/each}
      <p class="controls">
        <button id="leave" type="button" class="secondary" onclick={() => lesson.leave()}>Leave</button>
        <button id="mute" type="button" class="secondary" onclick={() => lesson.toggleMicrophone()}>{lesson.micMuted ? 'Unmute' : 'Mute'}</button>
        {#if lesson.playbackBlocked}
          <button type="button" onclick={() => lesson.resumePlayback()}>Play sound</button>
        {/if}
      </p>
      <p id="status" class="status">
        {lesson.state === 'reconnecting' ? 'Reconnecting: the board is read-only' : `In the lesson as the ${lesson.seat?.role}`}
      </p>
      {#if studentUrl}
        <p class="small">Student link: <input readonly value={studentUrl} onfocus={select} /></p>
      {/if}
    </section>
    <Whiteboard {lesson} />
  </div>
{/if}
{#if lesson.error}
  <p class="error">{lesson.error}</p>
{/if}
