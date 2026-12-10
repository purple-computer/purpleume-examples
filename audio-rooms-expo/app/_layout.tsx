// The root layout of Expo Router: every screen in app/ is a page of this
// stack. Two pages: home (index.tsx) and a talk (talk/[id].tsx). The talk's
// path is the same as on the host's web link, /talk/<id>, so the app's link
// audiorooms://talk/<id> opens the same talk.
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
