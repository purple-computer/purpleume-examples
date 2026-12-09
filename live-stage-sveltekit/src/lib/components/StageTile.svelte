<script lang="ts">
  // One person on stage: their camera, their sound, and what moderation is
  // doing to their video.
  import type { Room, Track } from '@purpleume/rtc';

  import { track } from '#lib/attach.ts';
  import { concealedLabel, type Person } from '#lib/stage-view.ts';

  // `version` changes whenever the room has something new to show: the
  // participant object itself changes in place.
  let { room, participant, version }: { room: Room; participant: Person; version: number } = $props();

  const view = $derived.by(() => {
    void version;
    const p = participant;
    const camera = p.getPublication('camera');
    const microphone = p.getPublication('microphone');
    return {
      name: p.isLocal ? 'You' : (p.name ?? p.identity),
      video: camera?.track && !camera.muted ? camera.track : undefined,
      // You do not hear yourself.
      audio: p.isLocal ? undefined : microphone?.track,
      label: concealedLabel(room, camera),
      // Your own video was meant to be moderated and is not (the region
      // offers none, or the project keeps frames in the region). Worth telling.
      unmoderated: p.isLocal ? p.unmoderatedReason : undefined,
    };
  });
  // These change only when the track itself changes, so an element is not
  // detached and attached again on every room event.
  const video = $derived<Track | undefined>(view.video);
  const audio = $derived<Track | undefined>(view.audio);
</script>

<figure data-identity={participant.identity}>
  {#if video}
    <video {@attach track(video)} playsinline muted></video>
  {:else}
    <div class="no-video"></div>
  {/if}
  {#if audio}
    <audio {@attach track(audio)}></audio>
  {/if}
  <figcaption>
    {view.name}
    {#if view.label}
      <span class="concealed"> - {participant.isLocal ? `your video is ${view.label}` : view.label}</span>
    {/if}
    {#if view.unmoderated}
      <span class="note"> - your video is not moderated ({view.unmoderated})</span>
    {/if}
  </figcaption>
</figure>
