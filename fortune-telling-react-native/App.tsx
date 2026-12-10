// Pay-per-minute video readings on a phone: choose how long the reading may
// last, put a hold for that amount on your card with Stripe Checkout, join the
// reader, and pay only for the minutes used. Screens are React Navigation's
// native stack. The reader works from the web page of the fortune-telling
// example (../fortune-telling), whose server this app uses unchanged: it
// counts the minutes from purpleUMe's webhooks and charges them.
import { useCallback, useEffect, useReducer, useState } from 'react';
import { Linking, PermissionsAndroid, Platform, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { DarkTheme, NavigationContainer, useFocusEffect } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { PurpleumeError, Room, VideoView, type RoomEventName } from '@purpleume/react-native';

import { ReadingsServer, type ReadingView, type Status } from './src/api';
import { Button } from './src/Button';
import { SERVER } from './src/config';
import { clock, holdAmount, money, outcome, stepOf } from './src/reading';

const server = new ReadingsServer(SERVER);

type Screens = {
  Home: undefined;
  Reading: { id: string };
  Call: { id: string };
};
const Stack = createNativeStackNavigator<Screens>();

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <NavigationContainer theme={DarkTheme}>
        <Stack.Navigator>
          <Stack.Screen name="Home" component={Home} options={{ title: 'Video readings' }} />
          <Stack.Screen name="Reading" component={Reading} options={{ title: 'Your reading' }} />
          {/* No back gesture in the call: End the reading ends it on purpose. */}
          <Stack.Screen name="Call" component={Call} options={{ title: 'Reading', headerBackVisible: false, gestureEnabled: false }} />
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

function Home({ navigation }: NativeStackScreenProps<Screens, 'Home'>) {
  const [status, setStatus] = useState<Status | null>(null);
  const [name, setName] = useState('');
  const [minutes, setMinutes] = useState(10);
  const [error, setError] = useState('');

  // Whether the reader is available, every time the screen is shown.
  useFocusEffect(
    useCallback(() => {
      server
        .status()
        .then(setStatus)
        .catch((err: unknown) => setError(describe(err)));
    }, []),
  );

  async function start() {
    if (!name.trim()) return setError('Enter your name.');
    try {
      const { readingId, checkoutUrl } = await server.start(name.trim(), minutes);
      setError('');
      navigation.navigate('Reading', { id: readingId });
      // Stripe Checkout opens in the browser. The app does not wait for the
      // browser: the reading's status comes from the server, which hears it
      // from Stripe's webhook.
      await Linking.openURL(checkoutUrl);
    } catch (err) {
      setError(describe(err));
    }
  }

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <View style={styles.center}>
        <Text style={styles.text}>
          {status === null ? 'Checking...' : status.readerAvailable ? 'The reader is available now.' : 'The reader is not available right now.'}
        </Text>
        {status && <Text style={styles.text}>{money(status.pricePerMinute, status.currency)} a minute, for the minutes you use.</Text>}
        <TextInput value={name} onChangeText={setName} placeholder="Your name" placeholderTextColor="#888" maxLength={60} style={styles.input} accessibilityLabel="Your name" />
        <Text style={styles.text}>The longest the reading may last:</Text>
        <View style={styles.row}>
          {(status?.choices ?? [10, 20, 30]).map((m) => (
            <Button key={m} title={`${m} min`} onPress={() => setMinutes(m)} primary={m === minutes} />
          ))}
        </View>
        {status && (
          <Text style={styles.small}>
            Your card is held for {money(holdAmount(minutes, status.pricePerMinute), status.currency)}. After the reading you pay only the minutes you used; the
            first 30 seconds are free.
          </Text>
        )}
        <Button title="Continue to payment" onPress={() => void start()} disabled={!status?.readerAvailable} primary />
        {!!error && <Text style={styles.note}>{error}</Text>}
      </View>
    </SafeAreaView>
  );
}

/** Polls the reading every few seconds while the screen is shown. */
function useReading(id: string, everyMs: number): [ReadingView | null, string] {
  const [reading, setReading] = useState<ReadingView | null>(null);
  const [error, setError] = useState('');
  useFocusEffect(
    useCallback(() => {
      let gone = false;
      const tick = () =>
        server
          .reading(id)
          .then((r) => {
            if (gone) return;
            setReading(r);
            setError('');
          })
          .catch((err: unknown) => !gone && setError(describe(err)));
      void tick();
      const timer = setInterval(() => void tick(), everyMs);
      return () => {
        gone = true;
        clearInterval(timer);
      };
    }, [id, everyMs]),
  );
  return [reading, error];
}

