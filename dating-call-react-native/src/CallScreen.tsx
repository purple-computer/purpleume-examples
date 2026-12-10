// The call: the other person's video, your preview, Mute, Camera off, Hang up
// and Report, and the words over a video that moderation acts on. It joins
// the call's room when it is shown and leaves when it is gone.
import { useEffect, useReducer, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PurpleumeError, Room, VideoView, type RoomEventName, type TrackSource } from '@purpleume/react-native';

import type { CallView, DatingServer } from './api';
import { Button } from './Button';
import { moderationNotice, peerLeftNote } from './screens';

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

function describe(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
}

export function CallScreen(props: { server: DatingServer; call: CallView; onHangUp: () => void; onReport: () => void }) {
  const { server, call } = props;
  const [room, setRoom] = useState<Room | null>(null);
  const [status, setStatus] = useState('Connecting...');
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let r: Room | undefined;
    let gone = false;
    // purpleume:excerpt start
    // The server gives a token only to the two people in this call, only once
    // it was answered, for the call's room and your own identity. The same
    // request is the SDK's getToken when it has to reconnect.
    const getToken = () => server.token(call.id);
    (async () => {
      try {
        r = await Room.connect(await getToken(), { getToken });
        if (gone) return void r.disconnect();
        for (const event of REFRESH_ON) r.on(event, refresh);
        r.on('trackSubscribed', ({ participant, publication }) => {
          console.log(`[dating-call] subscribed to ${publication.source} of ${participant.identity}`);
        });
        r.on('participantLeft', ({ reason }) => setStatus(peerLeftNote(reason, call.peer.name)));
        r.on('disconnected', ({ reason }) => {
          if (reason === 'kicked') setStatus('You were removed from the call.');
        });
        setRoom(r);
        setStatus(`In a call with ${call.peer.name}`);
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
        // Draw the Mute and Camera buttons, which need the publications.
        if (!gone) refresh();
      } catch (err) {
        if (!gone) setStatus(describe(err));
      }
    })();
    // purpleume:excerpt end
    return () => {
      gone = true;
      void r?.disconnect();
    };
  }, [server, call.id, call.peer.name]);

  const peerCamera = room ? [...room.remoteParticipants.values()][0]?.getPublication('camera') : undefined;
  const myCamera = room?.localParticipant.getPublication('camera');
  const peerNotice = moderationNotice(peerCamera?.moderation);
  const myNotice = moderationNotice(myCamera?.moderation);

  return (
    <View style={styles.fill}>
      <View style={styles.stage}>
        <VideoView track={peerCamera?.muted ? undefined : peerCamera?.track} style={styles.fill} />
        {peerNotice && <Text style={styles.label}>{peerNotice}</Text>}
        {myCamera?.track && (
          <View style={styles.self}>
            <VideoView track={myCamera.track} style={styles.fill} zOrder={1} />
            {myNotice && <Text style={styles.selfLabel}>{myNotice}</Text>}
          </View>
        )}
      </View>
      <Text style={styles.status} testID="call-status">
        {room?.state === 'reconnecting' ? 'Reconnecting...' : status}
      </Text>
      <View style={styles.buttons}>
        {room && <Toggle room={room} source="microphone" on="Mute" off="Unmute" />}
        {room && <Toggle room={room} source="camera" on="Camera off" off="Camera on" />}
        <Button title="Hang up" onPress={props.onHangUp} primary />
        <Button title="Report" onPress={props.onReport} />
      </View>
    </View>
  );
}

/** Mutes and unmutes your own track. A mute set by the server stays until the server lifts it. */
function Toggle({ room, source, on, off }: { room: Room; source: TrackSource; on: string; off: string }) {
  const pub = room.localParticipant.getPublication(source);
  const muted = pub?.mutedByPublisher ?? false;
  return (
    <Button
      title={muted ? off : on}
      disabled={!pub}
      onPress={() => {
        if (pub) void room.localParticipant.setMuted(pub, !muted).catch(() => undefined);
      }}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  stage: { flex: 1, backgroundColor: 'black' },
  self: { position: 'absolute', right: 12, bottom: 12, width: 110, height: 150, borderRadius: 8, overflow: 'hidden', backgroundColor: '#222' },
  label: { position: 'absolute', top: 12, alignSelf: 'center', color: 'white', backgroundColor: 'rgba(0,0,0,0.8)', padding: 6 },
  selfLabel: { position: 'absolute', left: 4, right: 4, top: 4, color: 'white', fontSize: 10 },
  status: { color: 'white', padding: 8, textAlign: 'center' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, padding: 8 },
});
