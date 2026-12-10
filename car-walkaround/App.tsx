// A car walkaround from the salesperson's phone: sign in, make a walkaround
// for a vehicle and send its link to the buyer, then walk around the car
// with the rear camera. The buyer watches in a browser, talks, and taps
// requests (tires, interior, engine bay) that appear here as prompts.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { PermissionsAndroid, Platform, Pressable, Share, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type ConnectionQuality } from '@purpleume/react-native';

import { WalkaroundServer, type Walkaround } from './src/api';
import { SERVER } from './src/config';
import { indicator, Prompts, type Prompt } from './src/requests';

const server = new WalkaroundServer(SERVER);
const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String((err as Error)?.message ?? err));

type Screen = { name: 'sign-in' } | { name: 'new' } | { name: 'ready'; w: Walkaround } | { name: 'call'; w: Walkaround; ended?: string };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'sign-in' });
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        {screen.name === 'sign-in' && <SignIn onDone={() => setScreen({ name: 'new' })} />}
        {screen.name === 'new' && <NewWalkaround onDone={(w) => setScreen({ name: 'ready', w })} />}
        {screen.name === 'ready' && <Ready w={screen.w} onStart={() => setScreen({ name: 'call', w: screen.w })} />}
        {screen.name === 'call' && <Call w={screen.w} onEnd={() => setScreen({ name: 'new' })} />}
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
      <Text style={styles.title}>Car walkaround</Text>
      <TextInput style={styles.input} placeholder="Your name" placeholderTextColor="#888" value={name} onChangeText={setName} testID="name" />
      <TextInput
        style={styles.input}
        placeholder="Sales passcode"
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

function NewWalkaround({ onDone }: { onDone: (w: Walkaround) => void }) {
  const [vehicle, setVehicle] = useState('');
  const [error, setError] = useState('');
  const create = async () => {
    setError('');
    try {
      onDone(await server.newWalkaround(vehicle));
    } catch (err) {
      setError(describe(err));
    }
  };
  return (
    <View style={styles.form}>
      <Text style={styles.title}>New walkaround</Text>
      <TextInput
        style={styles.input}
        placeholder="Vehicle, for example 2021 Mazda CX-5"
        placeholderTextColor="#888"
        value={vehicle}
        onChangeText={setVehicle}
        testID="vehicle"
      />
      <Button title="Create" onPress={() => void create()} primary />
      <Text style={styles.error}>{error}</Text>
    </View>
  );
}

/** The link for the buyer, and the button that starts the camera. */
function Ready({ w, onStart }: { w: Walkaround; onStart: () => void }) {
  return (
    <View style={styles.form}>
      <Text style={styles.title}>{w.vehicle}</Text>
      <Text style={styles.text}>Send this link to the buyer. They watch in a browser, talk, and ask to see parts of the car.</Text>
      <Text style={styles.link} selectable testID="link">
        {w.link}
      </Text>
      <Button title="Share link" onPress={() => void Share.share({ message: w.link })} />
      <Button title="Start walkaround" onPress={onStart} primary />
    </View>
  );
}

