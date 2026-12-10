// The random-voice-chat server (../random-voice-chat). On your computer,
// `npm run dev` there listens on 127.0.0.1:3000: the Android emulator reaches
// it through `adb reverse tcp:3000 tcp:3000`, the iOS Simulator directly.
// Deployed, set EXPO_PUBLIC_SERVER_URL in .env to its https:// address and
// build again. EXPO_PUBLIC_ values are compiled into the app: only the
// address goes there.
export const SERVER_URL = (process.env.EXPO_PUBLIC_SERVER_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
