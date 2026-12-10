// Video calls between matches in a React Native dating app: the incoming call
// screen with Accept and Decline, built by the app, and the call with Hang up
// and Report. The server in server/ decides who may call whom and mints the
// tokens; purpleUMe checks every video and covers what it flags.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, FlatList, PermissionsAndroid, Platform, StatusBar, StyleSheet, Text, Vibration, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { DatingServer, ServerError, type CallView, type User } from './src/api';
import { Button } from './src/Button';
import { CallScreen } from './src/CallScreen';
import { SERVER } from './src/config';
import { callError, endedMessage, justEnded, screenFor } from './src/screens';

type Signed = { server: DatingServer; me: User; matches: User[] };

export default function App() {
  const [signed, setSigned] = useState<Signed | null>(null);
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        {signed ? <Phone {...signed} onSignOut={() => setSigned(null)} /> : <SignIn onSignedIn={setSigned} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** A stand-in for your sign-in: be Alex or Sam (see server/lib/users.ts). */
function SignIn({ onSignedIn }: { onSignedIn: (s: Signed) => void }) {
  const [error, setError] = useState('');
  async function signIn(id: string) {
    const server = new DatingServer(SERVER);
    try {
      const { me, matches } = await server.signIn(id);
      onSignedIn({ server, me, matches });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  return (
    <View style={styles.center}>
      <Text style={styles.title}>Dating call</Text>
      <Text style={styles.text}>Sign in as one person here, and as the other on a second phone.</Text>
      <Button title="Sign in as Alex" onPress={() => void signIn('alex')} primary />
      <Button title="Sign in as Sam" onPress={() => void signIn('sam')} primary />
      {!!error && <Text style={styles.note}>{error}</Text>}
    </View>
  );
}

/** The camera and the microphone: Android asks at run time, iOS asks the first time the camera starts. */
async function allowCameraAndMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
  return Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

/**
 * Your matches and the call screens. The app asks the server about calls once
 * a second while it is open: that is how a call rings here, and how the
 * server knows you are still there. In your app, a push notification (FCM,
 * APNs) from your backend wakes the phone and opens this screen instead; the
 * server stays the only place where a call's state changes.
 */
function Phone({ server, me, matches, onSignOut }: Signed & { onSignOut: () => void }) {
  const [call, setCall] = useState<CallView | null>(null);
  const [note, setNote] = useState('');
  const shown = useRef<CallView | null>(null);

  /** Shows the call as the server has it now. When a call has just ended, says why once. */
  function show(next: CallView | null) {
    if (justEnded(shown.current, next) && next) setNote(endedMessage(next) ?? '');
    shown.current = next;
    setCall(next);
  }

  async function act(action: () => Promise<CallView | null>) {
    try {
      show(await action());
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    }
  }

  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const latest = await server.poll();
        if (!stopped) showRef.current(latest);
      } catch (err) {
        if (!stopped) setNote(err instanceof Error ? err.message : String(err));
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 1000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [server]);

  async function ring(peer: User) {
    // Ask before the call starts, so the call screen can publish at once.
    if (!(await allowCameraAndMicrophone())) return setNote('Allow the camera and the microphone for this app in the system settings.');
    try {
      show(await server.call(peer.id));
      setNote('');
    } catch (err) {
      setNote(err instanceof ServerError ? callError(err.message, peer.name) : String(err));
    }
  }

  async function accept(c: CallView) {
    if (!(await allowCameraAndMicrophone())) return setNote('Allow the camera and the microphone for this app in the system settings.');
    await act(() => server.accept(c.id));
  }

  function report(c: CallView) {
    Alert.alert(`Report ${c.peer.name}?`, 'The call ends, they are removed and they cannot call you again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Report',
        style: 'destructive',
        onPress: async () => {
          await server.report(c.id).catch((err: unknown) => setNote(String(err)));
          await act(() => server.poll());
        },
      },
    ]);
  }

  const screen = screenFor(call);
  return (
    <View style={styles.fill}>
      <View style={styles.header}>
        <Text style={styles.text}>Signed in as {me.name}</Text>
        {screen === 'matches' && <Button title="Sign out" onPress={onSignOut} />}
      </View>
      {!!note && <Text style={styles.note}>{note}</Text>}
      {screen === 'matches' && (
        <FlatList
          data={matches}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <Text style={styles.name}>{item.name}</Text>
              <Button title="Video call" onPress={() => void ring(item)} primary />
            </View>
          )}
        />
      )}
      {screen === 'incoming' && call && (
        <Ringing title={`${call.peer.name} is calling`} vibrate>
          <Button title="Accept" onPress={() => void accept(call)} primary />
          <Button title="Decline" onPress={() => void act(() => server.end(call.id))} danger />
        </Ringing>
      )}
      {screen === 'outgoing' && call && (
        <Ringing title={`Calling ${call.peer.name}...`}>
          <Button title="Cancel" onPress={() => void act(() => server.end(call.id))} danger />
        </Ringing>
      )}
      {screen === 'inCall' && call && (
        // A new call is a new screen: it joins when shown and leaves when gone.
        <CallScreen key={call.id} server={server} call={call} onHangUp={() => void act(() => server.end(call.id))} onReport={() => report(call)} />
      )}
    </View>
  );
}

/**
 * The ringing screen, the app's own: while it rings, the phone vibrates. A
 * ringtone would play here too (a sound library of your choice). The server
 * makes a call nobody answers within 30 seconds a missed call.
 */
function Ringing({ title, vibrate, children }: { title: string; vibrate?: boolean; children: ReactNode }) {
  useEffect(() => {
    if (!vibrate) return;
    Vibration.vibrate([0, 800, 1200], true);
    return () => Vibration.cancel();
  }, [vibrate]);
  return (
    <View style={styles.center}>
      <Text style={styles.title} testID="ringing">
        {title}
      </Text>
      <View style={styles.actions}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111' },
  fill: { flex: 1 },
  center: { flex: 1, padding: 24, justifyContent: 'center', gap: 12 },
  title: { color: 'white', fontSize: 26, textAlign: 'center' },
  text: { color: '#ddd', fontSize: 16 },
  note: { color: '#ffd479', padding: 12 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1, borderColor: '#333' },
  name: { color: 'white', fontSize: 20 },
  actions: { flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 24 },
});
