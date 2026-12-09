// A video call in React Native: get a token from the example's token server,
// join the room, publish the camera and the microphone, and show everyone's
// video.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { PermissionsAndroid, Platform, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type Track, type TrackSource } from '@purpleume/react-native';

// The token server in server/. The Android emulator reaches it through
// `adb reverse`, the iOS Simulator directly. A phone cannot reach it: see the
// README.
const TOKEN_SERVER = 'http://127.0.0.1:3001';

// Each device is a different participant. A second join with the same
// identity would replace the first.
const identity = `user-${Math.random().toString(36).slice(2, 8)}`;

async function getToken(): Promise<string> {
  const res = await fetch(`${TOKEN_SERVER}/token?identity=${identity}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));

// Why the room ended, in words. `error.reason` is the server's finer reason.
function leftMessage(reason: string, error?: PurpleumeError): string {
  if (error?.reason === 'spending_limit') return 'The call ended: the account reached its monthly spending limit.';
  return `Left the room: ${reason}`;
}

export default function App() {
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  // Re-render after room events; the room object itself holds the state.
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const roomRef = useRef<Room>(undefined);

  useEffect(() => () => void roomRef.current?.disconnect(), []);

  const join = useCallback(async () => {
    setBusy(true);
    setStatus('Connecting...');
    let joined: Room;
    // purpleume:excerpt start
    try {
      // The app asks for the permissions on Android before publishing. iOS
      // asks by itself the first time the camera starts.
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ]);
      }
      // With getToken, the SDK can fetch a new token when it has to reconnect.
      joined = await Room.connect(await getToken(), { getToken });
    } catch (err) {
      setBusy(false);
      setStatus(describe(err));
      return;
    }
    // purpleume:excerpt end
    roomRef.current = joined;
    for (const name of [
      'participantJoined',
      'participantLeft',
      'trackPublished',
      'trackUnpublished',
      'trackSubscribed',
      'trackUnsubscribed',
      'trackMuted',
    ] as const) {
      joined.on(name, refresh);
    }
    joined.on('reconnecting', () => setStatus('Reconnecting...'));
    joined.on('reconnected', () => setStatus(`Joined as ${identity}`));
    joined.on('disconnected', ({ reason, error }) => {
      roomRef.current = undefined;
      setRoom(undefined);
      setStatus(leftMessage(reason, error));
    });
    setRoom(joined);
    setBusy(false);
    setStatus(`Joined as ${identity}`);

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
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={styles.fill}>
        <Text style={styles.title}>{room ? room.name : 'Video call'}</Text>
        {room ? (
          <Call room={room} onError={setStatus} />
        ) : (
          <View style={styles.center}>
            <Button title="Join" onPress={join} disabled={busy} primary />
          </View>
        )}
        <Text style={styles.status}>{status}</Text>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** Everyone's camera, yours first, and the buttons. */
function Call({ room, onError }: { room: Room; onError: (message: string) => void }) {
  const me = room.localParticipant;
  const tiles: { key: string; label: string; track: Track | undefined }[] = [
    { key: 'me', label: 'You', track: me.getPublication('camera')?.track },
  ];
  for (const p of room.remoteParticipants.values()) {
    tiles.push({ key: p.identity, label: p.name ?? p.identity, track: p.getPublication('camera')?.track });
  }

  // A muted track stays published and sends nothing; the others see it as muted.
  // The server can mute your track too (a host, through the REST API). Only the
  // server can lift that mute: unmuting fails with `forbidden` meanwhile.
  const muteButton = (source: TrackSource, on: string, off: string) => {
    const pub = me.getPublication(source);
    const toggle = async () => {
      try {
        await me.setMuted(source, !pub?.mutedByPublisher);
      } catch (err) {
        onError(
          err instanceof PurpleumeError && err.code === 'forbidden'
            ? `The server muted your ${source}. Only the server can unmute it.`
            : describe(err),
        );
      }
    };
    return <Button title={pub?.mutedByPublisher ? off : on} disabled={!pub} onPress={() => void toggle()} />;
  };
  const serverMuted = (['microphone', 'camera'] as const).filter((s) => me.getPublication(s)?.mutedByServer);

  return (
    <View style={styles.fill}>
      <View style={styles.grid}>
        {tiles.map((t) => (
          <View key={t.key} style={styles.tile}>
            <VideoView track={t.track} style={styles.fill} />
            <Text style={styles.label}>{t.label}</Text>
          </View>
        ))}
      </View>
      {serverMuted.length > 0 && (
        <Text style={styles.status}>The server muted your {serverMuted.join(' and ')}.</Text>
      )}
      <View style={styles.buttons}>
        {muteButton('microphone', 'Mute', 'Unmute')}
        {muteButton('camera', 'Camera off', 'Camera on')}
        <Button title="Leave" onPress={() => void room.disconnect()} primary />
      </View>
    </View>
  );
}

function Button(props: { title: string; onPress: () => void; disabled?: boolean; primary?: boolean }) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      style={[styles.button, props.primary && styles.primary, props.disabled && styles.disabled]}
    >
      <Text style={[styles.buttonText, props.primary && styles.primaryText]}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 24, padding: 16 },
  status: { padding: 12, textAlign: 'center' },
  grid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start' },
  tile: { width: '50%', aspectRatio: 1, borderWidth: 2, borderColor: 'white', backgroundColor: 'black' },
  label: { position: 'absolute', left: 8, bottom: 8, color: 'white' },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#4b3f8f', fontSize: 16 },
  primaryText: { color: 'white' },
});
