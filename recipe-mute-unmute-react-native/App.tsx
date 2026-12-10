// Mute and camera-off controls, and everyone's state on their tile.
//
// - Your buttons call `localParticipant.setMuted`. A muted track stays
//   published and sends nothing; the others see it as muted (`trackMuted`).
// - Each tile reads the publications: a microphone-off badge, and initials
//   instead of the video while the camera is off (src/tileState.ts).
// - A host (who joined with HOST_PASSCODE) long-presses a tile to mute that
//   person through the token server and the REST API. The muted person's app
//   sees `mutedByServer` and cannot unmute until the host lifts it.
// - While the app is in the background, the camera is muted, and turned on
//   again on return if it was on.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  AppState,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  PurpleumeError,
  Room,
  VideoView,
  type LocalTrackPublication,
  type RemoteParticipant,
  type TrackMutedEvent,
} from '@purpleume/react-native';

import { TOKEN_SERVER } from './src/config';
import { BackgroundCamera, ownButton, tileState, type TileState } from './src/tileState';
import { TokenClient } from './src/tokenClient';

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));

export default function App() {
  const [name, setName] = useState('React Native');
  const [roomName, setRoomName] = useState('mute-demo');
  const [passcode, setPasscode] = useState('');
  const [call, setCall] = useState<{ room: Room; tokens: TokenClient }>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const join = async () => {
    setBusy(true);
    setStatus('Connecting...');
    const tokens = new TokenClient(TOKEN_SERVER, passcode, roomName.trim(), name.trim());
    try {
      // The SDK never asks for permissions. Android asks here; iOS asks by
      // itself the first time the camera and the microphone start.
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ]);
      }
      const room = await Room.connect(await tokens.fetchToken(), { getToken: tokens.fetchToken });
      room.on('disconnected', ({ reason }) => {
        setCall(undefined);
        setStatus(`Left the room: ${reason}`);
      });
      setStatus('');
      setCall({ room, tokens });
    } catch (err) {
      setStatus(describe(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={styles.fill}>
        {call ? (
          <Call room={call.room} tokens={call.tokens} />
        ) : (
          <ScrollView contentContainerStyle={styles.form}>
            <Text style={styles.title}>Mute and unmute</Text>
            <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Your name" />
            <TextInput style={styles.input} value={roomName} onChangeText={setRoomName} placeholder="Room" autoCapitalize="none" />
            <TextInput
              style={styles.input}
              value={passcode}
              onChangeText={setPasscode}
              placeholder="Passcode (CALL_PASSCODE, or HOST_PASSCODE for a host)"
              secureTextEntry
              autoCapitalize="none"
            />
            <Button title="Join" onPress={() => void join()} disabled={busy} primary />
            <Text style={styles.status}>{status}</Text>
          </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Call({ room, tokens }: { room: Room; tokens: TokenClient }) {
  // Re-render after room events; the room object itself holds the state.
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [notice, setNotice] = useState('');
  const [menuFor, setMenuFor] = useState<RemoteParticipant>();
  const background = useRef(new BackgroundCamera());
  const me = room.localParticipant;

  useEffect(() => {
    const events = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed'] as const;
    for (const e of events) room.on(e, refresh);
    // Fires for everyone's tracks, yours too: your own also when the host
    // mutes or lifts a mute from the server.
    const onMuted = ({ participant, publication }: TrackMutedEvent) => {
      if (participant.isLocal) {
        const pub = publication as LocalTrackPublication;
        setNotice(pub.mutedByServer ? `The host muted your ${pub.source}.` : `Your ${pub.source} is ${pub.muted ? 'off' : 'on'}.`);
      }
      refresh();
    };
    room.on('trackMuted', onMuted);

    void (async () => {
      try {
        await me.publishCamera();
      } catch (err) {
        setNotice(`Camera: ${describe(err)}`);
      }
      try {
        await me.publishMicrophone();
      } catch (err) {
        setNotice(`Microphone: ${describe(err)}`);
      }
      refresh();
    })();

    // purpleume:excerpt start
    // The system stops the camera while the app is in the background. Mute it
    // so the others see a camera-off tile rather than a frozen picture, and
    // turn it on again on return only if it was on.
    const appState = AppState.addEventListener('change', (state) => {
      const camera = me.getPublication('camera');
      if (state === 'background' && background.current.toBackground(camera)) {
        void me.setMuted('camera', true).catch(() => {});
      } else if (state === 'active' && background.current.toForeground()) {
        void me.setMuted('camera', false).catch((err) => setNotice(describe(err)));
      }
    });
    // purpleume:excerpt end

    return () => {
      appState.remove();
      for (const e of events) room.off(e, refresh);
      room.off('trackMuted', onMuted);
      void room.disconnect();
    };
  }, [room, me]);

  // purpleume:excerpt start
  // Your own button. `mutedByPublisher` is your choice; `mutedByServer` is the
  // host's, and only the server can lift it: `setMuted(source, false)` rejects
  // with `forbidden` meanwhile and changes nothing.
  const toggle = useCallback(
    async (pub: LocalTrackPublication) => {
      try {
        await me.setMuted(pub, !pub.mutedByPublisher);
      } catch (err) {
        setNotice(
          err instanceof PurpleumeError && err.code === 'forbidden'
            ? `The host muted your ${pub.source}. Only the host can turn it back on.`
            : describe(err),
        );
      }
    },
    [me],
  );

  // A host mutes someone else: the app asks the token server, which checks the
  // host passcode and calls the REST API. The tile changes when the room
  // reports the mute (`trackMuted`), not here.
  const hostMute = async (p: RemoteParticipant, source: 'microphone' | 'camera', muted: boolean) => {
    setMenuFor(undefined);
    setNotice('');
    try {
      await tokens.mute(p.identity, source, muted);
    } catch (err) {
      setNotice(String(err instanceof Error ? err.message : err));
    }
  };
  // purpleume:excerpt end

  const mic = me.getPublication('microphone');
  const camera = me.getPublication('camera');
  const remotes = [...room.remoteParticipants.values()];

  return (
    <View style={styles.fill}>
      <Text style={styles.title}>{tokens.host ? `${room.name} (host)` : room.name}</Text>
      <View style={styles.grid}>
        <Tile name="You" track={camera?.track} state={tileState('You', mic, camera)} />
        {remotes.map((p) => {
          const label = p.name ?? p.identity;
          const cam = p.getPublication('camera');
          return (
            <Tile
              key={p.identity}
              name={label}
              track={cam?.track}
              state={tileState(label, p.getPublication('microphone'), cam, cam?.track !== undefined)}
              onLongPress={tokens.host ? () => setMenuFor(p) : undefined}
            />
          );
        })}
      </View>
      {notice !== '' && <Text style={styles.status}>{notice}</Text>}
      <View style={styles.buttons}>
        <OwnButton pub={mic} source="microphone" onPress={toggle} />
        <OwnButton pub={camera} source="camera" onPress={toggle} />
        <Button title="Leave" onPress={() => void room.disconnect()} primary />
      </View>
      {menuFor && (
        <View style={styles.sheet}>
          <Text style={styles.sheetTitle}>{menuFor.name ?? menuFor.identity}</Text>
          {(['microphone', 'camera'] as const).flatMap((source) =>
            [true, false].map((muted) => (
              <Button
                key={`${source}-${muted}`}
                title={`${muted ? 'Mute' : 'Allow'} the ${source}`}
                onPress={() => void hostMute(menuFor, source, muted)}
              />
            )),
          )}
          <Button title="Cancel" onPress={() => setMenuFor(undefined)} />
        </View>
      )}
    </View>
  );
}

/** Your microphone or camera button. Its label comes from the publication, so a mute from the server shows here too. */
function OwnButton({ pub, source, onPress }: { pub: LocalTrackPublication | undefined; source: string; onPress: (pub: LocalTrackPublication) => void }) {
  if (!pub) return <Button title={`No ${source}`} onPress={() => {}} disabled />;
  const b = ownButton(source, pub.muted, pub.mutedByServer);
  return (
    <Pressable
      onPress={() => onPress(pub)}
      accessibilityRole="button"
      accessibilityLabel={b.label}
      accessibilityState={{ checked: !pub.muted }}
      style={[styles.button, pub.muted && styles.off, pub.mutedByServer && styles.byServer]}
    >
      <Text style={[styles.buttonText, pub.muted && styles.offText]}>{b.label}</Text>
    </Pressable>
  );
}

function Tile({ name, track, state, onLongPress }: { name: string; track: Parameters<typeof VideoView>[0]['track']; state: TileState; onLongPress?: () => void }) {
  return (
    <Pressable style={styles.tile} onLongPress={onLongPress} accessible accessibilityLabel={state.label}>
      {state.cameraOff ? (
        <View style={styles.avatarBox}>
          <Text style={styles.avatar}>{state.initials}</Text>
        </View>
      ) : (
        <VideoView track={track} style={styles.fill} />
      )}
      <Text style={styles.label}>
        {state.micOff ? 'Mic off  ' : ''}
        {name}
      </Text>
    </Pressable>
  );
}

function Button(props: { title: string; onPress: () => void; disabled?: boolean; primary?: boolean }) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      style={[styles.button, props.primary && styles.primary, props.disabled && styles.disabled]}
    >
      <Text style={[styles.buttonText, props.primary && styles.primaryText]}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  form: { padding: 16, gap: 12 },
  title: { fontSize: 22, padding: 12 },
  input: { borderWidth: 1, borderColor: '#bbb', borderRadius: 8, padding: 10, fontSize: 16 },
  status: { padding: 8, textAlign: 'center' },
  grid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start' },
  tile: { width: '50%', aspectRatio: 1, borderWidth: 2, borderColor: 'white', backgroundColor: 'black' },
  avatarBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  avatar: { color: 'white', fontSize: 32, backgroundColor: '#4b3f8f', borderRadius: 36, width: 72, height: 72, lineHeight: 72, textAlign: 'center', overflow: 'hidden' },
  label: { position: 'absolute', left: 8, bottom: 8, color: 'white' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 12, minHeight: 48, justifyContent: 'center' },
  primary: { backgroundColor: '#4b3f8f' },
  off: { backgroundColor: '#eee' },
  byServer: { borderColor: '#c62828' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#4b3f8f', fontSize: 15 },
  offText: { color: '#333' },
  primaryText: { color: 'white' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'white', padding: 16, gap: 8, borderTopWidth: 1, borderColor: '#ccc' },
  sheetTitle: { fontSize: 18, marginBottom: 4 },
});
