// The patient's app for a video visit: check in with the link the clinic sent,
// wait until the clinician admits you, then the visit with chat. Screens are
// React Navigation's native stack. The clinician works from the web page of
// the telehealth example (../telehealth), whose server this app uses
// unchanged: it makes the patient's token only after Admit.
import { useEffect, useReducer, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, PermissionsAndroid, Platform, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { DarkTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { PurpleumeError, Room, VideoView, type RoomEventName } from '@purpleume/react-native';

import { ClinicServer, ServerError } from './src/api';
import { Button } from './src/Button';
import { SERVER } from './src/config';
import { afterDisconnect, checkInError, keepPolling, POLL_MS, sendWithRetry, visitIdFrom } from './src/visit';

const server = new ClinicServer(SERVER);

type Screens = {
  CheckIn: { note?: string } | undefined;
  Waiting: { visit: string; name: string };
  Visit: { visit: string; name: string };
};
const Stack = createNativeStackNavigator<Screens>();

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <NavigationContainer theme={DarkTheme}>
        <Stack.Navigator>
          <Stack.Screen name="CheckIn" component={CheckIn} options={{ title: 'Check in' }} />
          <Stack.Screen name="Waiting" component={Waiting} options={{ title: 'Waiting' }} />
          {/* No back gesture in a visit: Leave ends it on purpose. */}
          <Stack.Screen name="Visit" component={Visit} options={{ title: 'Visit', headerBackVisible: false, gestureEnabled: false }} />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}

function describe(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
}

/** The camera and the microphone: Android asks at run time, iOS asks the first time the camera starts. */
async function allowCameraAndMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
  return Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

function CheckIn({ navigation, route }: NativeStackScreenProps<Screens, 'CheckIn'>) {
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  async function ready() {
    const visit = visitIdFrom(link);
    if (!visit) return setError('Paste the visit link the clinic sent you.');
    if (!name.trim()) return setError('Enter your name.');
    // Asked here, in the waiting room's time, not when the clinician is waiting.
    if (!(await allowCameraAndMicrophone())) return setError('Allow the camera and the microphone for this app in the system settings.');
    try {
      const status = await server.checkIn(visit, name);
      setError('');
      navigation.navigate(status === 'admitted' ? 'Visit' : 'Waiting', { visit, name: name.trim() });
    } catch (err) {
      setError(err instanceof ServerError ? checkInError(err.status, err.message) : describe(err));
    }
  }
  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <View style={styles.center}>
        {!!route.params?.note && <Text style={styles.note}>{route.params.note}</Text>}
        <Text style={styles.text}>Paste the link of your visit and type your name.</Text>
        <TextInput
          value={link}
          onChangeText={setLink}
          placeholder="Visit link"
          placeholderTextColor="#888"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          accessibilityLabel="Visit link"
        />
        <TextInput value={name} onChangeText={setName} placeholder="Your name" placeholderTextColor="#888" maxLength={60} style={styles.input} accessibilityLabel="Your name" />
        <Button title="I am ready" onPress={() => void ready()} primary />
        {!!error && <Text style={styles.note}>{error}</Text>}
      </View>
    </SafeAreaView>
  );
}

/**
 * The waiting room: asks the server every three seconds, for an hour at most.
 * Waiting costs nothing: the patient joins the room only once admitted.
 */
function Waiting({ navigation, route }: NativeStackScreenProps<Screens, 'Waiting'>) {
  const { visit, name } = route.params;
  const [round, setRound] = useState(0);
  const [waited, setWaited] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    const startedAt = Date.now();
    let gone = false;
    setStopped(false);
    void (async () => {
      while (!gone) {
        if (!keepPolling(startedAt, Date.now())) return setStopped(true);
        try {
          const status = await server.status(visit);
          if (gone) return;
          setNote('');
          if (status === 'admitted') return navigation.replace('Visit', { visit, name });
          if (status === 'ended') return navigation.popTo('CheckIn', { note: 'This visit has ended.' });
        } catch (err) {
          if (!gone) setNote(`Still trying to reach the clinic: ${describe(err)}`);
        }
        setWaited(Math.floor((Date.now() - startedAt) / 60_000));
        await new Promise<void>((r) => setTimeout(r, POLL_MS));
      }
    })();
    return () => {
      gone = true;
    };
  }, [visit, name, navigation, round]);

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <View style={styles.center}>
        <Text style={styles.title} testID="waiting">
          {stopped ? 'Still waiting?' : 'The clinician will let you in shortly.'}
        </Text>
        <Text style={styles.text}>
          {stopped ? 'Stopped asking after an hour.' : `Waiting as ${name}${waited > 0 ? ` for ${waited} min` : ''}. Keep this screen open.`}
        </Text>
        {!!note && <Text style={styles.note}>{note}</Text>}
        {stopped && <Button title="Keep waiting" onPress={() => setRound((n) => n + 1)} primary />}
      </View>
    </SafeAreaView>
  );
}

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

