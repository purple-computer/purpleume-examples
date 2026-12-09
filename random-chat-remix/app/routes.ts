import { type RouteConfig, index, route } from '@react-router/dev/routes';

export default [
  // The rules, then the chat (app/chat.tsx).
  index('routes/home.tsx'),
  // Resource routes (no component): each exports only an action for POST.
  route('api/match', 'routes/api.match.ts'),
  route('api/leave', 'routes/api.leave.ts'),
  route('api/report', 'routes/api.report.ts'),
  route('api/token', 'routes/api.token.ts'),
  route('api/webhooks/purpleume', 'routes/api.webhooks.purpleume.ts'),
  route('healthz', 'routes/healthz.ts'),
] satisfies RouteConfig;
