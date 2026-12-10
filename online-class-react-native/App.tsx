// The student side of an online class on a phone: join with the class code and
// a name, watch the teacher (and their screen when they share it), raise a
// hand, chat, and speak once the teacher allows it. The teacher runs the class
// from the web page of the online-class example (../online-class), whose
// server this app uses unchanged.
import { useEffect, useReducer, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  PermissionsAndroid,
  Platform,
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
  type Participant,
  type RoomEventName,
  type TrackSource,
} from '@purpleume/react-native';

import { ClassServer } from './src/api';
import { Button } from './src/Button';
import { SERVER } from './src/config';
import { afterDisconnect, chatAuthor, cleanCode, handPayload, MUTED_BY_TEACHER, speakDecision, speakNote, TEACHER, TOPIC } from './src/lesson';

const server = new ClassServer(SERVER);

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
  'messagesState',
];

type Line = { id: number; who: string; text: string };

function describe(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
}

/** The camera and the microphone, asked for when the teacher lets the student speak. */
async function allowCameraAndMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
  return Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

export default function App() {
  const [name, setName] = useState<string | null>(null);
  const [note, setNote] = useState('');

  // Back into the class after a restart of the app: the server still knows
  // the student by its cookie.
  useEffect(() => {
    server
      .me()
      .then((me) => {
        if (me.role === 'student') setName(me.name);
      })
      .catch(() => undefined);
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        {name === null ? (
          <Join note={note} onJoined={setName} />
        ) : (
          <Lesson
            name={name}
            onLeft={(why) => {
              setNote(why);
              setName(null);
            }}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Join({ note, onJoined }: { note: string; onJoined: (name: string) => void }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  async function join() {
    const clean = cleanCode(code);
    if (!clean) return setError('The class code has six letters and digits, such as K7MQ2D.');
    if (!name.trim()) return setError('Enter your name.');
    try {
      await server.join(clean, name);
      onJoined(name.trim());
    } catch (err) {
      setError(describe(err));
    }
  }
  return (
    <View style={styles.center}>
      <Text style={styles.title}>Online class</Text>
      {!!note && <Text style={styles.note}>{note}</Text>}
      <TextInput
        value={code}
        onChangeText={setCode}
        placeholder="Class code"
        placeholderTextColor="#888"
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={8}
        style={styles.input}
        accessibilityLabel="Class code"
      />
      <TextInput value={name} onChangeText={setName} placeholder="Your name" placeholderTextColor="#888" maxLength={40} style={styles.input} accessibilityLabel="Your name" />
      <Button title="Join the class" onPress={() => void join()} primary />
      {!!error && <Text style={styles.note}>{error}</Text>}
    </View>
  );
}

function Lesson({ name, onLeft }: { name: string; onLeft: (why: string) => void }) {
  const [connected, setConnected] = useState(false);
  const [note, setNote] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [hand, setHand] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  // Every join and leave gets a new number. Work started for an older number
  // stops as soon as it notices.
  const generation = useRef(0);
  const current = useRef<Room | null>(null);
  const lineId = useRef(0);

  async function hangUp(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    if (r) await r.disconnect();
  }

  /**
   * Joins the class with a new token. The token says whether this student may
   * publish: to start or stop speaking, the app joins again.
   */
  async function join(why: string): Promise<void> {
    const gen = ++generation.current;
    await hangUp();
    setConnected(false);
    setNote(why);

    let r: Room;
    try {
      r = await Room.connect(await server.token(), { getToken: () => server.token(), messages: true });
    } catch (err) {
      if (gen !== generation.current) return;
      const text = describe(err);
      if (text.includes('has ended')) return onLeft('The class has ended.');
      return setNote(`Could not connect: ${text}`);
    }
    if (gen !== generation.current) return void r.disconnect();
    current.current = r;
    setRoom(r);
    setHand(false);

    for (const event of REFRESH_ON) r.on(event, refresh);
    r.on('trackSubscribed', ({ participant, publication }) => {
      console.log(`[online-class] subscribed to ${publication.source} of ${participant.identity}`);
    });
    // purpleume:excerpt start
    r.on('message', ({ payload, topic, from, participant }) => {
      if (topic === TOPIC.speak) {
        // Only the server may say this; it sends without `from`. The token is
        // what really decides: an app that rejoins without permission gets a
        // token without the publish grant.
        const allowed = speakDecision(payload, from);
        if (allowed !== null) void join(speakNote(allowed));
        return;
      }
      if (topic === TOPIC.chat && from) {
        setLines((l) => [...l, { id: ++lineId.current, who: chatAuthor(from.identity, participant?.name), text: payload }]);
      }
    });
    let messagesWereOpen = r.messagesState === 'open';
    r.on('messagesState', ({ state }) => {
      // Messages that arrive while they reconnect are lost. Ask the server
      // whether the teacher changed anything meanwhile.
      if (state === 'open' && messagesWereOpen) void checkPermission(gen);
      if (state === 'open') messagesWereOpen = true;
    });
    r.on('disconnected', ({ reason }) => {
      if (gen !== generation.current) return;
      current.current = null;
      setRoom(null);
      setConnected(false);
      const after = afterDisconnect(reason);
      if (after.over) return onLeft(after.note);
      setNote(after.note);
    });
    setConnected(true);

    if (r.localParticipant.permissions.canPublish) {
      if (!(await allowCameraAndMicrophone())) return setNote('Allow the camera and the microphone for this app to speak in class.');
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        if (gen === generation.current) setNote(`Camera or microphone: ${describe(err)}`);
      }
    }
    // purpleume:excerpt end
    refresh();
  }

  async function checkPermission(gen: number): Promise<void> {
    const me = await server.me().catch(() => null);
    if (gen !== generation.current || me?.role !== 'student') return;
    const canPublish = current.current?.localParticipant.permissions.canPublish ?? false;
    if (me.allowed !== canPublish) void join(speakNote(me.allowed));
  }

  async function raiseHand(raised: boolean): Promise<void> {
    try {
      // To the teacher only.
      await current.current?.sendMessage(handPayload(raised), { topic: TOPIC.hand, to: TEACHER });
      setHand(raised);
    } catch (err) {
      setNote(`The teacher did not get it: ${describe(err)}`);
    }
  }

  async function toggleMic(): Promise<void> {
    const r = current.current;
    const mic = r?.localParticipant.getPublication('microphone');
    if (!r || !mic) return;
    try {
      await r.localParticipant.setMuted('microphone', !mic.muted);
    } catch (err) {
      // A mute set by the server (the teacher stopped you) can only be lifted by the server.
      setNote(err instanceof PurpleumeError && err.code === 'forbidden' ? MUTED_BY_TEACHER : `Microphone: ${describe(err)}`);
    }
    refresh();
  }

  async function leave(): Promise<void> {
    ++generation.current;
    await hangUp();
    await server.leave().catch(() => undefined);
    onLeft('You left the class.');
  }

  async function sendChat(text: string): Promise<void> {
    const r = current.current;
    if (!r || !text.trim()) return;
    try {
      await r.sendMessage(text, { topic: TOPIC.chat });
      setLines((l) => [...l, { id: ++lineId.current, who: 'You', text }]);
    } catch (err) {
      setNote(`The message was not sent: ${describe(err)}`);
    }
  }

  useEffect(() => {
    void join('');
    return () => {
      ++generation.current;
      void current.current?.disconnect();
    };
    // Joins once when the class screen opens.
  }, []);

  const teacher = room?.remoteParticipants.get(TEACHER);
  const me = room?.localParticipant;
  const canSpeak = me?.permissions.canPublish ?? false;
  const mic = me?.getPublication('microphone');
  const mutedByTeacher = mic?.mutedByServer ?? false;
  const sharing = !!teacher?.getPublication('screen')?.track;
  const others = room ? [...room.remoteParticipants.values()].filter((p) => p.identity !== TEACHER && p.getPublication('camera')) : [];
  const paused = room ? [room.localParticipant, ...room.remoteParticipants.values()].some((p) => p.getPublication('camera')?.moderation === 'paused' || p.getPublication('screen')?.moderation === 'paused') : false;
  const canSend = !!room && room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.main}>
        {/* The teacher's screen large when they share it, their camera otherwise. */}
        <Tile participant={teacher} source={sharing ? 'screen' : 'camera'} label={sharing ? "Teacher's screen" : 'Teacher'} fit={sharing ? 'contain' : 'cover'} />
      </View>
      <ScrollView horizontal style={styles.side} contentContainerStyle={styles.sideRow}>
        {sharing && <Tile participant={teacher} source="camera" label="Teacher" small />}
        {canSpeak && <Tile participant={me} source="camera" label="You" small />}
        {others.map((p) => (
          <Tile key={p.identity} participant={p} source="camera" label={p.name ?? 'A student'} small />
        ))}
      </ScrollView>
      <Text style={styles.status} testID="status">
        {!connected ? 'Connecting...' : room?.state === 'reconnecting' ? 'Reconnecting...' : teacher ? `In class as ${name}.` : 'Waiting for the teacher...'}
        {note ? ` ${note}` : ''}
      </Text>
      {paused && <Text style={styles.paused}>Moderation is paused, so video in this class is not being checked right now.</Text>}
      <View style={styles.buttons}>
        {connected && !canSpeak && <Button title={hand ? 'Lower hand' : 'Raise hand'} onPress={() => void raiseHand(!hand)} primary />}
        {connected && canSpeak && (
          <Button title={mutedByTeacher ? 'Muted by the teacher' : mic?.muted ? 'Unmute' : 'Mute'} disabled={mutedByTeacher} onPress={() => void toggleMic()} primary />
        )}
        {!connected && <Button title="Join again" onPress={() => void join('')} />}
        <Button title="Leave" onPress={() => void leave()} />
      </View>
      {room && <ChatBox lines={lines} canSend={canSend} onSend={sendChat} />}
    </KeyboardAvoidingView>
  );
}

/** One participant's camera or screen. Their audio plays by itself. */
function Tile(props: { participant: Participant | undefined; source: TrackSource; label: string; small?: boolean; fit?: 'contain' | 'cover' }) {
  const pub = props.participant?.getPublication(props.source);
  const flagged = pub?.moderation === 'flagged';
  return (
    <View style={props.small ? styles.small : styles.fill}>
      <VideoView track={pub?.muted ? undefined : pub?.track} style={styles.fill} objectFit={props.fit ?? 'cover'} zOrder={props.small ? 1 : 0} />
      <Text style={styles.tileLabel}>
        {props.label}
        {flagged ? ' - hidden by moderation' : ''}
        {!pub?.track && !props.small ? ' (not on camera)' : ''}
      </Text>
    </View>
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
            <Text style={styles.bold}>{item.who}: </Text>
            {item.text}
          </Text>
        )}
        style={styles.fill}
      />
      <View style={styles.inputRow}>
        <TextInput
          value={text}
          onChangeText={setText}
          maxLength={500}
          placeholder="Ask a question"
          placeholderTextColor="#888"
          editable={canSend}
          onSubmitEditing={submit}
          returnKeyType="send"
          style={[styles.input, styles.fill]}
          accessibilityLabel="Message"
        />
        <Button title="Send" onPress={submit} disabled={!canSend || !text.trim()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111' },
  fill: { flex: 1 },
  center: { flex: 1, padding: 24, justifyContent: 'center', gap: 12 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  note: { color: '#ffd479' },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, fontSize: 16 },
  main: { flex: 1, backgroundColor: 'black' },
  side: { flexGrow: 0, backgroundColor: '#000' },
  sideRow: { gap: 4, padding: 4 },
  small: { width: 96, height: 128, borderRadius: 6, overflow: 'hidden', backgroundColor: '#222' },
  tileLabel: { position: 'absolute', left: 6, bottom: 4, color: 'white', fontSize: 12, textShadowColor: 'black', textShadowRadius: 3 },
  status: { color: 'white', paddingHorizontal: 12, paddingTop: 8 },
  paused: { color: '#ffd479', paddingHorizontal: 12 },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  chat: { height: 170, backgroundColor: '#1b1b1b' },
  line: { color: 'white', paddingHorizontal: 12, paddingVertical: 2 },
  bold: { fontWeight: 'bold' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8 },
});
