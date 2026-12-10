// A stand-in for your sign-in: be Alex or Sam (see
// ../dating-call-flutter/server/lib/users.ts). Replace it with your own.
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SERVER_URL } from '../src/config';
import { server } from '../src/session';

export default function SignIn() {
  const [error, setError] = useState('');
  const signIn = async (user: string) => {
    try {
      const { me, matches } = await server.signIn(user);
      router.replace({ pathname: '/phone', params: { me: me.name, matches: JSON.stringify(matches) } });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>Dating call</Text>
      <Text style={styles.text}>Sign in as one person here, and as the other on a second device.</Text>
      <Pressable onPress={() => void signIn('alex')} style={styles.button} accessibilityRole="button">
        <Text style={styles.buttonText}>Sign in as Alex</Text>
      </Pressable>
      <Pressable onPress={() => void signIn('sam')} style={styles.button} accessibilityRole="button">
        <Text style={styles.buttonText}>Sign in as Sam</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Text style={styles.hint}>Server: {SERVER_URL}</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, gap: 12, justifyContent: 'center' },
  title: { color: 'white', fontSize: 26 },
  text: { color: '#ddd', fontSize: 16 },
  button: { backgroundColor: '#4b3f8f', borderRadius: 24, paddingVertical: 12, alignItems: 'center' },
  buttonText: { color: 'white', fontSize: 17 },
  error: { color: '#ff8a80' },
  hint: { color: '#777' },
});
