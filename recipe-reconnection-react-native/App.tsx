// Reconnection in a React Native call: join with getToken so the SDK can fetch
// a fresh token, show a banner per reconnect attempt with the video dimmed, a
// line when the call is back, and an end screen with the right next step.
// AppState tells a drop caused by the background from a network failure.
import { useEffect, useReducer, useRef, useState } from 'react';
import {
  AppState,
  Linking,
  PermissionsAndroid,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  Vibration,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type RoomEventName, type Track } from '@purpleume/react-native';

import { AppStateLog, endScreenFor, reconnectedText, reconnectingText, type EndScreen } from './src/connection';
import { JoinForm, type JoinDetails } from './src/JoinForm';
import { TOKEN_SERVER, TokenClient } from './src/token';


const describe = (err: unknown) =>
  err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);

// The room object changes in place; after these events the tiles may differ.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
];

export default function App() {
  const [room, setRoom] = useState<Room>();
  const [details, setDetails] = useState<JoinDetails>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [banner, setBanner] = useState<string>();
  const [end, setEnd] = useState<EndScreen>();
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const roomRef = useRef<Room>(undefined);
  const appState = useRef(new AppStateLog()).current;

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => appState.change(state, Date.now()));
    return () => {
      sub.remove();
      void roomRef.current?.disconnect();
    };
  }, [appState]);

  const join = async (d: JoinDetails) => {
    setDetails(d);
    setBusy(true);
    setEnd(undefined);
    setStatus('Connecting...');
    const tokens = new TokenClient(TOKEN_SERVER, d.passcode, d.room, d.name);
    let joined: Room;
    try {
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ]);
      }
      // purpleume:excerpt start
      // The token is valid for two minutes. A reconnect is a join, so once it
      // has expired the SDK calls getToken for a new one. The policy below is
      // the SDK's default, written out to show where to tune it.
      joined = await Room.connect(await tokens.fetch(), {
        getToken: tokens.fetch,
        reconnect: { initialDelayMs: 300, maxDelayMs: 5000 },
      });
      // purpleume:excerpt end
    } catch (err) {
      setBusy(false);
      setStatus(describe(err));
      return;
    }
    roomRef.current = joined;
    for (const name of REFRESH_ON) joined.on(name, refresh);

    // purpleume:excerpt start
    joined.on('reconnecting', ({ attempt, delayMs }) => {
      // A short buzz on the first attempt: the phone may be at the ear.
      if (attempt === 1) Vibration.vibrate(80);
      setBanner(reconnectingText(attempt, delayMs, appState.explainsDrop(Date.now())));
    });
    joined.on('reconnected', ({ resumed }) => {
      setBanner(undefined);
      setStatus(reconnectedText(resumed));
      refresh();
    });
    joined.on('disconnected', ({ reason, error }) => {
      roomRef.current = undefined;
      setBanner(undefined);
      setRoom(undefined);
      setEnd(endScreenFor(reason, error));
    });
    // purpleume:excerpt end

    setRoom(joined);
    setBusy(false);
    setStatus(`Joined ${joined.name} as ${d.name}`);
    // Published apart from joining: a drop while publishing shows a line
    // instead of ending a call that the SDK can still bring back.
    try {
      await joined.localParticipant.publishCamera();
      await joined.localParticipant.publishMicrophone();
    } catch (err) {
      setStatus(`Publishing: ${describe(err)}`);
    }
    refresh();
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={styles.fill}>
        {room ? (
          <Call room={room} banner={banner} status={status} />
        ) : end && details ? (
          <End end={end} onRejoin={() => void join(details)} onBack={() => setEnd(undefined)} />
        ) : (
          <JoinForm title="Reconnection" defaultRoom="reconnection-demo" busy={busy} status={status} onJoin={(d) => void join(d)} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** Everyone's camera, dimmed under the banner while the SDK reconnects. */
function Call({ room, banner, status }: { room: Room; banner?: string; status: string }) {
  const tiles: { key: string; label: string; track: Track | undefined }[] = [];
  const mine = room.localParticipant.getPublication('camera');
  // Keyed by track sid: after a new session the sids change, so the old
  // native views go away and no frozen picture stays behind.
  tiles.push({ key: mine?.sid ?? 'me', label: 'You', track: mine?.track });
  for (const p of room.remoteParticipants.values()) {
    const pub = p.getPublication('camera');
    tiles.push({ key: pub?.sid ?? p.identity, label: p.name ?? p.identity, track: pub?.track });
  }
  return (
    <View style={styles.fill}>
      {banner && (
        <View style={styles.banner} accessibilityLiveRegion="polite">
          <Text style={styles.bannerText}>{banner}</Text>
        </View>
      )}
      <View style={[styles.grid, banner !== undefined && styles.dimmed]}>
        {tiles.map((t) => (
          <View key={t.key} style={styles.tile}>
            <VideoView track={t.track} style={styles.fill} />
            <Text style={styles.label}>{t.label}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.status}>{status}</Text>
      <View style={styles.buttons}>
        <Button title="Leave" onPress={() => void room.disconnect()} />
      </View>
    </View>
  );
}

/** Why the call is over, and Rejoin only when rejoining can work. */
function End({ end, onRejoin, onBack }: { end: EndScreen; onRejoin: () => void; onBack: () => void }) {
  return (
    <View style={styles.center}>
      <Text style={styles.title}>{end.title}</Text>
      {end.body !== '' && <Text style={styles.status}>{end.body}</Text>}
      <View style={styles.buttons}>
        {/* A room object is single-use once disconnected: Rejoin connects again. */}
        {end.canRejoin && <Button title="Rejoin" onPress={onRejoin} />}
        {end.networkTest && (
          <Button title="Network test" onPress={() => void Linking.openURL('https://purpleume.com/network-test/')} />
        )}
        <Button title="Back" onPress={onBack} />
      </View>
    </View>
  );
}

function Button({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable style={styles.button} onPress={onPress}>
      <Text style={styles.buttonText}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  title: { fontSize: 22, textAlign: 'center' },
  banner: { backgroundColor: '#fff3cd', padding: 12 },
  bannerText: { color: '#5c4400', textAlign: 'center' },
  grid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start' },
  dimmed: { opacity: 0.4 },
  tile: { width: '50%', aspectRatio: 1, borderWidth: 2, borderColor: 'white', backgroundColor: 'black' },
  label: { position: 'absolute', left: 8, bottom: 8, color: 'white' },
  status: { padding: 12, textAlign: 'center' },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  button: { backgroundColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  buttonText: { color: 'white', fontSize: 16 },
});
