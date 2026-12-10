// The call page: Talk, looking for someone, then a voice call with a stranger
// under random nicknames, Mute, Next, Report and Stop. Matching, tokens and
// reports are the random-voice-chat example's server (../random-voice-chat),
// unchanged; a browser on that server's page and this app are paired with
// each other.
import { useEffect, useReducer, useRef, useState } from 'react';
import { Alert, AppState, PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, type LocalParticipant, type RemoteParticipant, type RoomEventName } from '@purpleume/react-native';

import { colourOf, VoiceServer, type Me } from '../src/api';
import { SERVER_URL } from '../src/config';
import { afterDisconnect, afterPeerLeft } from '../src/words';

const server = new VoiceServer(SERVER_URL);

type Phase = 'idle' | 'searching' | 'connecting' | 'talking' | 'stopped';

// The room object changes in place. These are the events after which the
// screen has something new to show.
const REFRESH_ON: RoomEventName[] = ['participantJoined', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected'];

/** How long to wait for the stranger to join the room before moving on. */
const PEER_TIMEOUT_MS = 15_000;
/** How long the stranger may stay away (their network dropped) before we move on. */
const RETURN_TIMEOUT_MS = 20_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function describe(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
}

/** The microphone: Android asks at run time, iOS the first time it starts, with the text from app.json. */
async function allowMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  return (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)) === PermissionsAndroid.RESULTS.GRANTED;
}

export default function TalkPage() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [note, setNote] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [away, setAway] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  // Every search, call and stop gets a new number. Work started for an older
  // number stops as soon as it notices.
  const generation = useRef(0);
  const current = useRef<Room | null>(null);

  async function hangUp(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    setAway(false);
    // disconnect() tells the server at once, so the stranger hears us leave.
    if (r) await r.disconnect();
    await server.leave().catch(() => undefined);
  }

  async function talk(): Promise<void> {
    const gen = ++generation.current;
    if (!(await allowMicrophone())) return stopWith('Allow the microphone for this app in the system settings, then tap Talk again.');
    await search(gen, '');
  }

  async function search(gen: number, why: string): Promise<void> {
    setNote(why);
    setPhase('searching');
    while (gen === generation.current) {
      let answer;
      try {
        answer = await server.match();
      } catch (err) {
        if (gen === generation.current) void stopWith(`The server: ${describe(err)}`);
        return;
      }
      if (gen !== generation.current) return;
      if (answer.status === 'banned') return stopWith('You cannot be matched right now: you were reported.');
      if (answer.status === 'matched') return connect(gen, answer.token, answer.me);
      await sleep(answer.status === 'slow' ? 5000 : 1000);
    }
  }

  async function connect(gen: number, token: string, mine: Me): Promise<void> {
    setPhase('connecting');
    setMe(mine);
    let r: Room;
    try {
      // With getToken, the SDK can fetch a new token when it has to reconnect.
      r = await Room.connect(token, { getToken: () => server.token() });
    } catch (err) {
      if (gen !== generation.current) return;
      return next(`Could not connect: ${describe(err)}`);
    }
    if (gen !== generation.current) {
      await r.disconnect();
      return;
    }
    current.current = r;
    setRoom(r);

    // purpleume:excerpt start
    for (const event of REFRESH_ON) r.on(event, refresh);
    r.on('participantJoined', () => {
      setAway(false);
      setPhase('talking');
    });
    r.on('participantLeft', ({ reason }) => {
      if (gen !== generation.current) return;
      const after = afterPeerLeft(reason);
      if (!after.wait) return void next(after.note);
      setAway(true);
      void sleep(RETURN_TIMEOUT_MS).then(() => {
        if (gen === generation.current && r.remoteParticipants.size === 0) void next('The stranger did not come back.');
      });
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation.current) return;
      const after = afterDisconnect(reason, error?.reason);
      if (after.stop) void stopWith(after.note);
      else void next(after.note);
    });

    setPhase(r.remoteParticipants.size > 0 ? 'talking' : 'connecting');
    try {
      // The microphone only: the token allows nothing else, and the room is
      // an audio room, so publishCamera() would be refused.
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen !== generation.current) return;
      return stopWith(`Microphone: ${describe(err)}`);
    }
    // purpleume:excerpt end
    refresh();

    // The stranger may have closed the app just after the match.
    await sleep(PEER_TIMEOUT_MS);
    if (gen === generation.current && r.remoteParticipants.size === 0) void next('The stranger did not connect.');
  }

  async function next(why: string): Promise<void> {
    const gen = ++generation.current;
    await hangUp();
    if (gen === generation.current) void search(gen, why);
  }

  async function stopWith(why: string): Promise<void> {
    ++generation.current;
    await hangUp();
    setNote(why);
    setPhase('stopped');
  }

  function report(): void {
    Alert.alert('Report this stranger?', 'They are removed from the call and cannot be matched for a day.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Report',
        style: 'destructive',
        onPress: async () => {
          const ok = await server.report().catch(() => false);
          await next(ok ? 'Thank you. The stranger you reported was removed.' : 'The report did not go through.');
        },
      },
    ]);
  }

  async function toggleMute(): Promise<void> {
    const r = current.current;
    const mic = r?.localParticipant.getPublication('microphone');
    if (r && mic) await r.localParticipant.setMuted('microphone', !mic.mutedByPublisher).catch((err) => setNote(describe(err)));
    refresh();
  }

  // iOS keeps the call going in the background (UIBackgroundModes audio in
  // app.json). Android takes the microphone away from an app in the
  // background unless it runs a foreground service, so the app leaves the
  // call there instead of sending silence.
  const stopRef = useRef(stopWith);
  stopRef.current = stopWith;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (Platform.OS === 'android' && state === 'background' && current.current) void stopRef.current('You left the call when the app went to the background.');
    });
    return () => {
      sub.remove();
      ++generation.current;
      void current.current?.disconnect();
    };
  }, []);

  const stranger = room ? [...room.remoteParticipants.values()][0] : undefined;
  const inCall = phase === 'connecting' || phase === 'talking';
  const muted = room?.localParticipant.getPublication('microphone')?.mutedByPublisher ?? false;

  return (
    <SafeAreaView style={styles.page}>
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
          <Person participant={room.localParticipant} fallback="" label={me ? `${me.nickname} (you)` : 'You'} colour={me?.colour} />
        </View>
      )}

      <View style={styles.buttons}>
        {(phase === 'idle' || phase === 'stopped') && <Button title="Talk" onPress={() => void talk()} primary />}
        {inCall && <Button title={muted ? 'Unmute' : 'Mute'} onPress={() => void toggleMute()} />}
        {inCall && <Button title="Next" onPress={() => void next('You skipped.')} primary />}
        {phase === 'talking' && stranger && <Button title="Report" onPress={report} />}
        {(phase === 'searching' || inCall) && <Button title="Stop" onPress={() => void stopWith('')} />}
      </View>
    </SafeAreaView>
  );
}

