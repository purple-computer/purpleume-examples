// The fan's turn in the talent's room: joins with the token the server gives
// only while it is this fan's turn, publishes the camera and the microphone,
// shows the talent large and the fan small, and counts down. The countdown
// starts when the server sees the fan in the room and sends the end time on
// the topic `turn`; the polls bring the same time a little later. When time
// is up the server removes the fan, and the next poll says `used`.
import { useEffect, useReducer, useState } from 'react';
import { PermissionsAndroid, Platform, StyleSheet, Text, View } from 'react-native';
import { PurpleumeError, Room, VideoView, type RoomEventName } from '@purpleume/react-native';

import type { FanServer } from '../src/api';
import { countdown, endsAtHere, endsAtOfMessage } from '../src/turn';

const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'moderation'];

/** The talent's identity in the room, set by the server. */
const TALENT = 'talent';

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err));

export function TurnCall({ server, polledEndsAt, offset, onDisconnected }: { server: FanServer; polledEndsAt: number; offset: number; onDisconnected: () => void }) {
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('It is your turn. Joining...');
  const [messageEndsAt, setMessageEndsAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let joined: Room | undefined;
    let cancelled = false;
    (async () => {
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
      }
      // purpleume:excerpt start
      try {
        // messages: true to hear the server's `turn` message. The fan's token
        // has `message: false`, so the fan receives but cannot send.
        joined = await Room.connect(await server.token(), { getToken: () => server.token(), messages: true });
      } catch (err) {
        if (!cancelled) setStatus(describe(err));
        return;
      }
      if (cancelled) return void joined.disconnect();
      for (const name of REFRESH_ON) joined.on(name, refresh);
      joined.on('message', ({ topic, from, payload }) => {
        // From the server (no `from`), on the topic `turn`: the end time.
        if (topic === 'turn' && !from) setMessageEndsAt(endsAtOfMessage(payload));
      });
      joined.on('disconnected', () => {
        // Time up (removed by the server), or the connection ended: the next
        // poll says which.
        setRoom(undefined);
        onDisconnected();
      });
      setRoom(joined);
      setStatus('');
      await joined.localParticipant.publishCamera().catch((err) => setStatus(`Camera: ${describe(err)}`));
      await joined.localParticipant.publishMicrophone().catch((err) => setStatus(`Microphone: ${describe(err)}`));
      refresh();
      // purpleume:excerpt end
    })();
    return () => {
      cancelled = true;
      void joined?.disconnect();
    };
    // Join once per turn; the poll keeps re-rendering this screen.
  }, [server]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  const talent = room?.remoteParticipants.get(TALENT);
  const talentCamera = talent?.getPublication('camera');
  const myCamera = room?.localParticipant.getPublication('camera');
  const endsAt = endsAtHere(polledEndsAt, messageEndsAt, offset);

  return (
    <View style={styles.fill}>
      <Text style={styles.clock} testID="clock">
        {countdown(endsAt, now)}
      </Text>
      <View style={styles.stage} accessibilityLabel={talentCamera?.track && !talentCamera.muted ? "The talent's video" : 'No video from the talent'}>
        <VideoView track={talentCamera?.muted ? undefined : talentCamera?.track} style={styles.fill} />
        <Text style={styles.label}>{talent ? (talent.name ?? 'Talent') : 'Waiting for the talent...'}</Text>
        {myCamera?.track && (
          <View style={styles.self}>
            <VideoView track={myCamera.track} style={styles.fill} zOrder={1} />
            {myCamera.moderation === 'flagged' && <Text style={styles.selfNote}>Your video is hidden by moderation</Text>}
          </View>
        )}
      </View>
      {status ? <Text style={styles.status}>{status}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clock: { color: 'white', fontSize: 28, textAlign: 'center', padding: 8 },
  stage: { flex: 1, backgroundColor: 'black', borderRadius: 8, overflow: 'hidden' },
  label: { position: 'absolute', left: 8, bottom: 8, color: 'white' },
  self: { position: 'absolute', right: 12, top: 12, width: 96, height: 128, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: '#666' },
  selfNote: { position: 'absolute', left: 4, right: 4, bottom: 4, color: 'white', fontSize: 10 },
  status: { color: '#ddd', padding: 8, textAlign: 'center' },
});
