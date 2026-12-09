import { type RouteConfig, index, route } from '@react-router/dev/routes';

export default [
  // Creates a meeting link (the host passcode stands in for your sign-in).
  index('routes/home.tsx'),
  // The meeting: the loader checks the link and the attendee's cookie and
  // hands the page its first token; the action is the lobby's Join.
  route('m/:id', 'routes/meeting.tsx'),
  // A resource route (no component): fresh tokens for getToken on reconnect.
  route('api/meetings/:id/token', 'routes/api.meetings.token.ts'),
  route('healthz', 'routes/healthz.ts'),
] satisfies RouteConfig;
