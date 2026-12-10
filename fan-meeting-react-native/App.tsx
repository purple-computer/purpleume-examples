// The fan's side of an online meet-and-greet on a phone: enter the ticket code
// and your name, wait in the queue, and when your turn comes join the talent's
// room for a timed one-to-one talk. The countdown and the end of the turn
// come from the server: when time is up it removes you from the room and the
// app says thank you. The tickets, the queue, the clock and the tokens are the
// fan-meeting example's server (../fan-meeting), unchanged; the talent and the
// staff use its web page.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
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
import { Room, VideoView, type Participant, type RoomEventName } from '@purpleume/react-native';

import { FanServer } from './src/api';
import { countdown, endsAtFromMessage, endsAtHere, screenFor, ticketCodeFrom, type Turn } from './src/turn';
import { describeError } from './src/words';

// The fan-meeting server. `npm run dev` in ../fan-meeting listens on
// 127.0.0.1:3000: the Android emulator reaches it through
// `adb reverse tcp:3000 tcp:3000`, the iOS Simulator directly. For phones, put
// the https:// address of your deployed fan-meeting here.
const SERVER = 'http://127.0.0.1:3000';

const server = new FanServer(SERVER);

/** How often the app asks for its place or turn. Each request also moves the event on. */
const POLL_MS = 2000;

// The room object changes in place. These are the events after which the
// screen has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'reconnecting',
  'reconnected',
];

/** Android asks at run time; iOS asks the first time the camera starts. */
async function allowCameraAndMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.CAMERA,
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  ]);
  return Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        <Fan />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Fan() {
  const [turn, setTurn] = useState<Turn | null | undefined>(undefined);
  const [offset, setOffset] = useState(0);
  const [problem, setProblem] = useState('');
  // A new number joins the room again: after the connection was lost for good while the turn goes on.
  const [attempt, setAttempt] = useState(0);

  // purpleume:excerpt start
  const poll = useCallback(async () => {
    try {
      const t = await server.turn();
      // The server's clock minus this phone's, for the countdown.
      if (t) setOffset(t.now - Date.now());
      setTurn(t);
      setProblem('');
    } catch (err) {
      setProblem(describeError(err));
    }
  }, []);
  useEffect(() => {
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(timer);
  }, [poll]);
  // purpleume:excerpt end

  if (turn === undefined) {
    return (
      <View style={styles.center}>
        <Text style={styles.text}>{problem || 'Loading...'}</Text>
      </View>
    );
  }
  const screen = screenFor(turn);
  if (screen === 'ticket' || screen === 'missed') return <Ticket missed={screen === 'missed'} problem={problem} onDone={poll} />;
  if (screen === 'thanks') {
    return (
      <View style={styles.center}>
        <Text style={styles.title} testID="thanks">
          Thank you for coming, {turn!.name}!
        </Text>
      </View>
    );
  }
  if (screen === 'queue') {
    return (
      <View style={styles.center}>
        <Text style={styles.text} testID="queue">
          Hello {turn!.name}. You are number {turn!.position} in the queue; each turn is {turn!.turnSeconds} seconds. Keep the app open: your camera
          turns on when it is your turn.
        </Text>
        {!!problem && <Text style={styles.problem}>{problem}</Text>}
      </View>
    );
  }
  return (
    <Talk
      key={attempt}
      polledEndsAt={turn!.endsAt}
      offset={offset}
      onEnded={async () => {
        // Removed when time was up: the poll says the ticket is used and the
        // thank-you screen replaces this one. Otherwise the turn goes on and
        // the new key joins again.
        await poll();
        setAttempt((n) => n + 1);
      }}
    />
  );
}

