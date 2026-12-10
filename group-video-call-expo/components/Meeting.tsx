// The meeting itself: joins the room with a token from the server, publishes
// the camera and the microphone, and shows everyone in a grid that changes
// its columns as people come and go, with pages past nine people. A tap on a
// tile puts that person large with the others in a strip below.
import { useEffect, useReducer, useState } from 'react';
import { BackHandler, PermissionsAndroid, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { PurpleumeError, Room, VideoView, type Participant, type RoomEventName, type TrackSource } from '@purpleume/react-native';

import type { MeetingServer } from '../src/api';
import { columns, joinError, pageCount, pageOf } from '../src/layout';

// The room object changes in place; re-render after these events.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'connectionQuality',
  'moderation',
  'reconnecting',
  'reconnected',
];

const describe = (err: unknown) => (err instanceof PurpleumeError ? joinError(err.code, err.message) : err instanceof Error ? err.message : String(err));

export function Meeting({ id, server, onLeave }: { id: string; server: MeetingServer; onLeave: () => void }) {
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('Joining...');
  const [page, setPage] = useState(0);
  const [focus, setFocus] = useState<string>();
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let joined: Room | undefined;
    let cancelled = false;
    (async () => {
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
      }
      // purpleume:excerpt start
      try {
        // getToken asks the same route again when the SDK reconnects, so the
        // server checks the cookie and the meeting each time.
        joined = await Room.connect(await server.token(id), { getToken: () => server.token(id) });
      } catch (err) {
        if (!cancelled) setStatus(describe(err));
        return;
      }
      if (cancelled) return void joined.disconnect();
      for (const name of REFRESH_ON) joined.on(name, refresh);
      joined.on('disconnected', ({ reason, error }) => {
        setRoom(undefined);
        setStatus(error?.reason === 'spending_limit' ? 'The meeting ended: the account reached its monthly spending limit.' : `You left the meeting (${reason}).`);
      });
      setRoom(joined);
      setStatus('');
      // Without a camera you stay in the meeting and still see and hear the others.
      await joined.localParticipant.publishCamera().catch((err) => setStatus(`Camera: ${describe(err)}`));
      await joined.localParticipant.publishMicrophone().catch((err) => setStatus(`Microphone: ${describe(err)}`));
      refresh();
      // purpleume:excerpt end
    })();
    // Leaving the page leaves the room, which turns the camera off.
    return () => {
      cancelled = true;
      void joined?.disconnect();
    };
  }, [id, server]);

  // The Android back button leaves the meeting.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onLeave();
      return true;
    });
    return () => sub.remove();
  }, [onLeave]);

  // You first, then everyone else as they joined.
  const people: Participant[] = room ? [room.localParticipant, ...room.remoteParticipants.values()] : [];
  const focused = focus ? people.find((p) => p.identity === focus) : undefined;
  const { items, page: shown } = pageOf(people, page);
  const cols = columns(items.length);
  const pages = pageCount(people.length);

  const share = () =>
    void Share.share({ message: `Join my meeting: ${server.link(id)}\nIn the app, paste the link or open groupvideocall://m/${id}` });

  return (
    <View style={styles.fill}>
      {room?.state === 'reconnecting' && <Text style={styles.banner}>Connection lost. Reconnecting...</Text>}
      {focused ? (
        <View style={styles.fill}>
          <Tile participant={focused} style={styles.fill} onPress={() => setFocus(undefined)} />
          <ScrollView horizontal style={styles.strip}>
            {people
              .filter((p) => p !== focused)
              .map((p) => (
                <Tile key={p.identity} participant={p} style={styles.stripTile} onPress={() => setFocus(p.identity)} />
              ))}
          </ScrollView>
        </View>
      ) : (
        <View style={styles.grid}>
          {items.map((p) => (
            <Tile key={p.identity} participant={p} style={{ width: `${100 / cols}%`, height: `${100 / Math.ceil(items.length / cols)}%` }} onPress={() => setFocus(p.identity)} />
          ))}
        </View>
      )}
      {pages > 1 && !focused && (
        <View style={styles.row}>
          <Button title="Previous" onPress={() => setPage(shown - 1)} disabled={shown === 0} />
          <Text style={styles.status}>
            Page {shown + 1} of {pages}
          </Text>
          <Button title="Next" onPress={() => setPage(shown + 1)} disabled={shown >= pages - 1} />
        </View>
      )}
      {status ? <Text style={styles.status}>{status}</Text> : null}
      <View style={styles.row}>
        {room && <MuteButton room={room} source="microphone" on="Mute" off="Unmute" onError={setStatus} />}
        {room && <MuteButton room={room} source="camera" on="Camera off" off="Camera on" onError={setStatus} />}
        <Button title="Invite" onPress={share} />
        <Button title="Leave" onPress={onLeave} primary />
      </View>
    </View>
  );
}

/** One person: their camera, their name, and a dot for a weak connection. */
function Tile({ participant: p, style, onPress }: { participant: Participant; style: object; onPress: () => void }) {
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');
  const video = camera && !camera.muted ? camera.track : undefined;
  return (
    <Pressable onPress={onPress} style={[styles.tile, style]} accessibilityLabel={`${p.isLocal ? 'You' : (p.name ?? p.identity)}${video ? ', video' : ', no video'}`}>
      {/* VideoView covers flagged video by itself; the words are ours. */}
      <VideoView track={video} style={styles.fill} />
      <Text style={styles.label}>
        {p.isLocal ? 'You' : (p.name ?? p.identity)}
        {microphone?.muted ? ' (muted)' : ''}
        {!p.isLocal && p.connectionQuality === 'poor' ? ' (weak connection)' : ''}
        {camera?.moderation === 'flagged' ? ' - hidden by moderation' : ''}
      </Text>
    </Pressable>
  );
}

// A muted track stays published and sends nothing. A mute from the server
// can only be lifted by the server: unmuting fails with `forbidden` meanwhile.
function MuteButton(props: { room: Room; source: TrackSource; on: string; off: string; onError: (m: string) => void }) {
  const me = props.room.localParticipant;
  const pub = me.getPublication(props.source);
  const toggle = async () => {
    try {
      await me.setMuted(props.source, !pub?.mutedByPublisher);
    } catch (err) {
      props.onError(err instanceof PurpleumeError && err.code === 'forbidden' ? `The server muted your ${props.source}. Only the server can unmute it.` : describe(err));
    }
  };
  return <Button title={pub?.mutedByPublisher ? props.off : props.on} onPress={() => void toggle()} disabled={!pub} />;
}

function Button(props: { title: string; onPress: () => void; disabled?: boolean; primary?: boolean }) {
  return (
    <Pressable onPress={props.onPress} disabled={props.disabled} accessibilityRole="button" style={[styles.button, props.primary && styles.primary, props.disabled && styles.disabled]}>
      <Text style={[styles.buttonText, props.primary && styles.primaryText]}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap' },
  tile: { borderWidth: 1, borderColor: '#111', backgroundColor: 'black' },
  strip: { flexGrow: 0, height: 120 },
  stripTile: { width: 90, height: 120 },
  label: { position: 'absolute', left: 6, bottom: 6, right: 6, color: 'white' },
  banner: { color: '#ffd479', padding: 8, textAlign: 'center' },
  status: { color: '#ddd', padding: 8, textAlign: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#cfc9f2', fontSize: 15 },
  primaryText: { color: 'white' },
});
