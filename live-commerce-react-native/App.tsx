// Live shopping on a phone. With the host passcode you go live from the
// phone's camera and put products on screen; without it you watch, comment
// and buy from a sheet over the video while the stream keeps playing. The
// cards, the stock, the orders and the tokens are the live-commerce example's
// server (../live-commerce), unchanged, so phones and browsers on that
// server's page are in the same show.
import { useEffect, useReducer, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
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
import { Room, VideoView, type RoomEventName } from '@purpleume/react-native';

import { ShowServer, type Role } from './src/api';
import { PRODUCTS } from './src/catalog';
import { addComment, COMMENT_LENGTH, isHost, price, readMessage, stockLine, type Card, type Comment, type Pinned } from './src/show';
import { describeError, describeLeft } from './src/words';

// The live-commerce server. `npm run dev` in ../live-commerce listens on
// 127.0.0.1:3000: the Android emulator reaches it through
// `adb reverse tcp:3000 tcp:3000`, the iOS Simulator directly. For phones, put
// the https:// address of your deployed live-commerce here.
const SERVER = 'http://127.0.0.1:3000';

const server = new ShowServer(SERVER);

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
  'reconnecting',
  'reconnected',
  'messagesState',
];

/** Only the host is asked for the camera and the microphone. Android asks at run time, iOS when the camera starts. */
async function allowCameraAndMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.CAMERA,
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  ]);
  return Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

type Joined = { role: Role; name: string };