/** The ticket code (or the ticket link) and the name the talent will see. */
function Ticket({ missed, problem, onDone }: { missed: boolean; problem: string; onDone: () => Promise<void> }) {
  const [ticket, setTicket] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function redeem(): Promise<void> {
    const code = ticketCodeFrom(ticket);
    if (!code) return setError('Paste the ticket code or the ticket link.');
    setBusy(true);
    setError('');
    try {
      await server.redeem(code, name.trim());
      await onDone();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Meet and greet</Text>
        {missed && <Text style={styles.note}>You were called but did not join in time. Your ticket is still good: queue again when you are ready.</Text>}
        <Text style={styles.label}>Ticket code or link</Text>
        <TextInput value={ticket} onChangeText={setTicket} autoCapitalize="none" autoCorrect={false} style={styles.input} accessibilityLabel="Ticket code" />
        <Text style={styles.label}>Your name</Text>
        <TextInput value={name} onChangeText={setName} maxLength={30} style={styles.input} accessibilityLabel="Your name" />
        <Button title="Join the queue" onPress={() => void redeem()} disabled={busy || !ticket.trim() || !name.trim()} />
        {!!(error || problem) && <Text style={styles.problem}>{error || problem}</Text>}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Your turn: the talent large, you small, and the countdown. */
function Talk({ polledEndsAt, offset, onEnded }: { polledEndsAt: number; offset: number; onEnded: () => Promise<void> }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [note, setNote] = useState('Joining the talent...');
  const [messageEndsAt, setMessageEndsAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const ended = useRef(onEnded);
  ended.current = onEnded;

  useEffect(() => {
    let r: Room | undefined;
    let gone = false;
    (async () => {
      const allowed = await allowCameraAndMicrophone();
      try {
        // The token answers only during this fan's turn; getToken fetches a
        // fresh one when the SDK has to reconnect.
        r = await Room.connect(await server.token(), { getToken: () => server.token(), messages: true });
      } catch (err) {
        if (!gone) setNote(describeError(err));
        return;
      }
      if (gone) return void r.disconnect();
      for (const event of REFRESH_ON) r.on(event, refresh);
      // The server sends the end time on `turn` as soon as it sees you in the
      // room, so both sides start the same countdown at once.
      const me = r.localParticipant.identity;
      r.on('message', (m) => {
        const endsAt = endsAtFromMessage(m, me);
        if (endsAt) setMessageEndsAt(endsAt);
      });
      // Time up: the server removes you (with a ban, so the token cannot
      // bring you back). The next poll says the ticket is used.
      r.on('disconnected', () => {
        if (!gone) void ended.current();
      });
      setRoom(r);
      setNote(allowed ? '' : 'Allow the camera and the microphone in the system settings: the talent wants to see you.');
      if (!allowed) return;
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        setNote(describeError(err));
      }
      refresh();
    })();
    return () => {
      gone = true;
      void r?.disconnect();
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  const clock = countdown(endsAtHere(polledEndsAt, messageEndsAt, offset), now);
  const talent = room ? [...room.remoteParticipants.values()][0] : undefined;
  const mine = room?.localParticipant.getPublication('camera');

  return (
    <View style={styles.fill}>
      <View style={styles.stage}>
        {talent ? <PersonView person={talent} large /> : <Text style={[styles.text, styles.waiting]}>Waiting for the talent...</Text>}
        {mine?.track && (
          <View style={styles.self}>
            <VideoView track={mine.track} style={styles.fill} zOrder={1} />
            {mine.moderation === 'flagged' && <Text style={styles.selfNote}>Your video is hidden by moderation</Text>}
          </View>
        )}
      </View>
      <Text style={[styles.clock, clock.warn && styles.warn]} testID="clock">
        It is your turn. {clock.text}
      </Text>
      {room?.state === 'reconnecting' && <Text style={styles.note}>Reconnecting...</Text>}
      {!!note && <Text style={styles.note}>{note}</Text>}
    </View>
  );
}

function PersonView({ person, large }: { person: Participant; large?: boolean }) {
  const cam = person.getPublication('camera');
  return (
    <View style={large ? styles.fill : undefined}>
      <VideoView track={cam && !cam.muted ? cam.track : undefined} style={styles.fill} />
      <Text style={styles.caption}>{person.name ?? person.identity}</Text>
    </View>
  );
}

function Button(props: { title: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={props.onPress} disabled={props.disabled} accessibilityRole="button" style={[styles.button, props.disabled && styles.disabled]}>
      <Text style={styles.buttonText}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111' },
  fill: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  form: { padding: 24, gap: 10 },
  title: { color: 'white', fontSize: 24, marginBottom: 8, textAlign: 'center' },
  label: { color: '#bbb', marginTop: 8 },
  text: { color: '#eee', fontSize: 16, textAlign: 'center' },
  note: { color: '#ffd479', paddingHorizontal: 12, paddingVertical: 4 },
  problem: { color: '#ff8a80' },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  stage: { flex: 1, backgroundColor: 'black', justifyContent: 'center' },
  waiting: { alignSelf: 'center' },
  caption: { position: 'absolute', left: 8, bottom: 8, color: 'white', backgroundColor: '#0008', paddingHorizontal: 6 },
  self: { position: 'absolute', right: 12, top: 12, width: 96, height: 128, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: '#666' },
  selfNote: { position: 'absolute', left: 4, right: 4, bottom: 4, color: 'white', fontSize: 10 },
  clock: { color: 'white', fontSize: 20, textAlign: 'center', padding: 10 },
  warn: { color: '#ff8a80', fontWeight: 'bold' },
  button: { backgroundColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10, alignItems: 'center' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 16 },
});
