// A watch party on a phone: the host starts a party with the URL of a video
// file and sends the invite; friends open it (the app's own link, or the web
// page's link pasted in the app), and everyone watches the same video in
// step, with camera bubbles, reactions and push to talk. Each phone plays the
// video itself with react-native-video; purpleUMe carries the cameras and the
// microphones, and room messages carry the playback state. The invites and
// the tokens are the watch-party example's server (../watch-party),
// unchanged, and the messages are those of its web page, so phones and
// browsers are in the same party.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Linking,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Video, { type VideoRef } from 'react-native-video';
import { Room, VideoView, type Participant, type RoomEventName } from '@purpleume/react-native';

import {
  accept,
  correction,
  decode,
  encode,
  expectedPosition,
  micMuted,
  PLAYBACK_TOPIC,
  REACTION_TOPIC,
  REACTIONS,
  START,
  type Anchored,
  type PlaybackMessage,
  type PlaybackState,
} from './src/playback';
import { inviteFrom, inviteLinks, PartyServer, type Session } from './src/session';
import { clock, describeError, describeLeft } from './src/words';

// The watch-party server. `npm run dev` in ../watch-party listens on
// 127.0.0.1:3000: the Android emulator reaches it through
// `adb reverse tcp:3000 tcp:3000`, the iOS Simulator directly. For phones, put
// the https:// address of your deployed watch-party here.
const SERVER = 'http://127.0.0.1:3000';

const server = new PartyServer(SERVER);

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
  'reconnecting',
  'reconnected',
];

type Floating = { id: number; emoji: string };

