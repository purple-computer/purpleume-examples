// Home: the patient pastes the visit link the clinic sent (or opens the
// app's link telehealth://visit/<id>, which skips this page).
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { visitIdFrom } from '../src/api';
import { SERVER_URL } from '../src/config';

export default function Home() {
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const open = () => {
    const id = visitIdFrom(link);
    if (!id) return setError('Paste the visit link from your clinic.');
    setError('');
    router.push(`/visit/${id}`);
  };
  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>Your clinic visit</Text>
      <Text style={styles.label}>Visit link</Text>
      <TextInput value={link} onChangeText={setLink} style={styles.input} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Visit link" />
      <Pressable onPress={open} style={styles.button} accessibilityRole="button">
        <Text style={styles.buttonText}>Open the visit</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Text style={styles.hint}>Clinic: {SERVER_URL}</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, gap: 8 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  label: { color: '#ccc', marginTop: 12 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  button: { marginTop: 16, backgroundColor: '#4b3f8f', borderRadius: 24, paddingVertical: 12, alignItems: 'center' },
  buttonText: { color: 'white', fontSize: 17 },
  error: { color: '#ff8a80', marginTop: 8 },
  hint: { color: '#777', marginTop: 16 },
});
