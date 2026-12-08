// Two screens: Home (name, room, passcode) and the call. The session, with the
// passcode, stays in memory and goes from one screen to the other as a prop.
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { Call } from './src/Call';
import { Home } from './src/Home';
import type { Session } from './src/token';

export default function App() {
  const [session, setSession] = useState<Session>();
  const [inCall, setInCall] = useState(false);
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={styles.screen}>
        {inCall && session ? (
          <Call session={session} onLeave={() => setInCall(false)} />
        ) : (
          <Home
            previous={session}
            onJoin={(s) => {
              setSession(s);
              setInCall(true);
            }}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: '#111' } });
