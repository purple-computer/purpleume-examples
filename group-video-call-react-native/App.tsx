// A group meeting on a phone: create a meeting with the host passcode or
// paste a meeting link, enter a name and join a grid that changes its columns
// as people come and go, with pages past nine people. A screen shared from a
// browser takes the large area; a tap on a tile puts that person large on
// this phone. The meetings, the cookie and the tokens are the group-video-call
// example's server (../group-video-call), unchanged, so a phone and a browser
// on that server's meeting page are in the same meeting.
import { useEffect, useReducer, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ListViewToken,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Room, VideoView, type Participant, type RoomEventName } from '@purpleume/react-native';

import { MeetingServer, meetingIdFrom } from './src/api';
import { columns, pageCount, pageOf, qualityColour, stageFor, toggleSpotlight } from './src/layout';
import { describeError, describeLeft } from './src/words';

// The group-video-call server. `npm run dev` in ../group-video-call listens on
// 127.0.0.1:3000: the Android emulator reaches it through
// `adb reverse tcp:3000 tcp:3000`, the iOS Simulator directly. For phones, put
// the https:// address of your deployed group-video-call here.
const SERVER = 'http://127.0.0.1:3000';

const server = new MeetingServer(SERVER);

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
  'connectionQuality',
  'reconnecting',
  'reconnected',
];

/** The camera and the microphone: Android asks at run time, iOS asks the first time the camera starts. */
async function allowCameraAndMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.CAMERA,
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  ]);
  return Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

type Joined = { meetingId: string; name: string };

