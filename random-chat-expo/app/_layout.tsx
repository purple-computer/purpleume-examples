// The root layout of Expo Router: every screen in app/ is a page of this
// stack. Two pages: the rules (index.tsx) and the chat (chat.tsx).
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
