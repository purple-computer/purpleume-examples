// Two controls during a call:
// - **Back camera / Front camera** moves your published camera to the other
//   lens, with `applyConstraints({ facingMode })` on the camera's track. The
//   publication stays the same, so the others keep the same tile.
// - **Audio** lists where the call plays (earpiece, speaker, wired headset,
//   Bluetooth) and lets you choose, through react-native-incall-manager. On
//   iOS the choice is the speaker on or off; a connected headset takes the
//   sound by itself.
import { useEffect, useReducer, useState } from 'react';
import { DeviceEventEmitter, PermissionsAndroid, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import InCallManager from 'react-native-incall-manager';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView } from '@purpleume/react-native';

import { TOKEN_SERVER } from './src/config';
import { canChoose, flipLabel, otherFacing, outputLabel, parseRoutes, type AudioRoutes, type Facing, type Output } from './src/devices';
import { TokenClient } from './src/tokenClient';

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));

/** The part of react-native-webrtc's MediaStreamTrack this app uses. */
interface CameraTrack {
  applyConstraints(constraints: { facingMode: Facing }): Promise<void>;
  getSettings(): { facingMode?: string };
}

export default function App() {
  const [name, setName] = useState('React Native');
  const [roomName, setRoomName] = useState('devices-demo');
  const [passcode, setPasscode] = useState('');
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const join = async () => {
    setBusy(true);
    setStatus('Connecting...');
    const tokens = new TokenClient(TOKEN_SERVER, passcode, roomName.trim(), name.trim());
    try {
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
      }
      const joined = await Room.connect(await tokens.fetchToken(), { getToken: tokens.fetchToken });
      joined.on('disconnected', ({ reason }) => {
        setRoom(undefined);
        setStatus(`Left the room: ${reason}`);
      });
      setStatus('');
      setRoom(joined);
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
          <ScrollView contentContainerStyle={styles.form}>
            <Text style={styles.title}>Switch devices</Text>
            <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Your name" />
            <TextInput style={styles.input} value={roomName} onChangeText={setRoomName} placeholder="Room" autoCapitalize="none" />
            <TextInput style={styles.input} value={passcode} onChangeText={setPasscode} placeholder="Passcode" secureTextEntry autoCapitalize="none" />
            <Button title="Join" onPress={() => void join()} disabled={busy} primary />
            <Text style={styles.status}>{status}</Text>
          </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Call({ room }: { room: Room }) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [facing, setFacing] = useState<Facing>('user');
  const [routes, setRoutes] = useState<AudioRoutes>({ available: [], current: undefined });
  const [speakerOn, setSpeakerOn] = useState(true);
  const [choosing, setChoosing] = useState(false);
  const [notice, setNotice] = useState('');
  const me = room.localParticipant;

  useEffect(() => {
    const events = ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted'] as const;
    for (const e of events) room.on(e, refresh);

    // The call's audio session: communication mode on Android, the speaker
    // by default for a video call. On Android it reports the outputs each
    // time a headset comes or goes.
    InCallManager.start({ media: 'video' });
    const devices = DeviceEventEmitter.addListener('onAudioDeviceChanged', (data: unknown) => setRoutes(parseRoutes(data)));

    void (async () => {
      try {
        await me.publishCamera({ facingMode: 'user' });
      } catch (err) {
        setNotice(`Camera: ${describe(err)}`);
      }
      try {
        await me.publishMicrophone();
      } catch (err) {
        setNotice(`Microphone: ${describe(err)}`);
      }
      refresh();
    })();

    return () => {
      devices.remove();
      InCallManager.stop();
      for (const e of events) room.off(e, refresh);
      void room.disconnect();
    };
  }, [room, me]);

  // purpleume:excerpt start
  // The camera's track moves to the other lens. The publication and its
  // track stay the same: no new publish, and the others keep their tile.
  const flip = async () => {
    const pub = me.getPublication('camera');
    if (!pub) return;
    const track = pub.track.mediaStreamTrack as unknown as CameraTrack;
    const next = otherFacing(facing);
    try {
      await track.applyConstraints({ facingMode: next });
      // What the device gave: a phone with one camera stays where it was.
      const now = track.getSettings().facingMode === 'environment' ? 'environment' : 'user';
      setFacing(now);
      setNotice(now === next ? '' : 'This device has one camera.');
    } catch (err) {
      setNotice(`Camera: ${describe(err)}`);
    }
  };

  // Android: one of the outputs InCallManager lists. iOS: the speaker on or off.
  const choose = async (output: Output) => {
    setChoosing(false);
    setRoutes(parseRoutes(await InCallManager.chooseAudioRoute(output)));
  };
  const toggleSpeaker = () => {
    InCallManager.setForceSpeakerphoneOn(!speakerOn);
    setSpeakerOn(!speakerOn);
  };
  // purpleume:excerpt end

  const camera = me.getPublication('camera');
  const remotes = [...room.remoteParticipants.values()];
  const audioLabel =
    Platform.OS === 'ios'
      ? `Audio: ${speakerOn ? 'Speaker' : 'Earpiece or headset'}`
      : `Audio: ${routes.current ? outputLabel[routes.current] : '...'}`;

  return (
    <View style={styles.fill}>
      <Text style={styles.title}>{room.name}</Text>
      <View style={styles.grid}>
        <View style={styles.tile} accessible accessibilityLabel={`You, ${facing === 'user' ? 'front' : 'back'} camera`}>
          {/* Mirrored for the front camera only, as people expect. */}
          <VideoView track={camera?.track} mirror={facing === 'user'} style={styles.fill} />
          <Text style={styles.label}>You</Text>
        </View>
        {remotes.map((p) => {
          const track = p.getPublication('camera')?.track;
          const label = p.name ?? p.identity;
          return (
            <View key={p.identity} style={styles.tile} accessible accessibilityLabel={`${label}, ${track ? 'video' : 'no video'}`}>
              <VideoView track={track} style={styles.fill} />
              <Text style={styles.label}>{label}</Text>
            </View>
          );
        })}
      </View>
      {notice !== '' && <Text style={styles.status}>{notice}</Text>}
      {choosing && (
        <View style={styles.sheet}>
          {routes.available.map((o) => (
            <Button key={o} title={o === routes.current ? `${outputLabel[o]} (in use)` : outputLabel[o]} onPress={() => void choose(o)} />
          ))}
          <Button title="Cancel" onPress={() => setChoosing(false)} />
        </View>
      )}
      <View style={styles.buttons}>
        <Button title={flipLabel(facing)} onPress={() => void flip()} disabled={!camera} />
        <Button
          title={audioLabel}
          onPress={Platform.OS === 'ios' ? toggleSpeaker : () => setChoosing(true)}
          disabled={Platform.OS === 'android' && !canChoose(routes)}
        />
        <Button title="Leave" onPress={() => void room.disconnect()} primary />
      </View>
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
  fill: { flex: 1 },
  form: { padding: 16, gap: 12 },
  title: { fontSize: 22, padding: 12 },
  input: { borderWidth: 1, borderColor: '#bbb', borderRadius: 8, padding: 10, fontSize: 16 },
  status: { padding: 8, textAlign: 'center' },
  grid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start' },
  tile: { width: '50%', aspectRatio: 1, borderWidth: 2, borderColor: 'white', backgroundColor: 'black' },
  label: { position: 'absolute', left: 8, bottom: 8, color: 'white' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 12, minHeight: 48, justifyContent: 'center' },
  primary: { backgroundColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#4b3f8f', fontSize: 15 },
  primaryText: { color: 'white' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'white', padding: 16, gap: 8, borderTopWidth: 1, borderColor: '#ccc' },
});
