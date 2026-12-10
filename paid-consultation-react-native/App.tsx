// Paid one-to-one video consultations on a phone: pick a slot, pay with Stripe
// Checkout in the browser, and join the consultant from five minutes before
// the start. Screens are React Navigation's native stack. The consultant works
// from the web page of the paid-consultation example (../paid-consultation),
// whose server this app uses unchanged: it marks a booking paid only from
// Stripe's webhook and closes the room when the slot ends.
import { useCallback, useEffect, useReducer, useState } from 'react';
import { FlatList, Linking, PermissionsAndroid, Platform, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { DarkTheme, NavigationContainer, useFocusEffect } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { PurpleumeError, Room, VideoView, type RoomEventName } from '@purpleume/react-native';

import { ConsultServer, ServerError, type BookingView, type Slot } from './src/api';
import { Button } from './src/Button';
import { SERVER } from './src/config';
import { clockOffset, countdown, money, stepOf, tokenRefusal, when } from './src/booking';

const server = new ConsultServer(SERVER);

type Screens = {
  Slots: undefined;
  Booking: { id: string };
  Call: { id: string };
};
const Stack = createNativeStackNavigator<Screens>();

/**
 * The bookings made in this app since it started. The server opens a booking
 * only to the cookie that made it; keep the ids in your own accounts or
 * storage so that a booking survives a restart of the app.
 */
const myBookings: Array<{ id: string; label: string }> = [];

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <NavigationContainer theme={DarkTheme}>
        <Stack.Navigator>
          <Stack.Screen name="Slots" component={Slots} options={{ title: 'Book a consultation' }} />
          <Stack.Screen name="Booking" component={Booking} options={{ title: 'Your booking' }} />
          {/* No back gesture in the call: Leave ends it on purpose. */}
          <Stack.Screen name="Call" component={Call} options={{ title: 'Consultation', headerBackVisible: false, gestureEnabled: false }} />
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

function Slots({ navigation }: NativeStackScreenProps<Screens, 'Slots'>) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    server
      .slots()
      .then(setSlots)
      .catch((err: unknown) => setError(describe(err)));
  }, []);
  useFocusEffect(load);

  async function book(slot: Slot) {
    if (!name.trim()) return setError('Enter your name first.');
    try {
      const { bookingId, checkoutUrl } = await server.book(slot.id, name.trim());
      myBookings.unshift({ id: bookingId, label: when(slot.start, slot.end) });
      setError('');
      navigation.navigate('Booking', { id: bookingId });
      // Stripe Checkout opens in the browser. The booking's status comes from
      // the server, which hears it from Stripe's webhook, not from the browser.
      await Linking.openURL(checkoutUrl);
    } catch (err) {
      setError(describe(err));
      load();
    }
  }

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <View style={styles.pad}>
        <TextInput value={name} onChangeText={setName} placeholder="Your name" placeholderTextColor="#888" maxLength={60} style={styles.input} accessibilityLabel="Your name" />
        {!!error && <Text style={styles.note}>{error}</Text>}
      </View>
      {myBookings.length > 0 && (
        <View style={styles.pad}>
          <Text style={styles.heading}>Your bookings</Text>
          {myBookings.map((b) => (
            <Button key={b.id} title={b.label} onPress={() => navigation.navigate('Booking', { id: b.id })} />
          ))}
        </View>
      )}
      <Text style={[styles.heading, styles.pad]}>Open slots</Text>
      <FlatList
        data={slots ?? []}
        keyExtractor={(s) => s.id}
        onRefresh={load}
        refreshing={false}
        ListEmptyComponent={<Text style={[styles.text, styles.pad]}>{slots === null ? 'Loading...' : 'No open slots right now. Pull to refresh.'}</Text>}
        renderItem={({ item }) => (
          <View style={styles.slot}>
            <View style={styles.fill}>
              <Text style={styles.text}>{when(item.start, item.end)}</Text>
              <Text style={styles.small}>{money(item.price, item.currency)}</Text>
            </View>
            <Button title="Book" onPress={() => void book(item)} primary />
          </View>
        )}
      />
    </SafeAreaView>
  );
}

