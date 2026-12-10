// A gate before the call that handles every answer to the permission dialogs:
// it explains and asks, offers to join with the microphone only when the
// camera is refused, sends the person to the system settings when the system
// will not ask again, and checks again when they come back. The call joins
// with a token that allows only what was allowed (src/permissionGate.ts).
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { check, openSettings, PERMISSIONS, requestMultiple, type Permission } from 'react-native-permissions';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView } from '@purpleume/react-native';

import { TOKEN_SERVER } from './src/config';
import { decide, deviceError, explain, sourcesFor, type GateState, type Status } from './src/permissionGate';
import { TokenClient } from './src/tokenClient';

const CAMERA: Permission = Platform.OS === 'ios' ? PERMISSIONS.IOS.CAMERA : PERMISSIONS.ANDROID.CAMERA;
const MICROPHONE: Permission = Platform.OS === 'ios' ? PERMISSIONS.IOS.MICROPHONE : PERMISSIONS.ANDROID.RECORD_AUDIO;

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));

export default function App() {
  const [name, setName] = useState('React Native');
  const [roomName, setRoomName] = useState('permissions-demo');
  const [passcode, setPasscode] = useState('');
  const [gate, setGate] = useState<GateState>();
  const [call, setCall] = useState<{ room: Room; sources: ('camera' | 'microphone')[] }>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const asked = useRef(false);

  // purpleume:excerpt start
  // The state now, without a dialog. Also when the app comes back to the
  // front, for example from the system settings.
  const recheck = useCallback(async () => {
    const [camera, microphone] = await Promise.all([check(CAMERA), check(MICROPHONE)]);
    setGate(decide(camera as Status, microphone as Status, asked.current));
  }, []);

  // Shows the system dialogs, only for the permissions the system still asks.
  // The purpleUMe SDK never asks by itself: publishing without the permission
  // fails with `device_permission_denied`.
  const ask = async (only?: Permission) => {
    asked.current = true;
    const result = await requestMultiple(only ? [only] : [CAMERA, MICROPHONE]);
    const camera = (result[CAMERA] ?? (await check(CAMERA))) as Status;
    const microphone = (result[MICROPHONE] ?? (await check(MICROPHONE))) as Status;
    setGate(decide(camera, microphone, true));
  };
  // purpleume:excerpt end

  useEffect(() => {
    void recheck();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void recheck());
    return () => sub.remove();
  }, [recheck]);

  const join = async (state: GateState) => {
    setBusy(true);
    setStatus('Connecting...');
    const sources = sourcesFor(state);
    const tokens = new TokenClient(TOKEN_SERVER, passcode, roomName.trim(), name.trim(), sources);
    try {
      const room = await Room.connect(await tokens.fetchToken(), { getToken: tokens.fetchToken });
      room.on('disconnected', ({ reason }) => {
        setCall(undefined);
        setStatus(`Left the room: ${reason}`);
      });
      setStatus('');
      setCall({ room, sources });
    } catch (err) {
      setStatus(describe(err));
    } finally {
      setBusy(false);
    }
  };

  if (call) {
    return (
      <Shell>
        <Call room={call.room} sources={call.sources} />
      </Shell>
    );
  }

  return (
    <Shell>
      <ScrollView contentContainerStyle={styles.form}>
        <Text style={styles.title}>Camera and microphone</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Your name" />
        <TextInput style={styles.input} value={roomName} onChangeText={setRoomName} placeholder="Room" autoCapitalize="none" />
        <TextInput style={styles.input} value={passcode} onChangeText={setPasscode} placeholder="Passcode" secureTextEntry autoCapitalize="none" />
        {gate && <Text style={styles.explain}>{explain(gate)}</Text>}
        {gate?.gate === 'ask' && <Button title="Allow camera and microphone" onPress={() => void ask()} primary />}
        {gate?.gate === 'askAgain' && <Button title="Ask again" onPress={() => void ask()} primary />}
        {gate?.gate === 'openSettings' && <Button title="Open settings" onPress={() => void openSettings()} primary />}
        {gate?.gate === 'ready' && <Button title="Join" onPress={() => void join(gate)} disabled={busy} primary />}
        {gate?.gate === 'microphoneOnly' && (
          <>
            <Button title="Join without camera" onPress={() => void join(gate)} disabled={busy} primary />
            {!gate.noCamera &&
              (gate.cameraBlocked ? (
                <Button title="Open settings" onPress={() => void openSettings()} />
              ) : (
                <Button title="Allow camera" onPress={() => void ask(CAMERA)} />
              ))}
          </>
        )}
        <Text style={styles.status}>{status}</Text>
      </ScrollView>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={styles.fill}>{children}</SafeAreaView>
    </SafeAreaProvider>
  );
}

/** The call: publishes what was allowed and shows everyone's camera. */
function Call({ room, sources }: { room: Room; sources: ('camera' | 'microphone')[] }) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [notes, setNotes] = useState<string[]>([]);

  useEffect(() => {
    const events = ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted'] as const;
    for (const e of events) room.on(e, refresh);
    void (async () => {
      for (const source of sources) {
        try {
          await (source === 'camera' ? room.localParticipant.publishCamera() : room.localParticipant.publishMicrophone());
        } catch (err) {
          // No camera (some tablets), another app holds it, or the permission
          // was taken away meanwhile: say so in words and go on.
          const words = err instanceof PurpleumeError ? deviceError(err.code, source) : undefined;
          setNotes((n) => [...n, words ?? `${source}: ${describe(err)}`]);
        }
      }
      refresh();
    })();
    return () => {
      for (const e of events) room.off(e, refresh);
      void room.disconnect();
    };
  }, [room, sources]);

  const mine = room.localParticipant.getPublication('camera')?.track;
  const remotes = [...room.remoteParticipants.values()];
  return (
    <View style={styles.fill}>
      <Text style={styles.title}>{room.name}</Text>
      <View style={styles.grid}>
        <View style={styles.tile} accessible accessibilityLabel={mine ? 'You, camera on' : 'You, camera off'}>
          {mine ? <VideoView track={mine} style={styles.fill} /> : <Text style={styles.noVideo}>{sources.includes('camera') ? '' : 'Microphone only'}</Text>}
          <Text style={styles.label}>You</Text>
        </View>
        {remotes.map((p) => {
          const track = p.getPublication('camera')?.track;
          const label = p.name ?? p.identity;
          return (
            <View key={p.identity} style={styles.tile} accessible accessibilityLabel={`${label}, ${track ? 'video' : 'no video'}`}>
              {track && <VideoView track={track} style={styles.fill} />}
              <Text style={styles.label}>{label}</Text>
            </View>
          );
        })}
      </View>
      {notes.map((n) => (
        <Text key={n} style={styles.status}>
          {n}
        </Text>
      ))}
      <View style={styles.buttons}>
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
  explain: { fontSize: 16, paddingVertical: 4 },
  status: { padding: 8, textAlign: 'center' },
  grid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start' },
  tile: { width: '50%', aspectRatio: 1, borderWidth: 2, borderColor: 'white', backgroundColor: 'black' },
  noVideo: { color: 'white', textAlign: 'center', marginTop: '45%' },
  label: { position: 'absolute', left: 8, bottom: 8, color: 'white' },
  buttons: { flexDirection: 'row', justifyContent: 'center', padding: 8 },
  button: { borderWidth: 1, borderColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 12, minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  primary: { backgroundColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#4b3f8f', fontSize: 15 },
  primaryText: { color: 'white' },
});
