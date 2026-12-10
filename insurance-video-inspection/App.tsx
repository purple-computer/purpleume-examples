// A video inspection for an insurance claim, from the customer's phone. The
// adjuster sends a link; it opens the app (or the customer pastes it). The
// app explains and asks for the camera and microphone, then shows the damage
// with the rear camera. The adjuster's guidance appears in large letters,
// and the adjuster takes snapshots from the browser console.
import { useEffect, useReducer, useRef, useState } from 'react';
import { Linking, PermissionsAndroid, Platform, Pressable, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type ConnectionQuality } from '@purpleume/react-native';

import { InspectionServer } from './src/api';
import { SERVER } from './src/config';
import { codeFrom, connectionNote, GUIDANCE_MS, guidanceText } from './src/inspection';

const server = new InspectionServer(SERVER);
const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String((err as Error)?.message ?? err));

type Screen = { name: 'home'; message?: string } | { name: 'permissions'; claim: string } | { name: 'declined'; claim: string } | { name: 'call'; claim: string };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'home' });
  const [code, setCode] = useState('');

  // The link from the adjuster opens the app with the code after the #.
  useEffect(() => {
    void Linking.getInitialURL().then((url) => url && setCode(url));
    const sub = Linking.addEventListener('url', ({ url }) => setCode(url));
    return () => sub.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        {screen.name === 'home' && (
          <Home code={code} setCode={setCode} message={screen.message} onJoined={(claim) => setScreen({ name: 'permissions', claim })} />
        )}
        {screen.name === 'permissions' && (
          <Permissions
            claim={screen.claim}
            onAllowed={() => setScreen({ name: 'call', claim: screen.claim })}
            onDeclined={() => setScreen({ name: 'declined', claim: screen.claim })}
          />
        )}
        {screen.name === 'declined' && <Declined onRetry={() => setScreen({ name: 'permissions', claim: screen.claim })} />}
        {screen.name === 'call' && (
          <Inspection
            claim={screen.claim}
            onEnd={(message) => {
              setCode('');
              setScreen({ name: 'home', message });
            }}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Home(props: { code: string; setCode: (c: string) => void; message?: string; onJoined: (claim: string) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async () => {
    const code = codeFrom(props.code);
    if (!code) return setError('Paste the whole link or code from your adjuster.');
    setBusy(true);
    setError('');
    try {
      props.onJoined(await server.join(code));
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={styles.form}>
      <Text style={styles.title}>Video inspection</Text>
      {props.message && <Text style={styles.text}>{props.message}</Text>}
      <Text style={styles.text}>Your adjuster sent you a link. Open it on this phone, or paste it here.</Text>
      <TextInput
        style={styles.input}
        placeholder="Link or code"
        placeholderTextColor="#888"
        value={props.code}
        onChangeText={props.setCode}
        autoCapitalize="none"
        autoCorrect={false}
        testID="code"
      />
      <Button title="Start inspection" onPress={() => void start()} disabled={busy} primary />
      <Text style={styles.error}>{error}</Text>
    </View>
  );
}

/** Says why, before the system asks. */
function Permissions({ claim, onAllowed, onDeclined }: { claim: string; onAllowed: () => void; onDeclined: () => void }) {
  const ask = async () => {
    if (Platform.OS === 'android') {
      const r = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
      const ok = Object.values(r).every((v) => v === PermissionsAndroid.RESULTS.GRANTED);
      return ok ? onAllowed() : onDeclined();
    }
    // iOS asks when the camera starts; a refusal shows up as
    // device_permission_denied on the next screen.
    onAllowed();
  };
  return (
    <View style={styles.form}>
      <Text style={styles.title}>Claim {claim}</Text>
      <Text style={styles.text}>
        Your adjuster will see what your camera shows and talk with you. Point the camera at the damage; the adjuster can save still pictures of it
        for your claim.
      </Text>
      <Button title="Allow camera and microphone" onPress={() => void ask()} primary />
    </View>
  );
}

function Declined({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.form}>
      <Text style={styles.title}>The camera is off</Text>
      <Text style={styles.text}>The adjuster needs your camera to see the damage. Allow the camera and the microphone for this app in the settings.</Text>
      <Button title="Open settings" onPress={() => void Linking.openSettings()} />
      <Button title="Try again" onPress={onRetry} primary />
    </View>
  );
}

function Inspection({ claim, onEnd }: { claim: string; onEnd: (message: string) => void }) {
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('Connecting...');
  const [guidance, setGuidance] = useState<string>();
  const [quality, setQuality] = useState<ConnectionQuality>('good');
  const [reconnecting, setReconnecting] = useState(false);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  useEffect(() => {
    let joined: Room | undefined;
    let cancelled = false;
    let clear: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      try {
        // With getToken, the SDK asks the server for a new token when it reconnects.
        joined = await Room.connect(await server.token(), { getToken: () => server.token(), messages: true });
      } catch (err) {
        setStatus(describe(err));
        return;
      }
      if (cancelled) return void joined.disconnect();
      const r = joined;
      // purpleume:excerpt start
      // Guidance from the adjuster, shown in large letters for a while. Only
      // the adjuster's token may send messages; the text is shown as text.
      r.on('message', ({ topic, payload, participant }) => {
        if (topic !== 'guide' || !participant) return;
        setGuidance(guidanceText(payload));
        clearTimeout(clear);
        clear = setTimeout(() => setGuidance(undefined), GUIDANCE_MS);
      });
      // purpleume:excerpt end
      for (const name of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackPublished'] as const) r.on(name, refresh);
      r.on('connectionQuality', ({ participant, quality: q }) => {
        if (participant.isLocal) setQuality(q);
      });
      r.on('reconnecting', () => setReconnecting(true));
      r.on('reconnected', () => setReconnecting(false));
      r.on('disconnected', ({ reason }) => {
        if (cancelled) return;
        onEndRef.current(reason === 'room_closed' ? 'The adjuster ended the inspection. Thank you.' : `The inspection ended: ${reason}`);
      });
      setRoom(r);
      setStatus('Waiting for your adjuster');
      try {
        // A camera that fails to start leaves the voice working.
        await r.localParticipant.publishCamera({ facingMode: 'environment' }).catch((err) =>
          setStatus(
            err instanceof PurpleumeError && err.code === 'device_permission_denied'
              ? 'Allow the camera and the microphone for this app in the settings.'
              : `Camera: ${describe(err)}`,
          ),
        );
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        setStatus(
          err instanceof PurpleumeError && err.code === 'device_permission_denied'
            ? 'Allow the camera and the microphone for this app in the settings.'
            : describe(err),
        );
      }
      refresh();
    })();
    return () => {
      cancelled = true;
      clearTimeout(clear);
      void joined?.disconnect();
    };
  }, []);

  const flip = async () => {
    if (!room) return;
    const next = facing === 'environment' ? 'user' : 'environment';
    try {
      await room.localParticipant.unpublish('camera');
      await room.localParticipant.publishCamera({ facingMode: next });
      setFacing(next);
    } catch (err) {
      setStatus(describe(err));
    }
    refresh();
  };

  const me = room?.localParticipant;
  const camera = me?.getPublication('camera')?.track;
  const mic = me?.getPublication('microphone');
  const adjuster = room ? [...room.remoteParticipants.values()][0] : undefined;
  const adjusterVideo = adjuster?.getPublication('camera')?.track;
  const note = connectionNote(quality, reconnecting);

  return (
    <View style={styles.fill}>
      <View style={styles.fill}>
        <VideoView track={camera} style={styles.fill} mirror={facing === 'user'} />
        {adjusterVideo && <VideoView track={adjusterVideo} style={styles.adjuster} zOrder={1} />}
        {guidance && (
          <Text style={styles.guidance} testID="guidance">
            {guidance}
          </Text>
        )}
        {note && <Text style={styles.note}>{note}</Text>}
        <Text style={styles.overlay} testID="who">
          {adjuster ? `With ${adjuster.name ?? 'your adjuster'}, claim ${claim}` : status}
        </Text>
      </View>
      <View style={styles.buttons}>
        <Button title="Flip" onPress={() => void flip()} disabled={!room} />
        <Button
          title={mic?.mutedByPublisher ? 'Unmute' : 'Mute'}
          disabled={!mic}
          onPress={() => void me?.setMuted('microphone', !mic?.mutedByPublisher).then(refresh)}
        />
        <Button title="Leave" onPress={() => void room?.disconnect()} primary />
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
      <Text style={styles.buttonText}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111018' },
  fill: { flex: 1 },
  form: { flex: 1, padding: 24, gap: 12, justifyContent: 'center' },
  title: { color: 'white', fontSize: 24 },
  text: { color: '#ddd', fontSize: 16 },
  error: { color: '#ff8a8a' },
  input: { borderWidth: 1, borderColor: '#4a4760', borderRadius: 8, color: 'white', padding: 12, fontSize: 14 },
  adjuster: { position: 'absolute', top: 12, right: 12, width: 110, height: 150, borderRadius: 8, backgroundColor: '#000' },
  guidance: { position: 'absolute', left: 12, right: 12, bottom: 70, padding: 16, borderRadius: 12, backgroundColor: 'rgba(91,82,199,0.92)', color: 'white', fontSize: 28, textAlign: 'center' },
  note: { position: 'absolute', top: 12, left: 12, right: 136, padding: 8, borderRadius: 8, backgroundColor: '#b3261e', color: 'white' },
  overlay: { position: 'absolute', left: 12, bottom: 12, color: 'white', backgroundColor: 'rgba(0,0,0,0.55)', padding: 6, borderRadius: 6 },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#5b52c7', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center' },
  primary: { backgroundColor: '#5b52c7' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 16 },
});
