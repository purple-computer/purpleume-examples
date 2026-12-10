// The talk for a listener: hears the stage, raises a hand to the host, and
// when the host's invitation arrives, joins the stage. Joining the stage, or
// going back to the audience, is a new connection with a new token: the
// server gives a speaker token only with an invitation the host sent to this
// listener, and a mute from the server holds for the microphone until the
// room closes.
import { useEffect, useReducer, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { PurpleumeError, Room, type Participant, type RoomEventName } from '@purpleume/react-native';

import type { TalkServer } from '../src/api';
import { endedText, HOST, parseStageMessage, roleOf, sendWithRetry, split, TOPIC, topicOf } from '../src/stage';

const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackResumed', 'reconnecting', 'reconnected'];

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err));

export function TalkRoom({ id, server, onEnded }: { id: string; server: TalkServer; onEnded: (text: string) => void }) {
  const [room, setRoom] = useState<Room>();
  // A stage invitation from the host, and a counter for a new connection.
  const [invitation, setInvitation] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [hand, setHand] = useState(false);
  const [note, setNote] = useState('Connecting...');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const ended = useRef(onEnded);
  ended.current = onEnded;

  const toStage = (invite: string) => {
    setPending(null);
    setInvitation(invite);
    setGeneration((g) => g + 1);
  };
  const toAudience = () => {
    setInvitation(null);
    setGeneration((g) => g + 1);
  };

  useEffect(() => {
    let joined: Room | undefined;
    let replaced = false;
    (async () => {
      // purpleume:excerpt start
      let role;
      try {
        const first = await server.token(id, invitation);
        role = first.role;
        if (role === 'speaker' && Platform.OS === 'android') {
          await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
        }
        // messages: true for raised hands and the server's stage messages.
        // getToken asks with the same invitation: an expired one brings the
        // listener back as a listener.
        joined = await Room.connect(first.token, { getToken: async () => (await server.token(id, invitation)).token, messages: true });
      } catch (err) {
        if (!replaced) ended.current(describe(err));
        return;
      }
      if (replaced) return void joined.disconnect();
      for (const name of REFRESH_ON) joined.on(name, refresh);
      // Stage changes come from the server (no sender) to this listener only.
      joined.on('message', ({ topic, from, payload }) => {
        if (topic !== TOPIC.stage || from) return;
        const msg = parseStageMessage(payload);
        if (msg?.type === 'invite') setPending(msg.invite);
        if (msg?.type === 'audience') toAudience();
      });
      joined.on('disconnected', ({ reason }) => {
        if (!replaced) ended.current(endedText(reason));
      });
      setRoom(joined);
      setHand(false);
      setNote('');
      // On the stage: publish the microphone. The room is an audio room, so
      // the camera would be refused.
      if (role === 'speaker') await joined.localParticipant.publishMicrophone().catch((err) => setNote(`Microphone: ${describe(err)}`));
      refresh();
      // purpleume:excerpt end
    })();
    return () => {
      replaced = true;
      setRoom(undefined);
      setNote('Connecting...');
      void joined?.disconnect();
    };
  }, [id, server, generation, invitation]);

  // Android takes the microphone away from an app in the background unless it
  // runs a foreground service: a speaker goes back to the audience there.
  // Listening goes on. iOS keeps both (UIBackgroundModes audio in app.json).
  const roleRef = useRef<string>('listener');
  roleRef.current = room ? roleOf(room.localParticipant.metadata) : 'listener';
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (Platform.OS === 'android' && state === 'background' && roleRef.current === 'speaker') toAudience();
    });
    return () => sub.remove();
  }, []);

  async function raise() {
    if (!room) return;
    try {
      // To the host only.
      await sendWithRetry(() => room.sendMessage(hand ? 'down' : 'up', { topic: TOPIC.hand, to: [HOST] }));
      setHand(!hand);
    } catch (err) {
      setNote(`Not sent: ${describe(err)}`);
    }
  }

  if (!room) return <Text style={styles.text}>{note}</Text>;
  const me = room.localParticipant;
  const role = roleOf(me.metadata);
  const people: Participant[] = [me, ...room.remoteParticipants.values()];
  const { stage, audience } = split(people);
  const host = room.remoteParticipants.get(HOST);
  const microphone = me.getPublication('microphone');

  return (
    <View style={styles.fill}>
      <Text style={styles.topic} testID="topic">
        {topicOf(host?.metadata) || 'Waiting for the host...'}
      </Text>
      <Text style={styles.text} testID="my-role">
        {role === 'speaker' ? 'You are on the stage' : 'You are listening'}
        {room.state === 'reconnecting' ? ' - reconnecting...' : ''}
      </Text>
      {pending && role === 'listener' && (
        <View style={styles.notice}>
          <Text style={styles.text}>The host invites you to speak.</Text>
          <View style={styles.row}>
            <Button title="Join the stage" onPress={() => toStage(pending)} primary />
            <Button title="Not now" onPress={() => setPending(null)} />
          </View>
        </View>
      )}
      {microphone?.mutedByServer && <Text style={styles.warn}>The host muted your microphone.</Text>}
      <Text style={styles.heading}>Stage</Text>
      <ScrollView style={styles.fill}>
        {stage.map((p) => (
          <Speaker key={p.identity} participant={p} />
        ))}
      </ScrollView>
      <Text style={styles.heading}>Audience: {audience.length} listening</Text>
      {note ? <Text style={styles.text}>{note}</Text> : null}
      <View style={styles.row}>
        {role === 'listener' && <Button title={hand ? 'Lower hand' : 'Raise hand'} onPress={() => void raise()} primary />}
        {role === 'speaker' && (
          <Button
            title={microphone?.mutedByPublisher ? 'Unmute' : 'Mute'}
            disabled={!microphone || microphone.mutedByServer}
            onPress={() => void me.setMuted('microphone', !microphone?.mutedByPublisher).then(refresh, (err) => setNote(describe(err)))}
          />
        )}
        {role === 'speaker' && <Button title="Leave the stage" onPress={toAudience} />}
        <Button title="Leave" onPress={() => void room.disconnect()} />
      </View>
    </View>
  );
}

