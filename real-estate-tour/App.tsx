// A property tour from the agent's phone: sign in, make a tour and send its
// link to buyers, then walk through the property with the rear camera while
// buyers watch in a browser and ask. Room labels go to the buyers as
// messages.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type ConnectionQuality } from '@purpleume/react-native';

import { TourServer, type Tour } from './src/api';
import { SERVER } from './src/config';
import { Attendance, duration, LABELS, signalBanner, type Visit } from './src/tour';

const server = new TourServer(SERVER);
const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String((err as Error)?.message ?? err));

type Screen =
  | { name: 'sign-in' }
  | { name: 'new-tour' }
  | { name: 'ready'; tour: Tour }
  | { name: 'tour'; tour: Tour }
  | { name: 'summary'; tour: Tour; visits: Visit[]; message: string };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'sign-in' });
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        {screen.name === 'sign-in' && <SignIn onDone={() => setScreen({ name: 'new-tour' })} />}
        {screen.name === 'new-tour' && <NewTour onDone={(tour) => setScreen({ name: 'ready', tour })} />}
        {screen.name === 'ready' && <Ready tour={screen.tour} onStart={() => setScreen({ name: 'tour', tour: screen.tour })} />}
        {screen.name === 'tour' && (
          <TourCall tour={screen.tour} onEnd={(visits, message) => setScreen({ name: 'summary', tour: screen.tour, visits, message })} />
        )}
        {screen.name === 'summary' && (
          <Summary visits={screen.visits} message={screen.message} onNext={() => setScreen({ name: 'new-tour' })} />
        )}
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
      <Text style={styles.title}>Property tour</Text>
      <TextInput style={styles.input} placeholder="Your name" placeholderTextColor="#888" value={name} onChangeText={setName} testID="name" />
      <TextInput
        style={styles.input}
        placeholder="Agent passcode"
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

function NewTour({ onDone }: { onDone: (tour: Tour) => void }) {
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const create = async () => {
    setError('');
    try {
      onDone(await server.newTour(address));
    } catch (err) {
      setError(describe(err));
    }
  };
  return (
    <View style={styles.form}>
      <Text style={styles.title}>New tour</Text>
      <TextInput style={styles.input} placeholder="Address" placeholderTextColor="#888" value={address} onChangeText={setAddress} testID="address" />
      <Button title="Create tour" onPress={() => void create()} primary />
      <Text style={styles.error}>{error}</Text>
    </View>
  );
}

/** The link for the buyers, and the button that starts the camera. */
function Ready({ tour, onStart }: { tour: Tour; onStart: () => void }) {
  return (
    <View style={styles.form}>
      <Text style={styles.title}>{tour.address}</Text>
      <Text style={styles.text}>Send this link to the buyers. They watch in a browser and talk with their microphone.</Text>
      <Text style={styles.link} selectable testID="link">
        {tour.link}
      </Text>
      <Button title="Share link" onPress={() => void Share.share({ message: tour.link })} />
      <Button title="Start tour" onPress={onStart} primary />
    </View>
  );
}

