<script lang="ts">
  // One participant's camera (or screen share), with their microphone when
  // they are not you.
  import type { LocalParticipant, RemoteParticipant } from '@purpleume/rtc';

  import { track } from '#lib/attach.ts';

  // `version` changes whenever the room has something new to show: the
  // participant object itself changes in place.
  let {
    participant,
    label,
    version,
    source = 'camera',
    withAudio = true,
  }: {
    participant: LocalParticipant | RemoteParticipant | undefined;
    label: string;
    version: number;
    source?: 'camera' | 'screen';
    withAudio?: boolean;
  } = $props();

  const view = $derived.by(() => {
    void version;
    const p = participant;
    const published = p?.getPublication(source);
    const microphone = p?.getPublication('microphone');
    // Your own microphone tells whether the server muted it.
    const mutedByServer = p?.isLocal === true && p.getPublication('microphone')?.mutedByServer === true;
    let caption = label;
    if (mutedByServer) caption += ' (muted by the teacher)';
    else if (microphone?.muted) caption += ' (muted)';
    // purpleUMe blurs or blacks out flagged video by itself (see the README).
    // These are only the words next to it.
    if (published?.moderation === 'flagged') caption += p?.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation';
    return {
      video: published?.track && !published.muted ? published.track : undefined,
      // You do not hear yourself.
      audio: withAudio && p && !p.isLocal ? microphone?.track : undefined,
      caption,
    };
  });
  // `view` is rebuilt on every room event. These change only when the track
  // itself changes, so the elements are not detached and attached again.
  const video = $derived(view.video);
  const audio = $derived(view.audio);
</script>

<figure data-source={source} data-identity={participant?.identity}>
  {#if video}
    <video {@attach track(video)} playsinline muted></video>
  {:else}
    <div class="no-video"></div>
  {/if}
  {#if audio}
    <audio {@attach track(audio)}></audio>
  {/if}
  <figcaption>{view.caption}</figcaption>
</figure>
