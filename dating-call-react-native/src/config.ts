// The server in server/. `npm run dev` there listens on 127.0.0.1:3001: the
// Android emulator reaches it through `adb reverse tcp:3001 tcp:3001`, the
// iOS Simulator directly. For phones, put the https:// address of your
// deployed server here.
export const SERVER = 'http://127.0.0.1:3001';
