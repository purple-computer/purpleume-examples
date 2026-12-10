// The audio-rooms server (../audio-rooms-nextjs). On your computer,
// `npm run dev` there listens on 127.0.0.1:3000: the Android emulator
// reaches it through `adb reverse tcp:3000 tcp:3000`, the iOS Simulator
// directly. Deployed, put its https:// address here and build again. Only
// the address goes in the app, never the API key secret.
export const SERVER_URL = 'http://127.0.0.1:3000';
