// Your matches, and the call screens. The app asks the server about calls
// once a second while this page is open: that is how a call rings here, and
// how the server knows you are still there. To ring a phone whose app is
// closed, send a push notification from your backend when a call is created
// (expo-notifications receives it) and open this page from it; the server
// stays the only place a call's state changes.
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CallScreen } from '../components/CallScreen';
import type { CallView, User } from '../src/api';
import { callError, endedMessage, justEnded, screenFor } from '../src/screens';
import { server } from '../src/session';

/** Ask before the call starts, so the call screen can publish at once. iOS asks the first time the camera starts. */
async function allowCameraAndMicrophone(): Promise<void> {
  if (Platform.OS === 'android') {
    await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
  }
}

export default function Phone() {
  const params = useLocalSearchParams<{ me?: string; matches?: string }>();
  const matches: User[] = typeof params.matches === 'string' ? (JSON.parse(params.matches) as User[]) : [];
  const [call, setCall] = useState<CallView | null>(null);
  const [note, setNote] = useState('');
  const shown = useRef<CallView | null>(null);

  /** Shows the call as the server has it now. When a call has just ended, says why once. */
  const show = useCallback((next: CallView | null) => {
    if (justEnded(shown.current, next)) setNote(endedMessage(next!) ?? '');
    shown.current = next;
    setCall(next);
  }, []);

  const act = useCallback(
    async (action: () => Promise<CallView | null>) => {
      try {
        show(await action());
      } catch (err) {
        setNote(err instanceof Error ? err.message : String(err));
      }
    },
    [show],
  );

  useEffect(() => {
    // Signed out (the app was reloaded): back to the sign-in.
    if (!server.signedIn) return void router.replace('/');
    void act(() => server.poll());
    const timer = setInterval(() => void act(() => server.poll()), 1000);
    return () => clearInterval(timer);
  }, [act]);

  const ring = async (peer: User) => {
    await allowCameraAndMicrophone();
    try {
      show(await server.call(peer.id));
      setNote('');
    } catch (err) {
      setNote(callError(err instanceof Error ? err.message : String(err), peer.name));
    }
  };

  const screen = screenFor(call);
  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>Signed in as {params.me}</Text>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {screen === 'matches' && (
        <ScrollView>
          {matches.map((m) => (
            <View key={m.id} style={styles.match}>
              <Text style={styles.name}>{m.name}</Text>
              <Button title="Video call" onPress={() => void ring(m)} primary />
            </View>
          ))}
        </ScrollView>
      )}
      {screen === 'incoming' && call && (
        <Ringing title={`${call.peer.name} is calling`}>
          <Button
            title="Accept"
            primary
            onPress={() =>
              void (async () => {
                await allowCameraAndMicrophone();
                await act(() => server.accept(call.id));
              })()
            }
          />
          <Button title="Decline" onPress={() => void act(() => server.end(call.id))} />
        </Ringing>
      )}
      {screen === 'outgoing' && call && (
        <Ringing title={`Calling ${call.peer.name}...`}>
          <Button title="Cancel" onPress={() => void act(() => server.end(call.id))} />
        </Ringing>
      )}
      {screen === 'inCall' && call && (
        // A new call is a new screen: it joins when shown and leaves when gone.
        <CallScreen
          key={call.id}
          call={call}
          getToken={() => server.token(call.id)}
          onHangUp={() => void act(() => server.end(call.id))}
          onReport={async () => {
            await server.report(call.id).catch((err: unknown) => setNote(err instanceof Error ? err.message : String(err)));
            await act(() => server.poll());
          }}
        />
      )}
    </SafeAreaView>
  );
}

function Ringing({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.ringing}>
      <Text style={styles.ringTitle}>{title}</Text>
      <View style={styles.row}>{children}</View>
    </View>
  );
}

function Button(props: { title: string; onPress: () => void; primary?: boolean }) {
  return (
    <Pressable onPress={props.onPress} accessibilityRole="button" style={[styles.button, props.primary && styles.primary]}>
      <Text style={[styles.buttonText, props.primary && styles.primaryText]}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 16, gap: 8 },
  title: { color: 'white', fontSize: 20 },
  note: { color: '#ffd479' },
  match: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#333' },
  name: { color: 'white', fontSize: 18 },
  ringing: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 24 },
  ringTitle: { color: 'white', fontSize: 24 },
  row: { flexDirection: 'row', gap: 12 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  buttonText: { color: '#cfc9f2', fontSize: 16 },
  primaryText: { color: 'white' },
});
