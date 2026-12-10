// Anonymous random voice chat on a phone: tap Talk, be paired with a stranger
// and hear each other, with a random nickname and colour for each call, Next,
// Report, mute and reactions. The call lives in a Zustand store (src/call.ts);
// matching, the voice-only tokens and reports are the random-voice-chat
// example's server (../random-voice-chat), unchanged, so a phone and a browser
// on that server's page are paired with each other.
import { useEffect, useState } from 'react';
import { Alert, AppState, PermissionsAndroid, Platform, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useStore } from 'zustand';
import { Room, type Participant } from '@purpleume/react-native';

import { VoiceServer } from './src/api';
import { createCallStore, REACTION_MS, REACTIONS } from './src/call';

// The random-voice-chat server. `npm run dev` in ../random-voice-chat listens
// on 127.0.0.1:3000: the Android emulator reaches it through
// `adb reverse tcp:3000 tcp:3000`, the iOS Simulator directly. For phones, put
// the https:// address of your deployed random-voice-chat here.
const SERVER = 'http://127.0.0.1:3000';

// purpleume:excerpt start
const call = createCallStore({
  server: new VoiceServer(SERVER),
  // messages: true for the reactions. With getToken, the SDK fetches a new
  // token when it has to reconnect.
  connect: (token, getToken) => Room.connect(token, { getToken, messages: true }),
  allowMicrophone: async () =>
    Platform.OS !== 'android' ||
    (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)) === PermissionsAndroid.RESULTS.GRANTED,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
});
// purpleume:excerpt end

export default function App() {
  const [agreed, setAgreed] = useState(false);
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>{agreed ? <Voice /> : <Rules onAgree={() => setAgreed(true)} />}</SafeAreaView>
    </SafeAreaProvider>
  );
}

// Replace these rules with your own terms of use and age check.
function Rules({ onAgree }: { onAgree: () => void }) {
  return (
    <View style={styles.rules}>
      <Text style={styles.title}>Random voice chat</Text>
      <Text style={styles.text}>You will be paired with a random stranger for a voice call. No camera, no names: each of you gets a random nickname.</Text>
      <Text style={styles.text}>- You must be 18 or older.</Text>
      <Text style={styles.text}>- Be kind. No harassment, threats or hate.</Text>
      <Text style={styles.text}>- Tap Report if someone breaks the rules. People who are reported are removed and cannot be matched for a day.</Text>
      <Text style={styles.text}>The app uses your microphone for the call; it asks for it when you tap Talk.</Text>
      <Button title="I am 18 or older and agree" onPress={onAgree} primary />
    </View>
  );
}

