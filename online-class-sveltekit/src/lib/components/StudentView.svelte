<script lang="ts">
  // A student's page. The class starts in onMount, which runs in the browser
  // only; its cleanup leaves the room when the page is left.
  import { onMount } from 'svelte';

  import { StudentClass } from '#lib/student.svelte.ts';
  import ChatBox from './ChatBox.svelte';
  import ClassTile from './ClassTile.svelte';

  let { name, onleft }: { name: string; onleft: (why: 'ended' | 'left') => void } = $props();

  // svelte-ignore state_referenced_locally
  const student = new StudentClass(onleft);
  const view = $derived(student.view);

  // Once the server's mute is gone, so is the note about it.
  $effect(() => {
    void view.mutedByTeacher;
    student.clearMutedNote();
  });

  onMount(() => {
    void student.join();
    return student.close;
  });
</script>

<p role="status" class="status">
  {#if student.phase === 'connecting'}Connecting...{:else if student.phase === 'in-class'}{view.reconnecting ? 'Reconnecting...' : view.teacher ? `In class as ${name}.` : 'Waiting for the teacher...'}{:else}Not connected.{/if}
  {#if student.note}<span class="note">{student.note}</span>{/if}
</p>

<div class="controls">
  {#if student.phase === 'in-class' && !view.canSpeak}
    <button id="hand" type="button" onclick={() => student.raiseHand(!student.hand)}>{student.hand ? 'Lower hand' : 'Raise hand'}</button>
  {/if}
  {#if student.phase === 'in-class' && view.canSpeak}
    <button id="mic" type="button" disabled={view.mutedByTeacher} onclick={student.toggleMic}>
      {view.mutedByTeacher ? 'Muted by the teacher' : view.micMuted ? 'Unmute' : 'Mute'}
    </button>
  {/if}
  {#if student.phase === 'stopped'}
    <button type="button" onclick={() => student.join()}>Join again</button>
  {/if}
  <button id="leave" type="button" onclick={student.leave}>Leave</button>
  <!-- Some browsers do not play sound until the user clicks something. -->
  {#if view.connected && view.playbackBlocked}
    <button type="button" onclick={student.resumePlayback}>Play sound</button>
  {/if}
</div>

{#if view.paused}
  <p role="status" class="paused">Moderation is paused, so video in this class is not being checked right now.</p>
{/if}

<div class="stage">
  <div class="main">
    {#if view.screen}
      <ClassTile participant={view.teacher} label="Teacher's screen" source="screen" withAudio={false} version={student.version} />
    {:else}
      <ClassTile participant={view.teacher} label="Teacher" version={student.version} />
    {/if}
  </div>
  <div class="side">
    {#if view.screen}
      <ClassTile participant={view.teacher} label="Teacher" version={student.version} />
    {/if}
    {#if view.canSpeak}
      <ClassTile participant={view.me} label="You" version={student.version} />
    {/if}
    {#each view.others as p (p.identity)}
      <ClassTile participant={p} label={p.name ?? 'A student'} version={student.version} />
    {/each}
  </div>
</div>

{#if view.connected}
  <ChatBox lines={student.lines} canSend={view.canSend} onsend={student.sendChat} />
{/if}
