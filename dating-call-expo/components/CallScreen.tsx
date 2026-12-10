// The call: the other person's video, your preview, Mute, Camera off, Hang
// up and Report, and the words over a video that moderation acts on. It
// joins the call's room when it is shown and leaves when it is gone.
import { useEffect, useReducer, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { PurpleumeError, Room, VideoView, type RoomEventName, type TrackPublication, type TrackSource } from '@purpleume/react-native';

import type { CallView } from '../src/api';

const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
];

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err));

/** Words over a video, or null. The SDK covers a flagged video by itself, your own preview included; this only says why. */
export function moderationNotice(pub: TrackPublication | undefined): string | null {
  if (pub?.moderation === 'flagged') return 'Video hidden by moderation';
  if (pub?.moderation === 'paused') return 'Video is not being checked right now';
  return null;
}

export function CallScreen(props: { call: CallView; getToken: () => Promise<string>; onHangUp: () => void; onReport: () => Promise<void> }) {
  const { call, getToken } = props;
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('Connecting...');
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let joined: Room | undefined;
    let cancelled = false;
    (async () => {
      // purpleume:excerpt start
      try {
        // The server gives a token only to the two people in this call, only
        // once it was answered, for the call's room and your own identity.
        joined = await Room.connect(await getToken(), { getToken });
      } catch (err) {
        if (!cancelled) setStatus(describe(err));
        return;
      }
      if (cancelled) return void joined.disconnect();
      for (const name of REFRESH_ON) joined.on(name, refresh);
      joined.on('participantLeft', ({ reason }) => {
        // The server's answer to the next poll says why the call ended.
        setStatus(reason === 'kicked' || reason === 'banned' ? `${call.peer.name} was removed from the call.` : `${call.peer.name} left the call.`);
      });
      joined.on('disconnected', ({ reason }) => {
        if (reason === 'kicked') setStatus('You were removed from the call.');
      });
      setRoom(joined);
      setStatus(`In a call with ${call.peer.name}`);
      await joined.localParticipant.publishCamera().catch((err) => setStatus(`Camera: ${describe(err)}`));
      await joined.localParticipant.publishMicrophone().catch((err) => setStatus(`Microphone: ${describe(err)}`));
      refresh();
      // purpleume:excerpt end
    })();
    return () => {
      cancelled = true;
      void joined?.disconnect();
    };
    // One join per call: the parent gives a new key to a new call.
  }, []);

  const peerCamera = room ? [...room.remoteParticipants.values()][0]?.getPublication('camera') : undefined;
  const myCamera = room?.localParticipant.getPublication('camera');
  const peerNotice = moderationNotice(peerCamera);
  const myNotice = moderationNotice(myCamera);

  const report = () =>
    Alert.alert(`Report ${call.peer.name}?`, 'The call ends, they are removed, and they cannot call you again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report', style: 'destructive', onPress: () => void props.onReport() },
    ]);

  return (
    <View style={styles.fill}>
      <View style={styles.stage} accessibilityLabel={peerCamera?.track && !peerCamera.muted ? `${call.peer.name}'s video` : `No video from ${call.peer.name}`}>
        <VideoView track={peerCamera?.muted ? undefined : peerCamera?.track} style={styles.fill} />
        {peerNotice && <Text style={styles.notice}>{peerNotice}</Text>}
        {myCamera?.track && (
          <View style={styles.self}>
            <VideoView track={myCamera.muted ? undefined : myCamera.track} style={styles.fill} zOrder={1} />
            {myNotice && <Text style={styles.selfNote}>{myNotice}</Text>}
          </View>
        )}
      </View>
      <Text style={styles.status}>{status}</Text>
      <View style={styles.row}>
        {room && <Toggle room={room} source="microphone" on="Mute" off="Unmute" onError={setStatus} />}
        {room && <Toggle room={room} source="camera" on="Camera off" off="Camera on" onError={setStatus} />}
        <Button title="Hang up" onPress={props.onHangUp} primary />
        <Button title="Report" onPress={report} />
      </View>
    </View>
  );
}

// A mute from the server can only be lifted by the server: unmuting fails
// with `forbidden` meanwhile.
function Toggle(props: { room: Room; source: TrackSource; on: string; off: string; onError: (m: string) => void }) {
  const me = props.room.localParticipant;
  const pub = me.getPublication(props.source);
  const toggle = async () => {
    try {
      await me.setMuted(props.source, !pub?.mutedByPublisher);
    } catch (err) {
      props.onError(describe(err));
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
  stage: { flex: 1, backgroundColor: 'black', borderRadius: 8, overflow: 'hidden' },
  notice: { position: 'absolute', top: 8, alignSelf: 'center', color: 'white', backgroundColor: 'rgba(0,0,0,0.8)', padding: 6 },
  self: { position: 'absolute', right: 12, bottom: 12, width: 110, height: 150, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: '#666' },
  selfNote: { position: 'absolute', left: 4, right: 4, top: 4, color: 'white', fontSize: 10 },
  status: { color: '#ddd', padding: 8, textAlign: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, paddingBottom: 8 },
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#cfc9f2', fontSize: 15 },
  primaryText: { color: 'white' },
});
