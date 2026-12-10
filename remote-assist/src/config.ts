// The remote assist server in server/. On your computer it listens on 127.0.0.1:3001:
// the Android emulator reaches it through `adb reverse tcp:3001 tcp:3001`,
// the iOS Simulator directly. For phones, deploy server/ and put its https://
// address here.
export const SERVER = 'http://127.0.0.1:3001';
