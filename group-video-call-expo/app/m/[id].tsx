// A meeting: /m/<id>, from home, from a pasted link, or from the app's link
// groupvideocall://m/<id>. Enter a name, then the meeting.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Meeting } from '../../components/Meeting';
import { MEETING_ID, MeetingServer } from '../../src/api';
import { SERVER_URL } from '../../src/config';

const server = new MeetingServer(SERVER_URL);

export default function MeetingPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [name, setName] = useState('');
  const [joined, setJoined] = useState(false);
  const [error, setError] = useState('');

  if (typeof id !== 'string' || !MEETING_ID.test(id)) {
    return (
      <SafeAreaView style={styles.page}>
        <Text style={styles.error}>This is not a meeting link.</Text>
      </SafeAreaView>
    );
  }

  const join = async () => {
    try {
      // The server checks the meeting id and keeps the name and a new
      // identity in its cookie; the token route reads them from there.
      await server.join(id, name);
      setError('');
      setJoined(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (joined) {
    return (
      <SafeAreaView style={styles.fill} edges={['top', 'bottom']}>
        <Meeting id={id} server={server} onLeave={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>Join the meeting</Text>
      <Text style={styles.label}>Your name</Text>
      <TextInput value={name} onChangeText={setName} maxLength={40} style={styles.input} autoCapitalize="words" accessibilityLabel="Your name" />
      <Pressable onPress={() => void join()} disabled={!name.trim()} style={[styles.button, !name.trim() && styles.disabled]} accessibilityRole="button">
        <Text style={styles.buttonText}>Join</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Text style={styles.hint}>Meeting {id}</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { flex: 1, padding: 24, gap: 8 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  label: { color: '#ccc', marginTop: 12 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  button: { marginTop: 16, backgroundColor: '#4b3f8f', borderRadius: 24, paddingVertical: 12, alignItems: 'center' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 17 },
  error: { color: '#ff8a80', marginTop: 8 },
  hint: { color: '#777', marginTop: 16 },
});
