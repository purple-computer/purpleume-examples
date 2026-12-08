// The call UI of every room on the page. WordPress loads this module only on
// pages with a room, and its import map points '@purpleume/rtc' at the copy of
// the SDK bundled in the plugin.
import { Room, PurpleumeError } from '@purpleume/rtc';

// Printed by WordPress next to the module (Room::module_data in PHP).
const config = JSON.parse(document.getElementById('wp-script-module-data-purpleume-video-rooms')?.textContent || '{}');
const t = (key) => config.strings?.[key] ?? key;

document.querySelectorAll('.purpleume-room[data-room]').forEach(setUp);

function setUp(root) {
  const button = (name) => root.querySelector(`[data-action="${name}"]`);
  const show = (text) => { root.querySelector('.purpleume-room__status').textContent = text; };
  const grid = root.querySelector('.purpleume-room__tiles');
  /** One tile per participant who publishes, keyed by identity. */
  const tiles = new Map();
  let room = null;

  // With getToken, the SDK can fetch a new token when it has to reconnect.
  async function getToken() {
    const res = await fetch(config.tokenUrl, {
      method: 'POST',
      credentials: 'same-origin',
      // The nonce lets the REST API use the login cookie.
      headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': config.nonce },
      // Only which room of the page this is. The server decides the identity,
      // the name and what this user may do.
      body: JSON.stringify({ room: root.dataset.room, signature: root.dataset.signature }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
    return body.token;
  }

  function tileFor(participant) {
    let tile = tiles.get(participant.identity);
    if (!tile) {
      const figure = document.createElement('figure');
      figure.className = 'purpleume-room__tile';
      const video = document.createElement('video');
      const caption = document.createElement('figcaption');
      figure.append(video, caption);
      if (participant.isLocal) grid.prepend(figure);
      else grid.append(figure);
      tile = { figure, video, caption };
      tiles.set(participant.identity, tile);
    }
    return tile;
  }

  function attach(participant, track) {
    const tile = tileFor(participant);
    if (track.kind === 'video') track.attach(tile.video);
    // You do not hear yourself. A track already playing is not attached twice.
    else if (!participant.isLocal && track.attachedElements.length === 0) tile.figure.append(track.attach());
    update(participant);
  }

  // The words under a tile. purpleUMe blurs or blacks out flagged video by
  // itself in every element attached with track.attach(); this only says so.
  function update(participant) {
    if (!participant.isLocal && participant.publications.size === 0) {
      tiles.get(participant.identity)?.figure.remove();
      tiles.delete(participant.identity);
      return;
    }
    const tile = tiles.get(participant.identity);
    if (!tile) return;
    const camera = participant.getPublication('camera');
    const microphone = participant.getPublication('microphone');
    const flagged = camera?.moderation === 'flagged';
    const words = [participant.isLocal ? t('you') : participant.name || participant.identity];
    if (flagged) words.push(participant.isLocal ? t('yourVideoHidden') : t('hidden'));
    else if (!camera || camera.muted) words.push(t('cameraOff'));
    // The account's moderation is paused (for example the Free plan's monthly
    // limit): the video plays without being checked. A track that the
    // project's settings stopped moderating is 'off' and plays as usual.
    else if (camera.moderation === 'paused') words.push(t('notChecked'));
    if (!microphone || microphone.muted) words.push(t('microphoneOff'));
    tile.caption.textContent = words.join(' - ');
    tile.figure.classList.toggle('is-flagged', flagged);
    tile.figure.classList.toggle('is-camera-off', !camera || camera.muted);
    if (participant.isLocal) updateButtons();
  }

  // Only the server can lift a mute it set (for example a host, through the
  // REST API), so such a button is disabled and says so.
  function updateButtons() {
    const local = room?.localParticipant;
    const microphone = local?.getPublication('microphone');
    const camera = local?.getPublication('camera');
    const microphoneMuted = Boolean(microphone?.muted);
    const cameraMuted = Boolean(camera?.muted);
    button('microphone').textContent = microphone?.mutedByServer
      ? t('microphoneMutedByServer')
      : microphoneMuted ? t('unmuteMicrophone') : t('muteMicrophone');
    button('microphone').disabled = Boolean(microphone?.mutedByServer);
    button('microphone').setAttribute('aria-pressed', String(microphoneMuted));
    button('camera').textContent = camera?.mutedByServer
      ? t('cameraMutedByServer')
      : cameraMuted ? t('cameraOnButton') : t('cameraOffButton');
    button('camera').disabled = Boolean(camera?.mutedByServer);
    button('camera').setAttribute('aria-pressed', String(cameraMuted));
  }

  function reset(text) {
    room = null;
    tiles.forEach((tile) => tile.figure.remove());
    tiles.clear();
    button('join').disabled = false;
    button('join').hidden = false;
    for (const name of ['leave', 'microphone', 'camera', 'sound']) button(name).hidden = true;
    show(text);
  }

  button('join').onclick = async () => {
    button('join').disabled = true;
    show(t('connecting'));
    try {
      const r = await Room.connect(await getToken(), { getToken });
      room = r;
      const canPublish = r.localParticipant.permissions.canPublish;
      const here = () => show(canPublish ? t('inRoom') : t('watching'));

      r.on('trackSubscribed', ({ participant, track }) => attach(participant, track));
      r.on('trackUnsubscribed', ({ participant, track }) => {
        // The video element stays in the tile; a detached audio element goes.
        track.detach().forEach((element) => { if (element.tagName === 'AUDIO') element.remove(); });
        update(participant);
      });
      for (const event of ['trackPublished', 'trackUnpublished', 'trackMuted', 'moderation', 'trackModerationStatus']) {
        r.on(event, ({ participant }) => update(participant));
      }
      r.on('participantLeft', ({ participant }) => {
        tiles.get(participant.identity)?.figure.remove();
        tiles.delete(participant.identity);
      });
      r.on('reconnecting', () => show(t('reconnecting')));
      r.on('reconnected', here);
      r.on('disconnected', ({ reason, error }) => {
        if (room !== r) return;
        if (reason === 'client_initiated') reset(t('left'));
        else if (reason === 'kicked') reset(t('removed'));
        else if (error?.reason === 'spending_limit') reset(t('spendingLimit'));
        else reset(`${t('left')}: ${reason}`);
      });
      // Some browsers do not play sound until the user clicks something.
      r.on('playbackBlocked', () => { button('sound').hidden = false; });

      // Tracks of people already in the room that arrived before the listeners.
      for (const participant of r.remoteParticipants.values()) {
        for (const publication of participant.publications.values()) {
          if (publication.track) attach(participant, publication.track);
        }
      }

      button('join').hidden = true;
      button('leave').hidden = false;
      here();

      // Watch-only users have a token that cannot publish: no local tile.
      if (canPublish) {
        const camera = await r.localParticipant.publishCamera();
        attach(r.localParticipant, camera.track);
        await r.localParticipant.publishMicrophone();
        update(r.localParticipant);
        button('microphone').hidden = false;
        button('camera').hidden = false;
      }
    } catch (err) {
      const r = room;
      room = null;
      await r?.disconnect();
      reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message || err));
    }
  };

  button('leave').onclick = () => room?.disconnect();

  // Muted tracks stay published and send nothing; the browser's camera
  // indicator stays on.
  // Unmuting fails with `forbidden` if the server muted the track meanwhile;
  // the button then shows the server's mute instead.
  async function toggleMute(source) {
    const r = room;
    if (!r) return;
    const muted = Boolean(r.localParticipant.getPublication(source)?.muted);
    try {
      await r.localParticipant.setMuted(source, !muted);
    } catch (err) {
      if (!(err instanceof PurpleumeError) || err.code !== 'forbidden') console.warn(err);
    }
    update(r.localParticipant);
  }
  button('microphone').onclick = () => toggleMute('microphone');
  button('camera').onclick = () => toggleMute('camera');

  button('sound').onclick = async () => {
    await room?.resumePlayback();
    button('sound').hidden = (room?.playbackBlockedElements.length ?? 0) === 0;
  };
}
