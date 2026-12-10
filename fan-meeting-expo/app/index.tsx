// The ticket: its code (typed, pasted from the ticket link, or from the
// app's link fanmeeting://?code=<code>) and the name the talent will see.
// The code is not a token: the server looks it up.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FanServer } from '../src/api';
import { SERVER_URL } from '../src/config';
import { ticketCodeFrom } from '../src/turn';

const server = new FanServer(SERVER_URL);

export default function Ticket() {
  const params = useLocalSearchParams<{ code?: string; again?: string }>();
  const [code, setCode] = useState(typeof params.code === 'string' ? params.code : '');
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  const redeem = async () => {
    const ticket = ticketCodeFrom(code);
    if (!ticket) return setError('Paste the ticket link or code.');
    try {
      await server.redeem(ticket, name);
      setError('');
      router.replace('/turn');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>Meet-and-greet</Text>
      {params.again ? <Text style={styles.note}>You were called but did not join in time. Your ticket is still good: queue again when you are ready.</Text> : null}
      <Text style={styles.label}>Ticket link or code</Text>
      <TextInput value={code} onChangeText={setCode} style={styles.input} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Ticket code" />
      <Text style={styles.label}>Your name</Text>
      <TextInput value={name} onChangeText={setName} maxLength={30} style={styles.input} accessibilityLabel="Your name" />
      <Pressable onPress={() => void redeem()} disabled={!name.trim()} style={[styles.button, !name.trim() && styles.disabled]} accessibilityRole="button">
        <Text style={styles.buttonText}>Join the queue</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, gap: 8 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  note: { color: '#ffd479' },
  label: { color: '#ccc', marginTop: 12 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  button: { marginTop: 16, backgroundColor: '#4b3f8f', borderRadius: 24, paddingVertical: 12, alignItems: 'center' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 17 },
  error: { color: '#ff8a80', marginTop: 8 },
});
