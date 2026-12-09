// The call: joins the room with a token from the token server, publishes the
// camera and the microphone, and shows everyone's video. Leave, and the
// Android back button, end the call.
import { useEffect, useReducer, useState } from 'react';
import { BackHandler, PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { PurpleumeError, Room, VideoView, type RoomEventName, type Track, type TrackSource } from '@purpleume/react-native';

import { fetchToken, type Session } from './token';

// The room object changes in place; re-render after these events.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
];

const describe = (err: unknown) =>
  err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);

export function Call({ session, onLeave }: { session: Session; onLeave: () => void }) {
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('Connecting...');
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let joined: Room | undefined;
    let cancelled = false;

    (async () => {
      // Android asks at run time; iOS asks the first time the camera starts,
      // with the text from app.json.
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ]);
      }
      // purpleume:excerpt start
      try {
        // With getToken, the SDK can fetch a new token when it has to reconnect.
        joined = await Room.connect(await fetchToken(session), { getToken: () => fetchToken(session) });
      } catch (err) {
        if (!cancelled) setStatus(describe(err));
        return;
      }
      if (cancelled) {
        void joined.disconnect();
        return;
      }
      for (const name of REFRESH_ON) joined.on(name, refresh);
      joined.on('reconnecting', () => setStatus('Reconnecting...'));
      joined.on('reconnected', () => setStatus(''));
      joined.on('disconnected', ({ reason, error }) => {
        setRoom(undefined);
        setStatus(
          error?.reason === 'spending_limit'
            ? 'The call ended: the account reached its monthly spending limit.'
            : `Left the room: ${reason}`,
        );
      });
      setRoom(joined);
      setStatus('');

      // Without a camera you stay in the call and still see and hear the others.
      try {
        await joined.localParticipant.publishCamera();
      } catch (err) {
        setStatus(`Camera: ${describe(err)}`);
      }
      try {
        await joined.localParticipant.publishMicrophone();
      } catch (err) {
        setStatus(`Microphone: ${describe(err)}`);
      }
      refresh();
      // purpleume:excerpt end
    })();

    // Leaving the screen leaves the room, which turns the camera off.
    return () => {
      cancelled = true;
      void joined?.disconnect();
    };
  }, [session]);

  // The Android back button leaves the call instead of closing the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onLeave();
      return true;
    });
    return () => sub.remove();
  }, [onLeave]);

  const tiles: { key: string; label: string; track: Track | undefined; flagged: boolean }[] = [];
  if (room) {
    const mine = room.localParticipant.getPublication('camera');
    tiles.push({ key: 'me', label: 'You', track: mine?.track, flagged: mine?.moderation === 'flagged' });
    for (const p of room.remoteParticipants.values()) {
      const cam = p.getPublication('camera');
      tiles.push({
        key: p.identity,
        label: p.name ?? p.identity,
        track: cam?.muted ? undefined : cam?.track,
        flagged: cam?.moderation === 'flagged',
      });
    }
  }

  return (
    <View style={styles.fill}>
      <Text style={styles.title}>{session.room}</Text>
      <View style={styles.grid}>
        {tiles.map((t) => (
          <View key={t.key} style={[styles.tile, tiles.length <= 2 && styles.tileWide]}>
            {/* VideoView covers flagged video by itself; the words are ours. */}
            <VideoView track={t.track} style={styles.fill} />
            <Text style={styles.label}>
              {t.label}
              {t.flagged ? ' - hidden by moderation' : ''}
            </Text>
          </View>
        ))}
      </View>
      {status ? <Text style={styles.status}>{status}</Text> : null}
      <View style={styles.buttons}>
        {room && <MuteButton room={room} source="microphone" on="Mute" off="Unmute" onError={setStatus} />}
        {room && <MuteButton room={room} source="camera" on="Camera off" off="Camera on" onError={setStatus} />}
        <Pressable onPress={onLeave} style={[styles.button, styles.primary]} accessibilityRole="button">
          <Text style={styles.primaryText}>Leave</Text>
        </Pressable>
      </View>
    </View>
  );
}

// A muted track stays published and sends nothing; the others see it as muted.
// A mute from the server can only be lifted by the server: unmuting fails with
// `forbidden` meanwhile.
function MuteButton(props: { room: Room; source: TrackSource; on: string; off: string; onError: (m: string) => void }) {
  const me = props.room.localParticipant;
  const pub = me.getPublication(props.source);
  const toggle = async () => {
    try {
      await me.setMuted(props.source, !pub?.mutedByPublisher);
    } catch (err) {
      props.onError(
        err instanceof PurpleumeError && err.code === 'forbidden'
          ? `The server muted your ${props.source}. Only the server can unmute it.`
          : describe(err),
      );
    }
  };
  return (
    <Pressable onPress={() => void toggle()} disabled={!pub} style={[styles.button, !pub && styles.disabled]} accessibilityRole="button">
      <Text style={styles.buttonText}>{pub?.mutedByPublisher ? props.off : props.on}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  title: { color: 'white', fontSize: 18, padding: 12 },
  grid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start' },
  tile: { width: '50%', aspectRatio: 3 / 4, borderWidth: 1, borderColor: '#111', backgroundColor: 'black' },
  tileWide: { width: '100%', aspectRatio: undefined, height: '50%' },
  label: { position: 'absolute', left: 8, bottom: 8, color: 'white' },
  status: { color: '#ddd', padding: 8, textAlign: 'center' },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#cfc9f2', fontSize: 16 },
  primaryText: { color: 'white', fontSize: 16 },
});
