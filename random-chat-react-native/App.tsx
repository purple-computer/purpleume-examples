// Random video chat on a phone: the rules, Start, looking for someone, then a
// call with the stranger full screen, your camera in a corner, Next, Report
// and a text chat. Matching, tokens and reports are the random-chat example's
// server (../random-chat), unchanged; a browser on that server's page and this
// app are paired with each other.
import { useEffect, useReducer, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  FlatList,
  KeyboardAvoidingView,
  PermissionsAndroid,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type RemoteParticipant, type RoomEventName } from '@purpleume/react-native';

import { RandomChatServer } from './src/api';
import { afterDisconnect, peerLeftNote, SPENDING_LIMIT_NOTE } from './src/words';

// The random-chat server. `npm run dev` in ../random-chat listens on
// 127.0.0.1:3000: the Android emulator reaches it through
// `adb reverse tcp:3000 tcp:3000`, the iOS Simulator directly. For phones, put
// the https:// address of your deployed random-chat here.
const SERVER = 'http://127.0.0.1:3000';

const server = new RandomChatServer(SERVER);

type Phase = 'idle' | 'searching' | 'connecting' | 'talking' | 'stopped';
type Line = { id: number; from: 'you' | 'them'; text: string };

// The room object changes in place. These are the events after which the
// screen has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'messagesState',
];

/** How long to wait for the other person to join the room before moving on. */
const PEER_TIMEOUT_MS = 15_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function describe(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
}

function isSpendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

/** The camera and the microphone: Android asks at run time, iOS asks the first time the camera starts. */
async function allowCameraAndMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.CAMERA,
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  ]);
  return Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

export default function App() {
  const [agreed, setAgreed] = useState(false);
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>{agreed ? <Chat /> : <Rules onAgree={() => setAgreed(true)} />}</SafeAreaView>
    </SafeAreaProvider>
  );
}

// Replace these rules with your own terms of use and age check.
function Rules({ onAgree }: { onAgree: () => void }) {
  return (
    <View style={styles.rules}>
      <Text style={styles.title}>Random video chat</Text>
      <Text style={styles.text}>You will be paired with a random person for a video call. Before you start:</Text>
      <Text style={styles.text}>- You must be 18 or older.</Text>
      <Text style={styles.text}>
        - No nudity, sexual content, violence or anything dangerous. Video is checked automatically and flagged video is
        hidden.
      </Text>
      <Text style={styles.text}>- Tap Report if someone breaks the rules. People who are reported or flagged are removed.</Text>
      <Text style={styles.text}>The app uses your camera and microphone for the call; it asks for them when you tap Start.</Text>
      <Button title="I am 18 or older and agree" onPress={onAgree} primary />
    </View>
  );
}

