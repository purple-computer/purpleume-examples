<script lang="ts">
  // Searching, the call, Next, Report and the chat. Created by the page after
  // the rules are accepted, which happens in the browser.
  import { onMount } from 'svelte';

  import ChatBox from './ChatBox.svelte';
  import PersonTile from './PersonTile.svelte';
  import { RandomChat } from '#lib/random-chat.svelte.ts';

  const chat = new RandomChat();
  const inCall = $derived(chat.phase === 'connecting' || chat.phase === 'talking');

  // Leaving the page leaves the call and the queue, and turns the camera off.
  onMount(() => {
    const leave = () => navigator.sendBeacon('/api/leave');
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      chat.close();
    };
  });
</script>

<p role="status" class="status">
  {#if chat.phase === 'idle'}Press Start to meet someone.
  {:else if chat.phase === 'searching'}Looking for someone...
  {:else if chat.phase === 'connecting'}Connecting...
  {:else if chat.phase === 'talking'}{chat.view.reconnecting ? 'Reconnecting...' : 'Connected. Say hello.'}
  {:else}Stopped.{/if}
  {#if chat.note}<span class="note">{chat.note}</span>{/if}
</p>
{#if chat.inRoom && chat.view.moderationPaused}
  <p role="status" class="paused">Moderation is paused, so video in this call is not being checked right now.</p>
{/if}

<div class="controls">
  {#if chat.phase === 'idle' || chat.phase === 'stopped'}<button id="start" type="button" onclick={() => chat.start()}>Start</button>{/if}
  {#if inCall}<button id="next" type="button" onclick={() => chat.next('You skipped.')}>Next</button>{/if}
  {#if chat.phase === 'talking' && chat.view.hasPeer}<button id="report" type="button" onclick={() => chat.report()}>Report</button>{/if}
  {#if chat.phase === 'searching' || inCall}<button id="stop" type="button" onclick={() => chat.stopWith('')}>Stop</button>{/if}
  <!-- Some browsers do not play sound until the user clicks something. -->
  {#if chat.inRoom && chat.view.playbackBlocked}<button type="button" onclick={() => chat.resumePlayback()}>Play sound</button>{/if}
</div>

<div class="stage">
  <PersonTile view={chat.view.peer} label="Stranger" />
  <PersonTile view={chat.view.local} label="You" />
</div>

{#if chat.inRoom}
  <ChatBox lines={chat.lines} canSend={chat.view.canSend} onsend={(text) => chat.send(text)} />
{/if}
