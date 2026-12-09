// https://nuxt.com/docs/api/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  css: ['~/assets/main.css'],
  // Private: read on the server only, never sent to the page. Nothing goes
  // under `public`, whose values (and NUXT_PUBLIC_* variables) reach the
  // browser. Set them in the environment as PURPLEUME_API_SECRET,
  // HOST_PASSCODE and so on (see .env.example); server/utils/shop.ts reads
  // both names.
  runtimeConfig: {
    purpleumeApiSecret: '',
    hostPasscode: '',
    showRoom: '',
    currency: '',
    upstashRedisRestUrl: '',
    upstashRedisRestToken: '',
  },
  devtools: { enabled: false },
});
