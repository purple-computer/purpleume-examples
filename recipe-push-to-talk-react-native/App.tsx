// Push-to-talk in React Native: an audio-only channel where everyone starts
// muted and talks while holding a large button. The microphone is published
// once and only muted and unmuted. A short vibration says when it opens and
// closes, and leaving the foreground lets go of it.
import { useEffect, useReducer, useRef, useState } from 'react';
import { AppState, FlatList, PermissionsAndroid, Platform, Pressable, StatusBar, StyleSheet, Text, Vibration, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, type RoomEventName } from '@purpleume/react-native';

import { JoinForm, type JoinDetails } from './src/JoinForm';
import { createPushToTalk, isTalking, talkingLine, type PushToTalk } from './src/ptt';
import { TOKEN_SERVER, TokenClient } from './src/token';


const describe = (err: unknown) =>
  err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);

// trackMuted fires on mute and unmute for every microphone, yours included.
const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackMuted'];

export default function App() {
  const [room, setRoom] = useState<Room>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const roomRef = useRef<Room>(undefined);

  useEffect(() => () => void roomRef.current?.disconnect(), []);

  const join = async (d: JoinDetails) => {
    setBusy(true);
    setStatus('Connecting...');
    const tokens = new TokenClient(TOKEN_SERVER, d.passcode, d.room, d.name);
    try {
      if (Platform.OS === 'android') {
        const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
        if (answer !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Allow the microphone to talk in the channel.');
      }
      const joined = await Room.connect(await tokens.fetch(), { getToken: tokens.fetch });
      roomRef.current = joined;
      joined.on('disconnected', ({ reason }) => {
        roomRef.current = undefined;
        setRoom(undefined);
        setStatus(`Left the channel: ${reason}`);
      });
      // purpleume:excerpt start
      // Published once and muted at once: the channel starts silent. Talking
      // only unmutes the same track, so nothing is negotiated again.
      await joined.localParticipant.publishMicrophone();
      await joined.localParticipant.setMuted('microphone', true);
      // purpleume:excerpt end
      setRoom(joined);
      setStatus('');
    } catch (err) {
      setStatus(describe(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={styles.fill}>
        {room ? (
          <Channel room={room} />
        ) : (
          <JoinForm title="Push to talk" defaultRoom="ptt-demo" busy={busy} status={status} onJoin={(d) => void join(d)} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Channel({ room }: { room: Room }) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [error, setError] = useState('');

  // purpleume:excerpt start
  const ptt = useRef<PushToTalk>(undefined);
  ptt.current ??= createPushToTalk(
    async (open) => {
      // A short buzz on open, a shorter one on close: felt without looking.
      Vibration.vibrate(open ? 40 : 15);
      await room.localParticipant.setMuted('microphone', !open);
    },
    (err) =>
      setError(
        err instanceof PurpleumeError && err.code === 'forbidden'
          ? 'The host muted your microphone. Only the server can unmute it.'
          : describe(err),
      ),
  );

  useEffect(() => {
    for (const name of REFRESH_ON) room.on(name, refresh);
    // Leaving the foreground (home button, an incoming call, the lock
    // screen) lets go of the button and the lock: a press-out may never come.
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') ptt.current?.away();
    });
    return () => {
      for (const name of REFRESH_ON) room.off(name, refresh);
      sub.remove();
    };
  }, [room]);
  // purpleume:excerpt end

  const me = room.localParticipant;
  const people = [
    { identity: me.identity, name: 'You', talking: isTalking(me.getPublication('microphone')) },
    ...[...room.remoteParticipants.values()].map((p) => ({
      identity: p.identity,
      name: p.name ?? p.identity,
      talking: isTalking(p.getPublication('microphone')),
    })),
  ];
  const open = isTalking(me.getPublication('microphone'));
  const locked = ptt.current.locked;

  return (
    <View style={styles.fill}>
      <Text style={styles.heading}>
        {room.name} · {people.length} in the channel
      </Text>
      <FlatList
        style={styles.fill}
        data={people}
        keyExtractor={(p) => p.identity}
        renderItem={({ item }) => (
          <View style={[styles.person, item.talking && styles.talking]}>
            <Text style={styles.personName}>{item.name}</Text>
            {item.talking && <Text style={styles.badge}>Talking</Text>}
          </View>
        )}
      />
      <Text style={styles.line}>{talkingLine(people.filter((p) => p.talking && p.identity !== me.identity).map((p) => p.name))}</Text>
      {error !== '' && <Text style={styles.line}>{error}</Text>}
      {/* purpleume:excerpt start */}
      {/* Press in opens, press out closes. Sliding the finger off the button
          is a press-out too, so the microphone never stays open by accident. */}
      <Pressable
        style={({ pressed }) => [styles.talk, (pressed || open) && styles.talkOpen]}
        onPressIn={() => ptt.current?.press('button')}
        onPressOut={() => ptt.current?.release('button')}
        accessibilityRole="button"
        accessibilityLabel="Hold to talk"
      >
        <Text style={styles.talkText}>{open ? 'Talking' : 'Hold to talk'}</Text>
      </Pressable>
      {/* purpleume:excerpt end */}
      <View style={styles.buttons}>
        <Pressable
          style={[styles.small, locked && styles.smallOn]}
          onPress={() => {
            ptt.current?.toggleLock();
            refresh();
          }}
        >
          <Text style={[styles.smallText, locked && styles.smallTextOn]}>{locked ? 'Unlock' : 'Lock open'}</Text>
        </Pressable>
        <Pressable style={styles.small} onPress={() => void room.disconnect()}>
          <Text style={styles.smallText}>Leave</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  heading: { fontSize: 18, padding: 12 },
  person: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 },
  talking: { backgroundColor: '#e3f6e8' },
  personName: { fontSize: 16 },
  badge: { color: 'white', backgroundColor: '#1e8e3e', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  line: { textAlign: 'center', padding: 6, color: '#555' },
  talk: {
    alignSelf: 'center',
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: '#4b3f8f',
    alignItems: 'center',
    justifyContent: 'center',
    margin: 12,
  },
  talkOpen: { backgroundColor: '#1e8e3e' },
  talkText: { color: 'white', fontSize: 20 },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  small: { borderWidth: 1, borderColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  smallOn: { backgroundColor: '#4b3f8f' },
  smallText: { color: '#4b3f8f', fontSize: 16 },
  smallTextOn: { color: 'white' },
});