export default function App() {
  const [joined, setJoined] = useState<Joined | null>(null);
  const [note, setNote] = useState('');
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        {joined ? (
          <Call
            meetingId={joined.meetingId}
            onLeft={(why) => {
              setNote(why);
              setJoined(null);
            }}
          />
        ) : (
          <Home
            note={note}
            onJoined={(j) => {
              setNote('');
              setJoined(j);
            }}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** The host passcode and New meeting; the meeting id or link and your name, then Join. */
function Home({ note, onJoined }: { note: string; onJoined: (j: Joined) => void }) {
  const [passcode, setPasscode] = useState('');
  const [meeting, setMeeting] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function create(): Promise<void> {
    setBusy(true);
    setProblem('');
    try {
      setMeeting(await server.createMeeting(passcode));
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function join(): Promise<void> {
    const id = meetingIdFrom(meeting);
    if (!id) return setProblem('Paste a meeting link or id.');
    setBusy(true);
    setProblem('');
    try {
      await server.join(id, name);
      onJoined({ meetingId: id, name: name.trim() });
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.home} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Group meeting</Text>
        {!!note && <Text style={styles.note}>{note}</Text>}

        <Text style={styles.label}>Host passcode (to create a meeting)</Text>
        <View style={styles.row}>
          <TextInput value={passcode} onChangeText={setPasscode} secureTextEntry style={[styles.input, styles.fill]} accessibilityLabel="Host passcode" />
          <Button title="New meeting" onPress={() => void create()} disabled={busy || !passcode} />
        </View>

        <Text style={styles.label}>Meeting link or id</Text>
        <TextInput
          value={meeting}
          onChangeText={setMeeting}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          accessibilityLabel="Meeting link or id"
          testID="meeting"
        />
        <Text style={styles.label}>Your name</Text>
        <TextInput value={name} onChangeText={setName} maxLength={40} style={styles.input} accessibilityLabel="Your name" testID="name" />
        <Button title="Join" onPress={() => void join()} disabled={busy || !meeting.trim() || !name.trim()} primary />
        {!!problem && <Text style={styles.problem}>{problem}</Text>}
        <Text style={styles.hint}>
          Send the meeting id to the others. People in a browser open the meeting link of the same server.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Call({ meetingId, onLeft }: { meetingId: string; onLeft: (why: string) => void }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [note, setNote] = useState('Joining...');
  const [page, setPage] = useState(0);
  const [spotlight, setSpotlight] = useState<string | null>(null);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [grid, setGrid] = useState({ width: 0, height: 0 });
  const [visible, setVisible] = useState<Set<string>>(new Set());
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const left = useRef(onLeft);
  left.current = onLeft;
  // The strip shows a few tiles at a time; with adaptiveStream, the hidden ones receive the lowest layer.
  const onViewable = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    setVisible(new Set(viewableItems.map((v) => (v.item as Participant).identity)));
  }).current;

  useEffect(() => {
    let r: Room | undefined;
    let gone = false;
    (async () => {
      const allowed = await allowCameraAndMicrophone();
      try {
        // purpleume:excerpt start
        // With getToken, the SDK fetches a fresh token from the server when it
        // has to reconnect. adaptiveStream: each VideoView's size picks the
        // layer it receives.
        r = await Room.connect(await server.token(meetingId), {
          getToken: () => server.token(meetingId),
          adaptiveStream: true,
        });
        // purpleume:excerpt end
      } catch (err) {
        if (!gone) left.current(describeError(err));
        return;
      }
      if (gone) return void r.disconnect();
      for (const event of REFRESH_ON) r.on(event, refresh);
      r.on('disconnected', ({ reason, error }) => {
        if (!gone) left.current(describeLeft(reason, error?.reason));
      });
      setRoom(r);
      setNote('');
      if (!allowed) return setNote('Allow the camera and the microphone in the system settings. You can still see and hear the others.');
      // The room starts when the first person joins; it needs no API call.
      try {
        await r.localParticipant.publishCamera({ facingMode: 'user' });
      } catch (err) {
        setNote(describeError(err));
      }
      try {
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        setNote(describeError(err));
      }
      refresh();
    })();
    return () => {
      gone = true;
      void r?.disconnect();
    };
  }, [meetingId]);

  if (!room) {
    return (
      <View style={styles.center}>
        <Text style={styles.text}>{note}</Text>
      </View>
    );
  }

  const me = room.localParticipant;
  const people: Participant[] = [me, ...room.remoteParticipants.values()];
  const stage = stageFor(
    people.map((p) => ({ identity: p.identity, sharing: !p.isLocal && !!p.getPublication('screen')?.track })),
    spotlight,
  );
  const stagePerson = stage && people.find((p) => p.identity === stage.identity);
  const mic = me.getPublication('microphone');
  const cam = me.getPublication('camera');

  async function toggle(source: 'microphone' | 'camera'): Promise<void> {
    const pub = room!.localParticipant.getPublication(source);
    if (!pub) return;
    try {
      // The track stays published and sends nothing while muted.
      await room!.localParticipant.setMuted(pub, !pub.muted);
    } catch (err) {
      setNote(describeError(err));
    }
    refresh();
  }

  async function flip(): Promise<void> {
    const next = facing === 'user' ? 'environment' : 'user';
    try {
      // The other camera is a new capture: publish it in place of the old one.
      await room!.localParticipant.unpublish('camera');
      await room!.localParticipant.publishCamera({ facingMode: next });
      setFacing(next);
    } catch (err) {
      setNote(describeError(err));
    }
    refresh();
  }

  return (
    <View style={styles.fill}>
      {room.state === 'reconnecting' && <Text style={styles.banner}>Reconnecting...</Text>}
      {!!note && <Text style={styles.note}>{note}</Text>}

      {stage && stagePerson ? (
        <View style={styles.fill}>
          <Pressable style={styles.stage} onPress={() => stage.kind === 'spotlight' && setSpotlight(null)}>
            <VideoView
              track={stage.kind === 'screen' ? stagePerson.getPublication('screen')?.track : liveCamera(stagePerson)}
              objectFit={stage.kind === 'screen' ? 'contain' : 'cover'}
              style={styles.fill}
            />
            <Text style={styles.caption}>
              {stage.kind === 'screen' ? `${label(stagePerson)} is sharing a screen` : label(stagePerson)}
            </Text>
          </Pressable>
          <FlatList
            horizontal
            data={people}
            keyExtractor={(p) => p.identity}
            onViewableItemsChanged={onViewable}
            renderItem={({ item }) => (
              <Tile person={item} style={styles.stripTile} visible={visible.has(item.identity)} onPress={() => setSpotlight(toggleSpotlight(spotlight, item.identity))} />
            )}
            style={styles.strip}
          />
        </View>
      ) : (
        <Grid
          people={people}
          page={page}
          size={grid}
          onLayout={setGrid}
          onPage={setPage}
          onTap={(identity) => setSpotlight(toggleSpotlight(spotlight, identity))}
        />
      )}

      <View style={styles.buttons}>
        <Button title={mic?.muted ? 'Unmute' : 'Mute'} onPress={() => void toggle('microphone')} disabled={!mic} />
        <Button title={cam?.muted ? 'Camera on' : 'Camera off'} onPress={() => void toggle('camera')} disabled={!cam} />
        <Button title="Flip" onPress={() => void flip()} disabled={!cam} />
        <Button title="Leave" onPress={() => void room.disconnect()} primary />
      </View>
    </View>
  );
}

/** The grid: columns from the number of tiles on the page, nine per page. */
function Grid(props: {
  people: Participant[];
  page: number;
  size: { width: number; height: number };
  onLayout: (size: { width: number; height: number }) => void;
  onPage: (page: number) => void;
  onTap: (identity: string) => void;
}) {
  const { items, page } = pageOf(props.people, props.page);
  const pages = pageCount(props.people.length);
  const cols = columns(items.length);
  const rows = Math.ceil(items.length / cols);
  const tile = { width: props.size.width / cols, height: props.size.height / Math.max(1, rows) };
  return (
    <View style={styles.fill}>
      <View style={styles.fill} onLayout={(e) => props.onLayout({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
        {props.size.width > 0 && (
          <FlatList
            // numColumns cannot change on a mounted FlatList: a new key makes a new one.
            key={`cols-${cols}`}
            numColumns={cols}
            data={items}
            keyExtractor={(p) => p.identity}
            scrollEnabled={false}
            renderItem={({ item }) => <Tile person={item} style={tile} visible onPress={() => props.onTap(item.identity)} />}
          />
        )}
      </View>
      {pages > 1 && (
        <View style={styles.pager}>
          <Button title="<" onPress={() => props.onPage(page - 1)} disabled={page === 0} />
          <Text style={styles.text}>
            Page {page + 1} of {pages}
          </Text>
          <Button title=">" onPress={() => props.onPage(page + 1)} disabled={page === pages - 1} />
        </View>
      )}
    </View>
  );
}

/** A person: their camera, their name, a muted mark and a dot for their connection. */
function Tile({ person, style, visible, onPress }: { person: Participant; style: object; visible: boolean; onPress: () => void }) {
  const track = liveCamera(person);
  return (
    <Pressable style={[styles.tile, style]} onPress={onPress} accessibilityLabel={label(person)} testID={`tile-${person.isLocal ? 'me' : 'remote'}`}>
      {track ? (
        // purpleUMe covers flagged video by itself in VideoView.
        <VideoView track={track} visible={visible} style={styles.fill} />
      ) : (
        <View style={[styles.fill, styles.center]}>
          <Text style={styles.initial}>{(person.name ?? '?').slice(0, 1).toUpperCase()}</Text>
        </View>
      )}
      <View style={styles.tileLabel}>
        <View style={[styles.dot, { backgroundColor: qualityColour(person.connectionQuality) }]} />
        <Text style={styles.tileText} numberOfLines={1}>
          {label(person)}
          {person.getPublication('microphone')?.muted ? ' (muted)' : ''}
        </Text>
      </View>
    </Pressable>
  );
}

function liveCamera(p: Participant) {
  const cam = p.getPublication('camera');
  return cam && !cam.muted ? cam.track : undefined;
}

function label(p: Participant): string {
  const name = p.name ?? p.identity;
  return p.isLocal ? `${name} (you)` : name;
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
  home: { padding: 24, gap: 10 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  label: { color: '#bbb', marginTop: 8 },
  text: { color: '#ddd' },
  hint: { color: '#888', marginTop: 12 },
  note: { color: '#ffd479', padding: 8 },
  problem: { color: '#ff8a80' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  banner: { backgroundColor: '#7a5b00', color: 'white', padding: 6, textAlign: 'center' },
  stage: { flex: 1, backgroundColor: 'black' },
  caption: { position: 'absolute', left: 8, bottom: 8, color: 'white', backgroundColor: '#0008', paddingHorizontal: 6 },
  strip: { flexGrow: 0, height: 110 },
  stripTile: { width: 120, height: 110 },
  tile: { backgroundColor: '#222', borderWidth: 1, borderColor: '#111', overflow: 'hidden' },
  initial: { color: '#aaa', fontSize: 32 },
  tileLabel: { position: 'absolute', left: 6, right: 6, bottom: 6, flexDirection: 'row', alignItems: 'center', gap: 6 },
  tileText: { color: 'white', backgroundColor: '#0008', paddingHorizontal: 4, flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 6 },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#cfc9f2', fontSize: 15 },
  primaryText: { color: 'white' },
});