/** Someone on the stage. Their voice plays by itself: there is nothing to attach. */
function Speaker({ participant: p }: { participant: Participant }) {
  const microphone = p.getPublication('microphone');
  const muted = !microphone || microphone.muted;
  const hearing = !p.isLocal && !!microphone?.track && !muted;
  const name = p.name ?? p.identity;
  return (
    <View style={[styles.speaker, muted && styles.muted]} accessible accessibilityLabel={`${name}${hearing ? ', voice' : ''}`}>
      <Text style={styles.avatar}>{name.slice(0, 1).toUpperCase()}</Text>
      <Text style={styles.text}>
        {name}
        {p.isLocal ? ' (you)' : ''}
        {muted ? ' (muted)' : ''}
      </Text>
    </View>
  );
}

function Button(props: { title: string; onPress: () => void; disabled?: boolean; primary?: boolean }) {
  return (
    <Pressable onPress={props.onPress} disabled={props.disabled} accessibilityRole="button" style={[styles.button, props.primary && styles.primary, props.disabled && styles.disabled]}>
      <Text style={[styles.buttonText, props.primary && styles.primaryText]}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  topic: { color: 'white', fontSize: 22 },
  heading: { color: '#aaa', marginTop: 12, fontSize: 15 },
  text: { color: '#ddd', fontSize: 16 },
  warn: { color: '#ffd479' },
  notice: { backgroundColor: '#2e2a4f', borderRadius: 12, padding: 12, gap: 8, marginTop: 8 },
  speaker: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  muted: { opacity: 0.6 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#4b3f8f', color: 'white', fontSize: 20, textAlign: 'center', textAlignVertical: 'center', lineHeight: 44 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, paddingVertical: 8 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#cfc9f2', fontSize: 15 },
  primaryText: { color: 'white' },
});