function Visit({ navigation, route }: NativeStackScreenProps<Screens, 'Visit'>) {
  const { visit } = route.params;
  const [room, setRoom] = useState<Room | null>(null);
  const [note, setNote] = useState('Connecting...');
  const [lines, setLines] = useState<Line[]>([]);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const lineId = useRef(0);

  useEffect(() => {
    let r: Room | undefined;
    let gone = false;
    const leave = (why: string) => navigation.popTo('CheckIn', { note: why });
    void (async () => {
      // purpleume:excerpt start
      try {
        // The same route answers getToken, so a reconnect goes through the
        // same check: admitted, and the visit not ended.
        const getToken = () => server.token(visit);
        r = await Room.connect(await getToken(), { getToken, messages: true });
      } catch (err) {
        if (!gone) setNote(`Could not join: ${describe(err)}`);
        return;
      }
      if (gone) return void r.disconnect();
      for (const event of REFRESH_ON) r.on(event, refresh);
      r.on('trackSubscribed', ({ participant, publication }) => {
        console.log(`[telehealth] subscribed to ${publication.source} of ${participant.identity}`);
      });
      r.on('message', ({ payload, topic, from, participant }) => {
        if (topic === 'chat' && from) setLines((l) => [...l, { id: ++lineId.current, who: participant?.name ?? 'Clinician', text: payload }]);
      });
      r.on('disconnected', ({ reason }) => {
        if (gone) return;
        const after = afterDisconnect(reason);
        if (after.over) leave(after.note);
        else setNote(after.note);
      });
      setRoom(r);
      setNote('');
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
        // Draw the Mute and Camera buttons, which need the publications.
        if (!gone) refresh();
      } catch (err) {
        if (!gone) setNote(`Camera or microphone: ${describe(err)}`);
      }
      // purpleume:excerpt end
    })();
    return () => {
      gone = true;
      void r?.disconnect();
    };
  }, [visit, navigation]);

  async function send(text: string) {
    if (!room || !text.trim()) return;
    try {
      await sendWithRetry(() => room.sendMessage(text, { topic: 'chat' }), (err) => (err instanceof PurpleumeError ? err.code : undefined));
      setLines((l) => [...l, { id: ++lineId.current, who: 'You', text }]);
    } catch (err) {
      setNote(`The message was not sent: ${describe(err)}`);
    }
  }

  const clinician = room ? [...room.remoteParticipants.values()][0] : undefined;
  const theirCamera = clinician?.getPublication('camera');
  const myCamera = room?.localParticipant.getPublication('camera');
  const mic = room?.localParticipant.getPublication('microphone');

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.stage}>
          <VideoView track={theirCamera?.muted ? undefined : theirCamera?.track} style={styles.fill} />
          {!clinician && room && <Text style={styles.overlay}>The clinician is joining...</Text>}
          {myCamera?.track && (
            <View style={styles.self}>
              <VideoView track={myCamera.track} style={styles.fill} zOrder={1} />
            </View>
          )}
          {/* While the connection drops, the SDK reconnects by itself. */}
          {room?.state === 'reconnecting' && <Text style={styles.banner}>Reconnecting...</Text>}
        </View>
        {!!note && <Text style={styles.note}>{note}</Text>}
        <View style={styles.buttons}>
          {room && mic && <Button title={mic.mutedByPublisher ? 'Unmute' : 'Mute'} onPress={() => void room.localParticipant.setMuted(mic, !mic.mutedByPublisher).catch(() => undefined)} />}
          {room && myCamera && (
            <Button title={myCamera.mutedByPublisher ? 'Camera on' : 'Camera off'} onPress={() => void room.localParticipant.setMuted(myCamera, !myCamera.mutedByPublisher).catch(() => undefined)} />
          )}
          <Button title="Leave" onPress={() => navigation.popTo('CheckIn', { note: 'You left the visit.' })} danger />
        </View>
        {room && <ChatBox lines={lines} onSend={send} />}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function ChatBox({ lines, onSend }: { lines: Line[]; onSend: (text: string) => Promise<void> }) {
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
          placeholder="Write to the clinician"
          placeholderTextColor="#888"
          onSubmitEditing={submit}
          returnKeyType="send"
          style={[styles.input, styles.fill]}
          accessibilityLabel="Message"
        />
        <Button title="Send" onPress={submit} disabled={!text.trim()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111' },
  fill: { flex: 1 },
  center: { flex: 1, padding: 24, justifyContent: 'center', gap: 12 },
  title: { color: 'white', fontSize: 24 },
  text: { color: '#ddd', fontSize: 16 },
  note: { color: '#ffd479', paddingHorizontal: 12, paddingVertical: 6 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, fontSize: 16 },
  stage: { flex: 1, backgroundColor: 'black' },
  self: { position: 'absolute', right: 12, top: 12, width: 96, height: 128, borderRadius: 8, overflow: 'hidden', backgroundColor: '#222' },
  overlay: { position: 'absolute', top: '45%', alignSelf: 'center', color: '#ccc' },
  banner: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 8, color: 'black', backgroundColor: '#ffd479', textAlign: 'center' },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  chat: { height: 170, backgroundColor: '#1b1b1b' },
  line: { color: 'white', paddingHorizontal: 12, paddingVertical: 2 },
  bold: { fontWeight: 'bold' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8 },
});
