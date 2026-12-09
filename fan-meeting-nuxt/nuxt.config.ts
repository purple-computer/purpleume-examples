// https://nuxt.com/docs/api/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  css: ['~/assets/main.css'],
  // Private: read on the server only, never sent to the page. Nothing goes
  // under `public`, whose values (and NUXT_PUBLIC_* variables) reach the
  // browser. Set them in the environment with the names in .env.example;
  // server/utils/fan-meeting.ts reads both these keys and those names.
  runtimeConfig: {
    purpleumeApiSecret: '',
    hostPasscode: '',
    meetRoom: '',
    upstashRedisRestUrl: '',
    upstashRedisRestToken: '',
  },
  devtools: { enabled: false },
});
