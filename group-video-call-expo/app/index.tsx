// Home: create a meeting with the host passcode, or open one from its id or
// link. Both go to the meeting's page, /m/<id>.
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { meetingIdFrom, MeetingServer } from '../src/api';
import { SERVER_URL } from '../src/config';

const server = new MeetingServer(SERVER_URL);

export default function Home() {
  const [link, setLink] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const open = () => {
    const id = meetingIdFrom(link);
    if (!id) return setError('Paste a meeting link or id.');
    setError('');
    router.push(`/m/${id}`);
  };

  const create = async () => {
    setBusy(true);
    try {
      const id = await server.create(passcode);
      setError('');
      router.push(`/m/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>Group video meeting</Text>
      <Text style={styles.label}>Meeting link or id</Text>
      <TextInput value={link} onChangeText={setLink} style={styles.input} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Meeting link or id" />
      <Pressable onPress={open} style={styles.button} accessibilityRole="button">
        <Text style={styles.buttonText}>Open the meeting</Text>
      </Pressable>
      <Text style={styles.label}>Or create one: host passcode</Text>
      <TextInput value={passcode} onChangeText={setPasscode} secureTextEntry style={styles.input} autoCapitalize="none" accessibilityLabel="Host passcode" />
      <Pressable onPress={() => void create()} disabled={busy || !passcode} style={[styles.button, styles.secondary, (busy || !passcode) && styles.disabled]} accessibilityRole="button">
        <Text style={styles.buttonText}>New meeting</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Text style={styles.hint}>Server: {SERVER_URL}</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, gap: 8 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  label: { color: '#ccc', marginTop: 12 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  button: { marginTop: 8, backgroundColor: '#4b3f8f', borderRadius: 24, paddingVertical: 12, alignItems: 'center' },
  secondary: { backgroundColor: '#2e2a4f' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 17 },
  error: { color: '#ff8a80', marginTop: 8 },
  hint: { color: '#777', marginTop: 16 },
});