function Call({ w, onEnd }: { w: Walkaround; onEnd: () => void }) {
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('Connecting...');
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [quality, setQuality] = useState<ConnectionQuality>('good');
  const [reconnecting, setReconnecting] = useState(false);
  const [ended, setEnded] = useState<string>();
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const queue = useRef(new Prompts()).current;

  useEffect(() => {
    let joined: Room | undefined;
    let cancelled = false;
    (async () => {
      try {
        if (Platform.OS === 'android') {
          await PermissionsAndroid.requestMultiple([
            PermissionsAndroid.PERMISSIONS.CAMERA,
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          ]);
        }
        // With getToken, the SDK asks the server for a new token when it
        // reconnects on a lot with weak coverage. messages: true receives the
        // buyer's requests.
        joined = await Room.connect(await server.token(w), { getToken: () => server.token(w), messages: true });
      } catch (err) {
        setStatus(describe(err));
        return;
      }
      if (cancelled) return void joined.disconnect();
      const r = joined;
      // purpleume:excerpt start
      // The buyer's page sends a request id on the request topic; the prompt's
      // text comes from this app. Only buyers' messages count.
      r.on('message', ({ topic, payload, participant }) => {
        if (topic !== 'request' || !participant) return;
        if (queue.add(payload, participant.name ?? participant.identity, Date.now())) setPrompts([...queue.current(Date.now())]);
      });
      // purpleume:excerpt end
      for (const name of ['participantJoined', 'participantLeft', 'trackPublished'] as const) r.on(name, refresh);
      r.on('connectionQuality', ({ participant, quality: q }) => {
        if (participant.isLocal) setQuality(q);
      });
      r.on('reconnecting', () => setReconnecting(true));
      r.on('reconnected', () => setReconnecting(false));
      r.on('disconnected', ({ reason }) => setEnded(reason === 'room_closed' ? 'The walkaround ended.' : `The call ended: ${reason}`));
      setRoom(r);
      setStatus('');
      try {
        // The rear camera, at 720p as the token allows, with simulcast (on by
        // default) so a buyer on a weak connection still gets a smaller layer.
        await r.localParticipant.publishCamera({ facingMode: 'environment' });
      } catch (err) {
        setStatus(`Camera: ${describe(err)}`);
      }
      try {
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        setStatus(`Microphone: ${describe(err)}`);
      }
      refresh();
    })();
    return () => {
      cancelled = true;
      void joined?.disconnect();
    };
  }, [w, queue]);

  // Prompts fade after a few seconds.
  useEffect(() => {
    if (prompts.length === 0) return;
    const t = setTimeout(() => setPrompts([...queue.current(Date.now())]), 1000);
    return () => clearTimeout(t);
  }, [prompts, queue]);

  const flip = useCallback(async () => {
    if (!room) return;
    const next = facing === 'environment' ? 'user' : 'environment';
    try {
      await room.localParticipant.unpublish('camera');
      await room.localParticipant.publishCamera({ facingMode: next });
      setFacing(next);
    } catch (err) {
      setStatus(`Camera: ${describe(err)}`);
    }
    refresh();
  }, [room, facing]);

  const end = async () => {
    try {
      await server.end(w);
    } catch (err) {
      setStatus(describe(err));
      await room?.disconnect();
    }
  };

  if (ended) {
    return (
      <View style={styles.form}>
        <Text style={styles.title}>{ended}</Text>
        <Button title="New walkaround" onPress={onEnd} primary />
      </View>
    );
  }

  const me = room?.localParticipant;
  const camera = me?.getPublication('camera')?.track;
  const mic = me?.getPublication('microphone');
  const buyers = room ? [...room.remoteParticipants.values()] : [];
  const signal = indicator(quality, reconnecting);

  return (
    <View style={styles.fill}>
      <View style={styles.fill}>
        <VideoView track={camera} style={styles.fill} mirror={facing === 'user'} />
        <View style={styles.signal}>
          <View style={[styles.dot, { backgroundColor: signal.color }]} />
          <Text style={styles.signalText}>{signal.text}</Text>
        </View>
        <View style={styles.prompts} testID="prompts">
          {prompts.map((p) => (
            <Text key={p.id} style={styles.prompt}>
              {p.text}
            </Text>
          ))}
        </View>
        <Text style={styles.overlay} testID="buyers">
          {buyers.length === 0 ? 'Waiting for the buyer' : `With ${buyers.map((b) => b.name ?? b.identity).join(', ')}`}
        </Text>
      </View>
      <View style={styles.buttons}>
        <Button title="Flip" onPress={() => void flip()} disabled={!room} />
        <Button
          title={mic?.mutedByPublisher ? 'Unmute' : 'Mute'}
          disabled={!mic}
          onPress={() => void me?.setMuted('microphone', !mic?.mutedByPublisher).then(refresh)}
        />
        <Button title="End" onPress={() => void end()} primary />
      </View>
      {status !== '' && <Text style={styles.status}>{status}</Text>}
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
  link: { color: '#b9b2ff', fontSize: 14 },
  error: { color: '#ff8a8a' },
  input: { borderWidth: 1, borderColor: '#4a4760', borderRadius: 8, color: 'white', padding: 12, fontSize: 16 },
  signal: { position: 'absolute', top: 12, left: 12, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(0,0,0,0.55)', padding: 6, borderRadius: 6 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  signalText: { color: 'white' },
  prompts: { position: 'absolute', top: 60, left: 12, right: 12, gap: 8 },
  prompt: { backgroundColor: 'rgba(91,82,199,0.9)', color: 'white', fontSize: 22, padding: 12, borderRadius: 10, textAlign: 'center' },
  overlay: { position: 'absolute', left: 12, bottom: 12, color: 'white', backgroundColor: 'rgba(0,0,0,0.55)', padding: 6, borderRadius: 6 },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#5b52c7', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center' },
  primary: { backgroundColor: '#5b52c7' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 16 },
  status: { color: '#ddd', padding: 8, textAlign: 'center' },
});
