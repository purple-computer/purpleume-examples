// The root layout of Expo Router: every screen in app/ is a page of this
// stack. Two pages: the ticket (index.tsx) and the turn (turn.tsx). A ticket
// link for the app, fanmeeting://?code=<code>, opens index.tsx with the code
// filled in.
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