function Booking({ navigation, route }: NativeStackScreenProps<Screens, 'Booking'>) {
  const { id } = route.params;
  const [booking, setBooking] = useState<BookingView | null>(null);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');

  // The status every few seconds, and the countdown every second, by the server's clock.
  useFocusEffect(
    useCallback(() => {
      let gone = false;
      const tick = () =>
        server
          .booking(id)
          .then((b) => {
            if (gone) return;
            setBooking(b);
            setOffset(clockOffset(b.now, Date.now()));
            setError('');
          })
          .catch((err: unknown) => !gone && setError(describe(err)));
      void tick();
      const poll = setInterval(() => void tick(), 5000);
      const clock = setInterval(() => setNow(Date.now()), 1000);
      return () => {
        gone = true;
        clearInterval(poll);
        clearInterval(clock);
      };
    }, [id]),
  );

  const serverNow = now + offset;
  const step = booking ? stepOf(booking, serverNow) : null;

  async function join() {
    if (!(await allowCameraAndMicrophone())) return setError('Allow the camera and the microphone for this app in the system settings.');
    navigation.navigate('Call', { id });
  }

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <View style={styles.center}>
        {booking && <Text style={styles.text}>{when(booking.start, booking.end)}</Text>}
        <Text style={styles.title} testID="booking-step">
          {step === null && 'Loading...'}
          {step === 'pay' && 'Waiting for the payment'}
          {step === 'expired' && 'The payment was not completed.'}
          {step === 'early' && booking && `Paid. The consultation opens in ${countdown(booking.joinFrom - serverNow)}.`}
          {step === 'join' && 'The consultation is open.'}
          {step === 'over' && 'The consultation has ended.'}
        </Text>
        {step === 'pay' && booking?.checkoutUrl && (
          <>
            <Text style={styles.text}>Finish the payment in the browser, then come back to the app.</Text>
            <Button title="Open the payment page" onPress={() => void Linking.openURL(booking.checkoutUrl!)} />
          </>
        )}
        {step === 'join' && <Button title="Join" onPress={() => void join()} primary />}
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
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let r: Room | undefined;
    let gone = false;
    void (async () => {
      // purpleume:excerpt start
      try {
        // The server gives a token only for a paid booking, from five minutes
        // before the start, never valid past the end. The same route answers
        // getToken when the SDK reconnects.
        const getToken = () => server.token(id);
        r = await Room.connect(await getToken(), { getToken });
      } catch (err) {
        if (!gone) setNote(err instanceof ServerError ? tokenRefusal(err.message) : `Could not join: ${describe(err)}`);
        return;
      }
      if (gone) return void r.disconnect();
      for (const event of REFRESH_ON) r.on(event, refresh);
      r.on('trackSubscribed', ({ participant, publication }) => {
        console.log(`[paid-consultation] subscribed to ${publication.source} of ${participant.identity}`);
      });
      r.on('disconnected', ({ reason }) => {
        // At the end of the slot the server closes the room (room_closed).
        if (!gone) navigation.replace('Booking', { id });
        console.log(`[paid-consultation] disconnected: ${reason}`);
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

  const consultant = room?.remoteParticipants.get('consultant');
  const theirCamera = consultant?.getPublication('camera');
  const myCamera = room?.localParticipant.getPublication('camera');
  const mic = room?.localParticipant.getPublication('microphone');
  const paused = room ? [room.localParticipant, ...room.remoteParticipants.values()].some((p) => p.getPublication('camera')?.moderation === 'paused') : false;

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <View style={styles.stage}>
        <VideoView track={theirCamera?.muted ? undefined : theirCamera?.track} style={styles.fill} />
        {theirCamera?.moderation === 'flagged' && <Text style={styles.overlay}>Video hidden by moderation</Text>}
        {!consultant && room && <Text style={styles.overlay}>The consultant is joining...</Text>}
        {myCamera?.track && (
          <View style={styles.self}>
            <VideoView track={myCamera.track} style={styles.fill} zOrder={1} />
            {myCamera.moderation === 'flagged' && <Text style={styles.selfNote}>Your video is hidden by moderation</Text>}
          </View>
        )}
        {room?.state === 'reconnecting' && <Text style={styles.banner}>Reconnecting...</Text>}
      </View>
      {paused && <Text style={styles.note}>Moderation is paused, so video in this call is not being checked right now.</Text>}
      {!!note && <Text style={styles.note}>{note}</Text>}
      <View style={styles.row}>
        {room && mic && <Button title={mic.mutedByPublisher ? 'Unmute' : 'Mute'} onPress={() => void room.localParticipant.setMuted(mic, !mic.mutedByPublisher).catch(() => undefined)} />}
        {room && myCamera && (
          <Button title={myCamera.mutedByPublisher ? 'Camera on' : 'Camera off'} onPress={() => void room.localParticipant.setMuted(myCamera, !myCamera.mutedByPublisher).catch(() => undefined)} />
        )}
        <Button title="Leave" onPress={() => navigation.replace('Booking', { id })} danger />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111' },
  fill: { flex: 1 },
  pad: { paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  center: { flex: 1, padding: 24, justifyContent: 'center', gap: 12 },
  title: { color: 'white', fontSize: 22 },
  heading: { color: 'white', fontSize: 18 },
  text: { color: '#ddd', fontSize: 16 },
  small: { color: '#aaa', fontSize: 14 },
  note: { color: '#ffd479', paddingHorizontal: 12, paddingVertical: 6 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, fontSize: 16 },
  slot: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderBottomWidth: 1, borderColor: '#333' },
  row: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  stage: { flex: 1, backgroundColor: 'black' },
  self: { position: 'absolute', right: 12, top: 12, width: 96, height: 128, borderRadius: 8, overflow: 'hidden', backgroundColor: '#222' },
  selfNote: { position: 'absolute', left: 4, right: 4, bottom: 4, color: 'white', fontSize: 10 },
  overlay: { position: 'absolute', top: '45%', alignSelf: 'center', color: '#ccc' },
  banner: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 8, color: 'black', backgroundColor: '#ffd479', textAlign: 'center' },
});