/** Android asks at run time; iOS asks the first time the camera starts. */
async function allowCameraAndMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.CAMERA,
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  ]);
  return Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [note, setNote] = useState('');
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        {session ? (
          <Party
            session={session}
            onLeft={(why) => {
              setNote(why);
              setSession(null);
            }}
          />
        ) : (
          <Home note={note} onJoined={setSession} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** Join with an invite and a name; or, with the host passcode, start a party. */
function Home({ note, onJoined }: { note: string; onJoined: (s: Session) => void }) {
  const [invite, setInvite] = useState('');
  const [name, setName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [video, setVideo] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  // The invite from a link that opened the app: purpleume-watchparty://join#invite=...
  useEffect(() => {
    const take = (url: string | null | undefined) => {
      const found = url ? inviteFrom(url) : null;
      if (found) setInvite(found);
    };
    void Linking.getInitialURL().then(take);
    const sub = Linking.addEventListener('url', ({ url }) => take(url));
    return () => sub.remove();
  }, []);

  async function start(): Promise<void> {
    setBusy(true);
    setProblem('');
    try {
      const fresh = await server.startParty(passcode, video.trim());
      setMade(fresh);
      setInvite(fresh);
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function join(): Promise<void> {
    const found = inviteFrom(invite);
    if (!found) return setProblem('Paste the invite link.');
    setBusy(true);
    setProblem('');
    try {
      onJoined(await server.join(found, name.trim()));
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const links = made ? inviteLinks(SERVER, made) : null;
  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.home} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Watch party</Text>
        {!!note && <Text style={styles.note}>{note}</Text>}

        <Text style={styles.label}>Invite link</Text>
        <TextInput value={invite} onChangeText={setInvite} autoCapitalize="none" autoCorrect={false} style={styles.input} accessibilityLabel="Invite link" />
        <Text style={styles.label}>Your name</Text>
        <TextInput value={name} onChangeText={setName} maxLength={40} style={styles.input} accessibilityLabel="Your name" />
        <Button title="Join the party" onPress={() => void join()} disabled={busy || !invite.trim() || !name.trim()} primary />
        {!!problem && <Text style={styles.problem}>{problem}</Text>}

        <Text style={styles.section}>Start a party</Text>
        <Text style={styles.label}>Host passcode</Text>
        <TextInput value={passcode} onChangeText={setPasscode} secureTextEntry style={styles.input} accessibilityLabel="Host passcode" />
        <Text style={styles.label}>Video URL (an MP4 file over https)</Text>
        <TextInput value={video} onChangeText={setVideo} autoCapitalize="none" autoCorrect={false} keyboardType="url" style={styles.input} accessibilityLabel="Video URL" />
        <Button title="Start a party" onPress={() => void start()} disabled={busy || !passcode || !video.trim()} />
        {links && (
          <View style={styles.links}>
            <Text style={styles.text}>The invite is in the field above. Send it to your friends:</Text>
            <Text style={styles.small} selectable>
              App: {links.app}
            </Text>
            <Text style={styles.small} selectable>
              Browser: {links.web}
            </Text>
            <Button title="Share the invite" onPress={() => void Share.share({ message: `Join my watch party: ${links.app}\nIn a browser: ${links.web}` })} />
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Party({ session, onLeft }: { session: Session; onLeft: (why: string) => void }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [note, setNote] = useState('Joining the party...');
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [barWidth, setBarWidth] = useState(1);
  const [floating, setFloating] = useState<Floating[]>([]);
  const [muteWhilePlaying, setMuteWhilePlaying] = useState(false);
  const [holdingTalk, setHoldingTalk] = useState(false);
  const [mutedByChoice, setMutedByChoice] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  const player = useRef<VideoRef>(null);
  const anchored = useRef<Anchored>({ state: START, at: Date.now() });
  const here = useRef(0); // where this player is, from onProgress
  const loaded = useRef(false);
  // In step with the party: a state arrived, or nobody answered the hello.
  const inStep = useRef(false);
  const floatId = useRef(0);
  const left = useRef(onLeft);
  left.current = onLeft;

  /** Puts the local player where the party is. */
  const apply = useCallback((next: PlaybackState) => {
    anchored.current = { state: next, at: Date.now() };
    setPlaying(next.playing);
    if (loaded.current && Math.abs(here.current - next.position) > 0.25) {
      player.current?.seek(next.position);
      here.current = next.position;
      setPosition(next.position);
    }
  }, []);

  /** The state now, with the position moved on while playing. */
  const current = useCallback((): PlaybackState => {
    const a = anchored.current;
    return { playing: a.state.playing, position: expectedPosition(a, Date.now(), duration || Infinity) };
  }, [duration]);

  useEffect(() => {
    let r: Room | undefined;
    let gone = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let alone: ReturnType<typeof setTimeout> | undefined;
    const tokens = server.tokenSource(session);
    (async () => {
      const allowed = await allowCameraAndMicrophone();
      try {
        // messages: true for the playback and the reactions; adaptiveStream:
        // the small bubbles receive a small layer and leave the bandwidth to
        // the film.
        r = await Room.connect(await tokens(), { getToken: tokens, messages: true, adaptiveStream: true });
      } catch (err) {
        if (!gone) left.current(describeError(err));
        return;
      }
      if (gone) return void r.disconnect();
      const room = r;
      for (const event of REFRESH_ON) room.on(event, refresh);
      room.on('disconnected', ({ reason, error }) => {
        if (!gone) left.current(describeLeft(reason, error?.reason));
      });

      // purpleume:excerpt start
      const send = (message: PlaybackMessage, to?: string) =>
        room.sendMessage(encode(message), { topic: PLAYBACK_TOPIC, to }).catch(() => undefined);
      // Playback commands of the others, late joiners asking where the party
      // is, and reactions.
      room.on('message', (ev) => {
        if (ev.topic === REACTION_TOPIC && ev.from && (REACTIONS as readonly string[]).includes(ev.payload)) {
          setFloating((list) => [...list.slice(-7), { id: ++floatId.current, emoji: ev.payload }]);
          return;
        }
        if (ev.topic !== PLAYBACK_TOPIC) return;
        const message = decode(ev.payload);
        if (message?.t === 'state' && accept(message, inStep.current)) {
          apply(message);
          inStep.current = true;
        } else if (message?.t === 'hello' && ev.from && inStep.current) {
          // Everyone in step answers, to the one who asked only.
          const a = anchored.current;
          void send({ t: 'state', playing: a.state.playing, position: expectedPosition(a, Date.now()), reply: true }, ev.from.identity);
        }
      });
      // When messages open (and again after a reconnect), ask where the
      // party is. Nobody answers in an empty room: after two seconds the party
      // is ours, paused at 0.
      const askWhere = () => {
        inStep.current = false;
        const ask = (tries: number) =>
          room.sendMessage(encode({ t: 'hello' }), { topic: PLAYBACK_TOPIC }).catch(() => {
            if (tries < 3) retry = setTimeout(() => void ask(tries + 1), 1000);
          });
        void ask(1);
        clearTimeout(alone);
        alone = setTimeout(() => (inStep.current = true), 2000);
      };
      room.on('messagesState', ({ state }) => state === 'open' && askWhere());
      if (room.messagesState === 'open') askWhere();
      // purpleume:excerpt end

      setRoom(room);
      setNote(allowed ? '' : 'Allow the camera and the microphone in the system settings. You can still watch and hear the others.');
      if (!allowed) return;
      try {
        // Small bubbles: capture a small picture, which also keeps the upload low.
        await room.localParticipant.publishCamera({ width: 640, height: 360 });
        await room.localParticipant.publishMicrophone();
      } catch (err) {
        setNote(describeError(err));
      }
      refresh();
    })();
    return () => {
      gone = true;
      clearTimeout(retry);
      clearTimeout(alone);
      void r?.disconnect();
    };
  }, [session, apply]);

  /** Someone here pressed play, pause or seek: apply it and tell everyone. */
  function command(next: PlaybackState): void {
    apply(next);
    inStep.current = true;
    room?.sendMessage(encode({ t: 'state', ...next }), { topic: PLAYBACK_TOPIC }).catch(() => undefined);
  }

  // Every two seconds, bring this player back into line if it drifted.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!loaded.current) return;
      const seek = correction(here.current, anchored.current, Date.now(), duration || Infinity);
      if (seek !== null) {
        player.current?.seek(seek);
        here.current = seek;
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [duration]);

  // The microphone: each person chooses to mute it while the film plays, and
  // can hold Talk to speak anyway.
  const wantMuted = micMuted(playing, muteWhilePlaying, holdingTalk, mutedByChoice);
  const mic = room?.localParticipant.getPublication('microphone');
  useEffect(() => {
    if (!room || !mic || mic.muted === wantMuted) return;
    // A mute from the server cannot be lifted here: setMuted(false) rejects.
    room.localParticipant.setMuted(mic, wantMuted).then(refresh, () => undefined);
  }, [room, mic, mic?.muted, wantMuted]);

  // Reactions float for a few seconds.
  useEffect(() => {
    if (floating.length === 0) return;
    const timer = setTimeout(() => setFloating((list) => list.slice(1)), 3000);
    return () => clearTimeout(timer);
  }, [floating]);

  async function react(emoji: string): Promise<void> {
    try {
      await room?.sendMessage(emoji, { topic: REACTION_TOPIC });
      // Your own messages do not come back to you.
      setFloating((list) => [...list.slice(-7), { id: ++floatId.current, emoji }]);
    } catch (err) {
      setNote(`Not sent: ${describeError(err)}`);
    }
  }

  const people: Participant[] = room ? [room.localParticipant, ...room.remoteParticipants.values()] : [];

  return (
    <View style={styles.fill}>
      <View style={styles.film}>
        <Video
          ref={player}
          source={{ uri: session.video }}
          paused={!playing}
          resizeMode="contain"
          style={styles.fill}
          onLoad={({ duration: d }) => {
            loaded.current = true;
            setDuration(d);
            // A late joiner may have the state before the video.
            const now = current();
            player.current?.seek(now.position);
            here.current = now.position;
          }}
          onProgress={({ currentTime }) => {
            here.current = currentTime;
            setPosition(currentTime);
          }}
          onEnd={() => command({ playing: false, position: duration })}
          onError={() => setNote('The video does not play here. Check that its URL opens on this phone.')}
        />
        <View style={styles.floating} pointerEvents="none">
          {floating.map((f) => (
            <Text key={f.id} style={styles.float}>
              {f.emoji}
            </Text>
          ))}
        </View>
      </View>

      {/* Scrolls on short screens, such as a phone on its side. */}
      <ScrollView style={styles.fill}>
        <View style={styles.controls}>
          <Button title={playing ? 'Pause' : 'Play'} onPress={() => command({ playing: !playing, position: here.current })} primary />
          <Button title="-10s" onPress={() => command({ playing, position: Math.max(0, here.current - 10) })} />
          <Button title="+10s" onPress={() => command({ playing, position: Math.min(duration || Infinity, here.current + 10) })} />
          <Text style={styles.text} testID="time">
            {clock(position)} / {clock(duration)}
          </Text>
        </View>
        {/* Tap the bar to move everyone there: one seek, sent once. */}
        <Pressable
          style={styles.bar}
          onLayout={(e) => setBarWidth(Math.max(1, e.nativeEvent.layout.width))}
          onPress={(e) => duration && command({ playing, position: (e.nativeEvent.locationX / barWidth) * duration })}
          accessibilityLabel="Position"
        >
          <View style={[styles.barFill, { width: `${duration ? Math.min(100, (position / duration) * 100) : 0}%` }]} />
        </Pressable>

        <View style={styles.controls}>
          {REACTIONS.map((r) => (
            <Pressable key={r} onPress={() => void react(r)} disabled={room?.messagesState !== 'open'} accessibilityRole="button" style={styles.react}>
              <Text style={styles.emoji}>{r}</Text>
            </Pressable>
          ))}
        </View>

        <FlatList
          horizontal
          data={people}
          keyExtractor={(p) => p.identity}
          style={styles.bubbles}
          renderItem={({ item }) => <Bubble person={item} />}
        />

        <View style={styles.controls}>
          <Text style={styles.text}>Mute me while it plays</Text>
          <Switch value={muteWhilePlaying} onValueChange={setMuteWhilePlaying} accessibilityLabel="Mute my microphone while the film plays" />
          {muteWhilePlaying && playing && (
            <Pressable
              onPressIn={() => setHoldingTalk(true)}
              onPressOut={() => setHoldingTalk(false)}
              style={[styles.button, holdingTalk && styles.primary]}
              accessibilityRole="button"
            >
              <Text style={styles.buttonText}>Hold to talk</Text>
            </Pressable>
          )}
        </View>
        {mic?.mutedByServer && <Text style={styles.note}>Your microphone was muted by the host.</Text>}
        {room?.state === 'reconnecting' && <Text style={styles.note}>Reconnecting...</Text>}
        {!!note && <Text style={styles.note}>{note}</Text>}
        <View style={styles.controls}>
          <Button title={mutedByChoice ? 'Unmute' : 'Mute'} onPress={() => setMutedByChoice(!mutedByChoice)} disabled={!mic} />
          <Text style={styles.text}>{people.length} watching</Text>
          <Button title="Leave" onPress={() => void room?.disconnect()} />
        </View>
      </ScrollView>
    </View>
  );
}

/** A round camera bubble with the name. */
function Bubble({ person }: { person: Participant }) {
  const cam = person.getPublication('camera');
  const muted = person.getPublication('microphone')?.muted;
  return (
    <View style={styles.bubble} testID={person.isLocal ? 'bubble-me' : 'bubble-friend'}>
      <View style={styles.circle}>
        {cam?.track && !cam.muted ? (
          <VideoView track={cam.track} objectFit="cover" style={styles.bubbleVideo} />
        ) : (
          <Text style={styles.initial}>{(person.name ?? '?').slice(0, 1).toUpperCase()}</Text>
        )}
      </View>
      <Text style={styles.bubbleName} numberOfLines={1}>
        {person.isLocal ? 'You' : (person.name ?? person.identity)}
        {muted ? ' (muted)' : ''}
      </Text>
    </View>
  );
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
  home: { padding: 24, gap: 10 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  section: { color: 'white', fontSize: 18, marginTop: 24 },
  label: { color: '#bbb', marginTop: 8 },
  text: { color: '#eee' },
  small: { color: '#aaa', fontSize: 12 },
  note: { color: '#ffd479', paddingHorizontal: 12, paddingVertical: 4 },
  problem: { color: '#ff8a80' },
  links: { gap: 8, marginTop: 8 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  // maxHeight: on a tablet or an unfolded phone, a 16:9 film at full width
  // would push the bubbles and the controls off the screen.
  film: { width: '100%', aspectRatio: 16 / 9, maxHeight: '38%', alignSelf: 'center', backgroundColor: 'black' },
  floating: { position: 'absolute', right: 12, bottom: 8, alignItems: 'flex-end' },
  float: { fontSize: 30 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 8, paddingHorizontal: 8, paddingVertical: 6 },
  bar: { height: 18, marginHorizontal: 12, backgroundColor: '#333', borderRadius: 9, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: '#8f86d6' },
  react: { padding: 6, borderRadius: 18, backgroundColor: '#222' },
  emoji: { fontSize: 22 },
  bubbles: { flexGrow: 0, minHeight: 112, paddingHorizontal: 8 },
  bubble: { width: 88, alignItems: 'center', marginRight: 8 },
  // A sized view: in the centred circle, flex: 1 would give the video no width.
  bubbleVideo: { width: 80, height: 80 },
  circle: { width: 80, height: 80, borderRadius: 40, overflow: 'hidden', backgroundColor: '#333', alignItems: 'center', justifyContent: 'center' },
  initial: { color: '#ccc', fontSize: 28 },
  bubbleName: { color: '#ddd', fontSize: 12, marginTop: 4 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#cfc9f2', fontSize: 15 },
  primaryText: { color: 'white' },
});
