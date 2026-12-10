// The root layout of Expo Router: every screen in app/ is a page of this
// stack. Two pages: home (index.tsx) and a visit (visit/[id].tsx). The
// visit's path is the same as on the clinic's web link, /visit/<id>, so the
// app's link telehealth://visit/<id> opens the same visit.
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
