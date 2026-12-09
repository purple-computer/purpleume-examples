<script lang="ts">
  // The call: the grid with pages, the presenter layout, mute, camera, screen
  // share, device menus and leave. Rendered only after the lobby, in the
  // browser; the call starts in onMount and ends in its cleanup, so leaving
  // the page by any link or the back button leaves the room.
  import { onMount } from 'svelte';

  import { track } from '#lib/attach.ts';
  import { ActiveSpeaker } from '#lib/active-speaker.svelte.ts';
  import { columns, pageCount, pageOf } from '#lib/layout.ts';
  import { Meeting, type Devices } from '#lib/meeting.svelte.ts';
  import TileView from './Tile.svelte';

  let { id, devices, onend }: { id: string; devices: Devices; onend: (note: string) => void } = $props();

  // svelte-ignore state_referenced_locally
  const meeting = new Meeting(id, (note) => onend(note));
  const speaker = new ActiveSpeaker(() => meeting.participants);
  let page = $state(0);

  const grid = $derived(pageOf(meeting.participants, page));
  const pages = $derived(pageCount(meeting.participants.length));
  const cols = $derived(columns(grid.items.length));
  // Changes only when the shared track changes, not on every room event.
  const screenTrack = $derived(meeting.screen?.track);
  const others = $derived(meeting.screen !== undefined && !meeting.screen.isLocal);

  onMount(() => {
    void meeting.join(devices);
    return () => void meeting.leave();
  });
</script>

{#if meeting.state === 'connecting'}
  <p role="status">Joining...</p>
{:else}
  {#if meeting.state === 'reconnecting'}
    <p class="banner" role="status">Connection lost. Reconnecting...</p>
  {/if}
  {#if meeting.playbackBlocked}
    <button type="button" onclick={meeting.resumePlayback}>Turn on the sound</button>
  {/if}

  {#if meeting.screen}
    <!-- Presenter layout: the shared screen large, every camera in a strip. -->
    <div class="presenter">
      <figure class="stage" data-source="screen" data-identity={meeting.screen.identity}>
        <video {@attach track(screenTrack)} playsinline muted></video>
        <figcaption>{meeting.screen.isLocal ? 'Your screen' : `${meeting.screen.name}'s screen`}</figcaption>
      </figure>
      <div class="strip">
        {#each meeting.participants as p (p.identity)}
          <TileView tile={p} speaking={p.identity === speaker.speaker} />
        {/each}
      </div>
    </div>
  {:else}
    <div class="grid" style:grid-template-columns="repeat({cols}, 1fr)">
      {#each grid.items as p (p.identity)}
        <TileView tile={p} speaking={p.identity === speaker.speaker} />
      {/each}
    </div>
    {#if pages > 1}
      <p class="pages">
        <button type="button" disabled={grid.page === 0} onclick={() => (page = grid.page - 1)}>Previous</button>
        Page {grid.page + 1} of {pages}
        <button type="button" disabled={grid.page === pages - 1} onclick={() => (page = grid.page + 1)}>Next</button>
      </p>
    {/if}
  {/if}

  <div class="controls">
    <button id="mute" type="button" disabled={meeting.pending} onclick={meeting.toggleMicrophone}>{meeting.micMuted ? 'Unmute' : 'Mute'}</button>
    <button id="camera" type="button" disabled={meeting.pending} onclick={meeting.toggleCamera}>{meeting.cameraOn ? 'Stop camera' : 'Start camera'}</button>
    <!-- The browser opens its screen picker only from a click. -->
    <button id="share" type="button" disabled={meeting.pending || others} onclick={meeting.toggleScreen}>
      {meeting.sharing ? 'Stop sharing' : 'Share screen'}
    </button>
    <!-- The menus update when a headset or webcam is plugged in or removed. -->
    <select aria-label="Camera" onchange={(e) => meeting.switchCamera(e.currentTarget.value)}>
      <option value="" disabled selected>Camera</option>
      {#each meeting.cameraDevices as d, i (d.deviceId || i)}
        <option value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>
      {/each}
    </select>
    <select aria-label="Microphone" onchange={(e) => meeting.switchMicrophone(e.currentTarget.value)}>
      <option value="" disabled selected>Microphone</option>
      {#each meeting.microphoneDevices as d, i (d.deviceId || i)}
        <option value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>
      {/each}
    </select>
    <button id="leave" type="button" onclick={meeting.leave}>Leave</button>
  </div>
  {#if meeting.note}
    <p role="alert">{meeting.note}</p>
  {/if}
{/if}
