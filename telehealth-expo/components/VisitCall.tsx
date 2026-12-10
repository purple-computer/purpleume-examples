// The visit: the clinician large and you small, mute, camera off, leave, and
// a chat for spelling things out (a name, a dose), on the same topic as the
// clinic's web page. End visit on the clinic page closes the room, and the
// app says that the visit has ended.
import { useEffect, useReducer, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { PurpleumeError, Room, VideoView, type RoomEventName, type TrackSource } from '@purpleume/react-native';

import { endedText } from '../src/waiting';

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
  'messagesState',
];

type Line = { id: number; who: string; text: string };

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err));
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function VisitCall({ getToken, onEnded }: { getToken: () => Promise<string>; onEnded: (text: string) => void }) {
  const [room, setRoom] = useState<Room>();
  const [note, setNote] = useState('Joining the visit...');
  const [lines, setLines] = useState<Line[]>([]);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let joined: Room | undefined;
    let cancelled = false;
    let lineId = 0;
    (async () => {
      // purpleume:excerpt start
      try {
        // getToken goes to the same route on every reconnect, so the server
        // checks the visit each time: after End visit there is no new token.
        joined = await Room.connect(await getToken(), { getToken, messages: true });
      } catch (err) {
        if (!cancelled) onEnded(describe(err));
        return;
      }
      if (cancelled) return void joined.disconnect();
      for (const name of REFRESH_ON) joined.on(name, refresh);
      joined.on('message', ({ topic, payload, participant, from }) => {
        if (topic !== 'chat') return;
        setLines((l) => [...l, { id: ++lineId, who: participant?.name ?? from?.identity ?? 'Clinic', text: payload }]);
      });
      joined.on('disconnected', ({ reason }) => onEnded(endedText(reason)));
      setRoom(joined);
      setNote('');
      await joined.localParticipant.publishCamera().catch((err) => setNote(`Camera: ${describe(err)}`));
      await joined.localParticipant.publishMicrophone().catch((err) => setNote(`Microphone: ${describe(err)}`));
      refresh();
      // purpleume:excerpt end
    })();
    return () => {
      cancelled = true;
      void joined?.disconnect();
    };
    // Join once: the parent passes the same visit for the whole stage.
  }, []);

  const clinician = room ? [...room.remoteParticipants.values()][0] : undefined;
  const theirCamera = clinician?.getPublication('camera');
  const myCamera = room?.localParticipant.getPublication('camera');

  async function send(text: string): Promise<boolean> {
    if (!room || !text.trim()) return false;
    // Right after joining, the message channel can still be opening: retry
    // not_connected a few times, then give up with the error.
    for (let attempt = 0; ; attempt++) {
      try {
        await room.sendMessage(text, { topic: 'chat' });
        setLines((l) => [...l, { id: Date.now(), who: 'You', text }]);
        return true;
      } catch (err) {
        if (!(err instanceof PurpleumeError && err.code === 'not_connected') || attempt >= 5) {
          setNote(`The message was not sent: ${describe(err)}`);
          return false;
        }
        await sleep(500);
      }
    }
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {room?.state === 'reconnecting' && <Text style={styles.banner}>Connection lost. Reconnecting...</Text>}
      <View style={styles.stage} accessibilityLabel={theirCamera?.track && !theirCamera.muted ? "The clinician's video" : 'No video from the clinician'}>
        <VideoView track={theirCamera?.muted ? undefined : theirCamera?.track} style={styles.fill} />
        <Text style={styles.label}>
          {clinician ? `${clinician.name ?? 'Clinician'}${clinician.getPublication('microphone')?.muted ? ' (muted)' : ''}${clinician.connectionQuality === 'poor' ? ' (weak connection)' : ''}` : 'Waiting for the clinician to join...'}
        </Text>
        {myCamera?.track && (
          <View style={styles.self}>
            <VideoView track={myCamera.muted ? undefined : myCamera.track} style={styles.fill} zOrder={1} />
          </View>
        )}
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      <View style={styles.row}>
        {room && <MuteButton room={room} source="microphone" on="Mute" off="Unmute" onError={setNote} />}
        {room && <MuteButton room={room} source="camera" on="Camera off" off="Camera on" onError={setNote} />}
        <Button title="Leave" onPress={() => void room?.disconnect()} primary />
      </View>
      {room && <Chat lines={lines} canSend={room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages} onSend={send} />}
    </KeyboardAvoidingView>
  );
}

function Chat({ lines, canSend, onSend }: { lines: Line[]; canSend: boolean; onSend: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const submit = async () => {
    if (await onSend(text.trim().slice(0, 500))) setText('');
  };
  return (
    <View style={styles.chat}>
      <FlatList
        data={lines.slice(-50)}
        keyExtractor={(line) => String(line.id)}
        renderItem={({ item }) => (
          // Text is shown as text: nothing in it is interpreted.
          <Text style={styles.line}>
            <Text style={styles.bold}>{item.who}: </Text>
            {item.text}
          </Text>
        )}
        style={styles.fill}
      />
      <View style={styles.row}>
        <TextInput
          value={text}
          onChangeText={setText}
          maxLength={500}
          placeholder="Spell out a name, a dose, a link"
          placeholderTextColor="#888"
          onSubmitEditing={() => void submit()}
          style={styles.input}
          accessibilityLabel="Message"
        />
        <Button title="Send" onPress={() => void submit()} disabled={!canSend || !text.trim()} />
      </View>
    </View>
  );
}

// A mute from the server can only be lifted by the server: unmuting fails
// with `forbidden` meanwhile.
function MuteButton(props: { room: Room; source: TrackSource; on: string; off: string; onError: (m: string) => void }) {
  const me = props.room.localParticipant;
  const pub = me.getPublication(props.source);
  const toggle = async () => {
    try {
      await me.setMuted(props.source, !pub?.mutedByPublisher);
    } catch (err) {
      props.onError(err instanceof PurpleumeError && err.code === 'forbidden' ? `The clinic muted your ${props.source}.` : describe(err));
    }
  };
  return <Button title={pub?.mutedByPublisher ? props.off : props.on} onPress={() => void toggle()} disabled={!pub} />;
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
  stage: { flex: 2, backgroundColor: 'black', borderRadius: 8, overflow: 'hidden' },
  self: { position: 'absolute', right: 12, top: 12, width: 96, height: 128, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: '#666' },
  label: { position: 'absolute', left: 8, bottom: 8, color: 'white' },
  banner: { color: '#ffd479', padding: 8, textAlign: 'center' },
  note: { color: '#ddd', padding: 6, textAlign: 'center' },
  row: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, padding: 6 },
  chat: { flex: 1, backgroundColor: '#1b1b1b', borderRadius: 8 },
  line: { color: 'white', paddingVertical: 2, paddingHorizontal: 8 },
  bold: { fontWeight: 'bold' },
  input: { flex: 1, color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#cfc9f2', fontSize: 15 },
  primaryText: { color: 'white' },
});
