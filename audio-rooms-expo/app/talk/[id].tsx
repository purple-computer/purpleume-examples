// A talk: /talk/<id>, from the home page or the app's link. The name goes to
// the server, which keeps it with a new identity in its cookie; Listen then
// joins as a listener. The rest happens in components/TalkRoom.tsx.
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TalkRoom } from '../../components/TalkRoom';
import { TalkServer } from '../../src/api';
import { SERVER_URL } from '../../src/config';
import { talkIdFrom } from '../../src/stage';

const server = new TalkServer(SERVER_URL);

export default function TalkPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState('');
  const [name, setName] = useState('');

  const listen = async () => {
    try {
      await server.enterName(name);
      setStatus('');
      setListening(true);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  if (typeof id !== 'string' || talkIdFrom(id) !== id) {
    return (
      <SafeAreaView style={styles.page}>
        <Text style={styles.error}>This is not a talk link.</Text>
      </SafeAreaView>
    );
  }
  return (
    <SafeAreaView style={styles.page}>
      {listening ? (
        <TalkRoom
          id={id}
          server={server}
          onEnded={(text) => {
            setListening(false);
            setStatus(text);
          }}
        />
      ) : (
        <>
          <Text style={styles.text}>You join as a listener; raise your hand to ask to speak.</Text>
          <Text style={styles.label}>Your name</Text>
          <TextInput value={name} onChangeText={setName} maxLength={40} style={styles.input} accessibilityLabel="Your name" />
          <Pressable onPress={() => void listen()} disabled={!name.trim()} style={[styles.button, !name.trim() && styles.disabled]} accessibilityRole="button">
            <Text style={styles.buttonText}>Listen</Text>
          </Pressable>
          {status ? <Text style={styles.text}>{status}</Text> : null}
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 16, gap: 12 },
  text: { color: '#ddd', fontSize: 16 },
  button: { backgroundColor: '#4b3f8f', borderRadius: 24, paddingVertical: 12, alignItems: 'center' },
  label: { color: '#ccc' },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 17 },
  error: { color: '#ff8a80' },
});
