// The tests run inside workerd, the runtime of Cloudflare Workers, with the
// D1 database and the queue of wrangler.jsonc simulated locally, and test
// values instead of secrets.
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          PURPLEUME_WEBHOOK_SECRET: 'whsec_test_only_not_a_real_secret',
          PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
          MIGRATIONS: await readD1Migrations('./migrations'),
        },
      },
    }),
  ],
  test: { setupFiles: ['./test/apply-migrations.ts'] },
}));
