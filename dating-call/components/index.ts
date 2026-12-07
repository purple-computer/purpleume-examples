// The call screens. Copy this folder into your app; it needs @purpleume/react
// and @purpleume/rtc. Your server decides who may call whom and mints the
// tokens (see the README).
export { IncomingCall, OutgoingCall } from './Ringing';
export type { IncomingCallProps, OutgoingCallProps } from './Ringing';
export { VideoCall } from './VideoCall';
export type { CallEnd, VideoCallProps } from './VideoCall';
