<script lang="ts">
  // The teacher's page. The class starts in onMount, which runs in the browser
  // only; its cleanup leaves the room when the page is left by a link or the
  // back button.
  import { onMount } from 'svelte';
  import { page } from '$app/state';

  import { TeacherClass } from '#lib/teacher.svelte.ts';
  import ChatBox from './ChatBox.svelte';
  import ClassTile from './ClassTile.svelte';

  let { code, onended }: { code: string; onended: (why: 'you-ended') => void } = $props();

  // svelte-ignore state_referenced_locally
  const teacher = new TeacherClass(onended);
  const view = $derived(teacher.view);
  const link = $derived(`${page.url.origin}/?code=${code}`);
  const plural = (n: number) => `${n} student${n === 1 ? '' : 's'}`;

  onMount(() => {
    void teacher.join();
    return teacher.close;
  });
</script>

<p class="code">
  Class code <b data-testid="class-code">{code}</b>. Students join at <a href={link}>{link}</a>
</p>
<p role="status" class="status">
  {#if teacher.phase === 'connecting'}Connecting...{:else if teacher.phase === 'live'}{view.reconnecting ? 'Reconnecting...' : `Live. ${plural(view.students.length)} in class.`}{:else}Not connected.{/if}
  {#if teacher.note}<span class="note">{teacher.note}</span>{/if}
</p>

<div class="controls">
  {#if teacher.phase === 'live'}
    {#if view.sharing}
      <button type="button" onclick={teacher.stopSharing}>Stop sharing</button>
    {:else}
      <button type="button" onclick={teacher.shareScreen}>Share screen</button>
    {/if}
    <button type="button" onclick={teacher.toggleMic}>{view.micMuted ? 'Unmute' : 'Mute'}</button>
  {/if}
  {#if teacher.phase === 'stopped'}
    <button type="button" onclick={teacher.join}>Join again</button>
  {/if}
  <button type="button" onclick={teacher.endClass}>End class</button>
  <!-- Some browsers do not play sound until the user clicks something. -->
  {#if view.connected && view.playbackBlocked}
    <button type="button" onclick={teacher.resumePlayback}>Play sound</button>
  {/if}
</div>

{#if view.paused}
  <p role="status" class="paused">Moderation is paused, so video in this class is not being checked right now.</p>
{/if}

<div class="stage">
  <div class="main">
    {#if view.sharing}
      <ClassTile participant={view.me} label="Your screen" source="screen" version={teacher.version} />
    {:else}
      <ClassTile participant={view.me} label="You" version={teacher.version} />
    {/if}
  </div>
  <div class="side">
    {#if view.sharing}
      <ClassTile participant={view.me} label="You" version={teacher.version} />
    {/if}
    {#each view.speakers as s (s.identity)}
      <ClassTile participant={s} label={s.name ?? 'A student'} version={teacher.version} />
    {/each}
  </div>
</div>

<section class="students" aria-label="Students">
  <h2>Students</h2>
  {#if view.students.length === 0}
    <p class="note">Nobody has joined yet. Give the students the class code.</p>
  {/if}
  <ul>
    {#each view.students as s (s.identity)}
      <li data-identity={s.identity}>
        <span>{s.name}{#if teacher.hands.has(s.identity)}{' '}<span class="hand">raised a hand</span>{/if}</span>
        {#if s.publishing || teacher.pending.has(s.identity)}
          <button type="button" class="stop" onclick={() => teacher.setSpeaking(s.participant, false)}>Stop speaking</button>
        {:else}
          <button type="button" class="allow" onclick={() => teacher.setSpeaking(s.participant, true)}>Allow to speak</button>
        {/if}
      </li>
    {/each}
  </ul>
</section>

{#if view.connected}
  <ChatBox lines={teacher.lines} canSend={view.canSend} onsend={teacher.sendChat} />
{/if}
