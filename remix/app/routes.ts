import { type RouteConfig, index, route } from '@react-router/dev/routes';

export default [
  // The lobby: a form whose action signs in with a name and opens a room.
  index('routes/lobby.tsx'),
  // The room page: its loader checks the session and hands over a token.
  route('rooms/:roomId', 'routes/room.tsx'),
  // A resource route (no component): fresh tokens for getToken.
  route('api/token', 'routes/api.token.ts'),
  route('healthz', 'routes/healthz.ts'),
] satisfies RouteConfig;
