// https://nuxt.com/docs/api/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  css: ['~/assets/main.css'],
  // Private: read on the server only, never sent to the page. Nothing goes
  // under `public`, whose values (and NUXT_PUBLIC_* variables) reach the
  // browser. Set them in the environment as PURPLEUME_API_SECRET and so on
  // (see .env.example); server/utils/calls.ts reads both.
  runtimeConfig: {
    purpleumeApiSecret: '',
    purpleumeWebhookSecret: '',
    upstashRedisRestUrl: '',
    upstashRedisRestToken: '',
    roomPrefix: '',
  },
  devtools: { enabled: false },
});
