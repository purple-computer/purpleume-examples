// The root layout of Expo Router: every screen in app/ is a page of this
// stack. Two pages: home (index.tsx) and a meeting (m/[id].tsx). The
// meeting's path is the same as on the server's web page, /m/<id>, so the
// app's link groupvideocall://m/<id> opens the same meeting.
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

export default function Layout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#111' } }} />
    </SafeAreaProvider>
  );
}
