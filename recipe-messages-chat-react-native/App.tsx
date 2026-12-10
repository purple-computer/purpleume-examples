// Text chat in a React Native call: join with messages on, keep the lines of
// the "chat" topic in state, show them in a FlatList under the video, and send
// with room.sendMessage from a composer that stays above the keyboard.
import { memo, useEffect, useReducer, useRef, useState } from 'react';
import {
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
import { PurpleumeError, Room, VideoView, type MessagesState, type RoomEventName, type Track } from '@purpleume/react-native';

import { appendLine, canSend, CHAT_TOPIC, composerHint, draftError, lineFromMessage, markLine, timeOf, type ChatLine } from './src/chat';
import { JoinForm, type JoinDetails } from './src/JoinForm';
import { TOKEN_SERVER, TokenClient } from './src/token';


const describe = (err: unknown) =>
  err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);

const VIDEO_EVENTS: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
];

let nextId = 0;
const newId = () => String(++nextId);

export default function App() {
  const [room, setRoom] = useState<Room>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const roomRef = useRef<Room>(undefined);

  useEffect(() => () => void roomRef.current?.disconnect(), []);

  const join = async (d: JoinDetails) => {
    setBusy(true);
    setStatus('Connecting...');
    const tokens = new TokenClient(TOKEN_SERVER, d.passcode, d.room, d.name);
    try {
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ]);
      }
      // purpleume:excerpt start
      // messages: true opens a second connection for messages, next to the
      // call. Whatever happens to it, the call goes on.
      const joined = await Room.connect(await tokens.fetch(), { getToken: tokens.fetch, messages: true });
      // purpleume:excerpt end
      roomRef.current = joined;
      joined.on('disconnected', ({ reason }) => {
        roomRef.current = undefined;
        setRoom(undefined);
        setStatus(`Left the room: ${reason}`);
      });
      setRoom(joined);
      setStatus('');
      try {
        await joined.localParticipant.publishCamera();
        await joined.localParticipant.publishMicrophone();
      } catch (err) {
        setStatus(`Publishing: ${describe(err)}`);
      }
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
        {room ? (
          // The composer moves up with the keyboard. Android resizes the
          // window itself (adjustResize in AndroidManifest.xml).
          <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <VideoStrip room={room} />
            <Chat room={room} />
            {status !== '' && <Text style={styles.status}>{status}</Text>}
          </KeyboardAvoidingView>
        ) : (
          <JoinForm title="Chat in a call" defaultRoom="chat-demo" busy={busy} status={status} onJoin={(d) => void join(d)} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** Everyone's camera in a row. It re-renders on video events only, never for a chat line. */
function VideoStrip({ room }: { room: Room }) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    for (const name of VIDEO_EVENTS) room.on(name, refresh);
    return () => {
      for (const name of VIDEO_EVENTS) room.off(name, refresh);
    };
  }, [room]);
  const tiles: { key: string; label: string; track: Track | undefined }[] = [
    { key: 'me', label: 'You', track: room.localParticipant.getPublication('camera')?.track },
  ];
  for (const p of room.remoteParticipants.values()) {
    tiles.push({ key: p.identity, label: p.name ?? p.identity, track: p.getPublication('camera')?.track });
  }
  return (
    <View style={styles.strip}>
      {tiles.map((t) => (
        <View key={t.key} style={styles.tile}>
          <VideoView track={t.track} style={styles.fill} />
          <Text style={styles.label}>{t.label}</Text>
        </View>
      ))}
      <Pressable style={styles.leave} onPress={() => void room.disconnect()}>
        <Text style={styles.leaveText}>Leave</Text>
      </Pressable>
    </View>
  );
}

/** The lines and the composer. */
function Chat({ room }: { room: Room }) {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<MessagesState>(room.messagesState);
  const allowed = room.localParticipant.permissions.canSendMessages;

  // purpleume:excerpt start
  useEffect(() => {
    const onMessage = (m: Parameters<typeof lineFromMessage>[0]) => {
      const line = lineFromMessage(m, newId());
      if (line) setLines((ls) => appendLine(ls, line));
    };
    // connect resolves before messages are open: the state starts as
    // connecting and the composer waits for open.
    const onState = ({ state: s }: { state: MessagesState }) => setState(s);
    room.on('message', onMessage);
    room.on('messagesState', onState);
    setState(room.messagesState);
    return () => {
      room.off('message', onMessage);
      room.off('messagesState', onState);
    };
  }, [room]);

  const send = async () => {
    const text = draft.trim();
    if (draftError(text)) return;
    const id = newId();
    setDraft('');
    setLines((ls) => appendLine(ls, { id, from: 'You', text, at: Date.now(), mine: true, status: 'sending' }));
    try {
      // Your own lines do not come back as a message event.
      await room.sendMessage(text, { topic: CHAT_TOPIC });
      setLines((ls) => markLine(ls, id, 'sent'));
    } catch {
      setLines((ls) => markLine(ls, id, 'failed'));
    }
  };
  // purpleume:excerpt end

  const enabled = canSend(state, allowed);
  const error = draft === '' ? undefined : draftError(draft);
  return (
    <View style={styles.fill}>
      {/* Inverted: the newest line sits just above the composer, with no scrolling to manage. */}
      <FlatList
        style={styles.fill}
        data={[...lines].reverse()}
        inverted
        keyExtractor={(l) => l.id}
        renderItem={({ item }) => <Line line={item} />}
        keyboardShouldPersistTaps="handled"
      />
      {error && <Text style={styles.error}>{error}</Text>}
      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder={composerHint(state, allowed)}
          editable={enabled}
          onSubmitEditing={() => void send()}
          returnKeyType="send"
          submitBehavior="submit"
          accessibilityLabel="Message"
        />
        <Pressable style={[styles.send, (!enabled || draftError(draft)) && styles.disabled]} disabled={!enabled || !!draftError(draft)} onPress={() => void send()}>
          <Text style={styles.sendText}>Send</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** One line. memo: a new line re-renders only itself. */
const Line = memo(function Line({ line }: { line: ChatLine }) {
  const note = line.status === 'sending' ? ' · sending' : line.status === 'failed' ? ' · not sent' : '';
  return (
    <View style={[styles.line, line.mine && styles.mine]}>
      <Text style={styles.meta}>
        {line.from} {timeOf(line.at)}
        {note}
      </Text>
      <Text style={styles.text}>{line.text}</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  status: { padding: 8, textAlign: 'center' },
  strip: { height: 160, flexDirection: 'row', backgroundColor: 'black' },
  tile: { flex: 1, borderWidth: 1, borderColor: 'white' },
  label: { position: 'absolute', left: 6, bottom: 6, color: 'white' },
  leave: { position: 'absolute', right: 8, top: 8, backgroundColor: '#4b3f8f', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  leaveText: { color: 'white' },
  line: { marginHorizontal: 12, marginVertical: 4, padding: 8, borderRadius: 8, backgroundColor: '#eee', alignSelf: 'flex-start', maxWidth: '85%' },
  mine: { alignSelf: 'flex-end', backgroundColor: '#e6e1fa' },
  meta: { fontSize: 12, color: '#555' },
  text: { fontSize: 16 },
  error: { color: '#b00020', paddingHorizontal: 12 },
  composer: { flexDirection: 'row', gap: 8, padding: 8, borderTopWidth: 1, borderColor: '#ddd' },
  input: { flex: 1, borderWidth: 1, borderColor: '#aaa', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, fontSize: 16 },
  send: { backgroundColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 16, justifyContent: 'center' },
  sendText: { color: 'white', fontSize: 16 },
  disabled: { opacity: 0.4 },
});