/** A nickname in its colour. Received audio plays by itself: there is nothing to attach. */
function Person({ participant, fallback, label, colour }: { participant: LocalParticipant | RemoteParticipant | undefined; fallback: string; label?: string; colour?: string }) {
  if (!participant) return <Text style={styles.empty}>{fallback}</Text>;
  const microphone = participant.getPublication('microphone');
  const hearing = !participant.isLocal && !!microphone?.track && !microphone.muted;
  const tint = colour ?? colourOf(participant.metadata) ?? '#888888';
  return (
    <View style={[styles.person, { borderColor: tint }]} accessibilityLabel={participant.isLocal ? 'You' : hearing ? "The stranger's voice" : 'No voice from the stranger'}>
      <View style={[styles.dot, { backgroundColor: tint }]} />
      <Text style={styles.name}>
        {label ?? participant.name}
        {microphone?.muted ? ' (muted)' : ''}
      </Text>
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
  page: { flex: 1, padding: 16, gap: 12 },
  status: { color: 'white', fontSize: 16 },
  banner: { color: '#ffd479' },
  people: { flex: 1, justifyContent: 'center', gap: 16 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 2, borderRadius: 16, padding: 20 },
  empty: { color: '#888', textAlign: 'center', padding: 20 },
  dot: { width: 20, height: 20, borderRadius: 10 },
  name: { color: 'white', fontSize: 20 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, paddingBottom: 8 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  buttonText: { color: '#cfc9f2', fontSize: 16 },
  primaryText: { color: 'white' },
});
