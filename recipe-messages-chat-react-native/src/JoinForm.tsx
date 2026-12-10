// The join form: your name, the room and the passcode of the token server.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

export type JoinDetails = { name: string; room: string; passcode: string };

export function JoinForm(props: {
  title: string;
  defaultRoom: string;
  busy: boolean;
  status: string;
  onJoin: (details: JoinDetails) => void;
}) {
  const [name, setName] = useState('');
  const [room, setRoom] = useState(props.defaultRoom);
  const [passcode, setPasscode] = useState('');
  const ready = !props.busy && name.trim() !== '' && room.trim() !== '' && passcode !== '';
  return (
    <View style={styles.form}>
      <Text style={styles.title}>{props.title}</Text>
      <TextInput style={styles.input} placeholder="Your name" value={name} onChangeText={setName} accessibilityLabel="Your name" />
      <TextInput
        style={styles.input}
        placeholder="Room"
        value={room}
        onChangeText={setRoom}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Room"
      />
      <TextInput
        style={styles.input}
        placeholder="Passcode"
        value={passcode}
        onChangeText={setPasscode}
        secureTextEntry
        autoCapitalize="none"
        accessibilityLabel="Passcode"
      />
      <Pressable
        style={[styles.join, !ready && styles.disabled]}
        disabled={!ready}
        onPress={() => props.onJoin({ name: name.trim(), room: room.trim().toLowerCase(), passcode })}
      >
        <Text style={styles.joinText}>{props.busy ? 'Joining...' : 'Join'}</Text>
      </Pressable>
      {props.status !== '' && <Text style={styles.status}>{props.status}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { flex: 1, justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 24, marginBottom: 8 },
  input: { borderWidth: 1, borderColor: '#aaa', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  join: { backgroundColor: '#4b3f8f', borderRadius: 20, paddingVertical: 12, alignItems: 'center' },
  joinText: { color: 'white', fontSize: 16 },
  disabled: { opacity: 0.4 },
  status: { textAlign: 'center' },
});