function Reading({ navigation, route }: NativeStackScreenProps<Screens, 'Reading'>) {
  const { id } = route.params;
  const [reading, error] = useReading(id, 3000);
  const step = reading ? stepOf(reading) : null;

  async function join() {
    if (!(await allowCameraAndMicrophone())) return;
    navigation.navigate('Call', { id });
  }

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <View style={styles.center}>
        <Text style={styles.title} testID="reading-step">
          {step === null && 'Loading...'}
          {step === 'pay' && 'Waiting for the payment'}
          {step === 'join' && 'Paid. The reader is ready.'}
          {step === 'charging' && 'The reading has ended.'}
          {step === 'done' && 'Thank you.'}
          {step === 'expired' && 'The payment page has expired.'}
        </Text>
        {step === 'pay' && reading?.checkoutUrl && (
          <>
            <Text style={styles.text}>Finish the payment in the browser, then come back to the app.</Text>
            <Button title="Open the payment page" onPress={() => void Linking.openURL(reading.checkoutUrl!)} />
          </>
        )}
        {step === 'join' && <Button title="Join the reading" onPress={() => void join()} primary />}
        {(step === 'charging' || step === 'done' || step === 'expired') && reading && <Text style={styles.text}>{outcome(reading)}</Text>}
        {(step === 'done' || step === 'expired') && <Button title="Back" onPress={() => navigation.popToTop()} />}
        {!!error && <Text style={styles.note}>{error}</Text>}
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
];

function Call({ navigation, route }: NativeStackScreenProps<Screens, 'Call'>) {
  const { id } = route.params;
  const [room, setRoom] = useState<Room | null>(null);
  const [note, setNote] = useState('Connecting...');
  const [reading] = useReading(id, 5000);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let r: Room | undefined;
    let gone = false;
    void (async () => {
      // purpleume:excerpt start
      try {
        // The server gives a token only once Stripe holds the payment, and
        // never after the reading ended. The same route answers getToken.
        const getToken = () => server.token(id);
        r = await Room.connect(await getToken(), { getToken });
      } catch (err) {
        if (!gone) setNote(`Could not join: ${describe(err)}`);
        return;
      }
      if (gone) return void r.disconnect();
      for (const event of REFRESH_ON) r.on(event, refresh);
      r.on('trackSubscribed', ({ participant, publication }) => {
        console.log(`[fortune-telling] subscribed to ${publication.source} of ${participant.identity}`);
      });
      r.on('disconnected', ({ reason }) => {
        // The server closes the room when the reading ends, whoever ended it.
        if (!gone) navigation.replace('Reading', { id });
        console.log(`[fortune-telling] disconnected: ${reason}`);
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
  }, [id, navigation]);

  async function end() {
    await server.end(id).catch((err: unknown) => setNote(describe(err)));
    navigation.replace('Reading', { id });
  }

  const reader = room?.remoteParticipants.get('reader');
  const theirCamera = reader?.getPublication('camera');
  const myCamera = room?.localParticipant.getPublication('camera');
  const mic = room?.localParticipant.getPublication('microphone');

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <View style={styles.stage}>
        <VideoView track={theirCamera?.muted ? undefined : theirCamera?.track} style={styles.fill} />
        {theirCamera?.moderation === 'flagged' && <Text style={styles.overlay}>Video hidden by moderation</Text>}
        {!reader && room && <Text style={styles.overlay}>The reader is joining...</Text>}
        {myCamera?.track && (
          <View style={styles.self}>
            <VideoView track={myCamera.track} style={styles.fill} zOrder={1} />
          </View>
        )}
        {room?.state === 'reconnecting' && <Text style={styles.banner}>Reconnecting...</Text>}
      </View>
      {reading && (
        <Text style={styles.text} testID="minutes">
          Together {clock(reading.togetherSeconds)} - {reading.minutesSoFar} of {reading.maxMinutes} minutes, {money(reading.minutesSoFar * reading.pricePerMinute, reading.currency)} so far
        </Text>
      )}
      {!!note && <Text style={styles.note}>{note}</Text>}
      <View style={styles.row}>
        {room && mic && <Button title={mic.mutedByPublisher ? 'Unmute' : 'Mute'} onPress={() => void room.localParticipant.setMuted(mic, !mic.mutedByPublisher).catch(() => undefined)} />}
        {room && myCamera && (
          <Button title={myCamera.mutedByPublisher ? 'Camera on' : 'Camera off'} onPress={() => void room.localParticipant.setMuted(myCamera, !myCamera.mutedByPublisher).catch(() => undefined)} />
        )}
        <Button title="End the reading" onPress={() => void end()} danger />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111' },
  fill: { flex: 1 },
  center: { flex: 1, padding: 24, justifyContent: 'center', gap: 12 },
  title: { color: 'white', fontSize: 24 },
  text: { color: '#ddd', fontSize: 16, paddingHorizontal: 12 },
  small: { color: '#aaa', fontSize: 13 },
  note: { color: '#ffd479', padding: 12 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, fontSize: 16 },
  row: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  stage: { flex: 1, backgroundColor: 'black' },
  self: { position: 'absolute', right: 12, top: 12, width: 96, height: 128, borderRadius: 8, overflow: 'hidden', backgroundColor: '#222' },
  overlay: { position: 'absolute', top: '45%', alignSelf: 'center', color: '#ccc' },
  banner: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 8, color: 'black', backgroundColor: '#ffd479', textAlign: 'center' },
});
