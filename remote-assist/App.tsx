// Remote assistance from the technician's phone: sign in, enter the work
// order and press Call expert. The rear camera and the microphone go live;
// an expert joins from the browser console, talks the technician through
// the fix and draws arrows and circles that appear over the preview here.
import { useEffect, useReducer, useRef, useState } from 'react';
import { PermissionsAndroid, Platform, Pressable, StatusBar, StyleSheet, Text, TextInput, View, type LayoutChangeEvent } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView } from '@purpleume/react-native';

import { AssistServer, type Call } from './src/api';
import { SERVER } from './src/config';
import { arrowLines, circleBox, contentRect, Marks, parseMark, type Line, type Mark } from './src/marks';

const server = new AssistServer(SERVER);
const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String((err as Error)?.message ?? err));

type Screen = { name: 'sign-in' } | { name: 'job'; message?: string } | { name: 'call'; call: Call };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'sign-in' });
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        {screen.name === 'sign-in' && <SignIn onDone={() => setScreen({ name: 'job' })} />}
        {screen.name === 'job' && <Job message={screen.message} onCall={(call) => setScreen({ name: 'call', call })} />}
        {screen.name === 'call' && <CallScreen call={screen.call} onEnd={(message) => setScreen({ name: 'job', message })} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const submit = async () => {
    setError('');
    try {
      await server.signIn(name, passcode);
      onDone();
    } catch (err) {
      setError(describe(err));
    }
  };
  return (
    <View style={styles.form}>
      <Text style={styles.title}>Remote assist</Text>
      <TextInput style={styles.input} placeholder="Your name" placeholderTextColor="#888" value={name} onChangeText={setName} testID="name" />
      <TextInput
        style={styles.input}
        placeholder="Technician passcode"
        placeholderTextColor="#888"
        secureTextEntry
        value={passcode}
        onChangeText={setPasscode}
        testID="passcode"
      />
      <Button title="Sign in" onPress={() => void submit()} primary />
      <Text style={styles.error}>{error}</Text>
    </View>
  );
}

function Job({ message, onCall }: { message?: string; onCall: (call: Call) => void }) {
  const [job, setJob] = useState('');
  const [error, setError] = useState('');
  const call = async () => {
    setError('');
    try {
      // Ask for the camera and the microphone when the call starts, not at install.
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
      }
      onCall(await server.newCall(job));
    } catch (err) {
      setError(describe(err));
    }
  };
  return (
    <View style={styles.form}>
      <Text style={styles.title}>Work order</Text>
      {message && <Text style={styles.text}>{message}</Text>}
      <TextInput
        style={styles.input}
        placeholder="For example WO-1182 pump P-12 leaking"
        placeholderTextColor="#888"
        value={job}
        onChangeText={setJob}
        testID="job"
      />
      <Button title="Call expert" onPress={() => void call()} primary />
      <Text style={styles.error}>{error}</Text>
    </View>
  );
}

