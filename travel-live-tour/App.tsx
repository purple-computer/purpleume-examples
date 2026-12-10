// A ticketed live tour in one app with two modes. A guide signs in, makes a
// tour, hands out tickets and goes live with the rear camera. A viewer opens
// a ticket (a link that opens the app, or pasted) and watches, chats and
// sends requests. The room ending shows the viewers the end screen.
import { useEffect, useReducer, useRef, useState } from 'react';
import { FlatList, Linking, PermissionsAndroid, Platform, Pressable, Share, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type ConnectionQuality } from '@purpleume/react-native';

import { LiveServer } from './src/api';
import { SERVER } from './src/config';
import { ChatLog, REQUESTS, requestText, signal, ticketFrom, type Line } from './src/live';

const server = new LiveServer(SERVER);
const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String((err as Error)?.message ?? err));

type Mode = 'guide' | 'viewer';
type Screen =
  | { name: 'start'; message?: string }
  | { name: 'guide-sign-in' }
  | { name: 'guide-tour' }
  | { name: 'tickets'; title: string }
  | { name: 'live'; mode: Mode; title: string };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'start' });
  const [ticket, setTicket] = useState('');

  // A ticket sent as a link opens the app with the ticket after the #.
  useEffect(() => {
    void Linking.getInitialURL().then((url) => url && setTicket(url));
    const sub = Linking.addEventListener('url', ({ url }) => setTicket(url));
    return () => sub.remove();
  }, []);

  const end = (message: string) => setScreen({ name: 'start', message });
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        {screen.name === 'start' && (
          <Start
            message={screen.message}
            ticket={ticket}
            setTicket={setTicket}
            onGuide={() => setScreen({ name: 'guide-sign-in' })}
            onWatch={(title) => setScreen({ name: 'live', mode: 'viewer', title })}
          />
        )}
        {screen.name === 'guide-sign-in' && <GuideSignIn onDone={() => setScreen({ name: 'guide-tour' })} />}
        {screen.name === 'guide-tour' && <NewTour onDone={(title) => setScreen({ name: 'tickets', title })} />}
        {screen.name === 'tickets' && <Tickets title={screen.title} onLive={() => setScreen({ name: 'live', mode: 'guide', title: screen.title })} />}
        {screen.name === 'live' && <Live mode={screen.mode} title={screen.title} onEnd={end} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Start(props: { message?: string; ticket: string; setTicket: (t: string) => void; onGuide: () => void; onWatch: (title: string) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const watch = async () => {
    const t = ticketFrom(props.ticket);
    if (!t) return setError('Paste the whole ticket link.');
    setError('');
    try {
      props.onWatch(await server.redeem(t, name));
    } catch (err) {
      setError(describe(err));
    }
  };
  return (
    <View style={styles.form}>
      <Text style={styles.title}>Live tour</Text>
      {props.message && <Text style={styles.text}>{props.message}</Text>}
      <Text style={styles.text}>Watch a tour with your ticket:</Text>
      <TextInput style={styles.input} placeholder="Your name" placeholderTextColor="#888" value={name} onChangeText={setName} testID="viewer-name" />
      <TextInput
        style={styles.input}
        placeholder="Ticket link"
        placeholderTextColor="#888"
        value={props.ticket}
        onChangeText={props.setTicket}
        autoCapitalize="none"
        autoCorrect={false}
        testID="ticket"
      />
      <Button title="Watch" onPress={() => void watch()} primary />
      <Text style={styles.error}>{error}</Text>
      <Button title="I am a guide" onPress={props.onGuide} />
    </View>
  );
}

function GuideSignIn({ onDone }: { onDone: () => void }) {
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
      <Text style={styles.title}>Guide</Text>
      <TextInput style={styles.input} placeholder="Your name" placeholderTextColor="#888" value={name} onChangeText={setName} testID="name" />
      <TextInput
        style={styles.input}
        placeholder="Guide passcode"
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

function NewTour({ onDone }: { onDone: (title: string) => void }) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const create = async () => {
    setError('');
    try {
      onDone((await server.newTour(title)).title);
    } catch (err) {
      setError(describe(err));
    }
  };
  return (
    <View style={styles.form}>
      <Text style={styles.title}>New tour</Text>
      <TextInput style={styles.input} placeholder="Title" placeholderTextColor="#888" value={title} onChangeText={setTitle} testID="title" />
      <Button title="Create tour" onPress={() => void create()} primary />
      <Text style={styles.error}>{error}</Text>
    </View>
  );
}

/** Tickets before going live. In your application, your shop issues them after the payment. */
function Tickets({ title, onLive }: { title: string; onLive: () => void }) {
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const issue = async () => {
    try {
      const l = await server.ticket();
      setLink(l);
      await Share.share({ message: l });
    } catch (err) {
      setError(describe(err));
    }
  };
  return (
    <View style={styles.form}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.text}>Each ticket lets one viewer in. Send it as a link; it opens the app.</Text>
      <Button title="Ticket for a viewer" onPress={() => void issue()} />
      {link !== '' && (
        <Text style={styles.link} selectable testID="ticket-link">
          {link}
        </Text>
      )}
      <Button title="Go live" onPress={onLive} primary />
      <Text style={styles.error}>{error}</Text>
    </View>
  );
}

function Live({ mode, title, onEnd }: { mode: Mode; title: string; onEnd: (message: string) => void }) {
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('Connecting...');
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState('');
  const [quality, setQuality] = useState<ConnectionQuality>('good');
  const [reconnecting, setReconnecting] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const chat = useRef(new ChatLog()).current;
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  const guide = mode === 'guide';

  useEffect(() => {
    let joined: Room | undefined;
    let cancelled = false;
    (async () => {
      try {
        if (guide && Platform.OS === 'android') {
          // Only guides need the camera and the microphone.
          await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
        }
        // With getToken, the SDK asks the server for a new token when it
        // reconnects, on a tram or in an indoor market.
        joined = await Room.connect(await server.token(), { getToken: () => server.token(), messages: true });
      } catch (err) {
        setStatus(describe(err));
        return;
      }
      if (cancelled) return void joined.disconnect();
      const r = joined;
      // purpleume:excerpt start
      // Chat and requests are messages. A request carries an id; the text
      // comes from this app's own list.
      r.on('message', ({ topic, payload, participant }) => {
        const who = participant?.name ?? participant?.identity ?? 'Tour';
        if (topic === 'chat') setLines([...chat.add(who, payload)]);
        if (topic === 'request' && guide) {
          const text = requestText(payload);
          if (text) setLines([...chat.add(who, text, true)]);
        }
      });
      // purpleume:excerpt end
      for (const name of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackPublished', 'messagesState'] as const) {
        r.on(name, refresh);
      }
      r.on('connectionQuality', ({ participant, quality: q }) => {
        if (participant.isLocal) setQuality(q);
      });
      r.on('reconnecting', () => setReconnecting(true));
      r.on('reconnected', () => setReconnecting(false));
      r.on('disconnected', ({ reason }) => {
        if (cancelled) return;
        onEndRef.current(reason === 'room_closed' ? `${title} has ended. Thank you for watching.` : `The tour ended: ${reason}`);
      });
      setRoom(r);
      setStatus('');
      if (!guide) return;
      try {
        // 720p from the rear camera, with simulcast (on by default) so viewers
        // on weak connections get a smaller layer.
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
  }, [guide, title, chat]);

  const send = async (topic: 'chat' | 'request', payload: string) => {
    if (!room) return;
    try {
      await room.sendMessage(payload, { topic });
      // Your own messages do not come back: add them yourself.
      setLines([...chat.add('You', topic === 'chat' ? payload : (requestText(payload) ?? payload), topic === 'request')]);
      if (topic === 'chat') setDraft('');
    } catch (err) {
      setStatus(`Not sent: ${describe(err)}`);
    }
  };

  const finish = async () => {
    try {
      await server.end();
    } catch (err) {
      setStatus(describe(err));
      await room?.disconnect();
    }
  };

  const remotes = room ? [...room.remoteParticipants.values()] : [];
  const guideVideo = guide
    ? room?.localParticipant.getPublication('camera')?.track
    : remotes.map((p) => p.getPublication('camera')?.track).find(Boolean);
  const canSend = room?.messagesState === 'open';
  const sig = signal(quality, reconnecting);

  return (
    <View style={styles.fill}>
      <View style={styles.video}>
        <VideoView track={guideVideo} style={styles.fill} mirror={false} />
        <Text style={styles.overlay} testID="header">
          {guide ? `${sig.text} · ${remotes.length} watching` : guideVideo ? title : `${title}: waiting for the guide`}
        </Text>
        {guide && <View style={[styles.dot, { backgroundColor: sig.color }]} />}
      </View>
      <FlatList
        style={styles.chat}
        data={lines}
        keyExtractor={(l) => String(l.key)}
        renderItem={({ item }) => (
          <Text style={[styles.line, item.request && styles.request]}>
            {item.who}: {item.text}
          </Text>
        )}
      />
      {!guide && (
        <View style={styles.row}>
          {Object.entries(REQUESTS).map(([id, text]) => (
            <Button key={id} title={text} small disabled={!canSend} onPress={() => void send('request', id)} />
          ))}
        </View>
      )}
      <View style={styles.row}>
        <TextInput style={[styles.input, styles.fill]} placeholder="Message" placeholderTextColor="#888" value={draft} onChangeText={setDraft} testID="draft" />
        <Button title="Send" disabled={!canSend || !draft.trim()} onPress={() => void send('chat', draft)} />
        {guide ? <Button title="End" onPress={() => void finish()} primary /> : <Button title="Leave" onPress={() => void room?.disconnect()} />}
      </View>
      {status !== '' && <Text style={styles.status}>{status}</Text>}
    </View>
  );
}

function Button(props: { title: string; onPress: () => void; disabled?: boolean; primary?: boolean; small?: boolean }) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      style={[styles.button, props.small && styles.small, props.primary && styles.primary, props.disabled && styles.disabled]}
    >
      <Text style={[styles.buttonText, props.small && styles.smallText]}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111018' },
  fill: { flex: 1 },
  form: { flex: 1, padding: 24, gap: 12, justifyContent: 'center' },
  title: { color: 'white', fontSize: 24 },
  text: { color: '#ddd', fontSize: 16 },
  link: { color: '#b9b2ff', fontSize: 12 },
  error: { color: '#ff8a8a' },
  input: { borderWidth: 1, borderColor: '#4a4760', borderRadius: 8, color: 'white', padding: 10, fontSize: 16 },
  video: { flex: 3, backgroundColor: 'black' },
  overlay: { position: 'absolute', left: 12, top: 12, color: 'white', backgroundColor: 'rgba(0,0,0,0.55)', padding: 6, borderRadius: 6 },
  dot: { position: 'absolute', right: 16, top: 18, width: 14, height: 14, borderRadius: 7 },
  chat: { flex: 2, paddingHorizontal: 12 },
  line: { color: '#eee', paddingVertical: 2 },
  request: { color: '#ffd400' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: 6 },
  button: { borderWidth: 1, borderColor: '#5b52c7', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9, alignItems: 'center' },
  small: { paddingHorizontal: 10, paddingVertical: 5 },
  primary: { backgroundColor: '#5b52c7' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 16 },
  smallText: { fontSize: 13 },
  status: { color: '#ddd', padding: 6, textAlign: 'center' },
});
