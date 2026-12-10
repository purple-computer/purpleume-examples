// A live participant list in a React Native call: rows built from the room's
// state after every event, memoized so a mute re-renders one row, a line for
// each person who leaves, and a resync when the app comes back to the
// foreground or the SDK has reconnected.
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, FlatList, PermissionsAndroid, Platform, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type ParticipantLeftEvent, type RoomEventName } from '@purpleume/react-native';

import { JoinForm, type JoinDetails } from './src/JoinForm';
import { deviceText, leftLine, memberOf, Roster, type Member } from './src/roster';
import { TOKEN_SERVER, TokenClient } from './src/token';


const describe = (err: unknown) =>
  err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);

// After these events (and participantLeft) the rows may differ. The list is
// rebuilt from the room's state each time, so a missed event cannot leave a
// wrong row behind.
const SYNC_ON: RoomEventName[] = [
  'participantJoined',
  'trackPublished',
  'trackUnpublished',
  'trackMuted',
  'connectionQuality',
];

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
        await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ]);
      }
      const joined = await Room.connect(await tokens.fetch(), { getToken: tokens.fetch });
      roomRef.current = joined;
      joined.on('disconnected', ({ reason }) => {
        roomRef.current = undefined;
        setRoom(undefined);
        setStatus(`Left the room: ${reason}`);
      });
      setRoom(joined);
      setStatus('');
      try {
        await joined.localParticipant.publishCamera();
        await joined.localParticipant.publishMicrophone();
      } catch (err) {
        setStatus(`Publishing: ${describe(err)}`);
      }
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
          <Call room={room} />
        ) : (
          <JoinForm title="Participants" defaultRoom="people-demo" busy={busy} status={status} onJoin={(d) => void join(d)} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Call({ room }: { room: Room }) {
  const roster = useRef(new Roster()).current;
  const [members, setMembers] = useState<readonly Member[]>([]);
  const [lines, setLines] = useState<string[]>([]);
  const [reconnecting, setReconnecting] = useState(false);
  const [error, setError] = useState('');

  const note = useCallback((line: string) => setLines((ls) => [...ls, line].slice(-3)), []);

  // purpleume:excerpt start
  /** Rows from the room as it is now: you and room.remoteParticipants. */
  const sync = useCallback(() => {
    const gone = roster.sync([room.localParticipant, ...room.remoteParticipants.values()].map(memberOf));
    setMembers(roster.members);
    return gone;
  }, [room, roster]);

  useEffect(() => {
    // connect resolved with remoteParticipants already filled in;
    // participantJoined fires only for people who come later.
    sync();
    const onLeft = ({ participant, reason }: ParticipantLeftEvent) => {
      note(leftLine(participant.name ?? participant.identity, reason));
      sync();
    };
    const onReconnecting = () => setReconnecting(true);
    // After a reconnect the SDK has caught up with the room: sync, and say who
    // went while this phone was away.
    const onReconnected = () => {
      setReconnecting(false);
      for (const m of sync()) note(leftLine(m.name, 'reconnect'));
    };
    for (const name of SYNC_ON) room.on(name, sync);
    room.on('participantLeft', onLeft);
    room.on('reconnecting', onReconnecting);
    room.on('reconnected', onReconnected);
    // Back from the background: the phone may have missed events while it
    // was suspended. Rebuild from the room instead of trusting them.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => {
      for (const name of SYNC_ON) room.off(name, sync);
      room.off('participantLeft', onLeft);
      room.off('reconnecting', onReconnecting);
      room.off('reconnected', onReconnected);
      sub.remove();
    };
  }, [room, sync, note]);
  // purpleume:excerpt end

  const me = room.localParticipant;
  const mic = me.getPublication('microphone');
  const toggleMute = async () => {
    setError('');
    try {
      // The track stays published: the others see "muted", not "off".
      await me.setMuted('microphone', !mic?.mutedByPublisher);
    } catch (err) {
      setError(
        err instanceof PurpleumeError && err.code === 'forbidden'
          ? 'The server muted your microphone. Only the server can unmute it.'
          : describe(err),
      );
    }
  };
  const others = [...room.remoteParticipants.values()];
  const firstCamera = others.find((p) => p.getPublication('camera')?.track)?.getPublication('camera')?.track;

  return (
    <View style={styles.fill}>
      <View style={styles.strip}>
        <VideoView track={me.getPublication('camera')?.track} style={styles.fill} />
        <VideoView track={firstCamera} style={styles.fill} />
      </View>
      <Text style={styles.heading}>
        In the call ({members.length}){reconnecting ? ' · reconnecting...' : ''}
      </Text>
      <FlatList
        style={[styles.fill, reconnecting && styles.dimmed]}
        data={members}
        keyExtractor={(m) => m.identity}
        renderItem={({ item }) => <Row member={item} />}
      />
      {lines.map((l, i) => (
        <Text key={i} style={styles.line}>
          {l}
        </Text>
      ))}
      {error !== '' && <Text style={styles.line}>{error}</Text>}
      <View style={styles.buttons}>
        <Button title={mic?.mutedByPublisher ? 'Unmute' : 'Mute'} disabled={!mic} onPress={() => void toggleMute()} />
        <Button title="Leave" onPress={() => void room.disconnect()} />
      </View>
    </View>
  );
}

/** One row. The roster hands back the same object for an unchanged row, so memo skips it. */
const Row = memo(function Row({ member }: { member: Member }) {
  const icon = (s: Member['mic']) => (s === 'on' ? '●' : s === 'muted' ? '◐' : '○');
  return (
    <View style={styles.row} accessibilityLabel={`${member.name}, ${deviceText(member)}`}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{member.name.slice(0, 1).toUpperCase()}</Text>
      </View>
      <Text style={styles.name} numberOfLines={1}>
        {member.name}
        {member.isYou ? ' (you)' : ''}
      </Text>
      <Text style={styles.devices}>
        {icon(member.mic)} mic {member.mic} {icon(member.camera)} cam {member.camera}
      </Text>
    </View>
  );
});

function Button(props: { title: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable style={[styles.button, props.disabled && styles.disabled]} disabled={props.disabled} onPress={props.onPress}>
      <Text style={styles.buttonText}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  strip: { height: 140, flexDirection: 'row', backgroundColor: 'black', gap: 2 },
  heading: { fontSize: 18, padding: 12 },
  dimmed: { opacity: 0.4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  avatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#4b3f8f', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: 'white' },
  name: { flex: 1, fontSize: 16 },
  devices: { color: '#555' },
  line: { paddingHorizontal: 12, paddingVertical: 2, color: '#555' },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  button: { backgroundColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  buttonText: { color: 'white', fontSize: 16 },
  disabled: { opacity: 0.4 },
});
