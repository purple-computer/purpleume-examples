// The viewer side of a live show with guests, on a phone: watch the host,
// raise a hand, and go on stage with your camera when the host brings you up.
// The host runs the show from the web page of the live-stage example
// (../live-stage), whose server this app uses unchanged.
import { useEffect, useReducer, useRef, useState } from 'react';
import { FlatList, PermissionsAndroid, Platform, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type LocalParticipant, type RemoteParticipant, type RoomEventName } from '@purpleume/react-native';

import { StageServer, type Place } from './src/api';
import { Button } from './src/Button';
import { SERVER } from './src/config';
import { afterDisconnect, afterPoll, stageOrder } from './src/stage';

const server = new StageServer(SERVER);

type Phase = 'idle' | 'connecting' | 'watching' | 'stopped';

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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function describe(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
}

/** The camera and the microphone, asked for when the viewer raises a hand. */
async function allowCameraAndMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
  return Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        <Watch />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Watch() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [place, setPlace] = useState<Place>('audience');
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  // Every connection gets a new number. Work started for an older number
  // stops as soon as it notices.
  const generation = useRef(0);
  const current = useRef<Room | null>(null);
  const placeRef = useRef<Place>('audience');

  function moveTo(p: Place) {
    placeRef.current = p;
    setPlace(p);
  }

  async function hangUp(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    if (r) await r.disconnect();
  }

  async function join(): Promise<void> {
    const gen = ++generation.current;
    setPhase('connecting');
    setNote('');
    try {
      const { place: p, token } = await server.join(name);
      if (gen === generation.current) await connect(gen, token, p);
    } catch (err) {
      if (gen === generation.current) void stopWith(describe(err));
    }
  }

  /** Leaves the room and joins again with a token for where the viewer is now. */
  async function rejoin(why: string): Promise<void> {
    const gen = ++generation.current;
    setNote(why);
    setPhase('connecting');
    await hangUp();
    try {
      const { place: p, token } = await server.token();
      if (gen === generation.current) await connect(gen, token, p);
    } catch (err) {
      if (gen === generation.current) void stopWith(describe(err));
    }
  }

  async function connect(gen: number, token: string, state: Place): Promise<void> {
    // purpleume:excerpt start
    let r: Room;
    try {
      // With getToken, the SDK can fetch a new token when it has to reconnect.
      // The server answers with a token for where the viewer is now.
      r = await Room.connect(token, { getToken: async () => (await server.token()).token });
    } catch (err) {
      if (gen === generation.current) void stopWith(`Could not connect: ${describe(err)}`);
      return;
    }
    if (gen !== generation.current) return void r.disconnect();
    current.current = r;
    setRoom(r);
    moveTo(state);
    for (const event of REFRESH_ON) r.on(event, refresh);
    r.on('trackSubscribed', ({ participant, publication }) => {
      console.log(`[live-stage] subscribed to ${publication.source} of ${participant.identity}`);
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation.current) return;
      const next = afterDisconnect(reason, error?.limit === 'spending_limit' ? 'spending_limit' : error?.reason, placeRef.current);
      if (next.kind === 'stop') return void stopWith(next.note);
      if (next.leaveStageFirst) void server.leaveStage().then(() => rejoin(next.note));
      else void rejoin(next.note);
    });
    setPhase('watching');
    if (state === 'stage') {
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
        setNote('You are on stage.');
      } catch (err) {
        if (gen === generation.current) setNote(`Camera or microphone: ${describe(err)}. Leave the stage and try again.`);
      }
    }
    // purpleume:excerpt end
  }

  async function stopWith(why: string): Promise<void> {
    ++generation.current;
    await hangUp();
    setNote(why);
    setPhase('stopped');
  }

  async function raiseHand(raised: boolean): Promise<void> {
    // Ask now, so the app can publish at once when the host brings the viewer up.
    if (raised && !(await allowCameraAndMicrophone())) return setNote('Allow the camera and the microphone for this app to go on stage.');
    try {
      moveTo(await server.hand(raised));
    } catch (err) {
      setNote(describe(err));
    }
  }

  async function leaveStage(): Promise<void> {
    const gen = ++generation.current;
    await hangUp();
    await server.leaveStage().catch(() => undefined);
    if (gen === generation.current) await rejoin('You left the stage.');
  }

  // While the hand is up or the viewer is on stage, ask where they are every
  // 2 seconds. When the host brings them on stage, join again with a token
  // that can publish.
  const rejoinRef = useRef(rejoin);
  rejoinRef.current = rejoin;
  useEffect(() => {
    if (phase !== 'watching' || place === 'audience') return;
    let stop = false;
    void (async () => {
      while (!stop) {
        await sleep(2000);
        if (stop) return;
        const state = await server.me().catch(() => null);
        if (stop || !state) continue;
        const next = afterPoll(placeRef.current, state);
        if (next.kind === 'rejoin') return void rejoinRef.current(next.note);
        if (next.kind === 'move') moveTo(next.place);
      }
    })();
    return () => {
      stop = true;
    };
  }, [phase, place]);

  // Closing the app leaves the room and turns the camera off.
  useEffect(() => {
    return () => {
      ++generation.current;
      void current.current?.disconnect();
    };
  }, []);

  if (phase === 'idle' || phase === 'stopped') {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>Live stage</Text>
        {!!note && <Text style={styles.note}>{note}</Text>}
        <TextInput
          value={name}
          onChangeText={setName}
          maxLength={40}
          placeholder="Your name, shown if you go on stage"
          placeholderTextColor="#888"
          style={styles.input}
          accessibilityLabel="Your name"
        />
        <Button title="Watch" onPress={() => void join()} primary />
      </View>
    );
  }

  const people = room
    ? stageOrder<{ identity: string; name?: string; publishing: boolean; p: LocalParticipant | RemoteParticipant }>(
        [room.localParticipant, ...room.remoteParticipants.values()].map((p) => ({ identity: p.identity, name: p.name, publishing: p.publications.size > 0, p })),
      )
    : [];
  const paused = people.some(({ p }) => p.getPublication('camera')?.moderation === 'paused');

  return (
    <View style={styles.fill}>
      <View style={styles.stage}>
        {people.length === 0 ? (
          <Text style={styles.empty}>Waiting for the host to go live.</Text>
        ) : (
          <FlatList
            data={people}
            keyExtractor={(x) => x.identity}
            // The host fills the screen; with guests, the stage splits.
            renderItem={({ item }) => <Tile person={item.p} isLocal={item.p === room?.localParticipant} />}
            contentContainerStyle={styles.fill}
            scrollEnabled={people.length > 2}
          />
        )}
      </View>
      <Text style={styles.status} testID="status">
        {phase === 'connecting' && 'Connecting...'}
        {phase === 'watching' && room?.state === 'reconnecting' && 'Reconnecting...'}
        {phase === 'watching' && room?.state !== 'reconnecting' && place === 'raised' && 'Your hand is up. The host can bring you on stage.'}
        {note ? ` ${note}` : ''}
      </Text>
      {paused && <Text style={styles.paused}>Moderation is paused, so video on this stage is not being checked right now.</Text>}
      <View style={styles.buttons}>
        {phase === 'watching' && place === 'audience' && <Button title="Raise hand" onPress={() => void raiseHand(true)} primary />}
        {phase === 'watching' && place === 'raised' && <Button title="Lower hand" onPress={() => void raiseHand(false)} />}
        {phase === 'watching' && place === 'stage' && <Button title="Leave the stage" onPress={() => void leaveStage()} primary />}
        <Button title="Stop watching" onPress={() => void stopWith('')} />
      </View>
    </View>
  );
}

function Tile({ person, isLocal }: { person: LocalParticipant | RemoteParticipant; isLocal: boolean }) {
  const cam = person.getPublication('camera');
  return (
    <View style={styles.tile}>
      <VideoView track={cam?.muted ? undefined : cam?.track} style={styles.fill} zOrder={isLocal ? 1 : 0} />
      <Text style={styles.label}>
        {isLocal ? 'You' : (person.name ?? person.identity)}
        {cam?.moderation === 'flagged' ? (isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation') : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111' },
  fill: { flexGrow: 1 },
  center: { flex: 1, padding: 24, justifyContent: 'center', gap: 12 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  note: { color: '#ffd479' },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, fontSize: 16 },
  stage: { flex: 1, backgroundColor: 'black' },
  empty: { color: '#aaa', textAlign: 'center', marginTop: '50%' },
  tile: { flex: 1, minHeight: 240, borderBottomWidth: 2, borderColor: '#111' },
  label: { position: 'absolute', left: 8, bottom: 6, color: 'white', textShadowColor: 'black', textShadowRadius: 3 },
  status: { color: 'white', paddingHorizontal: 12, paddingTop: 8 },
  paused: { color: '#ffd479', paddingHorizontal: 12 },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
});