export default function App() {
  const [joined, setJoined] = useState<Joined | null>(null);
  const [note, setNote] = useState('');
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        {joined ? (
          <Show
            {...joined}
            onLeft={(why) => {
              setNote(why);
              setJoined(null);
            }}
          />
        ) : (
          <JoinScreen note={note} onJoined={setJoined} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** Your name, and the host passcode if you host. */
function JoinScreen({ note, onJoined }: { note: string; onJoined: (j: Joined) => void }) {
  const [name, setName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function join(): Promise<void> {
    setBusy(true);
    setProblem('');
    try {
      const role = await server.join(name.trim(), passcode);
      onJoined({ role, name: name.trim() });
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.join} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Live shopping</Text>
      {!!note && <Text style={styles.note}>{note}</Text>}
      <Text style={styles.label}>Your name</Text>
      <TextInput value={name} onChangeText={setName} maxLength={40} style={styles.input} accessibilityLabel="Your name" />
      <Text style={styles.label}>Host passcode (leave empty to watch)</Text>
      <TextInput value={passcode} onChangeText={setPasscode} secureTextEntry style={styles.input} accessibilityLabel="Host passcode" />
      <Button title={passcode ? 'Go live' : 'Watch'} onPress={() => void join()} disabled={busy || !name.trim()} primary />
      {!!problem && <Text style={styles.problem}>{problem}</Text>}
    </ScrollView>
  );
}

function Show({ role, name, onLeft }: Joined & { onLeft: (why: string) => void }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [status, setStatus] = useState('Connecting...');
  const [card, setCard] = useState<Card | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [pinned, setPinned] = useState<Pinned | null>(null);
  const [checkout, setCheckout] = useState<Card | null>(null);
  const [note, setNote] = useState('');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const seq = useRef(0);
  const left = useRef(onLeft);
  left.current = onLeft;

  useEffect(() => {
    let r: Room | undefined;
    let gone = false;
    (async () => {
      const allowed = role === 'host' ? await allowCameraAndMicrophone() : true;
      try {
        // messages: true for the cards, the comments and the pin. getToken
        // fetches a fresh token when the SDK has to reconnect.
        r = await Room.connect(await server.token(), { getToken: () => server.token(), messages: true });
      } catch (err) {
        if (!gone) left.current(describeError(err));
        return;
      }
      if (gone) return void r.disconnect();
      for (const event of REFRESH_ON) r.on(event, refresh);
      r.on('disconnected', ({ reason, error }) => {
        if (!gone) left.current(describeLeft(reason, error?.reason));
      });
      // purpleume:excerpt start
      r.on('message', ({ topic, payload, from, participant }) => {
        const change = readMessage({ topic, payload, from, name: participant?.name });
        if (!change) return;
        if ('card' in change) setCard(change.card);
        if ('comment' in change) setComments((list) => addComment(list, { key: ++seq.current, ...change.comment }));
        if ('pinned' in change) setPinned(change.pinned);
      });
      // purpleume:excerpt end
      setRoom(r);
      setStatus(role === 'host' ? 'You are live.' : 'Watching.');
      // A viewer who arrives after Show now reads the card on screen.
      server.currentCard().then((c) => c && setCard(c), () => undefined);
      if (role === 'host') {
        if (!allowed) return setNote('Allow the camera and the microphone in the system settings to go live.');
        try {
          // Simulcast (the default): a viewer on a weak connection gets a smaller layer.
          await r.localParticipant.publishCamera();
          await r.localParticipant.publishMicrophone();
        } catch (err) {
          setNote(describeError(err));
        }
        refresh();
      }
    })();
    return () => {
      gone = true;
      void r?.disconnect();
    };
  }, [role]);

  if (!room) {
    return (
      <View style={styles.center}>
        <Text style={styles.text}>{status}</Text>
      </View>
    );
  }

  const host = [room.localParticipant, ...room.remoteParticipants.values()].find((p) => isHost(p.identity));
  const camera = host?.getPublication('camera');
  const canComment = room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;

  async function show(productId: string): Promise<void> {
    try {
      // Messages from the server reach the host too; set it here anyway.
      setCard(await server.show(productId));
    } catch (err) {
      setNote(describeError(err));
    }
  }

  async function comment(text: string): Promise<void> {
    try {
      await room!.sendMessage(text.slice(0, COMMENT_LENGTH), { topic: 'comment' });
      // Your own messages do not come back to you.
      setComments((list) => addComment(list, { key: ++seq.current, from: `${name} (you)`, identity: room!.localParticipant.identity, text }));
    } catch (err) {
      setNote(`Not sent: ${describeError(err)}`);
    }
  }

  async function pin(c: Comment): Promise<void> {
    const p = { from: c.from, text: c.text };
    try {
      await room!.sendMessage(JSON.stringify(p), { topic: 'pin' });
      setPinned(p);
    } catch (err) {
      setNote(`Not pinned: ${describeError(err)}`);
    }
  }

  async function buy(c: Card): Promise<void> {
    try {
      const { orderId } = await server.buy(c.id);
      setNote(`Thank you! Order ${orderId.slice(0, 12)} is placed.`);
    } catch (err) {
      setNote(describeError(err));
    }
    setCheckout(null);
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.player}>
        {camera?.track && !camera.muted ? (
          <VideoView track={camera.track} style={styles.fill} />
        ) : (
          <View style={styles.center}>
            <Text style={styles.text}>{host ? 'Camera off' : 'The show starts soon'}</Text>
          </View>
        )}
        <Text style={styles.status} testID="status">
          {room.state === 'reconnecting' ? 'Reconnecting...' : status} {room.remoteParticipants.size + 1} watching
        </Text>
        {pinned && (
          <Text style={styles.pinned}>
            Pinned: <Text style={styles.bold}>{pinned.from}:</Text> {pinned.text}
          </Text>
        )}
        {card && (
          <View style={styles.card} testID="card">
            <View style={styles.fill}>
              <Text style={[styles.text, styles.bold]}>{card.name}</Text>
              <Text style={styles.text}>
                {price(card)} · {stockLine(card)}
              </Text>
            </View>
            {role === 'viewer' && <Button title="Buy" onPress={() => setCheckout(card)} disabled={card.stock <= 0} primary />}
          </View>
        )}
      </View>

      {!!note && <Text style={styles.note}>{note}</Text>}

      {role === 'host' && (
        <FlatList
          horizontal
          data={PRODUCTS}
          keyExtractor={(p) => p.id}
          style={styles.products}
          renderItem={({ item }) => (
            <Pressable style={[styles.product, card?.id === item.id && styles.onScreen]} onPress={() => void show(item.id)} accessibilityRole="button">
              <Text style={styles.text} numberOfLines={2}>
                {item.name}
              </Text>
              <Text style={styles.small}>{card?.id === item.id ? 'On screen' : 'Show now'}</Text>
            </Pressable>
          )}
        />
      )}

      <FlatList
        data={comments}
        keyExtractor={(c) => String(c.key)}
        style={styles.comments}
        renderItem={({ item }) => (
          // Text is shown as text: nothing in it is interpreted.
          <View style={styles.commentRow}>
            <Text style={[styles.text, styles.fill]}>
              <Text style={styles.bold}>{item.from}: </Text>
              {item.text}
            </Text>
            {role === 'host' && item.identity !== room.localParticipant.identity && <Button title="Pin" onPress={() => void pin(item)} />}
          </View>
        )}
      />
      <CommentBox disabled={!canComment} onSend={comment} />
      <View style={styles.buttons}>
        <Button title="Leave" onPress={() => void room.disconnect()} />
      </View>

      {/* A sheet over the video: the stream keeps playing behind it. */}
      <Modal visible={!!checkout} transparent animationType="slide" onRequestClose={() => setCheckout(null)}>
        <Pressable style={styles.backdrop} onPress={() => setCheckout(null)} />
        {checkout && (
          <View style={styles.sheet} accessibilityLabel="Checkout">
            <Text style={[styles.text, styles.bold]}>{checkout.name}</Text>
            <Text style={styles.text}>{price(checkout)}</Text>
            <Button title="Place order (demo)" onPress={() => void buy(checkout)} primary />
            <Button title="Cancel" onPress={() => setCheckout(null)} />
          </View>
        )}
      </Modal>
    </KeyboardAvoidingView>
  );
}

function CommentBox({ disabled, onSend }: { disabled: boolean; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const submit = () => {
    if (!text.trim()) return;
    void onSend(text.trim());
    setText('');
  };
  return (
    <View style={styles.inputRow}>
      <TextInput
        value={text}
        onChangeText={setText}
        maxLength={COMMENT_LENGTH}
        placeholder="Say something"
        placeholderTextColor="#888"
        editable={!disabled}
        onSubmitEditing={submit}
        returnKeyType="send"
        style={[styles.input, styles.fill]}
        accessibilityLabel="Comment"
      />
      <Button title="Send" onPress={submit} disabled={disabled || !text.trim()} />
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
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  join: { padding: 24, gap: 10 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  label: { color: '#bbb', marginTop: 8 },
  text: { color: '#eee' },
  small: { color: '#aaa', fontSize: 12, marginTop: 4 },
  bold: { fontWeight: 'bold' },
  note: { color: '#ffd479', paddingHorizontal: 12, paddingVertical: 4 },
  problem: { color: '#ff8a80' },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  player: { flex: 1, backgroundColor: 'black' },
  status: { position: 'absolute', top: 8, left: 8, color: 'white', backgroundColor: '#0008', paddingHorizontal: 6 },
  pinned: { position: 'absolute', top: 36, left: 8, right: 8, color: 'white', backgroundColor: '#4b3f8fcc', padding: 6, borderRadius: 6 },
  card: { position: 'absolute', left: 8, right: 8, bottom: 8, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#000c', padding: 10, borderRadius: 10 },
  products: { flexGrow: 0, maxHeight: 76, backgroundColor: '#1b1b1b' },
  product: { width: 150, margin: 6, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: '#555' },
  onScreen: { borderColor: '#8f86d6', backgroundColor: '#2a2550' },
  comments: { flexGrow: 0, maxHeight: 150, paddingHorizontal: 12 },
  commentRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingTop: 4 },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  backdrop: { flex: 1 },
  sheet: { backgroundColor: '#1d1d24', padding: 20, gap: 12, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 9, alignItems: 'center' },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#cfc9f2', fontSize: 15 },
  primaryText: { color: 'white' },
});