function Chat() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [note, setNote] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  // Every search, call and stop gets a new number. Work started for an older
  // number stops as soon as it notices.
  const generation = useRef(0);
  const current = useRef<Room | null>(null);
  const lineId = useRef(0);

  async function hangUp(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
    await server.leave().catch(() => undefined);
  }

  async function start(): Promise<void> {
    const gen = ++generation.current;
    if (!(await allowCameraAndMicrophone())) {
      setNote('Allow the camera and the microphone for this app in the system settings, then tap Start again.');
      setPhase('stopped');
      return;
    }
    await search(gen, '');
  }

  async function search(gen: number, why: string): Promise<void> {
    setLines([]);
    setNote(why);
    setPhase('searching');
    while (gen === generation.current) {
      let answer;
      try {
        answer = await server.match();
      } catch (err) {
        if (gen === generation.current) void stopWith(`The server: ${describe(err)}`);
        return;
      }
      if (gen !== generation.current) return;
      if (answer.status === 'banned') return stopWith('You cannot be matched right now: you were reported or flagged by moderation.');
      if (answer.status === 'matched') return connect(gen, answer.token);
      await sleep(answer.status === 'slow' ? 5000 : 1000);
    }
  }

  async function connect(gen: number, token: string): Promise<void> {
    // purpleume:excerpt start
    setPhase('connecting');
    let r: Room;
    try {
      // With getToken, the SDK can fetch a new token when it has to reconnect.
      r = await Room.connect(token, { getToken: () => server.token(), messages: true });
    } catch (err) {
      if (gen !== generation.current) return;
      if (isSpendingLimit(err)) return stopWith(SPENDING_LIMIT_NOTE);
      return next(`Could not connect: ${describe(err)}`);
    }
    if (gen !== generation.current) {
      await r.disconnect();
      return;
    }
    current.current = r;
    setRoom(r);

    for (const event of REFRESH_ON) r.on(event, refresh);
    r.on('participantJoined', () => setPhase('talking'));
    r.on('participantLeft', ({ reason }) => {
      if (gen === generation.current) void next(peerLeftNote(reason));
    });
    r.on('message', ({ payload, from, topic }) => {
      if (from && topic === 'chat') setLines((l) => [...l, { id: ++lineId.current, from: 'them', text: payload }]);
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation.current) return;
      const after = afterDisconnect(reason, error?.reason);
      if (after.stop) void stopWith(after.note);
      else void next(after.note);
    });

    setPhase(r.remoteParticipants.size > 0 ? 'talking' : 'connecting');
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen !== generation.current) return;
      return stopWith(`Camera or microphone: ${describe(err)}`);
    }
    // purpleume:excerpt end
    refresh();

    // The other person may have closed the app just after the match.
    await sleep(PEER_TIMEOUT_MS);
    if (gen === generation.current && r.remoteParticipants.size === 0) void next('The other person did not connect.');
  }

  async function next(why: string): Promise<void> {
    const gen = ++generation.current;
    await hangUp();
    if (gen === generation.current) void search(gen, why);
  }

  async function stopWith(why: string): Promise<void> {
    ++generation.current;
    await hangUp();
    setNote(why);
    setPhase('stopped');
  }

  function report(): void {
    Alert.alert('Report this person?', 'They are removed from the call and cannot be matched for a day.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Report',
        style: 'destructive',
        onPress: async () => {
          const ok = await server.report().catch(() => false);
          await next(ok ? 'Thank you. The person you reported was removed.' : 'The report did not go through.');
        },
      },
    ]);
  }

  async function send(text: string): Promise<void> {
    const r = current.current;
    if (!r || !text.trim()) return;
    try {
      // The same topic as the browser page, so a phone and a browser can chat.
      await r.sendMessage(text, { topic: 'chat' });
      setLines((l) => [...l, { id: ++lineId.current, from: 'you', text }]);
    } catch (err) {
      setNote(`The message was not sent: ${describe(err)}`);
    }
  }

  // When the app goes to the background the system stops the camera: leave
  // the call and the queue instead of showing the stranger a frozen picture.
  // Coming back, the user taps Start again.
  const stopRef = useRef(stopWith);
  stopRef.current = stopWith;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' && current.current) void stopRef.current('You left the call when the app went to the background.');
    });
    return () => {
      sub.remove();
      ++generation.current;
      void current.current?.disconnect();
    };
  }, []);

  const peer: RemoteParticipant | undefined = room ? [...room.remoteParticipants.values()][0] : undefined;
  const inCall = phase === 'connecting' || phase === 'talking';
  const peerCamera = peer?.getPublication('camera');
  const myCamera = room?.localParticipant.getPublication('camera');
  const paused = room ? [room.localParticipant, ...room.remoteParticipants.values()].some((p) => p.getPublication('camera')?.moderation === 'paused') : false;
  const canSend = !!room && room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.stage}>
        {/* purpleUMe covers flagged video by itself in VideoView. These are only the words on top. */}
        <VideoView track={peerCamera?.muted ? undefined : peerCamera?.track} style={styles.fill} />
        {peerCamera?.moderation === 'flagged' && <Text style={styles.banner}>Hidden by moderation</Text>}
        {myCamera?.track && (
          <View style={styles.self}>
            <VideoView track={myCamera.track} style={styles.fill} zOrder={1} />
            {myCamera.moderation === 'flagged' && <Text style={styles.selfNote}>Your video is hidden by moderation</Text>}
          </View>
        )}
        <Text style={styles.status} accessibilityRole="text" testID="status">
          {phase === 'idle' && 'Tap Start to meet someone.'}
          {phase === 'searching' && 'Looking for someone...'}
          {phase === 'connecting' && 'Connecting...'}
          {phase === 'talking' && (room?.state === 'reconnecting' ? 'Reconnecting...' : 'Connected. Say hello.')}
          {phase === 'stopped' && 'Stopped.'}
          {note ? ` ${note}` : ''}
        </Text>
        {paused && <Text style={styles.paused}>Moderation is paused, so video in this call is not being checked right now.</Text>}
      </View>

      {room && <ChatBox lines={lines} canSend={canSend} onSend={send} />}

      <View style={styles.buttons}>
        {(phase === 'idle' || phase === 'stopped') && <Button title="Start" onPress={() => void start()} primary />}
        {inCall && <Button title="Next" onPress={() => void next('You skipped.')} primary />}
        {phase === 'talking' && peer && <Button title="Report" onPress={report} />}
        {(phase === 'searching' || inCall) && <Button title="Stop" onPress={() => void stopWith('')} />}
      </View>
    </KeyboardAvoidingView>
  );
}