function TourCall({ tour, onEnd }: { tour: Tour; onEnd: (visits: Visit[], message: string) => void }) {
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('Connecting...');
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [label, setLabel] = useState<string>();
  const [quality, setQuality] = useState<ConnectionQuality>('good');
  const [reconnecting, setReconnecting] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const attendance = useRef(new Attendance()).current;
  const labelRef = useRef<string>(undefined);
  const ended = useRef(false);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  useEffect(() => {
    let joined: Room | undefined;
    let cancelled = false;
    (async () => {
      try {
        // purpleume:excerpt start
        if (Platform.OS === 'android') {
          await PermissionsAndroid.requestMultiple([
            PermissionsAndroid.PERMISSIONS.CAMERA,
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          ]);
        }
        // With getToken, the SDK asks the server for a new token when it
        // reconnects after a lift or a basement.
        joined = await Room.connect(await server.token(tour), { getToken: () => server.token(tour), messages: true });
        // purpleume:excerpt end
      } catch (err) {
        setStatus(describe(err));
        return;
      }
      if (cancelled) return void joined.disconnect();
      const r = joined;
      r.on('participantJoined', ({ participant }) => {
        attendance.joined(participant.identity, participant.name ?? participant.identity, Date.now());
        // A buyer who joins late sees where the camera is now.
        if (labelRef.current) void r.sendMessage(labelRef.current, { topic: 'label', to: participant.identity }).catch(() => {});
        refresh();
      });
      r.on('participantLeft', ({ participant }) => {
        attendance.left(participant.identity, Date.now());
        refresh();
      });
      r.on('connectionQuality', ({ participant, quality: q }) => {
        if (participant.isLocal) setQuality(q);
      });
      r.on('reconnecting', () => setReconnecting(true));
      r.on('reconnected', () => setReconnecting(false));
      r.on('trackPublished', refresh);
      r.on('messagesState', refresh);
      r.on('disconnected', ({ reason }) => {
        if (ended.current) return;
        ended.current = true;
        onEndRef.current(attendance.summary(Date.now()), reason === 'room_closed' ? 'Tour ended.' : `The tour ended: ${reason}`);
      });
      for (const p of r.remoteParticipants.values()) attendance.joined(p.identity, p.name ?? p.identity, Date.now());
      setRoom(r);
      setStatus('');
      // The rear camera shows the property; the flip button turns to the
      // agent for introductions.
      try {
        // 720p, as the token allows; simulcast (on by default) lets a buyer
        // on a weak connection receive a smaller layer.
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
      ended.current = true;
      void joined?.disconnect();
    };
  }, [tour, attendance]);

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

  const tapLabel = async (l: string) => {
    if (!room) return;
    labelRef.current = l;
    setLabel(l);
    try {
      await room.sendMessage(l, { topic: 'label' });
    } catch (err) {
      setStatus(`Label not sent: ${describe(err)}`);
    }
  };

  const end = async () => {
    try {
      await server.end(tour);
    } catch (err) {
      setStatus(describe(err));
      await room?.disconnect();
    }
  };

  const me = room?.localParticipant;
  const camera = me?.getPublication('camera')?.track;
  const mic = me?.getPublication('microphone');
  const buyers = room ? [...room.remoteParticipants.values()] : [];
  const banner = signalBanner(quality, reconnecting);

  return (
    <View style={styles.fill}>
      <View style={styles.fill}>
        <VideoView track={camera} style={styles.fill} mirror={facing === 'user'} />
        {banner && <Text style={styles.banner}>{banner}</Text>}
        <Text style={styles.overlay} testID="buyers">
          {buyers.length === 0 ? 'No buyers yet' : `Watching: ${buyers.map((b) => b.name ?? b.identity).join(', ')}`}
        </Text>
      </View>
      <ScrollView horizontal style={styles.labels} contentContainerStyle={styles.labelsRow}>
        {LABELS.map((l) => (
          <Button key={l} title={l} onPress={() => void tapLabel(l)} primary={label === l} disabled={room?.messagesState !== 'open'} />
        ))}
      </ScrollView>
      <View style={styles.buttons}>
        <Button title="Flip" onPress={() => void flip()} disabled={!room} />
        <Button
          title={mic?.mutedByPublisher ? 'Unmute' : 'Mute'}
          disabled={!mic}
          onPress={() => void me?.setMuted('microphone', !mic?.mutedByPublisher).then(refresh)}
        />
        <Button title="End tour" onPress={() => void end()} primary />
      </View>
      {status !== '' && <Text style={styles.status}>{status}</Text>}
    </View>
  );
}

function Summary({ visits, message, onNext }: { visits: Visit[]; message: string; onNext: () => void }) {
  return (
    <View style={styles.form}>
      <Text style={styles.title}>{message}</Text>
      {visits.length === 0 && <Text style={styles.text}>Nobody joined.</Text>}
      {visits.map((v) => (
        <Text key={v.identity} style={styles.text}>
          {v.name}: {duration(v.seconds)}
        </Text>
      ))}
      <Button title="New tour" onPress={onNext} primary />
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
  banner: { position: 'absolute', top: 12, left: 12, right: 12, padding: 10, borderRadius: 8, backgroundColor: '#b3261e', color: 'white', textAlign: 'center' },
  overlay: { position: 'absolute', left: 12, bottom: 12, color: 'white', backgroundColor: 'rgba(0,0,0,0.55)', padding: 6, borderRadius: 6 },
  labels: { flexGrow: 0 },
  labelsRow: { gap: 8, padding: 8 },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#5b52c7', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center' },
  primary: { backgroundColor: '#5b52c7' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 16 },
  status: { color: '#ddd', padding: 8, textAlign: 'center' },
});
