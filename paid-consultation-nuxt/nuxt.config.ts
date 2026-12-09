// https://nuxt.com/docs/api/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  css: ['~/assets/main.css'],
  app: { head: { title: 'Video consultations', htmlAttrs: { lang: 'en' } } },
  // Private: read on the server only, never sent to the page. Nothing goes
  // under `public`, whose values (and NUXT_PUBLIC_* variables) reach the
  // browser. Set them in the environment as PURPLEUME_API_SECRET and so on
  // (see .env.example); server/utils/consultation.ts reads both names.
  runtimeConfig: {
    purpleumeApiSecret: '',
    consultantPasscode: '',
    stripeSecretKey: '',
    stripeWebhookSecret: '',
    currency: '',
    cronSecret: '',
    upstashRedisRestUrl: '',
    upstashRedisRestToken: '',
  },
  // Vercel Cron: GET /api/cron/close-rooms once a day (what the Hobby plan
  // allows; on Pro, "*/5 * * * *"). Nitro writes it into the build output for
  // Vercel; other hosts ignore it.
  nitro: {
    vercel: { config: { crons: [{ path: '/api/cron/close-rooms', schedule: '0 5 * * *' }] } },
  },
  devtools: { enabled: false },
});
