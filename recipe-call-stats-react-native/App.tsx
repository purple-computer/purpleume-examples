// Call stats on the device: every two seconds the app reads `room.getStats()`
// (round trip, packet loss, bitrates up and down, the network path), shows
// the last sample in a panel, and folds it into a summary. When the call
// ends, the summary goes to your backend as one compact record
// (`/api/call-stats`), the row of a call-quality dashboard.
import { useEffect, useReducer, useRef, useState } from 'react';
import { PermissionsAndroid, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView } from '@purpleume/react-native';

import { TOKEN_SERVER } from './src/config';
import { CallSummary, formatSample, type Sample } from './src/stats';
import { TokenClient } from './src/tokenClient';

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));

export default function App() {
  const [name, setName] = useState('React Native');
  const [roomName, setRoomName] = useState('stats-demo');
  const [passcode, setPasscode] = useState('');
  const [call, setCall] = useState<{ room: Room; tokens: TokenClient }>();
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
      const room = await Room.connect(await tokens.fetchToken(), { getToken: tokens.fetchToken });
      setStatus('');
      setCall({ room, tokens });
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
        {call ? (
          <Call room={call.room} tokens={call.tokens} onEnd={(words) => { setCall(undefined); setStatus(words); }} />
        ) : (
          <ScrollView contentContainerStyle={styles.form}>
            <Text style={styles.title}>Call stats</Text>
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

function Call({ room, tokens, onEnd }: { room: Room; tokens: TokenClient; onEnd: (words: string) => void }) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [last, setLast] = useState<Sample>();
  const [notice, setNotice] = useState('');
  const summary = useRef(new CallSummary());
  const end = useRef(onEnd);
  end.current = onEnd;

  useEffect(() => {
    const events = ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed'] as const;
    for (const e of events) room.on(e, refresh);

    // purpleume:excerpt start
    // One sample every two seconds while connected. The SDK has already
    // turned the counters into rates; rttMs and packetLoss are null until
    // measured. While reconnecting, ticks are skipped.
    const timer = setInterval(async () => {
      if (room.state !== 'connected') return;
      try {
        const s = await room.getStats();
        summary.current.add(s);
        setLast(s);
      } catch {
        // The room closed between the check and the call.
      }
    }, 2000);

    // At the end of the call, one record for the backend.
    const onDisconnected = ({ reason }: { reason: string }) => {
      clearInterval(timer);
      const record = summary.current.record();
      tokens
        .report(record)
        .then(() => end.current(`Left the room: ${reason}. Sent the stats of ${record.samples} samples.`))
        .catch((err: unknown) => end.current(`Left the room: ${reason}. Stats not sent: ${String(err instanceof Error ? err.message : err)}`));
    };
    room.on('disconnected', onDisconnected);
    // purpleume:excerpt end

    void (async () => {
      try {
        await room.localParticipant.publishCamera();
        await room.localParticipant.publishMicrophone();
      } catch (err) {
        setNotice(describe(err));
      }
      refresh();
    })();

    return () => {
      clearInterval(timer);
      for (const e of events) room.off(e, refresh);
      void room.disconnect();
    };
  }, [room, tokens]);

  const f = formatSample(last);
  const remotes = [...room.remoteParticipants.values()];
  return (
    <View style={styles.fill}>
      <Text style={styles.title}>{room.name}</Text>
      <View style={styles.grid}>
        <View style={styles.tile}>
          <VideoView track={room.localParticipant.getPublication('camera')?.track} style={styles.fill} />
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
      <View style={styles.panel} accessible accessibilityLabel={`Round trip ${f.rtt}, loss ${f.loss}, sending ${f.up}, receiving ${f.down}, path ${f.path}`}>
        <Stat label="Round trip" value={f.rtt} warn={f.warn} />
        <Stat label="Loss" value={f.loss} warn={f.warn} />
        <Stat label="Sending" value={f.up} />
        <Stat label="Receiving" value={f.down} />
        <Stat label="Path" value={f.path} />
        <Stat label="Samples" value={String(summary.current.samples)} />
      </View>
      {notice !== '' && <Text style={styles.status}>{notice}</Text>}
      <View style={styles.buttons}>
        <Button title="Leave" onPress={() => void room.disconnect()} primary />
      </View>
    </View>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, warn && styles.warn]}>{value}</Text>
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
  panel: { flexDirection: 'row', flexWrap: 'wrap', padding: 8, backgroundColor: '#f3f1fa' },
  stat: { width: '33%', padding: 6 },
  statLabel: { fontSize: 12, color: '#555' },
  statValue: { fontSize: 16 },
  warn: { color: '#c62828' },
  buttons: { flexDirection: 'row', justifyContent: 'center', padding: 8 },
  button: { borderWidth: 1, borderColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 12, minHeight: 48, justifyContent: 'center' },
  primary: { backgroundColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#4b3f8f', fontSize: 15 },
  primaryText: { color: 'white' },
});
