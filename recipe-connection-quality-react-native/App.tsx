// A call screen that answers "is it me or them?":
// - every tile has three signal bars from the SDK's `connectionQuality`
//   event, with words that say whose link is weak;
// - after 20 seconds of your own weak quality, the app offers to turn your
//   camera off so your voice keeps going;
// - your tile shows **Reconnecting** while the SDK restores a dropped
//   connection;
// - a line says when the phone moves between Wi-Fi and mobile data (NetInfo).
import { useEffect, useReducer, useRef, useState } from 'react';
import { PermissionsAndroid, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type Participant } from '@purpleume/react-native';

import { TOKEN_SERVER } from './src/config';
import { barsFor, describeQuality, networkNotice, PoorWatch, type Network, type Quality } from './src/quality';
import { TokenClient } from './src/tokenClient';

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));

export default function App() {
  const [name, setName] = useState('React Native');
  const [roomName, setRoomName] = useState('quality-demo');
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
      // With getToken, the SDK fetches a fresh token when it reconnects.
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
            <Text style={styles.title}>Connection quality</Text>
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
  const [reconnecting, setReconnecting] = useState<number>();
  const [suggest, setSuggest] = useState(false);
  const [notice, setNotice] = useState('');
  const watch = useRef(new PoorWatch());
  const me = room.localParticipant;

  useEffect(() => {
    const events = ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackPublished', 'trackUnpublished'] as const;
    for (const e of events) room.on(e, refresh);

    // purpleume:excerpt start
    // One handler for everyone: the event says whose quality changed. The
    // tiles read `participant.connectionQuality`, `good` until the first
    // measurement.
    const onQuality = ({ participant, quality }: { participant: Participant; quality: Quality }) => {
      if (participant.isLocal && watch.current.update(quality, Date.now())) setSuggest(true);
      refresh();
    };
    room.on('connectionQuality', onQuality);
    // Quality events arrive only on a change: look at the clock as well.
    const timer = setInterval(() => {
      if (watch.current.check(Date.now())) setSuggest(true);
    }, 1000);
    const onReconnecting = ({ attempt }: { attempt: number }) => setReconnecting(attempt);
    const onReconnected = () => setReconnecting(undefined);
    room.on('reconnecting', onReconnecting);
    room.on('reconnected', onReconnected);

    // The phone's network, from NetInfo: a line when it changes kind.
    let last: Network | undefined;
    const unsubscribe = NetInfo.addEventListener((state) => {
      const words = networkNotice(last, state);
      if (words) setNotice(words);
      last = state;
    });
    // purpleume:excerpt end

    void (async () => {
      try {
        await me.publishCamera();
        await me.publishMicrophone();
      } catch (err) {
        setNotice(describe(err));
      }
      refresh();
    })();

    return () => {
      clearInterval(timer);
      unsubscribe();
      for (const e of events) room.off(e, refresh);
      room.off('connectionQuality', onQuality);
      room.off('reconnecting', onReconnecting);
      room.off('reconnected', onReconnected);
      void room.disconnect();
    };
  }, [room, me]);

  // The camera off keeps the voice going on a weak uplink; on again later.
  const cameraOff = async () => {
    setSuggest(false);
    await me.unpublish('camera').catch((err) => setNotice(describe(err)));
    refresh();
  };
  const cameraOn = async () => {
    await me.publishCamera().catch((err) => setNotice(describe(err)));
    refresh();
  };

  const camera = me.getPublication('camera');
  const people: { p: Participant; label: string }[] = [
    { p: me, label: 'You' },
    ...[...room.remoteParticipants.values()].map((p) => ({ p, label: p.name ?? p.identity })),
  ];

  return (
    <View style={styles.fill}>
      <Text style={styles.title}>{room.name}</Text>
      <View style={styles.grid}>
        {people.map(({ p, label }) => {
          const words = describeQuality(p.connectionQuality, p.isLocal);
          return (
            <View key={p.identity} style={styles.tile} accessible accessibilityLabel={`${label}, ${words}`}>
              <VideoView track={p.getPublication('camera')?.track} style={styles.fill} />
              <Bars quality={p.connectionQuality} />
              <Text style={styles.label}>{label}</Text>
              {p.isLocal && reconnecting !== undefined && (
                <View style={styles.overlay}>
                  <Text style={styles.overlayText}>Reconnecting ({reconnecting})...</Text>
                </View>
              )}
            </View>
          );
        })}
      </View>
      {suggest && (
        <View style={styles.suggest}>
          <Text>Your connection has been weak for a while. Turn the camera off to keep your voice clear?</Text>
          <View style={styles.buttons}>
            <Button title="Turn camera off" onPress={() => void cameraOff()} primary />
            <Button title="Not now" onPress={() => setSuggest(false)} />
          </View>
        </View>
      )}
      {notice !== '' && <Text style={styles.status}>{notice}</Text>}
      <View style={styles.buttons}>
        {!camera && <Button title="Camera on" onPress={() => void cameraOn()} />}
        <Button title="Leave" onPress={() => void room.disconnect()} primary />
      </View>
    </View>
  );
}

/** Three bars; the filled ones say the quality. */
function Bars({ quality }: { quality: Quality }) {
  const n = barsFor(quality);
  const color = n >= 2 ? '#43a047' : n === 1 ? '#fbc02d' : '#e53935';
  return (
    <View style={styles.bars}>
      {[1, 2, 3].map((i) => (
        <View key={i} style={[styles.bar, { height: 6 + i * 5, backgroundColor: i <= n ? color : '#ffffff55' }]} />
      ))}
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
  bars: { position: 'absolute', right: 8, top: 8, flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  bar: { width: 5, borderRadius: 1 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000000aa', alignItems: 'center', justifyContent: 'center' },
  overlayText: { color: 'white', fontSize: 16 },
  suggest: { margin: 8, padding: 12, borderRadius: 8, backgroundColor: '#fff3e0' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 12, minHeight: 48, justifyContent: 'center' },
  primary: { backgroundColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#4b3f8f', fontSize: 15 },
  primaryText: { color: 'white' },
});