function Voice() {
  const phase = useStore(call, (s) => s.phase);
  const note = useStore(call, (s) => s.note);
  const room = useStore(call, (s) => s.room) as Room | null;
  const me = useStore(call, (s) => s.me);
  const away = useStore(call, (s) => s.away);
  const muted = useStore(call, (s) => s.muted);
  // Read so that the screen redraws after each room event: the room changes in place.
  useStore(call, (s) => s.version);
  const { talk, next, stop, report, toggleMute } = call.getState();

  // iOS keeps the call going in the background (the audio background mode in
  // Info.plist). Android stops giving the microphone to an app in the
  // background unless it runs a foreground service, so there the app leaves
  // the call instead of sending silence.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (Platform.OS === 'android' && state === 'background' && call.getState().room) {
        void call.getState().stop('You left the call when the app went to the background.');
      }
    });
    return () => {
      sub.remove();
      void call.getState().stop();
    };
  }, []);

  const stranger = room ? ([...room.remoteParticipants.values()][0] as Participant | undefined) : undefined;
  const inCall = phase === 'connecting' || phase === 'talking';

  function confirmReport(): void {
    Alert.alert('Report this stranger?', 'They are removed from the call and cannot be matched for a day.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report', style: 'destructive', onPress: () => void report() },
    ]);
  }

  return (
    <View style={styles.fill}>
      <Text style={styles.status} testID="status">
        {phase === 'idle' && 'Tap Talk to be matched with a stranger.'}
        {phase === 'searching' && 'Looking for someone...'}
        {phase === 'connecting' && 'Connecting...'}
        {phase === 'talking' && 'Connected. Say hello.'}
        {phase === 'stopped' && 'Stopped.'}
        {note ? ` ${note}` : ''}
      </Text>
      {room?.state === 'reconnecting' && <Text style={styles.banner}>Your connection dropped. Reconnecting...</Text>}
      {away && <Text style={styles.banner}>The stranger&apos;s connection dropped. Waiting for them to come back...</Text>}

      {room && (
        <View style={styles.people}>
          <Person participant={stranger} fallback="Waiting for the stranger" />
          <Person participant={room.localParticipant} fallback="" label={me ? `${me.nickname} (you)` : 'You'} colour={me?.colour} mutedNow={muted} />
          <Reactions />
        </View>
      )}

      {inCall && (
        <View style={styles.reactions}>
          {REACTIONS.map((r) => (
            <Pressable key={r} onPress={() => void call.getState().react(r)} accessibilityRole="button" accessibilityLabel={`React ${r}`} style={styles.reactButton}>
              <Text style={styles.emoji}>{r}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <View style={styles.buttons}>
        {(phase === 'idle' || phase === 'stopped') && <Button title="Talk" onPress={() => void talk()} primary />}
        {inCall && <Button title={muted ? 'Unmute' : 'Mute'} onPress={() => void toggleMute()} />}
        {inCall && <Button title="Next" onPress={() => void next('You skipped.')} primary />}
        {phase === 'talking' && stranger && <Button title="Report" onPress={confirmReport} />}
        {(phase === 'searching' || inCall) && <Button title="Stop" onPress={() => void stop()} />}
      </View>
    </View>
  );
}

/** A nickname in its colour, and (muted) while the microphone is muted. Received audio plays by itself. */
function Person(props: { participant: Participant | undefined; fallback: string; label?: string; colour?: string; mutedNow?: boolean }) {
  const p = props.participant;
  if (!p) {
    return (
      <View style={[styles.person, styles.empty]}>
        <Text style={styles.muted}>{props.fallback}</Text>
      </View>
    );
  }
  const colour = props.colour ?? colourOf(p.metadata);
  const muted = props.mutedNow ?? p.getPublication('microphone')?.muted ?? false;
  const hearing = !p.isLocal && !!p.getPublication('microphone')?.track;
  return (
    <View style={[styles.person, { borderColor: colour }]} testID={p.isLocal ? 'me' : 'stranger'}>
      <View style={[styles.dot, { backgroundColor: colour }]} />
      <Text style={styles.name}>
        {props.label ?? p.name}
        {muted ? ' (muted)' : ''}
      </Text>
      {!p.isLocal && <Text style={styles.muted}>{hearing ? 'You can hear them' : 'Waiting for their microphone'}</Text>}
    </View>
  );
}

/** Reactions of the last few seconds, yours and the stranger's. */
function Reactions() {
  const reactions = useStore(call, (s) => s.reactions);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const shown = reactions.filter((r) => now - r.at < REACTION_MS);
  return (
    <View style={styles.floating} pointerEvents="none">
      {shown.map((r) => (
        <Text key={r.id} style={[styles.emoji, r.mine ? styles.mine : styles.theirs]}>
          {r.emoji}
        </Text>
      ))}
    </View>
  );
}

/** The stranger's colour travels in the token's metadata. */
function colourOf(metadata: string | undefined): string {
  try {
    const colour = (JSON.parse(metadata ?? '{}') as { colour?: unknown }).colour;
    return typeof colour === 'string' && /^#[0-9a-f]{6}$/i.test(colour) ? colour : '#888888';
  } catch {
    return '#888888';
  }
}

function Button(props: { title: string; onPress: () => void; primary?: boolean }) {
  return (
    <Pressable onPress={props.onPress} accessibilityRole="button" style={[styles.button, props.primary && styles.primary]}>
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
  status: { color: 'white', fontSize: 16, padding: 16 },
  banner: { backgroundColor: '#7a5b00', color: 'white', padding: 8, textAlign: 'center' },
  people: { flex: 1, justifyContent: 'center', gap: 16, padding: 16 },
  person: { borderWidth: 3, borderRadius: 16, padding: 18, alignItems: 'center', gap: 8 },
  empty: { borderColor: '#333', borderStyle: 'dashed' },
  dot: { width: 28, height: 28, borderRadius: 14 },
  name: { color: 'white', fontSize: 20 },
  muted: { color: '#999' },
  floating: { position: 'absolute', right: 16, bottom: 16, alignItems: 'flex-end' },
  reactions: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: 6 },
  reactButton: { padding: 8, borderRadius: 20, backgroundColor: '#222' },
  emoji: { fontSize: 26 },
  mine: { opacity: 0.6 },
  theirs: { fontSize: 34 },
  buttons: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 8, padding: 12 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  buttonText: { color: '#cfc9f2', fontSize: 16 },
  primaryText: { color: 'white' },
});
