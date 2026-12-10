// Home: the talk link the host shared. The app's link audiorooms://talk/<id>
// opens the talk page directly and skips this one.
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SERVER_URL } from '../src/config';
import { talkIdFrom } from '../src/stage';

export default function Home() {
  const [link, setLink] = useState('');
  const [error, setError] = useState('');

  const open = () => {
    const id = talkIdFrom(link);
    if (!id) return setError('Paste the link of a talk.');
    setError('');
    router.push(`/talk/${id}`);
  };

  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>Audio rooms</Text>
      <Text style={styles.label}>Talk link</Text>
      <TextInput value={link} onChangeText={setLink} style={styles.input} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Talk link" />
      <Pressable onPress={open} disabled={!link.trim()} style={[styles.button, !link.trim() && styles.disabled]} accessibilityRole="button">
        <Text style={styles.buttonText}>Open the talk</Text>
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
  button: { marginTop: 16, backgroundColor: '#4b3f8f', borderRadius: 24, paddingVertical: 12, alignItems: 'center' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 17 },
  error: { color: '#ff8a80', marginTop: 8 },
  hint: { color: '#777', marginTop: 16 },
});
