// Home: your name, the room and the passcode of the token server.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { ROOM_NAME, type Session } from './token';

// The token server. On your computer: `npm run dev` in server/, reached by the
// Android emulator through `adb reverse tcp:3001 tcp:3001` and by the iOS
// Simulator directly. Deployed: set EXPO_PUBLIC_TOKEN_SERVER in .env to its
// https:// address and build again. EXPO_PUBLIC_ values are compiled into the
// app, so only the address goes there, never a secret.
export const TOKEN_SERVER = (process.env.EXPO_PUBLIC_TOKEN_SERVER || 'http://127.0.0.1:3001').replace(/\/+$/, '');

export function Home({ previous, onJoin }: { previous?: Session; onJoin: (session: Session) => void }) {
  const [name, setName] = useState(previous?.name ?? '');
  const [room, setRoom] = useState(previous?.room ?? 'expo');
  const [passcode, setPasscode] = useState(previous?.passcode ?? '');
  const [error, setError] = useState('');

  const join = () => {
    if (!name.trim()) return setError('Enter your name.');
    if (!ROOM_NAME.test(room)) return setError('Room names use letters, digits, - and _ (up to 64).');
    if (!passcode) return setError('Enter the passcode of the token server.');
    setError('');
    // No identity yet: the token server makes a new one for this join.
    onJoin({ server: TOKEN_SERVER, passcode, room, name: name.trim() });
  };

  return (
    <View style={styles.page}>
      <Text style={styles.title}>Video call</Text>
      <Text style={styles.label}>Your name</Text>
      <TextInput value={name} onChangeText={setName} maxLength={40} style={styles.input} autoCapitalize="words" />
      <Text style={styles.label}>Room</Text>
      <TextInput value={room} onChangeText={setRoom} maxLength={64} style={styles.input} autoCapitalize="none" autoCorrect={false} />
      <Text style={styles.label}>Passcode</Text>
      <TextInput value={passcode} onChangeText={setPasscode} secureTextEntry style={styles.input} autoCapitalize="none" />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable onPress={join} style={styles.button} accessibilityRole="button">
        <Text style={styles.buttonText}>Join</Text>
      </Pressable>
      <Text style={styles.hint}>Token server: {TOKEN_SERVER}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, gap: 8 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  label: { color: '#ccc', marginTop: 8 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  error: { color: '#ff8a80' },
  button: { marginTop: 16, backgroundColor: '#4b3f8f', borderRadius: 24, paddingVertical: 12, alignItems: 'center' },
  buttonText: { color: 'white', fontSize: 17 },
  hint: { color: '#777', marginTop: 16 },
});
