// The root layout of Expo Router: every screen in app/ is a page of this
// stack. Two pages: the stand-in sign-in (index.tsx) and the phone
// (phone.tsx): your matches, ringing and the call.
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