function ChatBox({ lines, canSend, onSend }: { lines: Line[]; canSend: boolean; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const submit = () => {
    void onSend(text.slice(0, 500));
    setText('');
  };
  return (
    <View style={styles.chat}>
      <FlatList
        data={lines.slice(-50)}
        keyExtractor={(line) => String(line.id)}
        renderItem={({ item }) => (
          // Text is shown as text: nothing in it is interpreted.
          <Text style={styles.line}>
            <Text style={styles.bold}>{item.from === 'you' ? 'You' : 'Stranger'}: </Text>
            {item.text}
          </Text>
        )}
        style={styles.lines}
      />
      <View style={styles.inputRow}>
        <TextInput
          value={text}
          onChangeText={setText}
          maxLength={500}
          placeholder="Type a message"
          placeholderTextColor="#888"
          editable={canSend}
          onSubmitEditing={submit}
          returnKeyType="send"
          style={styles.input}
          accessibilityLabel="Message"
        />
        <Button title="Send" onPress={submit} disabled={!canSend || !text.trim()} />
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
  screen: { flex: 1, backgroundColor: '#111' },
  fill: { flex: 1 },
  rules: { flex: 1, padding: 24, justifyContent: 'center', gap: 12 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  text: { color: '#ddd', fontSize: 16 },
  stage: { flex: 1, backgroundColor: 'black' },
  self: { position: 'absolute', right: 12, top: 12, width: 96, height: 128, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: '#666' },
  selfNote: { position: 'absolute', left: 4, right: 4, bottom: 4, color: 'white', fontSize: 10 },
  banner: { position: 'absolute', top: '45%', alignSelf: 'center', color: 'white', fontSize: 18 },
  status: { position: 'absolute', left: 12, right: 120, top: 12, color: 'white' },
  paused: { position: 'absolute', left: 12, right: 12, bottom: 12, color: '#ffd479' },
  chat: { height: 180, backgroundColor: '#1b1b1b' },
  lines: { flex: 1, paddingHorizontal: 12 },
  line: { color: 'white', paddingVertical: 2 },
  bold: { fontWeight: 'bold' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8 },
  input: { flex: 1, color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8, backgroundColor: '#111' },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#cfc9f2', fontSize: 16 },
  primaryText: { color: 'white' },
});
