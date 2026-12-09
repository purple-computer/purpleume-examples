<script lang="ts">
  // The party: the film, its controls, reactions and the tiles. The party is
  // created in onMount, which runs in the browser only, and left in its cleanup.
  import { onMount } from 'svelte';

  import PartyTile from './PartyTile.svelte';
  import { REACTIONS } from '#lib/playback.ts';
  import type { Session } from '#lib/session.ts';
  import { WatchParty } from '#lib/watch-party.svelte.ts';

  let { session, onleft }: { session: Session; onleft: (why: string) => void } = $props();
  let party = $state<WatchParty>();

  onMount(() => {
    const p = new WatchParty(session, onleft);
    party = p;
    void p.start();
    return () => p.stop();
  });

  // Mutes or unmutes the microphone whenever the film or the person's choice changes.
  $effect(() => party?.syncMic());

  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
</script>

{#if !party?.joined}
  <p role="status" id="status">Joining the party...</p>
{:else}
  <div class="party">
    <section class="screen">
      <!-- The film is any URL the host gives, with no caption file here. Add a <track> when you host the films yourself. -->
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        id="film"
        {@attach party.film}
        src={session.video}
        preload="auto"
        playsinline
        onloadedmetadata={(e) => party?.loaded(e.currentTarget)}
        ontimeupdate={(e) => party?.timeUpdate(e.currentTarget)}
        onended={() => party?.ended()}
      ></video>
      <div class="floating" aria-hidden="true">
        {#each party.floating as f (f.id)}<span class="reaction">{f.emoji}</span>{/each}
      </div>
      <p class="controls">
        <button id="play" type="button" onclick={() => party?.togglePlay()}>{party.playing ? 'Pause' : 'Play'}</button>
        <input
          id="seek"
          type="range"
          aria-label="Position"
          min="0"
          max={party.duration || 0}
          step="1"
          value={Math.min(party.position, party.duration || 0)}
          oninput={(e) => party?.slide(Number(e.currentTarget.value))}
          onpointerup={() => party?.commitSeek()}
          onkeyup={() => party?.commitSeek()}
        />
        <span id="time">{fmt(party.position)} / {fmt(party.duration)}</span>
        {#if party.needsClick}<button type="button" onclick={() => party?.playHere()}>Click to play</button>{/if}
        <!-- Some browsers do not play the others' sound until the user clicks something. -->
        {#if party.soundBlocked}<button type="button" onclick={() => party?.resumeSound()}>Play sound</button>{/if}
      </p>
      <p class="controls">
        {#each REACTIONS as r (r)}
          <button type="button" class="react" disabled={!party.canReact} onclick={() => party?.react(r)}>{r}</button>
        {/each}
      </p>
    </section>
    <aside class="people">
      <p class="controls">
        <button id="leave" type="button" onclick={() => party?.leave()}>Leave</button>
        <button id="mute" type="button" onclick={() => party && (party.mutedByChoice = !party.mutedByChoice)}>{party.mutedByChoice ? 'Unmute' : 'Mute'}</button>
        <span role="status" id="status">{party.reconnecting ? 'Reconnecting...' : `${party.people.length} watching`}</span>
      </p>
      <label class="check">
        <input type="checkbox" bind:checked={party.muteWhilePlaying} /> Mute my microphone while the film plays
      </label>
      {#if party.muteWhilePlaying && party.playing}
        <button
          type="button"
          class="talk"
          onpointerdown={() => party && (party.holdingTalk = true)}
          onpointerup={() => party && (party.holdingTalk = false)}
          onpointerleave={() => party && (party.holdingTalk = false)}
        >
          Hold to talk
        </button>
      {/if}
      {#if party.mutedByServer}<p role="alert">Your microphone was muted by the host.</p>{/if}
      {#if party.note}<p class="note">{party.note}</p>{/if}
      <div class="tiles">
        {#each party.people as tile (tile.identity)}<PartyTile {tile} />{/each}
      </div>
    </aside>
  </div>
{/if}
