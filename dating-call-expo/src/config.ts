// The dating call server (../dating-call-flutter/server). On your computer,
// `npm run dev` there listens on 127.0.0.1:3001: the Android emulator reaches
// it through `adb reverse tcp:3001 tcp:3001`, the iOS Simulator directly.
// Deployed, set EXPO_PUBLIC_SERVER_URL in .env to its https:// address and
// build again. EXPO_PUBLIC_ values are compiled into the app: only the
// address goes there.
export const SERVER_URL = (process.env.EXPO_PUBLIC_SERVER_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
