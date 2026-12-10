// The telehealth server. `npm run dev` in ../telehealth listens on
// 127.0.0.1:3000: the Android emulator reaches it through
// `adb reverse tcp:3000 tcp:3000`, the iOS Simulator directly. For phones,
// put the https:// address of your deployed telehealth app here.
export const SERVER = 'http://127.0.0.1:3000';
