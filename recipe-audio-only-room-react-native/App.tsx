// A voice room: a list of members with who has the microphone on and who is
// muted, **Mute**, **Speaker** and **Leave**. The token server signs every
// token with `maxResolution: 'audio'` and the microphone as the only source,
// so the room carries sound only and its minutes are billed at the audio
// rate. The app asks for the microphone permission only.
import { useEffect, useReducer, useState } from 'react';
import { FlatList, PermissionsAndroid, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import InCallManager from 'react-native-incall-manager';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room } from '@purpleume/react-native';

import { TOKEN_SERVER } from './src/config';
import { roomLine, sortMembers, stateLabel, stateOf, type Member } from './src/members';
import { TokenClient } from './src/tokenClient';

const describe = (err: unknown) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));

/** Why the room ended, in words. */
function leftMessage(reason: string, error?: PurpleumeError): string {
  if (error?.reason === 'spending_limit') return 'The room ended: the account reached its monthly spending limit.';
  return `Left the room: ${reason}`;
}

export default function App() {
  const [name, setName] = useState('React Native');
  const [roomName, setRoomName] = useState('voice-demo');
  const [passcode, setPasscode] = useState('');
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  // purpleume:excerpt start
  const join = async () => {
    setBusy(true);
    setStatus('Connecting...');
    const tokens = new TokenClient(TOKEN_SERVER, passcode, roomName.trim(), name.trim());
    try {
      // Only the microphone. Android asks here; iOS asks the first time the
      // microphone starts.
      if (Platform.OS === 'android') {
        const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
        if (answer !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Allow the microphone to talk in the room.');
      }
      const joined = await Room.connect(await tokens.fetchToken(), { getToken: tokens.fetchToken });
      joined.on('disconnected', ({ reason, error }) => {
        setRoom(undefined);
        setStatus(leftMessage(reason, error));
      });
      // The token allows the microphone only: a camera would be refused
      // with `forbidden`.
      await joined.localParticipant.publishMicrophone();
      setStatus('');
      setRoom(joined);
    } catch (err) {
      setStatus(describe(err));
    } finally {
      setBusy(false);
    }
  };
  // purpleume:excerpt end

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={styles.fill}>
        {room ? (
          <VoiceRoom room={room} />
        ) : (
          <ScrollView contentContainerStyle={styles.form}>
            <Text style={styles.title}>Voice room</Text>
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

function VoiceRoom({ room }: { room: Room }) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [speaker, setSpeaker] = useState(true);
  const [notice, setNotice] = useState('');
  const me = room.localParticipant;

  useEffect(() => {
    const events = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackMuted', 'reconnecting', 'reconnected'] as const;
    for (const e of events) room.on(e, refresh);
    // The call's audio session. A voice room plays on the speaker by default;
    // the Speaker button moves it to the earpiece (or a headset) and back.
    InCallManager.start({ media: 'audio' });
    InCallManager.setForceSpeakerphoneOn(true);
    return () => {
      InCallManager.stop();
      for (const e of events) room.off(e, refresh);
      void room.disconnect();
    };
  }, [room]);

  const members: Member[] = [
    { identity: me.identity, name: 'You', state: stateOf(me.getPublication('microphone')), isYou: true },
    ...[...room.remoteParticipants.values()].map((p) => ({
      identity: p.identity,
      name: p.name ?? p.identity,
      state: stateOf(p.getPublication('microphone')),
      isYou: false,
    })),
  ];
  const mic = me.getPublication('microphone');

  const toggleMute = async () => {
    try {
      await me.setMuted('microphone', !mic?.mutedByPublisher);
    } catch (err) {
      setNotice(err instanceof PurpleumeError && err.code === 'forbidden' ? 'The server muted your microphone.' : describe(err));
    }
  };
  const toggleSpeaker = () => {
    InCallManager.setForceSpeakerphoneOn(!speaker);
    setSpeaker(!speaker);
  };

  return (
    <View style={styles.fill}>
      <Text style={styles.title}>{room.name}</Text>
      <Text style={styles.line}>{roomLine(members.length, room.state === 'reconnecting')}</Text>
      <FlatList
        data={sortMembers(members)}
        keyExtractor={(m) => m.identity}
        renderItem={({ item }) => (
          <View style={styles.row} accessible accessibilityLabel={`${item.name}, ${stateLabel[item.state]}`}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={[styles.state, item.state === 'muted' && styles.muted]}>{stateLabel[item.state]}</Text>
          </View>
        )}
      />
      {notice !== '' && <Text style={styles.status}>{notice}</Text>}
      <View style={styles.buttons}>
        <Button title={mic?.muted ? 'Unmute' : 'Mute'} onPress={() => void toggleMute()} disabled={!mic} />
        <Button title={speaker ? 'Speaker: on' : 'Speaker: off'} onPress={toggleSpeaker} />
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
  title: { fontSize: 22, paddingHorizontal: 12, paddingTop: 12 },
  line: { paddingHorizontal: 12, paddingBottom: 8, color: '#555' },
  input: { borderWidth: 1, borderColor: '#bbb', borderRadius: 8, padding: 10, fontSize: 16 },
  status: { padding: 8, textAlign: 'center' },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderColor: '#eee' },
  name: { fontSize: 17 },
  state: { fontSize: 15, color: '#2e7d32' },
  muted: { color: '#c62828' },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 8, padding: 8 },
  button: { borderWidth: 1, borderColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 12, minHeight: 48, justifyContent: 'center' },
  primary: { backgroundColor: '#4b3f8f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#4b3f8f', fontSize: 15 },
  primaryText: { color: 'white' },
});