function CallScreen({ call, onEnd }: { call: Call; onEnd: (message: string) => void }) {
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('Connecting...');
  const [marks, setMarks] = useState<Mark[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const store = useRef(new Marks()).current;
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  useEffect(() => {
    let joined: Room | undefined;
    let cancelled = false;
    (async () => {
      try {
        // With getToken, the SDK asks the server for a new token when it
        // reconnects; plant floors have dead spots.
        joined = await Room.connect(await server.token(call), { getToken: () => server.token(call), messages: true });
      } catch (err) {
        setStatus(describe(err));
        return;
      }
      if (cancelled) return void joined.disconnect();
      const r = joined;
      // purpleume:excerpt start
      // Each mark the expert draws arrives as a message on the annotate
      // topic. It is checked before it is drawn.
      r.on('message', ({ topic, payload, participant }) => {
        if (topic !== 'annotate' || !participant) return;
        const mark = parseMark(payload);
        if (!mark) return;
        store.apply(mark, Date.now());
        setMarks([...store.current(Date.now())]);
      });
      // purpleume:excerpt end
      for (const name of ['participantJoined', 'participantLeft', 'trackPublished', 'messagesState'] as const) r.on(name, refresh);
      r.on('reconnecting', () => setStatus('Reconnecting...'));
      r.on('reconnected', () => setStatus(''));
      r.on('disconnected', ({ reason }) => {
        if (!cancelled) onEndRef.current(reason === 'room_closed' ? 'The call ended.' : `The call ended: ${reason}`);
      });
      setRoom(r);
      setStatus('');
      try {
        // The rear camera, at 720p with simulcast (on by default): an expert
        // on a weak connection receives a smaller layer instead of a frozen one.
        // A camera that fails to start leaves the voice working.
        await r.localParticipant.publishCamera({ facingMode: 'environment' }).catch((err) => setStatus(`Camera: ${describe(err)}`));
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        setStatus(describe(err));
      }
      refresh();
    })();
    return () => {
      cancelled = true;
      void joined?.disconnect();
    };
  }, [call, store]);

  // Marks fade after a few seconds.
  useEffect(() => {
    if (marks.length === 0) return;
    const t = setTimeout(() => setMarks([...store.current(Date.now())]), 500);
    return () => clearTimeout(t);
  }, [marks, store]);

  // Got it: answers the newest mark, so the expert knows the step was understood.
  const gotIt = async () => {
    const latest = store.latest(Date.now());
    if (!room || !latest) return;
    try {
      await room.sendMessage(JSON.stringify({ id: latest.id }), { topic: 'ack' });
      setStatus('Sent: got it');
    } catch (err) {
      setStatus(`Not sent: ${describe(err)}`);
    }
  };

  const end = async () => {
    try {
      await server.end(call);
    } catch (err) {
      setStatus(describe(err));
      await room?.disconnect();
    }
  };

  const me = room?.localParticipant;
  const camera = me?.getPublication('camera')?.track;
  const mic = me?.getPublication('microphone');
  const experts = room ? [...room.remoteParticipants.values()] : [];

  return (
    <View style={styles.fill}>
      <View style={styles.fill} onLayout={(e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        {/* contain: the whole frame is visible, so the marks land where the expert put them */}
        <VideoView track={camera} style={styles.fill} objectFit="contain" mirror={false} />
        <View style={StyleSheet.absoluteFill} pointerEvents="none" testID="marks">
          {size.w > 0 && marks.map((m) => <MarkView key={m.id} mark={m} w={size.w} h={size.h} />)}
        </View>
        <Text style={styles.overlay} testID="who">
          {experts.length === 0 ? `${call.job}: waiting for an expert` : `${call.job}: with ${experts.map((e) => e.name ?? e.identity).join(', ')}`}
        </Text>
      </View>
      <View style={styles.buttons}>
        <Button title="Got it" onPress={() => void gotIt()} disabled={marks.length === 0 || room?.messagesState !== 'open'} />
        <Button
          title={mic?.mutedByPublisher ? 'Unmute' : 'Mute'}
          disabled={!mic}
          onPress={() => void me?.setMuted('microphone', !mic?.mutedByPublisher).then(refresh)}
        />
        <Button title="End call" onPress={() => void end()} primary />
      </View>
      {(status !== '' || !camera) && <Text style={styles.status}>{status || 'Starting the camera...'}</Text>}
    </View>
  );
}

/** One mark over the preview, in the frame's coordinates. */
function MarkView({ mark, w, h }: { mark: Mark; w: number; h: number }) {
  const rect = contentRect(w, h, mark.aspect);
  if (mark.kind === 'circle') {
    const b = circleBox(mark, rect);
    return <View style={[styles.circle, { left: b.x, top: b.y, width: b.w, height: b.h, borderRadius: b.w / 2 }]} />;
  }
  return (
    <>
      {arrowLines(mark, rect).map((l, i) => (
        <View key={i} style={[styles.stroke, lineStyle(l)]} />
      ))}
    </>
  );
}

const STROKE = 6;
/** A line as a view: as long as the line, centred on its middle, rotated. */
function lineStyle(l: Line) {
  return { left: l.cx - l.length / 2, top: l.cy - STROKE / 2, width: l.length, transform: [{ rotate: `${l.angle}deg` }] };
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
  input: { borderWidth: 1, borderColor: '#4a4760', borderRadius: 8, color: 'white', padding: 12, fontSize: 16 },
  stroke: { position: 'absolute', height: STROKE, borderRadius: STROKE / 2, backgroundColor: '#ffd400' },
  circle: { position: 'absolute', borderWidth: STROKE, borderColor: '#ffd400' },
  overlay: { position: 'absolute', left: 12, top: 12, right: 12, color: 'white', backgroundColor: 'rgba(0,0,0,0.55)', padding: 6, borderRadius: 6 },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#5b52c7', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center' },
  primary: { backgroundColor: '#5b52c7' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 16 },
  status: { color: '#ddd', padding: 8, textAlign: 'center' },
});
